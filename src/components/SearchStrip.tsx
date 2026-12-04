import type { SearchScope } from "../lib/reddit";
import { IconGlobe, IconSearch, IconSpinner, IconX } from "./icons";

interface SearchStripProps {
  query: string;
  sub: string;
  scope: SearchScope;
  count: number;
  loading: boolean;
  onToggleScope: () => void;
  onClear: () => void;
}

export function SearchStrip({
  query,
  sub,
  scope,
  count,
  loading,
  onToggleScope,
  onClear,
}: SearchStripProps) {
  const isGlobal = scope === "global";

  return (
    <div className="anim-fade mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 border border-white/20 bg-ember-500/[0.05] px-3.5 py-2.5">
      <span className="flex min-w-0 items-center gap-2">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-ember-500 text-ink-950">
          {isGlobal ? <IconGlobe className="h-3.5 w-3.5" /> : <IconSearch className="h-3.5 w-3.5" />}
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-fog-500">
          {isGlobal ? "all of reddit" : `titles in r/${sub}`}
        </span>
        <span className="truncate font-display text-sm font-bold text-fog-100">“{query}”</span>
      </span>
      <span className="ml-auto flex flex-wrap items-center gap-2.5">
        <span
          aria-live="polite"
          className="flex items-center gap-1.5 whitespace-nowrap font-mono text-[11px] text-fog-500"
        >
          {loading && <IconSpinner className="h-3.5 w-3.5 text-ember-400" />}
          {count} {count === 1 ? "result" : "results"}
        </span>
        <button
          type="button"
          onClick={onToggleScope}
          className="flex h-7 items-center gap-1.5 rounded-md border border-ink-700 bg-ink-900 px-2.5 font-mono text-[11px] text-fog-300 transition-colors hover:border-white/30 hover:text-fog-100"
        >
          {isGlobal ? `limit to r/${sub}` : "search all of reddit"}
        </button>
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear search"
          className="flex h-7 items-center gap-1.5 rounded-md border border-ink-700 bg-ink-900 px-2.5 font-mono text-[11px] text-fog-300 transition-colors hover:border-white/30 hover:text-fog-100"
        >
          <IconX className="h-3 w-3" />
          clear
        </button>
      </span>
    </div>
  );
}
