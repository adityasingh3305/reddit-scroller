import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  RateLimitError,
  type RedditPost,
  type SearchSort,
  type SortKey,
  type TopTime,
} from "./lib/reddit";
import { normalizeMedia, POPULAR_SUBS, type MediaInfo } from "./lib/media";
import { TopBar, type SearchMode } from "./components/TopBar";
import { SearchStrip, type SearchScope } from "./components/SearchStrip";
import { HomeGrid } from "./components/Grid";
import { ReelView } from "./components/ReelView";
import { FilterModal, type FeedFilters } from "./components/FilterModal";
import { ToastStack, useToasts } from "./components/Toasts";

const LS_KEY = "scroller:settings:v2";

interface Settings {
  subreddit: string;
  sort: SortKey;
  topTime: TopTime;
  filters: FeedFilters;
  searchMode: SearchMode;
}

const DEFAULTS: Settings = {
  subreddit: "aww",
  sort: "hot",
  topTime: "week",
  filters: { blacklist: [], mediaOnly: true },
  searchMode: "subs",
};

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return DEFAULTS;
    const s = JSON.parse(raw);
    return {
      subreddit: typeof s.subreddit === "string" && s.subreddit ? s.subreddit : DEFAULTS.subreddit,
      sort: ["hot", "new", "top", "rising"].includes(s.sort) ? s.sort : "hot",
      topTime: ["hour", "day", "week", "month", "year", "all"].includes(s.topTime)
        ? s.topTime
        : "week",
      filters: {
        blacklist: Array.isArray(s.filters?.blacklist) ? s.filters.blacklist : [],
        mediaOnly: s.filters?.mediaOnly ?? true,
      },
      searchMode: s.searchMode === "posts" ? "posts" : "subs",
    };
  } catch {
    return DEFAULTS;
  }
}

interface FeedState {
  posts: RedditPost[];
  after: string;
  loading: boolean;
  error: string | null;
  exhausted: boolean;
}

const EMPTY_FEED: FeedState = {
  posts: [],
  after: "",
  loading: false,
  error: null,
  exhausted: false,
};

export default function App() {
  const [settings] = useState(loadSettings);
  const [subreddit, setSubreddit] = useState(settings.subreddit);
  const [sort, setSort] = useState<SortKey>(settings.sort);
  const [topTime, setTopTime] = useState<TopTime>(settings.topTime);
  const [filters, setFilters] = useState<FeedFilters>(settings.filters);
  const [searchMode, setSearchMode] = useState<SearchMode>(settings.searchMode);
  const [query, setQuery] = useState("");
  const [focusPostId, setFocusPostId] = useState<string | null>(null);
  const [searchSort, setSearchSort] = useState<SearchSort>("relevance");
  const [searchTime, setSearchTime] = useState<TopTime>("week");
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [feed, setFeed] = useState<FeedState>(EMPTY_FEED);
  const [reelIndex, setReelIndex] = useState<number | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [deadIds, setDeadIds] = useState<Set<string>>(() => new Set());
  const { toasts, push } = useToasts();

  const markMediaDead = useCallback((id: string) => {
    setDeadIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const effectiveSort = sort === "top" ? `top?t=${topTime}` : sort;

  const feedRef = useRef(feed);
  feedRef.current = feed;
  const busyRef = useRef(false);
  const reqIdRef = useRef(0);

  const load = useCallback(
    async (reset: boolean) => {
      if (!reset && busyRef.current) return;
      const cur = feedRef.current;
      if (!reset && (cur.loading || cur.exhausted)) return;

      if (!reset) busyRef.current = true;
      const reqId = ++reqIdRef.current;
      setFeed((f) => ({ ...f, loading: true, error: null }));

      try {
        const page = query
          ? await api.searchPosts(query, {
              subreddit: searchScope === "sub" ? subreddit : undefined,
              sort: searchSort,
              time: searchTime,
              after: reset ? "" : cur.after,
            })
          : await api.fetchPosts(subreddit, effectiveSort, reset ? "" : cur.after);
        if (reqId !== reqIdRef.current) return; // stale response from an old source
        setFeed((f) => {
          const seen = new Set(reset ? [] : f.posts.map((p) => p.id));
          const fresh = page.posts.filter((p) => !seen.has(p.id) && !p.stickied);
          return {
            posts: reset ? fresh : [...f.posts, ...fresh],
            after: page.afterToken,
            loading: false,
            error: null,
            exhausted: !page.afterToken,
          };
        });
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        setFeed((f) => ({
          ...f,
          loading: false,
          error: err instanceof RateLimitError ? "rate" : "network",
        }));
      } finally {
        busyRef.current = false;
      }
    },
    [subreddit, effectiveSort, query, searchSort, searchTime, searchScope]
  );

  /* reload from scratch whenever the source changes */
  useEffect(() => {
    reqIdRef.current++;
    setFeed({ ...EMPTY_FEED, loading: true });
    load(true);
  }, [load]);

  /* persist preferences */
  useEffect(() => {
    try {
      localStorage.setItem(
        LS_KEY,
        JSON.stringify({ subreddit, sort, topTime, filters, searchMode })
      );
    } catch {
      /* private mode */
    }
  }, [subreddit, sort, topTime, filters, searchMode]);

  /* navigating to a subreddit always leaves search mode */
  const changeSubreddit = useCallback((sub: string) => {
    setQuery("");
    setFocusPostId(null);
    setSubreddit(sub);
  }, []);

  const runSearch = useCallback((q: string, focusId?: string) => {
    setQuery(q);
    setFocusPostId(focusId ?? null);
  }, []);

  const clearSearch = useCallback(() => {
    setQuery("");
    setFocusPostId(null);
  }, []);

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

  /* clicking a dropdown hit jumps straight into the reel once results land */
  useEffect(() => {
    if (!focusPostId || feed.loading) return;
    if (feed.posts.length > 0) {
      const idx = displayPosts.findIndex((p) => p.id === focusPostId);
      if (idx >= 0) setReelIndex(idx);
    }
    setFocusPostId(null);
  }, [focusPostId, feed.loading, feed.posts.length, displayPosts]);

  /* infinite grid scroll */
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        const f = feedRef.current;
        if (!f.loading && !f.error && !f.exhausted && f.posts.length > 0) load(false);
      },
      { rootMargin: "900px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [load]);

  /* If heavy filtering (removed / mediaOnly / dead images) leaves the viewport under-filled,
     IntersectionObserver won't re-fire while the sentinel stays visible — keep paging until filled. */
  useEffect(() => {
    if (feed.loading || feed.error || feed.exhausted || !feed.after) return;
    if (displayPosts.length === 0 && feed.posts.length >= 240) return;
    const el = sentinelRef.current;
    if (!el) return;
    if (el.getBoundingClientRect().top <= window.innerHeight + 900) {
      const id = window.setTimeout(() => load(false), 250);
      return () => window.clearTimeout(id);
    }
  }, [feed.loading, feed.error, feed.exhausted, feed.after, feed.posts.length, displayPosts.length, load]);

  const shuffle = useCallback(() => {
    const pool = POPULAR_SUBS.filter((s) => s.toLowerCase() !== subreddit.toLowerCase());
    const pick = pool[Math.floor(Math.random() * pool.length)];
    push(`Jumping to r/${pick}`, "info");
    setSubreddit(pick);
  }, [subreddit, push]);

  const activeConstraints = filters.blacklist.length;

  return (
    <div className="min-h-dvh">
      <TopBar
        subreddit={subreddit}
        onSubreddit={changeSubreddit}
        sort={sort}
        topTime={topTime}
        onSort={setSort}
        onTopTime={setTopTime}
        onOpenFilters={() => setFiltersOpen(true)}
        blacklistCount={activeConstraints}
        loadedCount={displayPosts.length}
        onShuffle={shuffle}
        searchMode={searchMode}
        onSearchMode={setSearchMode}
        onSearch={runSearch}
      />

      <main className="mx-auto max-w-[1600px] px-3 md:px-6">
        {query && (
          <div className="pt-5">
            <SearchStrip
              query={query}
              scope={searchScope}
              currentSub={subreddit.split("+")[0]}
              onScope={setSearchScope}
              sort={searchSort}
              onSort={setSearchSort}
              time={searchTime}
              onTime={setSearchTime}
              count={displayPosts.length}
              loading={feed.loading}
              onClear={clearSearch}
            />
          </div>
        )}

        <div className="flex items-center gap-2.5 pb-4 pt-5">
          <span className="h-2 w-2 shrink-0 bg-ember-500" />
          <span className="whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.16em] text-fog-500">
            feed — click any card to enter the reel
          </span>
          <span className="ml-auto hidden whitespace-nowrap font-mono text-[10px] text-fog-600 sm:block">
            endless scroll · reddit public json · zero login
          </span>
        </div>

        <HomeGrid
          posts={displayPosts}
          mediaMap={mediaMap}
          initialLoading={feed.loading}
          error={feed.error}
          onRetry={() => load(true)}
          onOpen={(i) => setReelIndex(i)}
          onMediaDead={markMediaDead}
          emptyTitle={query ? "No matches" : undefined}
          emptyHint={
            query
              ? `Nothing on reddit matched “${query}” with these settings. Try another sort, widen the time range, or search all of reddit.`
              : undefined
          }
        />

        <div ref={sentinelRef} className="h-px" />

        {feed.error && displayPosts.length > 0 && (
          <div className="py-10 text-center">
            <p className="font-mono text-xs text-fog-500">
              {feed.error === "rate"
                ? "rate limit hit — give reddit a breather"
                : "this page failed to load"}
            </p>
            <button
              onClick={() => load(false)}
              className="mt-3 h-9 rounded-lg border border-ink-700 bg-ink-850 px-4 text-sm font-bold text-fog-100 transition-all hover:border-white/30 hover:text-ember-400 active:scale-95"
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

      {reelIndex !== null && displayPosts.length > 0 && (
        <ReelView
          posts={displayPosts}
          mediaMap={mediaMap}
          startIndex={Math.min(reelIndex, displayPosts.length - 1)}
          onClose={() => setReelIndex(null)}
          onNeedMore={() => load(false)}
          loadingMore={feed.loading}
          exhausted={feed.exhausted}
          onToast={push}
        />
      )}

      <FilterModal
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        filters={filters}
        onChange={setFilters}
      />

      <ToastStack toasts={toasts} />
    </div>
  );
}
