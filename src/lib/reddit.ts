export interface RedditPost {
  [key: string]: any;
}
export interface FeedPage {
  posts: RedditPost[];
  afterToken: string;
}
export interface SubInfo {
  name: string;
  title: string;
  subscribers: number;
  icon: string;
  description: string;
}
export interface CommentNode {
  id: string;
  author: string;
  body: string;
  score: number;
  created: number;
  depth: number;
  isOP: boolean;
  replies: CommentNode[];
}
export type FeedSort = "hot" | "new" | "top" | "relevance";
export type TimeRange = "day" | "week" | "month" | "year" | "all";
export type SearchScope = "sub" | "global";
export interface FetchOptions {
  sort?: FeedSort;
  timeRange?: TimeRange;
}
export class RateLimitError extends Error {
  constructor() {
    super("Arctic Shift is rate-limiting requests");
    this.name = "RateLimitError";
  }
}

const BASE = "https://arctic-shift.photon-reddit.com";
const PULLPUSH_BASE = "https://api.pullpush.io/reddit/search/submission/";
const PAGE_SIZE = 60;
const RANKED_PAGE_SIZE = 80;
const MIN_POSTS = 15;
const RANKED_MIN_POSTS = 50;
const MAX_ROUNDS = 3;
const RANKED_MAX_ROUNDS = 2;
const MAX_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 20_000;
const PULLPUSH_TIMEOUT_MS = 7_500;
const PULLPUSH_SCORE_TIMEOUT_MS = 10_000;
const PULLPUSH_COOLDOWN_MS = 60_000;
const CACHE_MS = 60_000;
const CACHE_MAX = 60;

const TIME_RANGE_SECONDS: Record<TimeRange, number | null> = {
  day: 86_400,
  week: 7 * 86_400,
  month: 30 * 86_400,
  year: 365 * 86_400,
  all: null,
};

/* Medium-volume visual subs that tolerate Arctic Shift title filtering better than pics/gifs/videos */
const GLOBAL_FALLBACK_SUBS = [
  "aww",
  "Art",
  "EarthPorn",
  "mildlyinteresting",
  "Damnthatsinteresting",
  "oddlysatisfying",
];

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "what",
  "when",
  "where",
  "how",
  "why",
  "are",
  "was",
  "were",
  "you",
  "your",
  "about",
  "into",
  "over",
]);

interface TimeSlice {
  after: number;
  before: number;
}

interface PullPushCursor {
  m: "t" | "q";
  b?: string;
  a?: string;
  ts?: boolean;
}

interface GlobalAsSlice {
  s: string;
  b?: string;
  raw?: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function parseSubs(raw: string): string[] {
  return raw
    .split("+")
    .map((s) => s.trim())
    .filter(Boolean);
}

function minCreated(posts: RedditPost[]): number {
  const min = posts.reduce(
    (m, p) => (typeof p.created_utc === "number" && p.created_utc < m ? p.created_utc : m),
    Infinity
  );
  return Number.isFinite(min) ? Math.floor(min) : Infinity;
}

function intEpoch(val: string | number | undefined): number | null {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

function isRemovedEntry(p: RedditPost): boolean {
  if (!p || typeof p !== "object") return false;
  if (p.removed_by_category || p.removed_by || p.banned_by) return true;
  if (p.author === "[deleted]") return true;
  if (p.selftext === "[removed]" || p.selftext === "[deleted]") return true;
  const title = typeof p.title === "string" ? p.title.trim().toLowerCase() : "";
  return title === "[ removed by reddit ]" || title === "[deleted by user]";
}

function isRemovedPost(p: RedditPost): boolean {
  if (isRemovedEntry(p)) return true;
  return Array.isArray(p.crosspost_parent_list) && p.crosspost_parent_list.some(isRemovedEntry);
}

function normalizePullPushPost(raw: RedditPost): RedditPost {
  const id = String(raw.id ?? "");
  const subreddit = String(raw.subreddit ?? "");
  const permalink =
    typeof raw.permalink === "string" && raw.permalink.startsWith("/")
      ? raw.permalink
      : subreddit && id
        ? `/r/${subreddit}/comments/${id}/`
        : "";
  return {
    ...raw,
    id,
    subreddit,
    permalink,
    score: typeof raw.score === "number" ? raw.score : 0,
    num_comments: typeof raw.num_comments === "number" ? raw.num_comments : 0,
    created_utc: typeof raw.created_utc === "number" ? raw.created_utc : 0,
  };
}

function toSubInfo(d: any): SubInfo {
  const rawIcon: string = d.icon_img || d.community_icon || "";
  return {
    name: d.display_name,
    title: d.title ?? "",
    subscribers: d.subscribers ?? 0,
    icon: rawIcon.split("?")[0],
    description: d.public_description ?? "",
  };
}

function walkComments(children: any[], depth: number): CommentNode[] {
  const out: CommentNode[] = [];
  for (const child of children) {
    if (child?.kind !== "t1") continue;
    const d = child.data;
    out.push({
      id: d.id,
      author: d.author ?? "[deleted]",
      body: d.body ?? "",
      score: d.score ?? 0,
      created: d.created_utc ?? 0,
      depth,
      isOP: !!d.is_submitter,
      replies: Array.isArray(d.replies?.data?.children)
        ? walkComments(d.replies.data.children, depth + 1)
        : [],
    });
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hotScore(p: RedditPost): number {
  const score = typeof p.score === "number" ? p.score : 0;
  const comments = typeof p.num_comments === "number" ? p.num_comments : 0;
  const effective = score + (score <= 1 ? comments * 2 : comments * 0.15);
  const order = Math.log10(Math.max(Math.abs(effective), 1));
  const sign = effective > 0 ? 1 : effective < 0 ? -1 : 0;
  const seconds = (typeof p.created_utc === "number" ? p.created_utc : 0) - 1_134_028_003;
  return sign * order + seconds / 45_000;
}

function compareTop(a: RedditPost, b: RedditPost): number {
  const scoreDiff = (b.score ?? 0) - (a.score ?? 0);
  if (scoreDiff !== 0) return scoreDiff;
  const commentDiff = (b.num_comments ?? 0) - (a.num_comments ?? 0);
  if (commentDiff !== 0) return commentDiff;
  return (b.created_utc ?? 0) - (a.created_utc ?? 0);
}

function relevanceScore(
  p: RedditPost,
  query: string,
  tokenRegexes: Array<{ tok: string; re: RegExp }>
): number {
  const score = Math.max(0, typeof p.score === "number" ? p.score : 0);
  const comments = Math.max(0, typeof p.num_comments === "number" ? p.num_comments : 0);
  const engagement = Math.log10(score + 1) * 6 + Math.log10(comments + 1) * 3;
  if (!query) {
    const ratio = typeof p.upvote_ratio === "number" ? p.upvote_ratio : 0.85;
    const quality = Math.log10(score + comments * 1.5 + 1) * (0.5 + ratio);
    const recency =
      ((typeof p.created_utc === "number" ? p.created_utc : 0) - 1_134_028_003) / (7 * 86_400);
    return quality * 3 + recency * 0.35;
  }
  const title = String(p.title ?? "").toLowerCase();
  let textScore = 0;
  if (title === query) textScore += 100;
  else if (title.includes(query)) textScore += 40;
  let matchedTokens = 0;
  let earliestPos = Infinity;
  for (const { tok, re } of tokenRegexes) {
    if (re.test(title)) {
      textScore += 18;
      matchedTokens++;
      const pos = title.indexOf(tok);
      if (pos !== -1 && pos < earliestPos) earliestPos = pos;
    } else if (title.includes(tok)) {
      textScore += 10;
      matchedTokens++;
      const pos = title.indexOf(tok);
      if (pos !== -1 && pos < earliestPos) earliestPos = pos;
    }
  }
  if (tokenRegexes.length > 1 && matchedTokens === tokenRegexes.length) {
    textScore += 20;
  }
  if (Number.isFinite(earliestPos) && title.length > 0) {
    textScore += 8 * (1 - earliestPos / title.length);
  }
  return textScore + engagement;
}

function rankPosts(posts: RedditPost[], sort: FeedSort, query = ""): RedditPost[] {
  if (sort === "new" || posts.length <= 1) return posts;
  if (sort === "top") {
    return [...posts].sort(compareTop);
  }
  if (sort === "hot") {
    const scored = posts.map((p) => ({ p, v: hotScore(p) }));
    scored.sort((a, b) => b.v - a.v || (b.p.created_utc ?? 0) - (a.p.created_utc ?? 0));
    return scored.map((x) => x.p);
  }
  const q = query.trim().toLowerCase();
  const tokens = q ? Array.from(new Set(q.split(/\s+/).filter(Boolean))) : [];
  const tokenRegexes = tokens.map((tok) => ({
    tok,
    re: new RegExp(`\\b${escapeRegExp(tok)}\\b`),
  }));
  const scored = posts.map((p) => ({ p, v: relevanceScore(p, q, tokenRegexes) }));
  scored.sort((a, b) => b.v - a.v || (b.p.score ?? 0) - (a.p.score ?? 0));
  return scored.map((x) => x.p);
}

function parseCursor(cursor: string): { before: string; afterOverride?: string } {
  if (!cursor) return { before: "" };
  const idx = cursor.indexOf("|after:");
  if (idx === -1) return { before: cursor };
  return {
    before: cursor.slice(0, idx),
    afterOverride: cursor.slice(idx + 7),
  };
}

function formatCursor(before: string, afterOverride?: string): string {
  if (!before) return "";
  return afterOverride ? `${before}|after:${afterOverride}` : before;
}

function createTopSlices(timeRange: TimeRange, nowSec: number): TimeSlice[] {
  if (timeRange === "month") {
    const step = 10 * 86_400;
    return [
      { after: nowSec - step, before: 0 },
      { after: nowSec - step * 2, before: nowSec - step },
      { after: nowSec - step * 3, before: nowSec - step * 2 },
    ];
  }
  if (timeRange === "year") {
    const step = 122 * 86_400;
    return [
      { after: nowSec - step, before: 0 },
      { after: nowSec - step * 2, before: nowSec - step },
      { after: nowSec - 365 * 86_400, before: nowSec - step * 2 },
    ];
  }
  const year = 365 * 86_400;
  return [
    { after: nowSec - year, before: 0 },
    { after: nowSec - year * 3, before: nowSec - year },
    { after: 0, before: nowSec - year * 3 },
  ];
}

export class RedditAPI {
  private cache = new Map<string, { ts: number; promise: Promise<any> }>();
  private nextFetchAt = 0;
  private nextPullPushAt = 0;
  private pullPushBlockedUntil = 0;

  private async fetchWithRetry(url: string, retry422 = true): Promise<any> {
    const maxRetries = retry422 ? MAX_RETRIES : 1;
    for (let attempt = 0; ; attempt++) {
      const now = Date.now();
      const wait = Math.max(0, this.nextFetchAt - now);
      this.nextFetchAt = Math.max(now, this.nextFetchAt) + 350;
      if (wait > 0) await sleep(wait);
      let status = 0;
      try {
        const res = await fetch(url, {
          credentials: "omit",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.ok) return await res.json();
        status = res.status;
      } catch (err) {
        if (attempt >= maxRetries) throw err;
        await sleep(900 * (attempt + 1));
        continue;
      }
      const retryable = status === 429 || (retry422 && status === 422);
      if (status === 429 || status === 422) {
        this.nextFetchAt = Math.max(Date.now(), this.nextFetchAt) + (status === 429 ? 2000 : 1200);
      }
      if (!retryable || attempt >= maxRetries) {
        if (status === 429) throw new RateLimitError();
        throw new Error(`HTTP ${status}`);
      }
      await sleep((status === 429 ? 2000 : 1200) * (attempt + 1));
    }
  }

  private get(endpoint: string, params: Record<string, string>, retry422 = true): Promise<any> {
    const url = `${BASE}${endpoint}?${new URLSearchParams(params)}`;
    const hit = this.cache.get(url);
    if (hit && Date.now() - hit.ts < CACHE_MS) return hit.promise;
    const promise = this.fetchWithRetry(url, retry422);
    this.cache.set(url, { ts: Date.now(), promise });
    promise.catch(() => this.cache.delete(url));
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    return promise;
  }

  private getPullPush(params: Record<string, string>, timeoutMs = PULLPUSH_TIMEOUT_MS): Promise<any> {
    if (Date.now() < this.pullPushBlockedUntil) {
      return Promise.reject(new Error("PullPush cooldown active"));
    }
    const url = `${PULLPUSH_BASE}?${new URLSearchParams(params)}`;
    const hit = this.cache.get(url);
    if (hit && Date.now() - hit.ts < CACHE_MS) return hit.promise;
    const promise = (async () => {
      const now = Date.now();
      const wait = Math.max(0, this.nextPullPushAt - now);
      this.nextPullPushAt = Math.max(now, this.nextPullPushAt) + 1000;
      if (wait > 0) await sleep(wait);
      try {
        const res = await fetch(url, {
          credentials: "omit",
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.status === 429) {
          this.pullPushBlockedUntil = Date.now() + PULLPUSH_COOLDOWN_MS;
          throw new RateLimitError();
        }
        if (!res.ok) {
          if (res.status >= 500) this.pullPushBlockedUntil = Date.now() + PULLPUSH_COOLDOWN_MS;
          throw new Error(`PullPush HTTP ${res.status}`);
        }
        return await res.json();
      } catch (err) {
        if (!(err instanceof RateLimitError)) {
          this.pullPushBlockedUntil = Date.now() + PULLPUSH_COOLDOWN_MS;
        }
        throw err;
      }
    })();
    this.cache.set(url, { ts: Date.now(), promise });
    promise.catch(() => this.cache.delete(url));
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    return promise;
  }

  private async searchPullPush(
    query: string,
    afterRaw: string,
    sort: FeedSort,
    timeRange: TimeRange
  ): Promise<FeedPage> {
    let cursor: PullPushCursor = { m: "t" };
    if (afterRaw) {
      try {
        const parsed = JSON.parse(afterRaw);
        if (parsed && (parsed.m === "t" || parsed.m === "q")) cursor = parsed;
      } catch {
        cursor = { m: "t" };
      }
    }

    const before = cursor.b ?? "";
    let afterAnchor = cursor.a;
    const isFirstPage = !before && !cursor.ts;

    const useRange = sort === "top" || sort === "relevance";
    const rangeSeconds = useRange ? TIME_RANGE_SECONDS[timeRange] : null;
    let effectiveAfter =
      afterAnchor ??
      (rangeSeconds !== null ? String(Math.floor(Date.now() / 1000) - rangeSeconds) : undefined);

    const useScoreSort = sort === "top" && isFirstPage;
    const timeoutMs = useScoreSort ? PULLPUSH_SCORE_TIMEOUT_MS : PULLPUSH_TIMEOUT_MS;

    const runQuery = async (mode: "t" | "q", afterVal?: string) => {
      const params: Record<string, string> = {
        ...(mode === "t" ? { title: query } : { q: query }),
        size: String(RANKED_PAGE_SIZE),
        sort: "desc",
        sort_type: useScoreSort ? "score" : "created_utc",
      };
      if (before) params.before = before;
      if (afterVal) params.after = afterVal;
      const json = await this.getPullPush(params, timeoutMs);
      return (Array.isArray(json?.data) ? json.data : []) as RedditPost[];
    };

    let usedMode: "t" | "q" = cursor.m;
    let raw = await runQuery(usedMode, effectiveAfter);

    /* PullPush can lag behind live Reddit; anchor bounded ranges to the newest matching archived post */
    if (isFirstPage && !afterAnchor && useRange && rangeSeconds !== null && raw.length === 0) {
      try {
        const probe = await this.getPullPush({
          title: query,
          size: "1",
          sort: "desc",
          sort_type: "created_utc",
        });
        const latestTs = Number(probe?.data?.[0]?.created_utc ?? 0);
        if (latestTs > 0) {
          afterAnchor = String(Math.max(0, latestTs - rangeSeconds));
          effectiveAfter = afterAnchor;
          raw = await runQuery(usedMode, effectiveAfter);
        }
      } catch {
        /* leave empty if probe fails */
      }
    }

    /* If strict title search finds nothing on page 1, widen once to full-text q= */
    if (isFirstPage && usedMode === "t" && raw.length === 0) {
      usedMode = "q";
      raw = await runQuery("q", effectiveAfter);
    }

    const seen = new Set<string>();
    const posts: RedditPost[] = [];
    for (const item of raw) {
      if (!item?.id || seen.has(item.id) || isRemovedPost(item)) continue;
      seen.add(item.id);
      posts.push(normalizePullPushPost(item));
    }

    let nextCursor = "";
    if (raw.length >= RANKED_PAGE_SIZE) {
      const persistAfter = afterAnchor ?? (rangeSeconds !== null ? effectiveAfter : undefined);
      if (useScoreSort) {
        nextCursor = `pp:${JSON.stringify({ m: usedMode, ts: true, ...(persistAfter ? { a: persistAfter } : {}) })}`;
      } else {
        const oldest = minCreated(raw);
        if (Number.isFinite(oldest)) {
          const nextBefore = before && oldest >= Number(before) ? oldest - 1 : oldest;
          if (!effectiveAfter || nextBefore > Number(effectiveAfter)) {
            nextCursor = `pp:${JSON.stringify({ m: usedMode, b: String(nextBefore), ...(persistAfter ? { a: persistAfter } : {}) })}`;
          }
        }
      }
    }

    return {
      posts: rankPosts(posts, sort, query),
      afterToken: nextCursor,
    };
  }

  private async discoverGlobalSubs(query: string): Promise<{
    subs: string[];
    directMatchSub: string | null;
  }> {
    const rawWords = query
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    const cleanWords = rawWords.filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
    const words = cleanWords.length > 0 ? cleanWords : rawWords.filter((w) => w.length >= 2);

    const prefixes: string[] = [];
    const joined = words.join("");
    if (joined && joined.length <= 21) prefixes.push(joined);
    if (words.length > 1 && words[0] && !prefixes.includes(words[0])) prefixes.push(words[0]);

    const discovered: SubInfo[] = [];
    if (prefixes.length > 0) {
      try {
        discovered.push(...(await this.searchSubreddits(prefixes[0])));
      } catch {
        /* ignore discovery failure */
      }
      if (discovered.length === 0 && prefixes[1]) {
        try {
          discovered.push(...(await this.searchSubreddits(prefixes[1])));
        } catch {
          /* ignore discovery failure */
        }
      }
    }

    discovered.sort((a, b) => (b.subscribers ?? 0) - (a.subscribers ?? 0));

    const subs: string[] = [];
    const seen = new Set<string>();
    const add = (name: string) => {
      const key = name.toLowerCase();
      if (!name || seen.has(key)) return;
      seen.add(key);
      subs.push(name);
    };

    let directMatchSub: string | null = null;
    for (const s of discovered) {
      const lower = s.name.toLowerCase();
      if (!directMatchSub && (lower === joined || (words.length === 1 && lower.includes(words[0])))) {
        directMatchSub = s.name;
      }
      add(s.name);
      if (subs.length >= 2) break;
    }
    for (const fallback of GLOBAL_FALLBACK_SUBS) {
      add(fallback);
      if (subs.length >= 3) break;
    }
    return { subs, directMatchSub };
  }

  private async searchGlobalArcticShift(
    query: string,
    afterCursor: string,
    sort: FeedSort,
    timeRange: TimeRange
  ): Promise<FeedPage> {
    let slices: GlobalAsSlice[] = [];
    let directMatchSub: string | null = null;

    if (afterCursor) {
      try {
        const parsed = JSON.parse(afterCursor);
        if (Array.isArray(parsed)) slices = parsed;
      } catch {
        slices = [];
      }
      if (slices.length === 0) return { posts: [], afterToken: "" };
    } else {
      const info = await this.discoverGlobalSubs(query);
      slices = info.subs.map((s) => ({ s }));
      directMatchSub = info.directMatchSub;
    }

    const useRange = sort === "top" || sort === "relevance";
    const rangeSeconds = useRange ? TIME_RANGE_SECONDS[timeRange] : null;
    const nowSec = Math.floor(Date.now() / 1000);
    const effectiveAfter =
      rangeSeconds !== null ? String(Math.max(1, nowSec - rangeSeconds)) : undefined;
    const limit = 30;
    const retry422 = slices.length <= 2;

    const results = await Promise.allSettled(
      slices.map(async (slice) => {
        const params: Record<string, string> = {
          subreddit: slice.s,
          limit: String(limit),
          sort: "desc",
        };
        if (!slice.raw) params.title = query;
        const bInt = intEpoch(slice.b);
        if (bInt !== null) params.before = String(bInt);
        if (effectiveAfter) params.after = effectiveAfter;
        const json = await this.get("/api/posts/search", params, retry422);
        return (Array.isArray(json?.data) ? json.data : []) as RedditPost[];
      })
    );

    const seen = new Set<string>();
    const posts: RedditPost[] = [];
    const nextSlices: GlobalAsSlice[] = [];
    let succeeded = 0;
    let firstError: unknown = null;

    results.forEach((res, i) => {
      const slice = slices[i];
      if (res.status === "rejected") {
        if (!firstError) firstError = res.reason;
        return;
      }
      succeeded++;
      const raw = res.value;
      for (const p of raw) {
        if (p?.id && !seen.has(p.id) && !isRemovedPost(p)) {
          seen.add(p.id);
          posts.push(p);
        }
      }
      if (raw.length >= limit) {
        const oldest = minCreated(raw);
        if (Number.isFinite(oldest)) {
          const prevB = intEpoch(slice.b);
          const nextBefore = prevB !== null && oldest >= prevB ? prevB - 1 : oldest;
          if (nextBefore > 0 && (!effectiveAfter || nextBefore > Number(effectiveAfter))) {
            nextSlices.push({ s: slice.s, b: String(nextBefore), ...(slice.raw ? { raw: true } : {}) });
          }
        }
      }
    });

    /* If title= queries yielded nothing on page 1 (or timed out) and a subreddit directly
       matches the topic (e.g. "cats" → r/cats), stream that topic sub without text scan */
    if (!afterCursor && posts.length === 0 && directMatchSub) {
      try {
        const params: Record<string, string> = {
          subreddit: directMatchSub,
          limit: "50",
          sort: "desc",
        };
        if (effectiveAfter) params.after = effectiveAfter;
        const json = await this.get("/api/posts/search", params, true);
        const raw = (Array.isArray(json?.data) ? json.data : []) as RedditPost[];
        succeeded++;
        for (const p of raw) {
          if (p?.id && !seen.has(p.id) && !isRemovedPost(p)) {
            seen.add(p.id);
            posts.push(p);
          }
        }
        if (raw.length >= 50) {
          const oldest = minCreated(raw);
          if (Number.isFinite(oldest) && oldest > 0 && (!effectiveAfter || oldest > Number(effectiveAfter))) {
            nextSlices.push({ s: directMatchSub, b: String(oldest), raw: true });
          }
        }
      } catch (err) {
        if (!firstError) firstError = err;
      }
    }

    if (succeeded === 0 && firstError) {
      /* On page 2+ when scanning deep historical title= cursors (>90 days old), an Arctic Shift
         422 query timeout means the keyword archive cannot scan deeper cleanly — end cleanly
         instead of trapping the user on "this page failed to load" */
      const isDeep422 =
        !!afterCursor &&
        firstError instanceof Error &&
        firstError.message === "HTTP 422" &&
        slices.every((s) => !s.raw && intEpoch(s.b) !== null && intEpoch(s.b)! < nowSec - 90 * 86_400);
      if (isDeep422) return { posts: [], afterToken: "" };
      throw firstError;
    }

    return {
      posts: rankPosts(posts, sort, query),
      afterToken: nextSlices.length > 0 ? `as:${JSON.stringify(nextSlices)}` : "",
    };
  }

  private async slicedTop(
    subreddit: string,
    timeRange: TimeRange,
    cursor: string
  ): Promise<FeedPage> {
    let slices: TimeSlice[];
    if (cursor.startsWith("slices:")) {
      try {
        const parsed = JSON.parse(cursor.slice(7));
        slices = Array.isArray(parsed) ? parsed : [];
      } catch {
        slices = [];
      }
    } else {
      slices = createTopSlices(timeRange, Math.floor(Date.now() / 1000));
    }
    if (slices.length === 0) return { posts: [], afterToken: "" };
    const limit = RANKED_PAGE_SIZE;
    const results = await Promise.allSettled(
      slices.map(async (slice) => {
        const params: Record<string, string> = {
          subreddit,
          limit: String(limit),
          sort: "desc",
        };
        if (slice.before > 0) params.before = String(slice.before);
        if (slice.after > 0) params.after = String(slice.after);
        const json = await this.get("/api/posts/search", params);
        return (Array.isArray(json?.data) ? json.data : []) as RedditPost[];
      })
    );
    const seen = new Set<string>();
    const posts: RedditPost[] = [];
    const nextSlices: TimeSlice[] = [];
    let succeeded = 0;
    let firstError: unknown = null;
    results.forEach((res, i) => {
      const slice = slices[i];
      if (res.status === "rejected") {
        if (!firstError) firstError = res.reason;
        nextSlices.push(slice);
        return;
      }
      succeeded++;
      const raw = res.value;
      for (const p of raw) {
        if (p?.id && !seen.has(p.id) && !isRemovedPost(p)) {
          seen.add(p.id);
          posts.push(p);
        }
      }
      if (raw.length >= limit) {
        const oldest = minCreated(raw);
        if (Number.isFinite(oldest)) {
          const prevB = Math.floor(slice.before);
          const nextBefore = prevB > 0 && oldest >= prevB ? prevB - 1 : oldest;
          if (nextBefore > 0 && (slice.after === 0 || nextBefore > Math.floor(slice.after))) {
            nextSlices.push({ after: Math.floor(slice.after), before: nextBefore });
          }
        }
      }
    });
    if (succeeded === 0 && firstError) throw firstError;
    return {
      posts: rankPosts(posts, "top"),
      afterToken: nextSlices.length > 0 ? `slices:${JSON.stringify(nextSlices)}` : "",
    };
  }

  private async paged(
    subs: string[],
    extra: Record<string, string>,
    afterCursor: string,
    sort: FeedSort,
    timeRange: TimeRange,
    query = ""
  ): Promise<FeedPage> {
    const isRanked = sort !== "new";
    const pageSize = isRanked ? RANKED_PAGE_SIZE : PAGE_SIZE;
    const minPosts = isRanked ? RANKED_MIN_POSTS : MIN_POSTS;
    const maxRounds = isRanked ? RANKED_MAX_ROUNDS : MAX_ROUNDS;
    const limit = subs.length > 1 ? Math.max(20, Math.ceil(pageSize / subs.length)) : pageSize;
    const parsed = parseCursor(afterCursor);
    const parsedBefore = intEpoch(parsed.before);
    let before = parsedBefore !== null ? String(parsedBefore) : "";
    const parsedAfter = intEpoch(parsed.afterOverride);
    let afterAnchor = parsedAfter !== null ? String(parsedAfter) : undefined;
    const useRange = sort === "top" || sort === "relevance";
    const rangeSeconds = useRange ? TIME_RANGE_SECONDS[timeRange] : null;
    let effectiveAfter =
      afterAnchor ??
      (rangeSeconds !== null ? String(Math.floor(Date.now() / 1000) - rangeSeconds) : undefined);
    const posts: RedditPost[] = [];
    const seen = new Set<string>();
    for (let round = 0; round < maxRounds; round++) {
      let pages: RedditPost[][];
      let effectiveLimit = round === 0 ? limit : Math.min(limit, 50);
      const fetchSubs = async (lim: number) => {
        if (subs.length === 1) {
          const params: Record<string, string> = {
            subreddit: subs[0],
            ...extra,
            limit: String(lim),
            sort: "desc",
          };
          if (before) params.before = before;
          if (effectiveAfter) params.after = effectiveAfter;
          const json = await this.get("/api/posts/search", params);
          return [(Array.isArray(json?.data) ? json.data : []) as RedditPost[]];
        }
        const settled = await Promise.allSettled(
          subs.map(async (subreddit) => {
            const params: Record<string, string> = {
              subreddit,
              ...extra,
              limit: String(lim),
              sort: "desc",
            };
            if (before) params.before = before;
            if (effectiveAfter) params.after = effectiveAfter;
            const json = await this.get("/api/posts/search", params);
            return (Array.isArray(json?.data) ? json.data : []) as RedditPost[];
          })
        );
        const ok: RedditPost[][] = [];
        let firstErr: unknown = null;
        for (const r of settled) {
          if (r.status === "fulfilled") ok.push(r.value);
          else if (!firstErr) firstErr = r.reason;
        }
        if (ok.length === 0 && firstErr) throw firstErr;
        return ok;
      };

      try {
        pages = await fetchSubs(effectiveLimit);
      } catch (err) {
        /* Heavy queries (e.g. giant subs with title= or high limit) can 422 at limit=80 — retry once at half size */
        if (
          posts.length === 0 &&
          effectiveLimit > 40 &&
          err instanceof Error &&
          err.message === "HTTP 422"
        ) {
          effectiveLimit = 40;
          pages = await fetchSubs(effectiveLimit);
        } else {
          if (posts.length === 0) throw err;
          break;
        }
      }
      if (
        round === 0 &&
        !before &&
        !afterAnchor &&
        useRange &&
        timeRange === "day" &&
        pages.every((p) => p.length === 0)
      ) {
        try {
          const latestPages = await Promise.all(
            subs.map(async (subreddit) => {
              const json = await this.get("/api/posts/search", {
                subreddit,
                ...extra,
                limit: "1",
                sort: "desc",
              });
              return (Array.isArray(json?.data) ? json.data : []) as RedditPost[];
            })
          );
          const latestTs = latestPages
            .flat()
            .reduce(
              (max, p) => (typeof p?.created_utc === "number" && p.created_utc > max ? p.created_utc : max),
              0
            );
          if (latestTs > 0) {
            afterAnchor = String(Math.max(1, Math.floor(latestTs) - 86_400));
            effectiveAfter = afterAnchor;
            pages = await Promise.all(
              subs.map(async (subreddit) => {
                const json = await this.get("/api/posts/search", {
                  subreddit,
                  ...extra,
                  limit: String(effectiveLimit),
                  sort: "desc",
                  after: effectiveAfter!,
                });
                return (Array.isArray(json?.data) ? json.data : []) as RedditPost[];
              })
            );
          }
        } catch {
          /* leave empty if probe fails */
        }
      }
      const fullPageCutoffs = pages.filter((p) => p.length >= effectiveLimit).map(minCreated);
      const floor = fullPageCutoffs.length ? Math.max(...fullPageCutoffs) : -Infinity;
      for (const p of pages.flat()) {
        if (p?.id && !seen.has(p.id) && p.created_utc >= floor && !isRemovedPost(p)) {
          seen.add(p.id);
          posts.push(p);
        }
      }
      if (fullPageCutoffs.length && Number.isFinite(floor)) {
        const prevB = intEpoch(before);
        const nextFloor = prevB !== null && floor >= prevB ? prevB - 1 : floor;
        before =
          nextFloor <= 0 || (effectiveAfter && nextFloor <= Number(effectiveAfter))
            ? ""
            : String(nextFloor);
      } else {
        before = "";
      }
      if (!before || posts.length >= minPosts) break;
    }
    let result = posts;
    if (sort === "new") {
      if (subs.length > 1) result.sort((a, b) => (b.created_utc ?? 0) - (a.created_utc ?? 0));
    } else {
      result = rankPosts(posts, sort, query);
    }
    return {
      posts: result,
      afterToken: formatCursor(before, afterAnchor ?? (rangeSeconds !== null ? effectiveAfter : undefined)),
    };
  }

  async fetchPosts(subreddit: string, after = "", options: FetchOptions = {}): Promise<FeedPage> {
    const subs = parseSubs(subreddit);
    if (subs.length === 0) return { posts: [], afterToken: "" };
    const sort = options.sort ?? "new";
    const timeRange = options.timeRange ?? "all";
    if (
      sort === "top" &&
      subs.length === 1 &&
      (timeRange === "month" || timeRange === "year" || timeRange === "all")
    ) {
      return this.slicedTop(subs[0], timeRange, after);
    }
    return this.paged(subs, {}, after, sort, timeRange);
  }

  async searchPosts(
    query: string,
    subreddit: string,
    after = "",
    options: FetchOptions = {}
  ): Promise<FeedPage> {
    const q = query.trim();
    const subs = parseSubs(subreddit);
    if (!q || subs.length === 0) return { posts: [], afterToken: "" };
    const sort = options.sort ?? "relevance";
    const timeRange = options.timeRange ?? "all";
    return this.paged(subs, { title: q }, after, sort, timeRange, q);
  }

  async searchGlobalPosts(
    query: string,
    after = "",
    options: FetchOptions = {}
  ): Promise<FeedPage> {
    const q = query.trim();
    if (!q) return { posts: [], afterToken: "" };
    const sort = options.sort ?? "relevance";
    const timeRange = options.timeRange ?? "all";

    if (after.startsWith("as:")) {
      return this.searchGlobalArcticShift(q, after.slice(3), sort, timeRange);
    }

    if (after.startsWith("pp:")) {
      try {
        return await this.searchPullPush(q, after.slice(3), sort, timeRange);
      } catch {
        return this.searchGlobalArcticShift(q, "", sort, timeRange);
      }
    }

    try {
      const pp = await this.searchPullPush(q, "", sort, timeRange);
      if (pp.posts.length > 0) return pp;
    } catch {
      /* PullPush unavailable/throttled — fall back to Arctic Shift multi-sub fan-out */
    }

    return this.searchGlobalArcticShift(q, "", sort, timeRange);
  }

  async fetchComments(permalink: string): Promise<CommentNode[]> {
    const match = permalink.match(/\/comments\/([a-z0-9]+)/i);
    if (!match) return [];
    const data = await this.get("/api/comments/tree", { link_id: match[1], limit: "150" });
    return walkComments(Array.isArray(data?.data) ? data.data : [], 0);
  }

  async searchSubreddits(query: string): Promise<SubInfo[]> {
    const q = query.trim();
    if (!q) return [];
    const data = await this.get("/api/subreddits/search", { subreddit_prefix: q, limit: "8" });
    return (Array.isArray(data?.data) ? data.data : []).map(toSubInfo);
  }

  async aboutSubreddit(name: string): Promise<SubInfo | null> {
    try {
      const data = await this.get("/api/subreddits/search", { subreddit: name.trim(), limit: "1" });
      const sub = data?.data?.[0];
      return sub?.display_name ? toSubInfo(sub) : null;
    } catch {
      return null;
    }
  }
}

export const api = new RedditAPI();
