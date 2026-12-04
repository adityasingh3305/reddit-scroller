import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  RateLimitError,
  type FeedSort,
  type RedditPost,
  type SearchScope,
  type TimeRange,
} from "./lib/reddit";
import { normalizeMedia, POPULAR_SUBS, type MediaInfo } from "./lib/media";
import { TopBar } from "./components/TopBar";
import { SearchStrip } from "./components/SearchStrip";
import { describeFeed, TIME_RANGE_LABELS } from "./components/SortMenus";
import { HomeGrid } from "./components/Grid";
import { ReelView } from "./components/ReelView";
import { FilterModal, type FeedFilters } from "./components/FilterModal";
import { ToastStack, useToasts } from "./components/Toasts";
import * as nav from "./lib/nav";
import { useNav, type Route } from "./lib/nav";

const LS_KEY = "scroller:settings:v2";
const VALID_SORTS: FeedSort[] = ["hot", "new", "top", "relevance"];
const VALID_RANGES: TimeRange[] = ["day", "week", "month", "year", "all"];

interface Settings {
  subreddit: string;
  filters: FeedFilters;
  sort: FeedSort;
  timeRange: TimeRange;
}

const DEFAULTS: Settings = {
  subreddit: "aww",
  filters: { blacklist: [], mediaOnly: true },
  sort: "hot",
  timeRange: "week",
};

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(LS_KEY) ?? "null");
    if (!s) return DEFAULTS;
    return {
      subreddit: typeof s.subreddit === "string" && s.subreddit ? s.subreddit : DEFAULTS.subreddit,
      filters: {
        blacklist: Array.isArray(s.filters?.blacklist) ? s.filters.blacklist : [],
        mediaOnly: s.filters?.mediaOnly ?? true,
      },
      sort: VALID_SORTS.includes(s.sort) ? s.sort : DEFAULTS.sort,
      timeRange: VALID_RANGES.includes(s.timeRange) ? s.timeRange : DEFAULTS.timeRange,
    };
  } catch {
    return DEFAULTS;
  }
}

/* make the landing URL explicit before first render (see nav.canonicalizeInitial) */
nav.canonicalizeInitial((route) => {
  const saved = loadSettings();
  return {
    ...route,
    r: route.r ?? saved.subreddit,
    sort: route.sort ?? (route.q ? "relevance" : saved.sort),
    t: route.t ?? (route.q ? "all" : saved.timeRange),
  };
});

interface FeedState {
  posts: RedditPost[];
  after: string;
  loading: boolean;
  error: "rate" | "network" | null;
  exhausted: boolean;
  /** which list (subreddit|query|scope|sort|range) these posts belong to */
  key: string;
}

const EMPTY_FEED: FeedState = { posts: [], after: "", loading: false, error: null, exhausted: false, key: "" };

export default function App() {
  const [initial] = useState(loadSettings);
  const snapshot = useNav();
  const route = snapshot.route;

  /* The URL is the source of truth for what the user is looking at. */
  const query = route.q ?? "";
  const searchScope: SearchScope = route.scope ?? "sub";
  const subreddit = route.r ?? initial.subreddit;
  const sort: FeedSort = route.sort ?? (query ? "relevance" : initial.sort);
  const timeRange: TimeRange = route.t ?? (query ? "all" : initial.timeRange);
  const filtersOpen = route.modal === "filters";

  const [filters, setFilters] = useState<FeedFilters>(initial.filters);
  const [feed, setFeed] = useState<FeedState>({ ...EMPTY_FEED, loading: true });
  const [reelStart, setReelStart] = useState<number | null>(null);
  const [deadIds, setDeadIds] = useState<Set<string>>(() => new Set());
  const { toasts, push } = useToasts();

  /* last sort/range used while NOT searching — restored when a search is cleared */
  const prevBrowseRef = useRef<{ sort: FeedSort; timeRange: TimeRange }>({
    sort: initial.sort,
    timeRange: initial.timeRange,
  });
  if (!query) prevBrowseRef.current = { sort, timeRange };

  const markMediaDead = useCallback((id: string) => {
    setDeadIds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);

  const effectiveTimeRange: TimeRange =
    sort === "top" || sort === "relevance" ? timeRange : "all";
  const listKey = [subreddit, query, searchScope, sort, effectiveTimeRange].join("|");

  const feedRef = useRef(feed);
  feedRef.current = feed;
  const busyRef = useRef(false);
  const reqIdRef = useRef(0);

  const load = useCallback(
    async (reset: boolean) => {
      if (!reset && (busyRef.current || feedRef.current.exhausted)) return;
      const reqId = ++reqIdRef.current;
      busyRef.current = true;
      const after = reset ? "" : feedRef.current.after;
      setFeed((f) => (reset ? { ...EMPTY_FEED, loading: true, key: listKey } : { ...f, loading: true, error: null }));
      try {
        const opts = { sort, timeRange: effectiveTimeRange };
        const page = query
          ? searchScope === "global"
            ? await api.searchGlobalPosts(query, after, opts)
            : await api.searchPosts(query, subreddit, after, opts)
          : await api.fetchPosts(subreddit, after, opts);
        if (reqId !== reqIdRef.current) return;
        setFeed((f) => {
          const seen = new Set(f.posts.map((p) => p.id));
          const fresh = page.posts.filter((p) => !seen.has(p.id) && !p.stickied);
          return {
            posts: [...f.posts, ...fresh],
            after: page.afterToken,
            loading: false,
            error: null,
            exhausted: !page.afterToken,
            key: f.key,
          };
        });
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setFeed((f) => ({ ...f, loading: false, error: err instanceof RateLimitError ? "rate" : "network" }));
      } finally {
        if (reqId === reqIdRef.current) busyRef.current = false;
      }
    },
    [subreddit, query, searchScope, sort, effectiveTimeRange, listKey]
  );

  useEffect(() => {
    load(true);
  }, [load]);

  useEffect(() => {
    try {
      const savedSort = query ? prevBrowseRef.current.sort : sort;
      const savedRange = query ? prevBrowseRef.current.timeRange : timeRange;
      localStorage.setItem(
        LS_KEY,
        JSON.stringify({ subreddit, filters, sort: savedSort, timeRange: savedRange })
      );
    } catch {
      /* private mode */
    }
  }, [subreddit, filters, sort, timeRange, query]);

  /* ---- navigation contract: see README-NAV.md ----
     push    = a new destination (Back returns here)
     replace = a refinement of the current view (Back skips it) */
  const listRoute = useCallback(
    (over: Partial<Route> = {}): Route => ({
      r: subreddit,
      sort: query ? prevBrowseRef.current.sort : sort,
      t: query ? prevBrowseRef.current.timeRange : timeRange,
      ...over,
    }),
    [subreddit, query, sort, timeRange]
  );

  const handleSearch = useCallback(
    (nextQuery: string, scope: SearchScope) => {
      const trimmed = nextQuery.trim();
      if (!trimmed) {
        if (query) nav.push(listRoute());
        return;
      }
      nav.push({
        r: subreddit,
        q: trimmed,
        scope,
        sort: query ? sort : "relevance",
        t: query ? timeRange : "all",
      });
    },
    [query, sort, timeRange, subreddit, listRoute]
  );

  const toggleSearchScope = useCallback(() => {
    nav.replace({ ...route, scope: searchScope === "global" ? "sub" : "global" });
  }, [route, searchScope]);

  const clearSearch = useCallback(() => {
    nav.push(listRoute());
  }, [listRoute]);

  const changeSubreddit = useCallback(
    (sub: string) => {
      nav.push(listRoute({ r: sub, q: undefined, scope: undefined }));
    },
    [listRoute]
  );

  const setSort = useCallback((next: FeedSort) => nav.replace({ ...nav.current(), sort: next }), []);
  const setTimeRange = useCallback((next: TimeRange) => nav.replace({ ...nav.current(), t: next }), []);

  const openFilters = useCallback(() => nav.push({ ...nav.current(), modal: "filters" }), []);
  const closeFilters = useCallback(() => nav.closeTo({ ...nav.current(), modal: undefined }), []);

  const closeReel = useCallback(
    () => nav.closeTo({ ...nav.current(), post: undefined, comments: undefined }),
    []
  );

  const mediaMap = useMemo(() => {
    const map = new Map<string, MediaInfo | null>();
    for (const p of feed.posts) map.set(p.id, normalizeMedia(p));
    return map;
  }, [feed.posts]);

  const displayPosts = useMemo(
    () =>
      feed.posts.filter((p) => {
        if (deadIds.has(p.id)) return false;
        if (filters.blacklist.includes(String(p.subreddit).toLowerCase())) return false;
        if (filters.mediaOnly) {
          const m = mediaMap.get(p.id);
          if (!m || m.kind === "external") return false;
        }
        return true;
      }),
    [feed.posts, deadIds, filters, mediaMap]
  );

  const sentinelRef = useRef<HTMLDivElement>(null);
  const maybeLoadMore = useCallback(() => {
    const f = feedRef.current;
    if (f.loading || f.error || f.exhausted || !f.after) return;
    const el = sentinelRef.current;
    if (el && el.getBoundingClientRect().top <= window.innerHeight + 650) load(false);
  }, [load]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && maybeLoadMore(), {
      rootMargin: "650px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [maybeLoadMore]);

  useEffect(() => {
    if (displayPosts.length === 0 && feed.posts.length >= 240) return;
    if (displayPosts.length >= 24) return;
    const id = window.setTimeout(maybeLoadMore, 650);
    return () => window.clearTimeout(id);
  }, [feed, displayPosts.length, maybeLoadMore]);

  const loadMore = useCallback(() => load(false), [load]);

  /* ---- player (reel) <-> URL ----
     `post=<id>` in the URL opens the reel at that post. Works for clicks, Back/Forward,
     refresh and direct links. If the post can't be found we fall back to the list. */
  const postId = route.post;
  const findAttempts = useRef(0);
  useEffect(() => {
    if (!postId) {
      findAttempts.current = 0;
      setReelStart(null);
      return;
    }
    if (reelStart !== null || feed.key !== listKey) return;
    const idx = displayPosts.findIndex((p) => p.id === postId);
    if (idx >= 0) {
      setReelStart(idx);
      return;
    }
    if (feed.loading) return;
    if (!feed.exhausted && !feed.error && feed.after && findAttempts.current < 15) {
      findAttempts.current++;
      loadMore();
      return;
    }
    nav.replace({ ...nav.current(), post: undefined, comments: undefined });
  }, [postId, reelStart, feed, listKey, displayPosts, loadMore]);

  const openReel = useCallback(
    (index: number) => {
      const id = displayPosts[index]?.id;
      if (!id) return;
      setReelStart(index);
      nav.push({
        r: subreddit,
        q: query || undefined,
        scope: query ? searchScope : undefined,
        sort,
        t: timeRange,
        post: id,
      });
    },
    [displayPosts, subreddit, query, searchScope, sort, timeRange]
  );

  /* keep the URL pointing at the post being viewed (replace: no extra entries) */
  const onActivePost = useCallback((id: string) => {
    const cur = nav.current();
    if (cur.post && cur.post !== id) nav.replace({ ...cur, post: id });
  }, []);

  /* ---- scroll restoration on Back/Forward/refresh ---- */
  const pendingY = useRef<number | null>(null);
  const prevListKey = useRef<string | null>(null);
  useEffect(() => {
    const changed = prevListKey.current !== listKey;
    const first = prevListKey.current === null;
    prevListKey.current = listKey;
    const fromHistory = snapshot.type === "pop" || snapshot.type === "init";
    if (!changed) {
      // same list underneath (overlay opened/closed, or a replace): nothing to scroll
      if (fromHistory) {
        pendingY.current = null;
        nav.endRestore();
      }
      return;
    }
    if (fromHistory && snapshot.savedY > 0) {
      pendingY.current = snapshot.savedY; // wait for the feed, then scroll
      return;
    }
    pendingY.current = null;
    if (!first) window.scrollTo(0, 0);
    nav.endRestore();
  }, [listKey, snapshot.seq, snapshot.type, snapshot.savedY]);

  useEffect(() => {
    const y = pendingY.current;
    if (y === null || feed.key !== listKey) return;
    if (feed.loading && displayPosts.length === 0) return;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if (max >= y - 2 || feed.exhausted || feed.error) {
      window.scrollTo(0, Math.max(0, Math.min(y, max)));
      pendingY.current = null;
      nav.endRestore();
    } else if (!feed.loading) {
      loadMore();
    }
  }, [feed, listKey, displayPosts.length, loadMore, snapshot.seq]);

  const shuffle = useCallback(() => {
    const pool = POPULAR_SUBS.filter((s) => s.toLowerCase() !== subreddit.toLowerCase());
    const pick = pool[Math.floor(Math.random() * pool.length)];
    push(`Jumping to r/${pick}`, "info");
    changeSubreddit(pick);
  }, [subreddit, push, changeSubreddit]);

  const emptyTitle = query
    ? "No matches"
    : effectiveTimeRange !== "all"
      ? "No posts in this time range"
      : undefined;

  const emptyHint = query
    ? searchScope === "global"
      ? `No posts across Reddit matched “${query}” with these settings.`
      : `No post titles in r/${subreddit} matched “${query}” with these settings.`
    : effectiveTimeRange !== "all"
      ? `No matching posts found in r/${subreddit} for ${TIME_RANGE_LABELS[effectiveTimeRange]}. Try a wider range like All.`
      : undefined;

  return (
    <div className="min-h-dvh">
      <a
        href="#main-feed"
        onClick={(e) => {
          // keep the skip link from pushing a #hash history entry
          e.preventDefault();
          document.getElementById("main-feed")?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-ember-500 focus:px-3 focus:py-2 focus:text-sm focus:font-bold focus:text-ink-950"
      >
        Skip to feed
      </a>
      <TopBar
        subreddit={subreddit}
        onSubreddit={changeSubreddit}
        onOpenFilters={openFilters}
        blacklistCount={filters.blacklist.length}
        loadedCount={displayPosts.length}
        onShuffle={shuffle}
        onSearch={handleSearch}
        activeQuery={query}
        searchScope={searchScope}
        sort={sort}
        timeRange={timeRange}
        onSort={setSort}
        onTimeRange={setTimeRange}
      />
      <main id="main-feed" tabIndex={-1} className="mx-auto outline-none max-w-[1600px] px-3 md:px-6">
        {query && (
          <div className="pt-5">
            <SearchStrip
              query={query}
              sub={subreddit}
              scope={searchScope}
              count={displayPosts.length}
              loading={feed.loading}
              onToggleScope={toggleSearchScope}
              onClear={clearSearch}
            />
          </div>
        )}
        <div className="flex items-center gap-2.5 pb-4 pt-5">
          <span className="h-2 w-2 shrink-0 bg-ember-500" />
          <span className="whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.16em] text-fog-500">
            {describeFeed(sort, timeRange, !!query)} — click any card to enter the reel
          </span>
          <span className="ml-auto hidden whitespace-nowrap font-mono text-[10px] text-fog-600 sm:block">
            endless scroll · arctic shift archive · zero login
          </span>
        </div>
        <HomeGrid
          posts={displayPosts}
          mediaMap={mediaMap}
          initialLoading={feed.loading}
          error={feed.error}
          onRetry={() => load(true)}
          onOpen={openReel}
          onMediaDead={markMediaDead}
          emptyTitle={emptyTitle}
          emptyHint={emptyHint}
        />
        <div ref={sentinelRef} className="h-px" />
        {feed.error && displayPosts.length > 0 && (
          <div className="py-10 text-center">
            <p className="font-mono text-xs text-fog-500">
              {feed.error === "rate" ? "rate limit hit — give the archive a breather" : "this page failed to load"}
            </p>
            <button
              type="button"
              onClick={loadMore}
              className="mt-3 h-9 rounded-lg border border-ink-700 bg-ink-850 px-4 text-sm font-bold text-fog-100 transition-[transform,border-color,color] hover:border-white/30 hover:text-ember-400 active:scale-95"
            >
              Retry page
            </button>
          </div>
        )}
        {feed.exhausted && displayPosts.length > 0 && (
          <p className="py-12 text-center font-mono text-xs text-fog-600">
            — end of the feed · {displayPosts.length} posts —
          </p>
        )}
      </main>
      {!!route.post && reelStart !== null && displayPosts.length > 0 && (
        <ReelView
          posts={displayPosts}
          mediaMap={mediaMap}
          startIndex={Math.min(reelStart, displayPosts.length - 1)}
          onClose={closeReel}
          onActivePost={onActivePost}
          onNeedMore={loadMore}
          loadingMore={feed.loading}
          exhausted={feed.exhausted}
          onToast={push}
        />
      )}
      <FilterModal
        open={filtersOpen}
        onClose={closeFilters}
        filters={filters}
        onChange={setFilters}
        sort={sort}
        timeRange={timeRange}
        onSort={setSort}
        onTimeRange={setTimeRange}
      />
      <ToastStack toasts={toasts} />
    </div>
  );
}
