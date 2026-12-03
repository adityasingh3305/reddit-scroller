/* ------------------------------------------------------------------ */
/*  Reddit data layer via Arctic Shift community archive               */
/*  https://arctic-shift.photon-reddit.com                            */
/* ------------------------------------------------------------------ */

export type SortKey = "hot" | "new" | "top" | "rising";
export type TopTime = "hour" | "day" | "week" | "month" | "year" | "all";
export type SearchSort = "relevance" | "hot" | "new" | "top" | "comments";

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

export class RateLimitError extends Error {
  constructor() {
    super("Arctic Shift is rate-limiting requests");
    this.name = "RateLimitError";
  }
}

const ARCTIC_SHIFT_BASE = "https://arctic-shift.photon-reddit.com";
const PULLPUSH_BASE = "https://api.pullpush.io";

const TOP_WINDOW_SECONDS: Record<string, number> = {
  hour: 3600,
  day: 86400,
  week: 86400 * 7,
  month: 86400 * 30,
  year: 86400 * 365,
};

export class RedditAPI {
  readonly limit: number;
  private cache = new Map<string, { ts: number; data: any }>();
  private nextFetchAt = 0;

  constructor(limit = 60) {
    this.limit = limit;
  }

  /** Parses sort strings like "top?t=week" into base sort + time param. */
  private sortParts(sort: string): { base: string; t: string | null } {
    const match = sort.match(/^(top|controversial)\?t=(.+)$/);
    if (match) return { base: match[1], t: match[2] };
    return { base: sort, t: null };
  }

  private async fetchJson(url: string, retries = 2): Promise<any> {
    const cached = this.cache.get(url);
    if (cached && Date.now() - cached.ts < 60_000) {
      return cached.data;
    }

    // Space out uncached requests slightly to avoid Arctic Shift's 422 concurrency timeouts.
    const now = Date.now();
    const waitMs = Math.max(0, this.nextFetchAt - now);
    this.nextFetchAt = Math.max(now, this.nextFetchAt) + 150;
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }

    const res = await fetch(url, { credentials: "omit" });
    if ((res.status === 422 || res.status === 429) && retries > 0) {
      const attempt = 3 - retries;
      const delay = res.status === 429 ? 1200 * attempt : 800 * attempt;
      await new Promise((r) => setTimeout(r, delay));
      return this.fetchJson(url, retries - 1);
    }
    if (res.status === 429) {
      throw new RateLimitError();
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = await res.json();
    this.cache.set(url, { ts: Date.now(), data: json });
    return json;
  }

  private async get(endpoint: string, params: Record<string, string>, retries = 2): Promise<any> {
    const qs = new URLSearchParams(params).toString();
    return this.fetchJson(`${ARCTIC_SHIFT_BASE}${endpoint}?${qs}`, retries);
  }

  private async fetchPullPushSub(
    subreddit: string,
    sortType: "created_utc" | "score",
    limit: number,
    after?: string,
    afterFilter?: string
  ): Promise<FeedPage> {
    const size = Math.min(100, limit);
    const params: Record<string, string> = {
      subreddit,
      size: String(size),
      sort: "desc",
      sort_type: sortType,
    };
    if (afterFilter) params.after = afterFilter;
    if (after && sortType === "created_utc") params.before = after;
    const qs = new URLSearchParams(params).toString();
    const json = await this.fetchJson(`${PULLPUSH_BASE}/reddit/search/submission/?${qs}`);
    const raw: RedditPost[] = Array.isArray(json?.data) ? json.data : [];
    const oldest = minCreatedUtc(raw);
    const canPage = sortType === "created_utc" && raw.length >= size && Number.isFinite(oldest);
    return {
      posts: raw.filter((p) => !isRemovedPost(p)),
      afterToken: canPage ? String(Math.floor(oldest) - 1) : "",
    };
  }

  /** Fetch one page of posts from a subreddit (or multi like "aww+pics"). */
  async fetchPosts(subreddit: string, sort: string, after = ""): Promise<FeedPage> {
    const { base, t } = this.sortParts(sort);
    const subs = subreddit
      .split("+")
      .map((s) => s.trim())
      .filter(Boolean);
    if (subs.length === 0) return { posts: [], afterToken: "" };

    const perSubLimit = subs.length > 1 ? Math.max(10, Math.ceil(this.limit / subs.length)) : this.limit;
    const windowSec = t ? TOP_WINDOW_SECONDS[t] : undefined;
    const afterFilter = windowSec
      ? String(Math.floor(Date.now() / 1000) - windowSec)
      : undefined;

    // For top month/year/all on a single sub, PullPush supports true score sorting.
    if (base === "top" && subs.length === 1 && !after && (t === "month" || t === "year" || t === "all")) {
      try {
        const ppTop = await this.fetchPullPushSub(subs[0], "score", this.limit, undefined, afterFilter);
        if (ppTop.posts.length > 0) return ppTop;
      } catch {
        /* fall through to Arctic Shift */
      }
    }

    let posts: RedditPost[] = [];
    let afterToken = "";
    let cursor = after;

    try {
      const maxRounds = subs.length === 1 ? 3 : 1;
      for (let round = 0; round < maxRounds; round++) {
        const pages = await Promise.all(
          subs.map(async (sub) => {
            const params: Record<string, string> = {
              subreddit: sub,
              limit: String(perSubLimit),
              sort: "desc",
            };
            if (cursor) params.before = cursor;
            if (afterFilter) params.after = afterFilter;
            const json = await this.get("/api/posts/search", params);
            return (json?.data ?? []) as RedditPost[];
          })
        );

        const rawPosts = pages.flat();
        const oldest = minCreatedUtc(rawPosts);
        afterToken = Number.isFinite(oldest) && rawPosts.length > 0 ? String(oldest) : "";
        posts.push(...rawPosts.filter((p) => !isRemovedPost(p)));

        // Keep paging if most of the batch was removed/filtered and more pages exist.
        if (
          posts.length >= 15 ||
          !afterToken ||
          rawPosts.length < perSubLimit ||
          (afterFilter && Number(afterToken) <= Number(afterFilter))
        ) {
          break;
        }
        cursor = afterToken;
      }
    } catch (err) {
      if (posts.length === 0 && subs.length === 1 && !afterFilter) {
        try {
          return await this.fetchPullPushSub(subs[0], "created_utc", this.limit, after);
        } catch {
          throw err;
        }
      }
      if (posts.length === 0) throw err;
    }

    if (base === "top") {
      posts.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    } else if (subs.length > 1) {
      posts.sort((a, b) => (b.created_utc ?? 0) - (a.created_utc ?? 0));
    }

    if (afterFilter && afterToken && Number(afterToken) <= Number(afterFilter)) {
      afterToken = "";
    }

    return { posts, afterToken };
  }

  /** Fetch the comment tree for a post permalink. */
  async fetchComments(permalink: string, _sort = "confidence"): Promise<CommentNode[]> {
    const match = permalink.match(/\/comments\/([a-z0-9]+)/i);
    if (!match) return [];
    const data = await this.get("/api/comments/tree", {
      link_id: match[1],
      limit: "150",
    });
    const children: any[] = Array.isArray(data?.data) ? data.data : [];
    return walkComments(children, 0);
  }

  private async searchPullPush(
    q: string,
    opts: { subreddit?: string; sort?: SearchSort; after?: string },
    totalLimit: number,
    afterFilter?: string
  ): Promise<FeedPage> {
    const size = Math.min(100, totalLimit);
    const sortType =
      opts.sort === "top" ? "score" : opts.sort === "comments" ? "num_comments" : "created_utc";
    const params: Record<string, string> = {
      q,
      size: String(size),
      sort: "desc",
      sort_type: sortType,
    };
    if (opts.subreddit) params.subreddit = opts.subreddit.split("+")[0].trim();
    if (afterFilter) params.after = afterFilter;
    if (opts.after && sortType === "created_utc") params.before = opts.after;

    const qs = new URLSearchParams(params).toString();
    const json = await this.fetchJson(`${PULLPUSH_BASE}/reddit/search/submission/?${qs}`);
    const rawPosts: RedditPost[] = Array.isArray(json?.data) ? json.data : [];

    const oldest = rawPosts.reduce(
      (min, p) => (typeof p.created_utc === "number" && p.created_utc < min ? p.created_utc : min),
      Infinity
    );
    const canPage = sortType === "created_utc" && rawPosts.length >= size && Number.isFinite(oldest);
    const posts = rawPosts.filter((p) => !isRemovedPost(p));
    return {
      posts: posts.slice(0, totalLimit),
      afterToken: canPage ? String(Math.floor(oldest) - 1) : "",
    };
  }

  /** Full-text post search — global via PullPush, or subreddit-scoped via Arctic Shift + PullPush fallback. */
  async searchPosts(
    query: string,
    opts: {
      subreddit?: string;
      sort?: SearchSort;
      time?: TopTime;
      after?: string;
      limit?: number;
    } = {}
  ): Promise<FeedPage> {
    const q = query.trim();
    if (!q) return { posts: [], afterToken: "" };

    const totalLimit = opts.limit ?? this.limit;
    const afterFilter =
      opts.sort === "top" && opts.time && opts.time !== "all" && TOP_WINDOW_SECONDS[opts.time]
        ? String(Math.floor(Date.now() / 1000) - TOP_WINDOW_SECONDS[opts.time])
        : undefined;

    if (afterFilter && opts.after && Number(opts.after) <= Number(afterFilter)) {
      return { posts: [], afterToken: "" };
    }

    // For global ("All Reddit") search, PullPush supports unscoped full-text search across all subreddits.
    if (!opts.subreddit) {
      try {
        const pp = await this.searchPullPush(q, opts, totalLimit, afterFilter);
        if (pp.posts.length > 0 || opts.after) {
          return pp;
        }
      } catch (err) {
        if (err instanceof RateLimitError) throw err;
        // Fall through to Arctic Shift subreddit-matched search below.
      }
    }

    let subs: string[];
    if (opts.subreddit) {
      subs = opts.subreddit
        .split("+")
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      const firstWord = q.split(/\s+/)[0].replace(/[^a-zA-Z0-9_]/g, "");
      const matched = firstWord ? await this.searchSubreddits(firstWord).catch(() => []) : [];
      subs = [matched[0]?.name || "AskReddit"];
    }

    const perSubLimit = subs.length > 1 ? Math.max(8, Math.ceil(totalLimit / subs.length)) : totalLimit;
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    const posts: RedditPost[] = [];
    let lastErr: unknown = null;

    for (const sub of subs) {
      try {
        const params: Record<string, string> = {
          subreddit: sub,
          query: q,
          limit: String(perSubLimit),
          sort: "desc",
        };
        if (afterFilter) params.after = afterFilter;
        if (opts.after) params.before = opts.after;
        const data = await this.get("/api/posts/search", params);
        if (Array.isArray(data?.data)) {
          posts.push(...(data.data as RedditPost[]));
        }
      } catch (err) {
        // If Arctic Shift times out (422) on full-text search, fall back to recent posts + client-side filter.
        if (err instanceof Error && err.message.includes("422")) {
          try {
            const fallbackParams: Record<string, string> = {
              subreddit: sub,
              limit: "60",
              sort: "desc",
            };
            if (afterFilter) fallbackParams.after = afterFilter;
            if (opts.after) fallbackParams.before = opts.after;
            const fb = await this.get("/api/posts/search", fallbackParams, 1);
            const raw: RedditPost[] = Array.isArray(fb?.data) ? fb.data : [];
            const filtered = raw.filter((p) => {
              const hay = `${p.title ?? ""} ${p.selftext ?? ""}`.toLowerCase();
              return tokens.every((t) => hay.includes(t));
            });
            posts.push(...filtered);
            continue;
          } catch (fbErr) {
            lastErr = fbErr;
            continue;
          }
        }
        lastErr = err;
      }
    }

    if (posts.length === 0 && opts.subreddit && !opts.after) {
      try {
        return await this.searchPullPush(q, opts, totalLimit, afterFilter);
      } catch {
        // Keep Arctic Shift result/error if PullPush also fails.
      }
    }

    if (posts.length === 0 && lastErr) {
      if (opts.after && !(lastErr instanceof RateLimitError)) {
        return { posts: [], afterToken: "" };
      }
      throw lastErr;
    }

    const oldest = posts.reduce(
      (min, p) => (typeof p.created_utc === "number" && p.created_utc < min ? p.created_utc : min),
      Infinity
    );
    const visible = posts.filter((p) => !isRemovedPost(p));

    if (opts.sort === "top") {
      visible.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    } else {
      visible.sort((a, b) => (b.created_utc ?? 0) - (a.created_utc ?? 0));
    }

    return {
      posts: visible.slice(0, totalLimit),
      afterToken: Number.isFinite(oldest) && posts.length > 0 ? String(oldest) : "",
    };
  }

  /** Subreddit autocomplete. */
  async searchSubreddits(query: string): Promise<SubInfo[]> {
    const q = query.trim();
    if (!q) return [];
    const data = await this.get("/api/subreddits/search", {
      subreddit_prefix: q,
      limit: "8",
    });
    return (Array.isArray(data?.data) ? data.data : []).map((d: any) => toSubInfo(d));
  }

  /** Subreddit metadata (icon, subscribers…). */
  async aboutSubreddit(name: string): Promise<SubInfo | null> {
    try {
      const data = await this.get("/api/subreddits/search", {
        subreddit: name.trim(),
        limit: "1",
      });
      const sub = data?.data?.[0];
      if (!sub?.display_name) return null;
      return toSubInfo(sub);
    } catch {
      return null;
    }
  }
}

function minCreatedUtc(posts: RedditPost[]): number {
  return posts.reduce(
    (min, p) => (typeof p.created_utc === "number" && p.created_utc < min ? p.created_utc : min),
    Infinity
  );
}

function isRemovedPost(p: RedditPost): boolean {
  if (!p) return true;
  if (p.removed_by_category || p.removed_by || p.banned_by) return true;
  if (p.selftext === "[removed]" || p.selftext === "[deleted]") return true;
  const title = typeof p.title === "string" ? p.title.trim().toLowerCase() : "";
  if (title === "[ removed by reddit ]" || title === "[deleted by user]") return true;
  if (p.author === "[deleted]" && !p.url) return true;
  return false;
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

export const api = new RedditAPI(60);
