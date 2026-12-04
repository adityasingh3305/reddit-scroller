/**
 * Tiny History-API router for ScrollX.
 *
 * Why query-string URLs (`/?r=aww&post=abc`) instead of path URLs (`/r/aww/abc`)?
 * The app ships as a single static index.html. Query-string URLs always resolve
 * to that file on ANY static host / sub-path / preview server, so direct loads and
 * refreshes work on every route with zero server rewrites.
 *
 * Contract (see README-NAV.md):
 *   list      ?r=<sub>&sort=..&t=..
 *   search    ?r=<sub>&q=<text>&scope=sub|global&sort=..&t=..
 *   player    <list|search>&post=<id>
 *   comments  <player>&comments=<id>
 *   filters   <list|search>&modal=filters
 */
import { useSyncExternalStore } from "react";
import type { FeedSort, SearchScope, TimeRange } from "./reddit";

export interface Route {
  r?: string;
  sort?: FeedSort;
  t?: TimeRange;
  q?: string;
  scope?: SearchScope;
  post?: string;
  comments?: string;
  modal?: "filters";
}

export type NavType = "init" | "push" | "replace" | "pop";

interface HState {
  /** how many entries deep WE pushed in this tab session (0 = first entry we own) */
  sx: number;
  /** unique id of this history entry; used to key saved scroll positions */
  key: string;
}

export interface NavSnapshot {
  route: Route;
  type: NavType;
  key: string;
  /** scroll position saved for this entry (only meaningful for init/pop) */
  savedY: number;
  seq: number;
}

const SORTS = ["hot", "new", "top", "relevance"];
const RANGES = ["day", "week", "month", "year", "all"];
const SCROLL_PREFIX = "sx:scroll:";

/* ------------------------------ URL <-> Route ------------------------------ */

export function parseRoute(search: string): Route {
  const p = new URLSearchParams(search);
  const route: Route = {};
  const r = p.get("r")?.trim();
  if (r) route.r = r;
  const sort = p.get("sort");
  if (sort && SORTS.includes(sort)) route.sort = sort as FeedSort;
  const t = p.get("t");
  if (t && RANGES.includes(t)) route.t = t as TimeRange;
  const q = p.get("q")?.trim();
  if (q) {
    route.q = q;
    route.scope = p.get("scope") === "global" ? "global" : "sub";
  }
  const post = p.get("post");
  if (post) route.post = post;
  const comments = p.get("comments");
  if (comments && post) route.comments = comments;
  if (p.get("modal") === "filters" && !post) route.modal = "filters";
  return route;
}

export function buildUrl(route: Route): string {
  const p = new URLSearchParams();
  if (route.r) p.set("r", route.r);
  if (route.q) {
    p.set("q", route.q);
    p.set("scope", route.scope ?? "sub");
  }
  if (route.sort) p.set("sort", route.sort);
  if (route.t) p.set("t", route.t);
  if (route.post) p.set("post", route.post);
  if (route.post && route.comments) p.set("comments", route.comments);
  if (route.modal && !route.post) p.set("modal", route.modal);
  const qs = p.toString();
  return location.pathname + (qs ? `?${qs}` : "");
}

/** The view this one sits on top of (undefined for the list / search root views). */
export function parentOf(route: Route): Route | undefined {
  if (route.comments) return { ...route, comments: undefined };
  if (route.post) return { ...route, post: undefined };
  if (route.modal) return { ...route, modal: undefined };
  return undefined;
}

/* --------------------------------- state --------------------------------- */

const listeners = new Set<() => void>();
let seq = 0;
let snap: NavSnapshot;
let restoring = false;

const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function readState(): HState {
  const s = history.state as Partial<HState> | null;
  if (s && typeof s.sx === "number" && typeof s.key === "string") return s as HState;
  // Entry we did not create (first load, or a hash-only entry): adopt it in place.
  const fresh: HState = { sx: 0, key: rid() };
  try {
    history.replaceState(fresh, "", location.href);
  } catch {
    /* sandboxed iframe */
  }
  return fresh;
}

function loadScroll(key: string): number {
  try {
    return Number(sessionStorage.getItem(SCROLL_PREFIX + key)) || 0;
  } catch {
    return 0;
  }
}

function saveScroll() {
  if (restoring || typeof window === "undefined") return;
  try {
    const key = readState().key;
    sessionStorage.setItem(SCROLL_PREFIX + key, String(Math.round(window.scrollY)));
  } catch {
    /* private mode */
  }
}

function makeSnapshot(type: NavType): NavSnapshot {
  const st = readState();
  const savedY = type === "pop" || type === "init" ? loadScroll(st.key) : 0;
  // While we wait to restore a deep scroll position, don't let the temporary
  // scroll-to-top (feed reset) overwrite the value we are about to restore.
  if (type === "pop" || type === "init") restoring = savedY > 0;
  else if (type === "push") restoring = false;
  return { route: parseRoute(location.search), type, key: st.key, savedY, seq: ++seq };
}

function emit(type: NavType) {
  snap = makeSnapshot(type);
  listeners.forEach((l) => l());
}

/* --------------------------------- actions -------------------------------- */

/** Create a NEW history entry (Back returns to the current one). */
export function push(route: Route) {
  const url = buildUrl(route);
  if (url === location.pathname + location.search) return replace(route);
  saveScroll();
  const next: HState = { sx: readState().sx + 1, key: rid() };
  history.pushState(next, "", url);
  emit("push");
}

/** Rewrite the CURRENT entry (Back skips this refinement). */
export function replace(route: Route) {
  const cur = readState();
  history.replaceState(cur, "", buildUrl(route));
  emit("replace");
}

/**
 * Leave an overlay/child view. If we created the entry underneath (sx > 0) use real
 * Back so the history list stays honest; if this is the first entry we own
 * (deep link / refresh into a child view) there is nothing to go back to inside
 * the app, so replace with the parent route instead of exiting to the previous site.
 */
export function closeTo(parent: Route) {
  if (readState().sx > 0) {
    // After landing on the entry underneath, reconcile it with the intended parent
    // (e.g. sort changed while the filters modal was open) without adding an entry.
    const reconcile = () => {
      window.removeEventListener("popstate", reconcile);
      if (buildUrl(parent) !== location.pathname + location.search) replace(parent);
    };
    window.addEventListener("popstate", reconcile);
    history.back();
  } else {
    replace(parent);
  }
}

export function current(): Route {
  return snap.route;
}

/**
 * Make the landing URL explicit (e.g. "/" -> "/?r=aww&sort=hot&t=week") BEFORE the app
 * renders, by rewriting the first entry in place. Every later push then has an
 * identical parent entry, so Back never has to touch the URL.
 */
export function canonicalizeInitial(fn: (route: Route) => Route) {
  const next = buildUrl(fn(snap.route));
  if (next !== location.pathname + location.search) {
    history.replaceState(readState(), "", next);
    snap = makeSnapshot("init");
  }
}

export function endRestore() {
  restoring = false;
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function getSnapshot(): NavSnapshot {
  return snap;
}

export function useNav(): NavSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useRoute(): Route {
  return useNav().route;
}

/* ---------------------------------- init ---------------------------------- */

let scrollTimer = 0;

export function initNav() {
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  snap = makeSnapshot("init");
  window.addEventListener("popstate", () => emit("pop"));
  window.addEventListener(
    "scroll",
    () => {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(saveScroll, 120);
    },
    { passive: true }
  );
  window.addEventListener("pagehide", saveScroll);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveScroll();
  });
}

// Initialise at import time so the first render already sees the URL.
if (typeof window !== "undefined") initNav();
