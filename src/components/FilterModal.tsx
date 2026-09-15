import { useEffect, useState } from "react";
import { IconX } from "./icons";

export interface FeedFilters {
  blacklist: string[];
  mediaOnly: boolean;
}

function Toggle({
  on,
  onChange,
  label,
  hint,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex w-full items-center gap-3 rounded-lg border border-ink-700 bg-ink-850 px-3.5 py-3 text-left transition-colors hover:border-ink-600"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-fog-100">{label}</span>
        <span className="block text-xs text-fog-500">{hint}</span>
      </span>
      <span
        className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
          on ? "bg-ember-500" : "bg-ink-700"
        }`}
      >
        <span
          className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-fog-100 shadow transition-transform duration-200 ${
            on ? "translate-x-4" : ""
          }`}
        />
      </span>
    </button>
  );
}

export function FilterModal({
  open,
  onClose,
  filters,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  filters: FeedFilters;
  onChange: (f: FeedFilters) => void;
}) {
  const [draft, setDraft] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const addDraft = () => {
    const value = draft.trim().replace(/^r\//i, "").toLowerCase();
    if (!value) return;
    if (!filters.blacklist.includes(value)) {
      onChange({ ...filters, blacklist: [...filters.blacklist, value] });
    }
    setDraft("");
  };

  return (
    <div
      className="anim-fade fixed inset-0 z-[70] grid place-items-center bg-ink-950/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="anim-pop w-full max-w-md rounded-xl border border-ink-700 bg-ink-900 p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-extrabold tracking-tight">Feed filters</h2>
          <button
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-md border border-ink-700 text-fog-300 transition-all hover:border-ink-600 hover:text-fog-100 active:scale-90"
          >
            <IconX className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-2">
          <Toggle
            on={filters.mediaOnly}
            onChange={(v) => onChange({ ...filters, mediaOnly: v })}
            label="Media posts only"
            hint="Hide text posts and plain external links — keep the scroll visual."
          />
        </div>

        <div className="mt-5">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-fog-500">
            Blocked subreddits
          </p>
          <div className="mt-2 flex gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addDraft()}
              placeholder="type a subreddit, press enter"
              spellCheck={false}
              className="h-9 min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-850 px-3 font-mono text-[13px] text-fog-100 outline-none transition-colors placeholder:text-fog-600 focus:border-ember-500/70"
            />
            <button
              onClick={addDraft}
              className="h-9 rounded-lg bg-ember-500 px-3.5 text-sm font-bold text-ink-950 transition-all hover:bg-ember-400 active:scale-95"
            >
              Block
            </button>
          </div>

          {filters.blacklist.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {filters.blacklist.map((b) => (
                <span
                  key={b}
                  className="group flex items-center gap-1.5 rounded-md border border-ink-700 bg-ink-850 py-1 pl-2.5 pr-1.5 font-mono text-[11px] text-fog-300"
                >
                  r/{b}
                  <button
                    onClick={() =>
                      onChange({ ...filters, blacklist: filters.blacklist.filter((x) => x !== b) })
                    }
                    className="grid h-4.5 w-4.5 place-items-center rounded text-fog-600 transition-colors hover:bg-ember-500/20 hover:text-ember-400"
                    title={`Unblock r/${b}`}
                  >
                    <IconX className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="mt-3 font-mono text-[11px] text-fog-600">nothing blocked yet</p>
          )}
        </div>

        <div className="mt-6 flex items-center justify-between">
          <button
            onClick={() => onChange({ blacklist: [], mediaOnly: true })}
            className="font-mono text-[11px] text-fog-500 underline-offset-4 transition-colors hover:text-fog-300 hover:underline"
          >
            reset everything
          </button>
          <button
            onClick={onClose}
            className="h-9 rounded-lg bg-ember-500 px-5 text-sm font-bold text-ink-950 transition-all hover:bg-ember-400 active:scale-95"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
