import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { api, type FeedSort, type SearchScope, type SubInfo, type TimeRange } from "../lib/reddit";
import { fmtScore, POPULAR_SUBS } from "../lib/media";
import * as nav from "../lib/nav";
import { IconDice, IconFilter, IconGlobe, IconSearch, IconSpinner, IconX, LogoMark } from "./icons";
import { SORT_OPTIONS, SortDropdown, TimeRangeDropdown } from "./SortMenus";

type SearchMode = "subs" | "posts" | "global";

function normalizeSub(raw: string): string {
  return raw.trim().replace(/^r\//i, "").replace(/\/+$/, "").replace(/\s+/g, "");
}

interface TopBarProps {
  subreddit: string;
  onSubreddit: (sub: string) => void;
  onOpenFilters: () => void;
  blacklistCount: number;
  loadedCount: number;
  onShuffle: () => void;
  onSearch: (query: string, scope: SearchScope) => void;
  activeQuery: string;
  searchScope: SearchScope;
  sort: FeedSort;
  timeRange: TimeRange;
  onSort: (sort: FeedSort) => void;
  onTimeRange: (range: TimeRange) => void;
}

export function TopBar({
  subreddit,
  onSubreddit,
  onOpenFilters,
  blacklistCount,
  loadedCount,
  onShuffle,
  onSearch,
  activeQuery,
  searchScope,
  sort,
  timeRange,
  onSort,
  onTimeRange,
}: TopBarProps) {
  const [mode, setMode] = useState<SearchMode>("subs");
  const [query, setQuery] = useState("");
  const [subHits, setSubHits] = useState<SubInfo[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [about, setAbout] = useState<SubInfo | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const isMulti = subreddit.includes("+");
  const baseSub = subreddit.split("+")[0];
  const showTimeRange = sort === "top" || sort === "relevance";

  /* Keep TopBar mode & input synced with SearchStrip / subreddit changes */
  useEffect(() => {
    if (!activeQuery) {
      setMode((m) => {
        if (m !== "subs") setQuery("");
        return "subs";
      });
      return;
    }
    setMode(searchScope === "global" ? "global" : "posts");
    setQuery(activeQuery);
    setOpen(false);
  }, [activeQuery, searchScope]);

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

  useEffect(() => {
    const q = normalizeSub(query);
    if (mode !== "subs" || !q || /\s/.test(query.trim())) {
      setSubHits(null);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    const id = window.setTimeout(async () => {
      try {
        const hits = await api.searchSubreddits(q);
        if (alive) setSubHits(hits);
      } catch {
        if (alive) setSubHits([]);
      } finally {
        if (alive) {
          setSearching(false);
          setHighlight(0);
        }
      }
    }, 280);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [query, mode]);

  /* Back/Forward dismisses the suggestions popover */
  useEffect(() => nav.subscribe(() => setOpen(false)), []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setOpen(false);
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

  const runGlobalSearch = useCallback(
    (raw: string) => {
      const q = raw.trim();
      if (!q) return;
      setMode("global");
      setOpen(false);
      onSearch(q, "global");
      inputRef.current?.blur();
    },
    [onSearch]
  );

  const switchSearchMode = (nextMode: SearchMode) => {
    setMode(nextMode);
    if (nextMode === "subs") {
      inputRef.current?.focus();
      return;
    }
    const scope: SearchScope = nextMode === "global" ? "global" : "sub";
    const term = query.trim() || activeQuery.trim();
    if (term) {
      setQuery(term);
      setOpen(false);
      onSearch(term, scope);
    } else {
      inputRef.current?.focus();
    }
  };

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (mode === "posts" || mode === "global") {
      if (e.key === "Enter" && query.trim()) {
        onSearch(query.trim(), mode === "global" ? "global" : "sub");
        inputRef.current?.blur();
      }
      return;
    }
    const list = subHits ?? [];
    const hasGlobalOpt = !!query.trim();
    const maxIdx = hasGlobalOpt ? list.length : list.length - 1;
    if (e.key === "Enter") {
      e.preventDefault();
      if (/\s/.test(query.trim())) {
        runGlobalSearch(query);
      } else if (open && highlight === list.length && hasGlobalOpt) {
        runGlobalSearch(query);
      } else if (open && list[highlight]) {
        commit(list[highlight].name);
      } else {
        commit(query);
      }
    } else if (!open) {
      return;
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, Math.max(0, maxIdx)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const modeBtn = (active: boolean) =>
    `rounded transition-colors ${active ? "bg-ember-500 text-ink-950" : "text-fog-500 hover:text-fog-100"}`;
  const dropdownOpen = mode === "subs" && open && !!query.trim();
  const list = subHits ?? [];

  return (
    <header className="sticky top-0 z-40 border-b border-ink-800 bg-ink-950/85 pt-[env(safe-area-inset-top)] backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-2.5 px-3 md:gap-3 md:px-6">
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-ember-500 text-ink-950 transition-transform duration-300 [@media(hover:hover)]:hover:rotate-6">
            <LogoMark />
          </span>
          <div className="hidden leading-none sm:block">
            <p className="font-display text-[15px] font-extrabold tracking-[-0.04em]">ScrollX</p>
            <p className="mt-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.1em] text-fog-500">
              reddit reel reader
            </p>
          </div>
        </div>

        <div ref={searchRef} className="relative ml-1 min-w-0 flex-1 md:max-w-xs lg:max-w-sm xl:max-w-md">
          <div className="search-shell flex h-9 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900 px-2 transition-[border-color,box-shadow] focus-within:border-white/80 focus-within:ring-2 focus-within:ring-white/40 md:gap-2 md:px-2.5">
            <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-ink-700 bg-ink-950 p-0.5">
              <button
                type="button"
                onClick={() => switchSearchMode("subs")}
                aria-pressed={mode === "subs"}
                aria-label="Subreddit mode"
                title="Go to a subreddit"
                className={`h-5 px-1.5 font-mono text-[10px] font-bold ${modeBtn(mode === "subs")}`}
              >
                r/
              </button>
              <button
                type="button"
                onClick={() => switchSearchMode("posts")}
                aria-pressed={mode === "posts"}
                aria-label={`Search post titles in r/${baseSub}`}
                title={`Search post titles in r/${baseSub}`}
                className={`grid h-5 w-6 place-items-center ${modeBtn(mode === "posts")}`}
              >
                <IconSearch className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => switchSearchMode("global")}
                aria-pressed={mode === "global"}
                aria-label="Search posts across all of Reddit"
                title="Search posts across all of Reddit"
                className={`grid h-5 w-6 place-items-center ${modeBtn(mode === "global")}`}
              >
                <IconGlobe className="h-3 w-3" />
              </button>
            </div>
            {mode === "subs" && <span className="font-mono text-xs text-fog-600">r/</span>}
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onFocus={() => query && setOpen(true)}
              onKeyDown={onInputKey}
              aria-label={
                mode === "subs"
                  ? "Jump to subreddit"
                  : mode === "global"
                    ? "Search posts across all of Reddit"
                    : `Search post titles in r/${baseSub}`
              }
              role={mode === "subs" ? "combobox" : "searchbox"}
              aria-expanded={mode === "subs" ? dropdownOpen : undefined}
              aria-controls={mode === "subs" ? listboxId : undefined}
              aria-autocomplete={mode === "subs" ? "list" : undefined}
              aria-activedescendant={
                dropdownOpen && !searching && subHits?.[highlight]
                  ? `${listboxId}-opt-${highlight}`
                  : undefined
              }
              placeholder={
                mode === "subs"
                  ? "subreddit…  (aww+cats works too, / to focus)"
                  : mode === "global"
                    ? "search posts across all of Reddit…"
                    : `search post titles in r/${baseSub}…`
              }
              className="min-w-0 flex-1 bg-transparent font-mono text-[13px] text-fog-100 outline-none placeholder:text-fog-600"
              spellCheck={false}
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setOpen(false);
                  inputRef.current?.focus();
                }}
                aria-label="Clear search input"
                className="grid h-5 w-5 shrink-0 place-items-center rounded text-fog-500 transition-colors hover:text-fog-100"
              >
                <IconX className="h-3 w-3" />
              </button>
            )}
            {mode !== "subs" && query.trim() && (
              <button
                type="button"
                onClick={() => {
                  onSearch(query.trim(), mode === "global" ? "global" : "sub");
                  inputRef.current?.blur();
                }}
                aria-label="Run search"
                className="shrink-0 rounded bg-ember-500 px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink-950 transition-colors hover:bg-ember-400"
              >
                Go
              </button>
            )}
          </div>

          {dropdownOpen && (
            <div
              id={listboxId}
              role="listbox"
              aria-label="Subreddit suggestions"
              className="anim-pop absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-lg border border-ink-700 bg-ink-850 shadow-(--shadow-overlay-sm)"
            >
              {searching && (
                <div role="status" className="flex items-center gap-2.5 px-4 py-3 text-xs text-fog-500">
                  <IconSpinner className="h-4 w-4 text-ember-400" />
                  searching subreddits…
                </div>
              )}
              {!searching && subHits?.length === 0 && !/\s/.test(query.trim()) && (
                <p className="px-4 py-3 font-mono text-xs text-fog-500">
                  no subreddits found — press Enter to try anyway
                </p>
              )}
              {!searching &&
                list.map((s, i) => (
                  <button
                    key={s.name}
                    id={`${listboxId}-opt-${i}`}
                    type="button"
                    role="option"
                    aria-selected={i === highlight}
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
                      <span className="block truncate text-[13px] font-bold text-fog-100">r/{s.name}</span>
                      <span className="block truncate text-[11px] text-fog-500">{s.title || s.description}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-fog-500">{fmtScore(s.subscribers)}</span>
                  </button>
                ))}
              {query.trim() && (
                <button
                  type="button"
                  role="option"
                  aria-selected={highlight === list.length}
                  onMouseEnter={() => setHighlight(list.length)}
                  onClick={() => runGlobalSearch(query)}
                  className={`flex w-full items-center gap-2.5 border-t border-ink-700/80 px-3 py-2.5 text-left transition-colors ${
                    highlight === list.length ? "bg-ink-800" : "bg-ink-900/60 hover:bg-ink-800"
                  }`}
                >
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ember-500/15 text-ember-400 ring-1 ring-white/15">
                    <IconGlobe className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-fog-300">
                    Search all of Reddit for{" "}
                    <span className="font-bold text-fog-100">“{query.trim()}”</span>
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="hidden shrink-0 items-center gap-1.5 md:flex">
          <div className="lg:hidden">
            <SortDropdown value={sort} onChange={onSort} compact />
          </div>
          <div
            role="group"
            aria-label="Sort posts"
            className="hidden h-9 items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-900 p-1 lg:flex"
          >
            {SORT_OPTIONS.map(({ id, label, hint, Icon }) => {
              const active = sort === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSort(id)}
                  aria-pressed={active}
                  title={hint}
                  className={`flex h-7 items-center gap-1.5 rounded-md px-2 font-mono text-[11px] transition-[transform,background-color,color] active:scale-95 ${
                    active
                      ? "bg-ember-500 font-bold text-ink-950"
                      : "text-fog-300 hover:bg-ink-800 hover:text-fog-100"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  {label}
                </button>
              );
            })}
          </div>
          {showTimeRange && (
            <TimeRangeDropdown value={timeRange} onChange={onTimeRange} compact />
          )}
        </div>

        <button
          type="button"
          onClick={onOpenFilters}
          aria-label="Feed filters"
          className="relative ml-auto flex h-9 shrink-0 items-center gap-2 rounded-lg border border-ink-700 bg-ink-900 px-2.5 text-sm text-fog-300 transition-[transform,border-color,color] hover:border-ink-600 hover:text-fog-100 active:scale-95 sm:px-3"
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

      <div className="border-t border-ink-800/70 bg-ink-900/40">
        <div className="no-scrollbar mx-auto flex h-11 max-w-[1600px] items-center gap-2.5 overflow-x-auto px-3 md:px-6">
          {isMulti ? (
            <div className="flex shrink-0 items-center gap-1.5">
              {subreddit.split("+").map((part) => (
                <button
                  key={part}
                  type="button"
                  onClick={() => onSubreddit(part)}
                  className="rounded-md border border-ink-700 bg-ink-850 px-2 py-1 font-mono text-[11px] text-fog-300 transition-colors hover:border-white/30 hover:text-ember-400"
                >
                  r/{part}
                </button>
              ))}
            </div>
          ) : about ? (
            <div className="flex min-w-0 shrink-0 items-center gap-2">
              {about.icon ? (
                <img src={about.icon} alt="" className="h-6 w-6 rounded-full bg-ink-700 ring-1 ring-ink-600" />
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
                <span className="hidden min-w-0 truncate text-xs text-fog-600 lg:block">— {about.description}</span>
              )}
            </div>
          ) : (
            <div className="skeleton h-5 w-44 shrink-0 rounded-md" />
          )}
          <span className="mx-1 h-5 w-px shrink-0 bg-ink-700" />
          <div className="flex shrink-0 items-center gap-1.5">
            {POPULAR_SUBS.map((s) => {
              const active = subreddit.toLowerCase() === s.toLowerCase();
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSubreddit(s)}
                  aria-pressed={active}
                  className={`whitespace-nowrap rounded-md border px-2.5 py-1 font-mono text-[11px] transition-[transform,background-color,border-color,color] active:scale-95 ${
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
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-ember-500" />
              {loadedCount} loaded
            </span>
            <button
              type="button"
              onClick={onShuffle}
              aria-label="Random subreddit"
              title="Random subreddit"
              className="grid h-7 w-7 place-items-center rounded-md border border-ink-700 bg-ink-850 text-fog-300 transition-[transform,border-color,color] hover:border-white/30 hover:text-ember-400 active:scale-90"
            >
              <IconDice className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
