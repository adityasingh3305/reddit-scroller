import { useEffect, useId, useRef, useState } from "react";
import type { FeedSort, TimeRange } from "../lib/reddit";
import * as nav from "../lib/nav";
import {
  IconCheck,
  IconChevronDown,
  IconClock,
  IconFlame,
  IconSparkles,
  IconTrendUp,
} from "./icons";

export const TIME_RANGE_LABELS: Record<TimeRange, string> = {
  day: "past 24h",
  week: "past week",
  month: "past month",
  year: "past year",
  all: "all time",
};

export const SORT_OPTIONS: Array<{
  id: FeedSort;
  label: string;
  hint: string;
  Icon: typeof IconFlame;
}> = [
  { id: "hot", label: "Hot", hint: "Trending (score + recency)", Icon: IconFlame },
  { id: "new", label: "New", hint: "Latest posts first", Icon: IconClock },
  { id: "top", label: "Top", hint: "Highest scored posts", Icon: IconTrendUp },
  { id: "relevance", label: "Relevance", hint: "Best match & engagement", Icon: IconSparkles },
];

export const TIME_OPTIONS: Array<{
  id: TimeRange;
  shortLabel: string;
  label: string;
}> = [
  { id: "day", shortLabel: "24h", label: "Past 24 hours" },
  { id: "week", shortLabel: "7d", label: "Past week" },
  { id: "month", shortLabel: "30d", label: "Past month" },
  { id: "year", shortLabel: "1y", label: "Past year" },
  { id: "all", shortLabel: "All", label: "All time" },
];

export function describeFeed(sort: FeedSort, timeRange: TimeRange, searching: boolean): string {
  if (sort === "new") return "latest posts";
  if (sort === "hot") return "hot posts";
  if (sort === "top") return `top posts · ${TIME_RANGE_LABELS[timeRange]}`;
  return searching
    ? `most relevant · ${TIME_RANGE_LABELS[timeRange]}`
    : `best engagement · ${TIME_RANGE_LABELS[timeRange]}`;
}

function useDropdownDismiss(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onCloseRef.current();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    const unsubscribe = nav.subscribe(() => onCloseRef.current()); // Back/Forward dismisses the menu
    return () => {
      unsubscribe();
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return ref;
}

export function SortDropdown({
  value,
  onChange,
  compact = false,
}: {
  value: FeedSort;
  onChange: (sort: FeedSort) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const listboxId = useId();
  const ref = useDropdownDismiss(open, () => setOpen(false));
  const current = SORT_OPTIONS.find((o) => o.id === value) ?? SORT_OPTIONS[0];
  const CurrentIcon = current.Icon;

  return (
    <div ref={ref} className={`relative ${compact ? "" : "w-full"} ${open ? "z-30" : ""}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={`Sort posts: ${current.label}`}
        className={
          compact
            ? "flex h-9 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900 px-2.5 font-mono text-[12px] font-bold text-fog-100 transition-colors hover:border-ink-600 active:scale-95"
            : "flex h-10 w-full items-center gap-2.5 rounded-lg border border-ink-700 bg-ink-850 px-3 text-left transition-colors hover:border-ink-600"
        }
      >
        <CurrentIcon className="h-3.5 w-3.5 shrink-0 text-ember-400" />
        <span className={compact ? "" : "flex-1 text-sm font-bold text-fog-100"}>
          {current.label}
        </span>
        <IconChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-fog-500 transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Sort posts"
          className={`anim-pop absolute top-full z-50 mt-1.5 overflow-hidden rounded-lg border border-ink-700 bg-ink-850 p-1 shadow-(--shadow-overlay-sm) ${
            compact ? "right-0 w-52" : "inset-x-0"
          }`}
        >
          {SORT_OPTIONS.map(({ id, label, hint, Icon }) => {
            const selected = id === value;
            return (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(id);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors ${
                  selected ? "bg-ink-800 text-fog-100" : "text-fog-300 hover:bg-ink-800/60 hover:text-fog-100"
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${selected ? "text-ember-500" : "text-fog-500"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-bold leading-tight">{label}</span>
                  <span className="block text-[11px] text-fog-500">{hint}</span>
                </span>
                {selected && <IconCheck className="h-3.5 w-3.5 shrink-0 text-ember-500" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TimeRangeDropdown({
  value,
  onChange,
  compact = false,
}: {
  value: TimeRange;
  onChange: (range: TimeRange) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const listboxId = useId();
  const ref = useDropdownDismiss(open, () => setOpen(false));
  const current = TIME_OPTIONS.find((o) => o.id === value) ?? TIME_OPTIONS[1];

  return (
    <div ref={ref} className={`relative ${compact ? "" : "w-full"} ${open ? "z-30" : ""}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={`Time range: ${current.label}`}
        title={`Time range: ${current.label}`}
        className={
          compact
            ? "flex h-9 items-center gap-1 rounded-lg border border-ink-700 bg-ink-900 px-2.5 font-mono text-[11px] font-bold text-fog-300 transition-colors hover:border-ink-600 hover:text-fog-100 active:scale-95"
            : "flex h-10 w-full items-center gap-2.5 rounded-lg border border-ink-700 bg-ink-850 px-3 text-left transition-colors hover:border-ink-600"
        }
      >
        <span className={compact ? "" : "flex-1 text-sm font-bold text-fog-100"}>
          {compact ? current.shortLabel : current.label}
        </span>
        <IconChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-fog-500 transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Time range"
          className={`anim-pop absolute top-full z-50 mt-1.5 overflow-hidden rounded-lg border border-ink-700 bg-ink-850 p-1 shadow-(--shadow-overlay-sm) ${
            compact ? "right-0 w-40" : "inset-x-0"
          }`}
        >
          {TIME_OPTIONS.map(({ id, shortLabel, label }) => {
            const selected = id === value;
            return (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(id);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors ${
                  selected
                    ? "bg-ink-800 font-bold text-fog-100"
                    : "text-fog-300 hover:bg-ink-800/60 hover:text-fog-100"
                }`}
              >
                <span>{label}</span>
                <span className="flex items-center gap-1.5 font-mono text-[10px] text-fog-500">
                  {shortLabel}
                  {selected && <IconCheck className="h-3.5 w-3.5 text-ember-500" />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
