import type { SearchSort, TopTime } from "../lib/reddit";
import { TOP_TIMES } from "./TopBar";
import { IconSearch, IconSpinner, IconX } from "./icons";

export type SearchScope = "all" | "sub";

const SEARCH_SORTS: SearchSort[] = ["relevance", "hot", "new", "top", "comments"];

interface SearchStripProps {
  query: string;
  scope: SearchScope;
  currentSub: string;
  onScope: (s: SearchScope) => void;
  sort: SearchSort;
  onSort: (s: SearchSort) => void;
  time: TopTime;
  onTime: (t: TopTime) => void;
  count: number;
  loading: boolean;
  onClear: () => void;
}

const segCls = (on: boolean) =>
  `h-6 rounded px-2 font-mono text-[11px] transition-colors ${
    on ? "bg-ember-500 font-bold text-ink-950" : "text-fog-400 hover:text-fog-100"
  }`;

const selectCls =
  "h-7 rounded-md border border-ink-700 bg-ink-900 px-2 font-mono text-[11px] text-fog-100 outline-none transition-colors hover:border-ink-600 focus:border-ember-500/70";

/** Active-search status bar: query, scope, sort/time, live count, clear. */
export function SearchStrip({
  query,
  scope,
  currentSub,
  onScope,
  sort,
  onSort,
  time,
  onTime,
  count,
  loading,
  onClear,
}: SearchStripProps) {
  return (
    <div className="anim-fade mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-ember-500/25 bg-ember-500/[0.05] px-3.5 py-2.5">
      <span className="flex min-w-0 items-center gap-2">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-ember-500 text-ink-950">
          <IconSearch className="h-3.5 w-3.5" />
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-fog-500">
          searching
        </span>
        <span className="truncate font-display text-sm font-bold text-fog-100">“{query}”</span>
      </span>

      <span className="hidden h-5 w-px bg-ink-700 sm:block" />

      {/* scope: all of reddit vs the current subreddit */}
      <span className="flex items-center gap-0.5 rounded-md border border-ink-700 bg-ink-900 p-0.5">
        <button onClick={() => onScope("all")} className={segCls(scope === "all")}>
          all reddit
        </button>
        <button onClick={() => onScope("sub")} className={segCls(scope === "sub")}>
          r/{currentSub}
        </button>
      </span>

      <label className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-fog-600">
        sort
        <select value={sort} onChange={(e) => onSort(e.target.value as SearchSort)} className={selectCls}>
          {SEARCH_SORTS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>

      {sort === "top" && (
        <select value={time} onChange={(e) => onTime(e.target.value as TopTime)} className={selectCls}>
          {TOP_TIMES.map((t) => (
            <option key={t} value={t}>
              {t === "all" ? "all time" : `past ${t}`}
            </option>
          ))}
        </select>
      )}

      <span className="ml-auto flex items-center gap-2 font-mono text-[11px] text-fog-500">
        {loading ? (
          <IconSpinner className="h-3.5 w-3.5 text-ember-400" />
        ) : (
          <span className="live-dot h-1.5 w-1.5 rounded-full bg-moss-400" />
        )}
        {count} {count === 1 ? "post" : "posts"}
      </span>

      <button
        onClick={onClear}
        className="flex h-7 items-center gap-1.5 rounded-md border border-ink-700 bg-ink-900 px-2.5 font-mono text-[11px] text-fog-300 transition-all hover:border-ember-500/60 hover:text-ember-400 active:scale-95"
        title="Back to the subreddit feed"
      >
        <IconX className="h-3.5 w-3.5" />
        clear
      </button>
    </div>
  );
}
