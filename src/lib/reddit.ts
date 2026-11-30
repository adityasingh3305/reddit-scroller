/* ------------------------------------------------------------------ */
/*  Reddit public-JSON data layer                                      */
/*  direct fetch (CORS) → mirror fetch → JSONP fallback                */
/* ------------------------------------------------------------------ */

export type SortKey = "hot" | "new" | "top" | "rising";
export type TopTime = "hour" | "day" | "week" | "month" | "year" | "all";
export type SearchSort = "relevance" | "hot" | "new" | "top" | "comments";

import {
  sampleComments,
  sampleFeedPage,
  sampleSearchPage,
  sampleSubAbout,
  sampleSubSearch,
} from "./sampleFeed";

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
    super("Reddit is rate-limiting requests");
    this.name = "RateLimitError";
  }
}

const MIRRORS = ["https://www.reddit.com", "https://old.reddit.com"];

let jsonpSeq = 0;

/* ------------------------------------------------------------------ */
/*  Offline fallback                                                   */
/*  When Reddit's anonymous JSON is unreachable (no CORS headers in    */
/*  the browser, or a sandbox/network that blocks the host outright)   */
/*  the layer flips to a locally-generated sample feed instead of      */
/*  dead-ending on a retry screen. Retrying can't fix a hard block,    */
/*  so the UI stays usable and explains what happened.                 */
/* ------------------------------------------------------------------ */

let sampleMode = false;

/** True once Reddit has proven unreachable and the demo feed took over. */
export const isSampleMode = (): boolean => sampleMode;

/** Drop back to live Reddit on the next request. */
export const disableSampleMode = (): void => {
  sampleMode = false;
  jsonpDisabled = false;
};

/** JSONP on a blocked origin hangs until timeout — only eat the wait once. */
let jsonpDisabled = false;

/**
 * How long JSONP gets before we stop trusting it. Reddit's public JSON no
 * longer wraps the payload in the requested callback, so this path usually
 * fails (Uncaught SyntaxError from the script) or simply hangs. Either way
 * the demo feed should appear quickly rather than after a long stall.
 */
const JSONP_TIMEOUT_MS = 4000;

/** Classic JSONP via script injection — used when fetch is blocked by CORS. */
function jsonpRequest(url: string, timeoutMs = JSONP_TIMEOUT_MS): Promise<any> {
  if (jsonpDisabled || typeof document === "undefined") {
    return Promise.reject(new Error("Network error"));
  }
  return new Promise((resolve, reject) => {
    const cbName = `__scrollerJsonp${Date.now()}x${jsonpSeq++}`;
    const script = document.createElement("script");
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        jsonpDisabled = true; // hung: don't pay this wait again
        cleanup();
        reject(new Error("Request timed out"));
      }
    }, timeoutMs);
    const cleanup = () => {
      delete (window as any)[cbName];
      script.remove();
      window.clearTimeout(timer);
    };
    (window as any)[cbName] = (data: unknown) => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(data);
      }
    };
    /* The payload arrives as bare JSON, so this fires after the callback was
       never called — treat it as a dead end instead of a pending request. */
    script.onload = () => {
      if (!settled) {
        settled = true;
        jsonpDisabled = true;
        cleanup();
        reject(new Error("JSONP payload was not wrapped"));
      }
    };
    script.src = `${url}${url.includes("?") ? "&" : "?"}jsonp=${cbName}`;
    script.onerror = () => {
      if (!settled) {
        settled = true;
        cleanup();
        /* the origin clearly blocks script loads — stop paying the timeout */
        jsonpDisabled = true;
        reject(new Error("Network error"));
      }
    };
    document.head.appendChild(script);
  });
}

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

  private async get(endpoint: string, params: Record<string, string>): Promise<any> {
    const qs = new URLSearchParams({ raw_json: "1", ...params }).toString();
    let sawRateLimit = false;
    let sawResponse = false;

    if (sampleMode) throw new Error("sample mode");

    for (const base of MIRRORS) {
      const url = `${base}${endpoint}?${qs}`;
      try {
        const res = await fetch(url, { credentials: "omit" });
        if (res.status === 429) {
          sawRateLimit = true;
          sawResponse = true;
          continue;
        }
        if (!res.ok) {
          sawResponse = true;
          continue;
        }
        return await res.json();
      } catch {
        /* CORS / network — try the next mirror */
      }
    }

    // last resort: JSONP against the primary origin
    try {
      return await jsonpRequest(`${MIRRORS[0]}${endpoint}?${qs}`);
    } catch (err) {
      if (sawRateLimit) throw new RateLimitError();
      /* A hard block (CORS + blocked script loads) never clears on retry,
         so switch to the demo feed rather than dead-ending the UI. A run of
         opaque non-OK responses is more likely a temporary throttle, so it
         still surfaces as a retryable rate limit. */
      if (!sawResponse) sampleMode = true;
      throw err;
    }
  }

  /** Fetch one page of posts from a subreddit (or multi like "aww+pics"). */
  async fetchPosts(subreddit: string, sort: string, after = ""): Promise<FeedPage> {
    const { base, t } = this.sortParts(sort);
    const params: Record<string, string> = {
      limit: String(this.limit),
      include_over_18: "1",
    };
    if (after) params.after = after;
    if (t) params.t = t;

    try {
      const data = await this.get(`/r/${subreddit.trim()}/${base}.json`, params);
      const children: any[] = data?.data?.children ?? [];
      return {
        posts: children.filter((c) => c?.kind === "t3").map((c) => c.data),
        afterToken: data?.data?.after ?? "",
      };
    } catch (err) {
      if (!sampleMode) throw err;
      return sampleFeedPage(after);
    }
  }

  /** Fetch the comment tree for a post permalink. */
  async fetchComments(permalink: string, sort = "confidence"): Promise<CommentNode[]> {
    try {
      const data = await this.get(`${permalink}.json`, { limit: "150", sort, depth: "6" });
      const children: any[] = Array.isArray(data) ? data?.[1]?.data?.children ?? [] : [];
      return walkComments(children, 0);
    } catch (err) {
      if (!sampleMode) throw err;
      return sampleComments(permalink);
    }
  }

  /** Full-text post search — all of reddit, or restricted to one subreddit. */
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
    const params: Record<string, string> = {
      q: query,
      type: "link",
      sort: opts.sort ?? "relevance",
      limit: String(opts.limit ?? this.limit),
      include_over_18: "1",
    };
    if (opts.subreddit) {
      params.restrict_sr = "on";
      params.sr_name = opts.subreddit;
    }
    if (opts.sort === "top" && opts.time) params.t = opts.time;
    if (opts.after) params.after = opts.after;

    try {
      const data = await this.get("/search.json", params);
      const children: any[] = data?.data?.children ?? [];
      return {
        posts: children.filter((c) => c?.kind === "t3").map((c) => c.data),
        afterToken: data?.data?.after ?? "",
      };
    } catch (err) {
      if (!sampleMode) throw err;
      return sampleSearchPage(query, opts.after);
    }
  }

  /** Subreddit autocomplete. */
  async searchSubreddits(query: string): Promise<SubInfo[]> {
    try {
      const data = await this.get("/subreddits/search.json", {
        q: query,
        limit: "8",
        include_over_18: "1",
      });
      return (data?.data?.children ?? []).map((c: any) => toSubInfo(c.data));
    } catch (err) {
      if (!sampleMode) throw err;
      return sampleSubSearch(query);
    }
  }

  /** Subreddit metadata (icon, subscribers…). */
  async aboutSubreddit(name: string): Promise<SubInfo | null> {
    try {
      const data = await this.get(`/r/${name.trim()}/about.json`, {});
      if (!data?.data?.display_name) return null;
      return toSubInfo(data.data);
    } catch {
      return sampleMode ? sampleSubAbout(name) : null;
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
