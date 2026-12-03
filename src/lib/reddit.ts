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

const TOP_WINDOW_SECONDS: Record<string, number> = {
  hour: 3600,
  day: 86400,
  week: 86400 * 7,
  month: 86400 * 30,
  year: 86400 * 365,
};

export class RedditAPI {
  readonly limit: number;

  constructor(limit = 60) {
    this.limit = limit;
  }

  /** Parses sort strings like "top?t=week" into base sort + time param. */
  private sortParts(sort: string): { base: string; t: string | null } {
    const match = sort.match(/^(top|controversial)\?t=(.+)$/);
    if (match) return { base: match[1], t: match[2] };
    return { base: sort, t: null };
  }

  private async get(endpoint: string, params: Record<string, string>, retries = 1): Promise<any> {
    const qs = new URLSearchParams(params).toString();
    const url = `${ARCTIC_SHIFT_BASE}${endpoint}?${qs}`;
    const res = await fetch(url, { credentials: "omit" });
    if ((res.status === 422 || res.status === 429) && retries > 0) {
      await new Promise((r) => setTimeout(r, res.status === 429 ? 1200 : 600));
      return this.get(endpoint, params, retries - 1);
    }
    if (res.status === 429) {
      throw new RateLimitError();
    }
    if (!res.ok) {
      throw new Error(`Arctic Shift HTTP ${res.status}`);
    }
    return await res.json();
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

    const pages = await Promise.all(
      subs.map(async (sub) => {
        const params: Record<string, string> = {
          subreddit: sub,
          limit: String(perSubLimit),
          sort: "desc",
        };
        if (after) params.before = after;
        if (afterFilter) params.after = afterFilter;
        const json = await this.get("/api/posts/search", params);
        return (json?.data ?? []) as RedditPost[];
      })
    );

    const posts = pages.flat();
    if (base === "top") {
      posts.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    } else if (subs.length > 1) {
      posts.sort((a, b) => (b.created_utc ?? 0) - (a.created_utc ?? 0));
    }

    const oldest = posts.reduce(
      (min, p) => (typeof p.created_utc === "number" && p.created_utc < min ? p.created_utc : min),
      Infinity
    );
    const afterToken = Number.isFinite(oldest) && posts.length > 0 ? String(oldest) : "";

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

  /** Full-text post search — restricted to a subreddit, or across a matched/popular sub for "All". */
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

    let subs: string[];
    if (opts.subreddit) {
      subs = opts.subreddit
        .split("+")
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      // Arctic Shift requires a subreddit filter; pick 1 matched or popular subreddit to stay under rate limits.
      const firstWord = q.split(/\s+/)[0].replace(/[^a-zA-Z0-9_]/g, "");
      const matched = firstWord ? await this.searchSubreddits(firstWord).catch(() => []) : [];
      subs = [matched[0]?.name || "AskReddit"];
    }

    const totalLimit = opts.limit ?? this.limit;
    const perSubLimit = subs.length > 1 ? Math.max(8, Math.ceil(totalLimit / subs.length)) : totalLimit;
    const afterFilter =
      opts.sort === "top" && opts.time && TOP_WINDOW_SECONDS[opts.time]
        ? String(Math.floor(Date.now() / 1000) - TOP_WINDOW_SECONDS[opts.time])
        : undefined;

    if (afterFilter && opts.after && Number(opts.after) <= Number(afterFilter)) {
      return { posts: [], afterToken: "" };
    }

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

    if (posts.length === 0 && lastErr) {
      if (opts.after && !(lastErr instanceof RateLimitError)) {
        return { posts: [], afterToken: "" };
      }
      throw lastErr;
    }

    if (opts.sort === "top") {
      posts.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    } else {
      posts.sort((a, b) => (b.created_utc ?? 0) - (a.created_utc ?? 0));
    }

    const oldest = posts.reduce(
      (min, p) => (typeof p.created_utc === "number" && p.created_utc < min ? p.created_utc : min),
      Infinity
    );
    return {
      posts: posts.slice(0, totalLimit),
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
