import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { api, type RedditPost, type SortKey, type SubInfo, type TopTime } from "../lib/reddit";
import { fmtScore, POPULAR_SUBS, thumbnailFor } from "../lib/media";
import {
  IconArrowUp,
  IconChevronDown,
  IconClock,
  IconComment,
  IconDice,
  IconFilter,
  IconFlame,
  IconLink,
  IconSearch,
  IconSpinner,
  IconTrend,
  IconTrophy,
  LogoMark,
} from "./icons";

export type SearchMode = "subs" | "posts";

const SORTS: { key: SortKey; label: string; icon: (p: any) => any }[] = [
  { key: "hot", label: "Hot", icon: IconFlame },
  { key: "new", label: "New", icon: IconClock },
  { key: "top", label: "Top", icon: IconTrophy },
  { key: "rising", label: "Rising", icon: IconTrend },
];

export const TOP_TIMES: TopTime[] = ["hour", "day", "week", "month", "year", "all"];

function normalizeSub(raw: string): string {
  return raw.trim().replace(/^r\//i, "").replace(/\/+$/, "").replace(/\s+/g, "");
}

interface TopBarProps {
  subreddit: string;
  onSubreddit: (sub: string) => void;
  sort: SortKey;
  topTime: TopTime;
  onSort: (s: SortKey) => void;
  onTopTime: (t: TopTime) => void;
  onOpenFilters: () => void;
  blacklistCount: number;
  loadedCount: number;
  onShuffle: () => void;
  searchMode: SearchMode;
  onSearchMode: (m: SearchMode) => void;
  onSearch: (query: string, focusPostId?: string) => void;
}

export function TopBar({
  subreddit,
  onSubreddit,
  sort,
  topTime,
  onSort,
  onTopTime,
  onOpenFilters,
  blacklistCount,
  loadedCount,
  onShuffle,
  searchMode,
  onSearchMode,
  onSearch,
}: TopBarProps) {
  const [query, setQuery] = useState("");
  const [subHits, setSubHits] = useState<SubInfo[] | null>(null);
  const [postHits, setPostHits] = useState<RedditPost[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [about, setAbout] = useState<SubInfo | null>(null);
  const [timeMenu, setTimeMenu] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<number | undefined>(undefined);

  const isMulti = subreddit.includes("+");
  const baseSub = subreddit.split("+")[0];

  /* "/" focuses search */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* subreddit metadata */
  useEffect(() => {
    let alive = true;
    setAbout(null);
    if (isMulti) return;
    api.aboutSubreddit(subreddit).then((info) => {
      if (alive) setAbout(info);
    });
    return () => {
      alive = false;
    };
  }, [subreddit, isMulti]);

  /* debounced autocomplete — subreddits or posts, depending on mode */
  useEffect(() => {
    window.clearTimeout(debounceRef.current);
    const q = searchMode === "subs" ? normalizeSub(query) : query.trim();
    if (!q) {
      setSubHits(null);
      setPostHits(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounceRef.current = window.setTimeout(async () => {
      try {
        if (searchMode === "subs") {
          setPostHits(null);
          setSubHits(await api.searchSubreddits(q));
        } else {
          setSubHits(null);
          const page = await api.searchPosts(q, { sort: "relevance", limit: 8 });
          setPostHits(page.posts);
        }
        setHighlight(0);
      } catch {
        if (searchMode === "subs") setSubHits([]);
        else setPostHits([]);
      } finally {
        setSearching(false);
      }
    }, searchMode === "posts" ? 450 : 280);
    return () => window.clearTimeout(debounceRef.current);
  }, [query, searchMode]);

  /* outside click closes dropdowns */
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setOpen(false);
      if (timeRef.current && !timeRef.current.contains(e.target as Node)) setTimeMenu(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const commit = useCallback(
    (value: string) => {
      const sub = normalizeSub(value);
      if (!sub) return;
      onSubreddit(sub);
      setQuery("");
      setOpen(false);
      inputRef.current?.blur();
    },
    [onSubreddit]
  );

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (searchMode === "posts") {
      const list = postHits ?? [];
      const runIt = () => {
        const q = query.trim();
        if (!q) return;
        onSearch(q, list[highlight]?.id);
        setOpen(false);
      };
      if (!open) {
        if (e.key === "Enter") runIt();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlight((h) => Math.min(h + 1, list.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlight((h) => Math.max(h - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        runIt();
      } else if (e.key === "Escape") {
        setOpen(false);
      }
      return;
    }

    if (!open) {
      if (e.key === "Enter") commit(query);
      return;
    }
    const list = subHits ?? [];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, list.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (list[highlight]) commit(list[highlight].name);
      else commit(query);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-ink-800 bg-ink-950/85 pt-[env(safe-area-inset-top)] backdrop-blur-md">
      {/* row 1 — brand / search / sorts / filters */}
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-2.5 px-3 md:gap-4 md:px-6">
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-ember-500 text-ink-950 shadow-[0_0_24px_rgba(255,77,36,0.35)] transition-transform duration-300 hover:rotate-6">
            <LogoMark />
          </span>
          <div className="hidden leading-none sm:block">
            <p className="font-display text-[15px] font-extrabold tracking-tight">SCROLLER</p>
            <p className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-fog-500">
              reddit reel reader
            </p>
          </div>
        </div>

        {/* search */}
        <div ref={searchRef} className="relative ml-1 min-w-0 flex-1 md:max-w-md">
          <div className="flex h-9 items-center gap-2 rounded-lg border border-ink-700 bg-ink-900 px-2 transition-colors focus-within:border-ember-500/70 md:px-3">
            <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-ink-700 bg-ink-950 p-0.5">
              <button
                onClick={() => onSearchMode("subs")}
                title="Subreddit search"
                className={`h-5 rounded px-1.5 font-mono text-[10px] font-bold transition-colors ${
                  searchMode === "subs"
                    ? "bg-ember-500 text-ink-950"
                    : "text-fog-500 hover:text-fog-100"
                }`}
              >
                r/
              </button>
              <button
                onClick={() => onSearchMode("posts")}
                title="Post search — all of reddit"
                className={`grid h-5 w-6 place-items-center rounded transition-colors ${
                  searchMode === "posts"
                    ? "bg-ember-500 text-ink-950"
                    : "text-fog-500 hover:text-fog-100"
                }`}
              >
                <IconSearch className="h-3 w-3" />
              </button>
            </div>
            {searchMode === "subs" && <span className="font-mono text-xs text-fog-600">r/</span>}
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onFocus={() => query && setOpen(true)}
              onKeyDown={onInputKey}
              placeholder={
                searchMode === "subs"
                  ? "subreddit…  (aww+cats works too, / to focus)"
                  : "search posts across reddit…"
              }
              className="min-w-0 flex-1 bg-transparent font-mono text-[13px] text-fog-100 outline-none placeholder:text-fog-600"
              spellCheck={false}
            />
          </div>

          {open && (searchMode === "subs" ? normalizeSub(query) : query.trim()) && (
            <div className="anim-pop absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-lg border border-ink-700 bg-ink-850 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.8)]">
              {searchMode === "posts" && !searching && (
                <p className="border-b border-ink-800 px-3.5 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-fog-600">
                  ↵ search all reddit · click a post to open it
                </p>
              )}
              {searching && (
                <div className="flex items-center gap-2.5 px-4 py-3 text-xs text-fog-500">
                  <IconSpinner className="h-4 w-4 text-ember-400" />
                  {searchMode === "subs" ? "searching subreddits…" : "searching posts…"}
                </div>
              )}

              {searchMode === "subs" ? (
                <>
                  {!searching && subHits && subHits.length === 0 && (
                    <p className="px-4 py-3 font-mono text-xs text-fog-500">
                      no subreddits found — press Enter to try anyway
                    </p>
                  )}
                  {!searching &&
                    subHits?.map((s, i) => (
                      <button
                        key={s.name}
                        onMouseEnter={() => setHighlight(i)}
                        onClick={() => commit(s.name)}
                        className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors ${
                          i === highlight ? "bg-ink-800" : ""
                        }`}
                      >
                        {s.icon ? (
                          <img
                            src={s.icon}
                            alt=""
                            className="h-6 w-6 shrink-0 rounded-full bg-ink-700 ring-1 ring-ink-600"
                          />
                        ) : (
                          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink-700 font-mono text-[10px] font-bold text-fog-300 ring-1 ring-ink-600">
                            {s.name[0]?.toUpperCase()}
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold text-fog-100">
                            r/{s.name}
                          </span>
                          <span className="block truncate text-[11px] text-fog-500">
                            {s.title || s.description}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-fog-500">
                          {fmtScore(s.subscribers)}
                        </span>
                      </button>
                    ))}
                </>
              ) : (
                <>
                  {!searching && postHits && postHits.length === 0 && (
                    <p className="px-4 py-3 font-mono text-xs text-fog-500">
                      nothing found — press Enter to run the full search
                    </p>
                  )}
                  {!searching &&
                    postHits?.map((p, i) => {
                      const t = thumbnailFor(p);
                      return (
                        <button
                          key={p.id}
                          onMouseEnter={() => setHighlight(i)}
                          onClick={() => {
                            onSearch(query.trim(), p.id);
                            setOpen(false);
                          }}
                          className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors ${
                            i === highlight ? "bg-ink-800" : ""
                          }`}
                        >
                          {t ? (
                            <img
                              src={t.url}
                              alt=""
                              className="h-9 w-9 shrink-0 rounded-md bg-ink-700 object-cover ring-1 ring-ink-600"
                            />
                          ) : (
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-ink-700 text-fog-500 ring-1 ring-ink-600">
                              <IconLink className="h-4 w-4" />
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-semibold text-fog-100">
                              {p.title}
                            </span>
                            <span className="mt-0.5 flex items-center gap-2.5 font-mono text-[10px] text-fog-500">
                              <span className="text-ember-400">r/{p.subreddit}</span>
                              <span className="flex items-center gap-0.5">
                                <IconArrowUp className="h-2.5 w-2.5" />
                                {fmtScore(p.score)}
                              </span>
                              <span className="flex items-center gap-0.5">
                                <IconComment className="h-2.5 w-2.5" />
                                {fmtScore(p.num_comments ?? 0)}
                              </span>
                            </span>
                          </span>
                        </button>
                      );
                    })}
                </>
              )}
            </div>
          )}
        </div>

        {/* sort pills */}
        <div className="flex shrink-0 items-center gap-1 rounded-lg border border-ink-700 bg-ink-900 p-1">
          {SORTS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => onSort(key)}
              className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-all active:scale-95 sm:px-2.5 ${
                sort === key
                  ? "bg-ember-500 text-ink-950 shadow-[0_0_16px_rgba(255,77,36,0.35)]"
                  : "text-fog-300 hover:bg-ink-800 hover:text-fog-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">{label}</span>
            </button>
          ))}

          {sort === "top" && (
            <div ref={timeRef} className="relative">
              <button
                onClick={() => setTimeMenu((v) => !v)}
                className="flex h-7 items-center gap-1 rounded-md border border-ink-700 bg-ink-850 px-2 font-mono text-[11px] text-ember-400 transition-colors hover:border-ink-600"
              >
                {topTime}
                <IconChevronDown className="h-3 w-3" />
              </button>
              {timeMenu && (
                <div className="anim-pop absolute right-0 top-full z-50 mt-1.5 w-28 rounded-lg border border-ink-700 bg-ink-850 p-1 shadow-[0_16px_40px_-10px_rgba(0,0,0,0.8)]">
                  {TOP_TIMES.map((t) => (
                    <button
                      key={t}
                      onClick={() => {
                        onTopTime(t);
                        setTimeMenu(false);
                      }}
                      className={`block w-full rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-ink-800 ${
                        t === topTime ? "font-semibold text-ember-400" : "text-fog-300"
                      }`}
                    >
                      {t === "all" ? "all time" : `past ${t}`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* filters */}
        <button
          onClick={onOpenFilters}
          className="relative flex h-9 shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-900 px-2.5 text-sm text-fog-300 transition-colors hover:border-ink-600 hover:text-fog-100 active:scale-95 sm:px-3"
          title="Feed filters"
        >
          <IconFilter className="h-4 w-4" />
          <span className="hidden md:inline">Filters</span>
          {blacklistCount > 0 && (
            <span className="absolute -right-1.5 -top-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-ember-500 px-1 font-mono text-[10px] font-bold text-ink-950">
              {blacklistCount}
            </span>
          )}
        </button>
      </div>

      {/* row 2 — context strip */}
      <div className="border-t border-ink-800/70 bg-ink-900/40">
        <div className="no-scrollbar mx-auto flex h-11 max-w-[1600px] items-center gap-2.5 overflow-x-auto px-3 md:px-6">
          {isMulti ? (
            <div className="flex shrink-0 items-center gap-1.5">
              {subreddit.split("+").map((part) => (
                <button
                  key={part}
                  onClick={() => onSubreddit(part)}
                  className="rounded-md border border-ink-700 bg-ink-850 px-2 py-1 font-mono text-[11px] text-fog-300 transition-colors hover:border-ember-500/60 hover:text-ember-400"
                >
                  r/{part}
                </button>
              ))}
            </div>
          ) : about ? (
            <div className="flex min-w-0 shrink-0 items-center gap-2">
              {about.icon ? (
                <img
                  src={about.icon}
                  alt=""
                  className="h-6 w-6 rounded-full bg-ink-700 ring-1 ring-ink-600"
                />
              ) : (
                <span className="grid h-6 w-6 place-items-center rounded-full bg-ink-700 font-mono text-[10px] font-bold text-ember-400 ring-1 ring-ink-600">
                  {baseSub[0]?.toUpperCase()}
                </span>
              )}
              <span className="text-[13px] font-bold text-fog-100">r/{about.name}</span>
              <span className="whitespace-nowrap font-mono text-[11px] text-fog-500">
                {fmtScore(about.subscribers)} members
              </span>
              {about.description && (
                <span className="hidden min-w-0 truncate text-xs text-fog-600 lg:block">
                  — {about.description}
                </span>
              )}
            </div>
          ) : (
            <div className="skeleton h-5 w-44 shrink-0 rounded-md" />
          )}

          <span className="mx-1 h-5 w-px shrink-0 bg-ink-700" />

          {/* quick channels */}
          <div className="flex shrink-0 items-center gap-1.5">
            {POPULAR_SUBS.map((s) => {
              const active = subreddit.toLowerCase() === s.toLowerCase();
              return (
                <button
                  key={s}
                  onClick={() => onSubreddit(s)}
                  className={`whitespace-nowrap rounded-md border px-2.5 py-1 font-mono text-[11px] transition-all active:scale-95 ${
                    active
                      ? "border-ember-500 bg-ember-500 font-bold text-ink-950"
                      : "border-ink-700 text-fog-300 hover:border-ink-600 hover:text-fog-100"
                  }`}
                >
                  {s}
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-2.5 pl-2">
            <span className="flex items-center gap-1.5 whitespace-nowrap font-mono text-[11px] text-fog-500">
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-moss-400" />
              {loadedCount} loaded
            </span>
            <button
              onClick={onShuffle}
              title="Random subreddit"
              className="grid h-7 w-7 place-items-center rounded-md border border-ink-700 bg-ink-850 text-fog-300 transition-all hover:border-ember-500/60 hover:text-ember-400 active:scale-90"
            >
              <IconDice className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
