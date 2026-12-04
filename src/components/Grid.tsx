import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { RedditPost } from "../lib/reddit";
import {
  buildSourceList,
  clampRatio,
  cleanUrl,
  fmtDuration,
  fmtScore,
  gridThumb,
  timeAgo,
  type MediaInfo,
} from "../lib/media";
import {
  IconAlert,
  IconArrowUp,
  IconChevronLeft,
  IconChevronRight,
  IconComment,
  IconExternal,
  IconImages,
  IconLink,
  IconPlay,
} from "./icons";

/* touch devices get no hover — never mount preview players there
   (iOS emulates a mouseenter on tap, which would waste a request) */
const CAN_HOVER =
  typeof window === "undefined" ? false : window.matchMedia("(hover: hover)").matches;

const isRedditMediaUrl = (u?: string) => !!u && /redd\.it|redditmedia\.com/i.test(u);

const isDeletedPlaceholder = (el: HTMLImageElement) =>
  (el.naturalWidth === 130 && el.naturalHeight === 60) ||
  (el.naturalWidth === 161 && el.naturalHeight === 81);

/** Crisp grid thumbnail loader with cache check, original fallback, and deleted-image detection. */
function ThumbLayers({
  full,
  fallback,
  onDead,
  hideOnError = false,
}: {
  full: string;
  fallback?: string;
  onDead?: () => void;
  hideOnError?: boolean;
}) {
  const [src, setSrc] = useState(full);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const prevFullRef = useRef(full);
  const firedRef = useRef(false);

  if (prevFullRef.current !== full) {
    prevFullRef.current = full;
    setSrc(full);
    setLoaded(false);
    firedRef.current = false;
  }

  const fireDead = () => {
    if (!firedRef.current) {
      firedRef.current = true;
      onDead?.();
    }
  };

  useEffect(() => {
    const el = imgRef.current;
    if (!el || !el.complete) return;
    if (el.naturalWidth > 0) {
      if (isDeletedPlaceholder(el)) fireDead();
      else setLoaded(true);
    } else {
      if (fallback && src !== fallback) {
        setSrc(fallback);
      } else if (hideOnError) {
        fireDead();
      }
    }
  }, [src, fallback, hideOnError]);

  return (
    <img
      ref={imgRef}
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={(e) => {
        if (isDeletedPlaceholder(e.currentTarget)) {
          fireDead();
          return;
        }
        setLoaded(true);
      }}
      onError={() => {
        if (fallback && src !== fallback) {
          setSrc(fallback);
          return;
        }
        if (hideOnError) fireDead();
      }}
      className={`absolute inset-0 h-full w-full select-none object-cover transition-opacity duration-200 [@media(hover:hover)]:group-hover:scale-[1.04] ${
        loaded ? "opacity-100" : "opacity-0"
      }`}
    />
  );
}

/** Muted hover-preview player: direct MP4 ladder, HLS when that's all there is. */
function HoverVideo({ media }: { media: MediaInfo }) {
  const ref = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<{ destroy: () => void } | null>(null);
  const modeRef = useRef<"hls" | "direct">("direct");
  const sources = useMemo(() => buildSourceList(media), [media]);
  const [idx, setIdx] = useState(0);
  const [dead, setDead] = useState(false);
  const [ready, setReady] = useState(false);
  const useHls = idx === 0 && !!media.hlsSource;

  const advance = useCallback(() => {
    hlsRef.current?.destroy();
    hlsRef.current = null;
    setIdx((i) => {
      if (i + 1 < sources.length) return i + 1;
      setDead(true);
      return i;
    });
  }, [sources.length]);

  useEffect(() => {
    const video = ref.current;
    if (!video || dead) return;
    let disposed = false;
    if (useHls) {
      modeRef.current = "hls";
      const hlsUrl = cleanUrl(media.hlsSource);
      import("hls.js")
        .then((mod) => {
          if (disposed) return;
          const Hls = mod.default;
          if (Hls.isSupported()) {
            const hls = new Hls({
              enableWorker: true,
              capLevelToPlayerSize: true,
              maxBufferLength: 10,
            });
            hlsRef.current = hls;
            hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
            hls.on(Hls.Events.ERROR, (_e, d) => {
              if (d.fatal && !disposed) advance();
            });
            hls.loadSource(hlsUrl);
            hls.attachMedia(video);
          } else {
            modeRef.current = "direct"; // Safari plays HLS natively
            video.src = hlsUrl;
            video.play().catch(() => {});
          }
        })
        .catch(() => {
          if (!disposed) advance();
        });
    } else {
      modeRef.current = "direct";
      video.src = sources[idx] ?? "";
      video.play().catch(() => {});
    }
    return () => {
      disposed = true;
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.pause();
    };
  }, [idx, useHls, dead, media, sources, advance]);

  if (dead) return null;

  return (
    <video
      ref={ref}
      muted
      loop
      playsInline
      preload="metadata"
      className={`absolute inset-0 z-[5] h-full w-full object-cover transition-opacity duration-300 ${
        ready ? "opacity-100" : "opacity-0"
      }`}
      onCanPlay={() => setReady(true)}
      onError={() => {
        if (modeRef.current === "direct") advance();
      }}
    />
  );
}

interface HomeGridProps {
  posts: RedditPost[];
  mediaMap: Map<string, MediaInfo | null>;
  initialLoading: boolean;
  error: "rate" | "network" | null;
  onRetry: () => void;
  onOpen: (index: number) => void;
  onMediaDead?: (postId: string) => void;
  emptyTitle?: string;
  emptyHint?: string;
}

function GridCard({
  post,
  media,
  index,
  onOpen,
  onMediaDead,
}: {
  post: RedditPost;
  media: MediaInfo | null;
  index: number;
  onOpen: (i: number) => void;
  onMediaDead?: (postId: string) => void;
}) {
  const [hover, setHover] = useState(false);
  const [frame, setFrame] = useState(0);

  const items = media?.gallery ?? [];
  const isGallery = media?.kind === "gallery" && items.length > 1;
  const frameIdx = Math.min(frame, Math.max(0, items.length - 1));

  /* Card geometry locks to the FIRST frame — paging never resizes the card
     or reflows the masonry; other frames are object-cover cropped to fit. */
  const base = useMemo(() => {
    if (isGallery) {
      const f = items[0];
      const url = f.kind === "video" ? f.previewUrl || f.displayUrl : f.displayUrl || f.source;
      const fallback = f.kind === "image" && f.source !== url ? f.source : undefined;
      return { url, fallback, w: f.w, h: f.h };
    }
    const t = gridThumb(media, post);
    const fallback =
      t?.url && media?.kind === "image" && media.src !== t.url
        ? media.src
        : t?.url && media?.kind === "video" && media.poster && media.poster !== t.url
          ? media.poster
          : undefined;
    return { url: t?.url, fallback, w: t?.w, h: t?.h };
  }, [isGallery, items, media, post]);

  const ratio = clampRatio(base.w, base.h) ?? (media?.kind === "video" ? 16 / 10 : 1);

  /* hover-preview media for gallery video frames (stable identities) */
  const frameMediaMap = useMemo(() => {
    const m = new Map<number, MediaInfo>();
    items.forEach((g, i) => {
      if (g.kind === "video")
        m.set(i, {
          kind: "video",
          src: g.source,
          hlsSource: g.hlsSource,
          poster: g.previewUrl || undefined,
          w: g.w,
          h: g.h,
          duration: g.duration,
        });
    });
    return m;
  }, [items]);

  /* the muted preview that plays on hover for single-video posts */
  const hoverMedia = useMemo<MediaInfo | null>(() => {
    if (!hover || isGallery) return null;
    if (media?.kind === "video") return media;
    return null;
  }, [hover, isGallery, media]);

  /* off-reddit media origin (redgifs / imgur / gfycat …) */
  const host = typeof post.domain === "string" ? post.domain : "";
  const hostLabel =
    media && host && !host.includes("reddit") && !host.endsWith("redd.it")
      ? host.split(".").slice(-2, -1)[0] || host
      : null;

  const step = (dir: number) => (e: ReactMouseEvent) => {
    e.stopPropagation();
    setFrame((f) => (f + dir + items.length) % items.length);
  };

  /* only first-timers get the reveal — re-distributions never replay it */
  const isNew = !seenIds.has(post.id);
  useEffect(() => {
    seenIds.add(post.id);
  }, [post.id]);

  return (
    <article
      className={`sx-card-offscreen group cursor-pointer ${isNew ? "card-reveal" : ""}`}
      style={isNew ? { animationDelay: `${(index % 12) * 35}ms` } : undefined}
      onClick={() => onOpen(index)}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div className="relative overflow-hidden rounded-none border border-ink-700/70 bg-ink-850 transition-[transform,border-color] duration-300 [@media(hover:hover)]:group-hover:-translate-y-0.5 [@media(hover:hover)]:group-hover:border-white/30">
        <div className="relative w-full overflow-hidden" style={{ aspectRatio: String(ratio) }}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpen(index);
            }}
            aria-label={`Open ${post.title || "post"} in reel`}
            className="absolute inset-0 z-[15] cursor-pointer bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/85"
          />
          {isGallery ? (
            /* only mount the visible frame and its immediate neighbors so large
               galleries don't keep dozens of <img> elements decoded in the grid */
            items.map((g, i) => {
              const dist = Math.min(Math.abs(i - frameIdx), items.length - Math.abs(i - frameIdx));
              if (dist > 1) return null;
              const isActive = i === frameIdx;
              return (
                <div
                  key={i}
                  className={`absolute inset-0 transition-[transform,opacity] duration-500 ease-out ${
                    isActive
                      ? "z-[2] scale-100 opacity-100"
                      : "z-[1] scale-[1.045] opacity-0"
                  }`}
                >
                  {g.kind === "video" ? (
                    g.previewUrl ? (
                      <>
                        <ThumbLayers
                          full={g.previewUrl}
                          hideOnError={isRedditMediaUrl(g.previewUrl)}
                          onDead={i === 0 ? () => onMediaDead?.(post.id) : undefined}
                        />
                        {CAN_HOVER && hover && isActive && frameMediaMap.get(i) && (
                          <HoverVideo media={frameMediaMap.get(i)!} />
                        )}
                      </>
                    ) : (
                      <div className="grid h-full w-full place-items-center bg-ink-800 text-fog-600">
                        <IconPlay className="h-6 w-6" />
                      </div>
                    )
                  ) : (
                    <ThumbLayers
                      full={g.displayUrl || g.source}
                      fallback={g.displayUrl && g.source !== g.displayUrl ? g.source : undefined}
                      hideOnError={isRedditMediaUrl(g.displayUrl || g.source)}
                      onDead={i === 0 ? () => onMediaDead?.(post.id) : undefined}
                    />
                  )}
                </div>
              );
            })
          ) : base.url ? (
            <ThumbLayers
              full={base.url}
              fallback={base.fallback}
              hideOnError={isRedditMediaUrl(base.url)}
              onDead={() => onMediaDead?.(post.id)}
            />
          ) : (
            <div className="grid h-full w-full place-items-center text-fog-600">
              <IconLink className="h-6 w-6" />
            </div>
          )}
          {CAN_HOVER && hoverMedia && <HoverVideo key={hoverMedia.src} media={hoverMedia} />}
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[6] h-16 bg-gradient-to-t from-ink-950/90 to-transparent" />

        <span className="absolute left-2 top-2 z-10 rounded border border-white/5 bg-ink-950/75 px-1.5 py-0.5 font-mono text-[10px] text-fog-300">
          r/{post.subreddit}
        </span>

        {isGallery && (
          <span className="absolute right-2 top-2 z-10 rounded border border-white/5 bg-ink-950/75 px-1.5 py-0.5 font-mono text-[10px] text-fog-100">
            {frameIdx + 1}/{items.length}
          </span>
        )}

        {hostLabel && (
          <span className="absolute bottom-2 left-2 z-10 rounded border border-white/20 bg-ink-950/75 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-ember-300">
            {hostLabel}
          </span>
        )}

        {media?.kind === "video" && (
          <span className="absolute bottom-2 right-2 z-10 flex items-center gap-1 rounded border border-white/5 bg-ink-950/75 px-1.5 py-0.5 font-mono text-[10px] text-fog-100">
            {hoverMedia ? (
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-ember-500" />
            ) : (
              <IconPlay className="h-2.5 w-2.5 text-ember-400" />
            )}
            {fmtDuration(media.duration) || "video"}
          </span>
        )}
        {media?.kind === "gallery" && (
          <span className="absolute bottom-2 right-2 z-10 flex items-center gap-1.5 rounded border border-white/5 bg-ink-950/75 px-1.5 py-0.5 font-mono text-[10px] text-fog-100">
            <span className="flex items-center gap-1">
              <IconImages className="h-3 w-3 text-gold-400" />
              {media.gallery?.length}
            </span>
            {(() => {
              const videos = media.gallery?.filter((g) => g.kind === "video").length ?? 0;
              return videos > 0 ? (
                <span className="flex items-center gap-0.5 text-ember-400">
                  <IconPlay className="h-2.5 w-2.5" />
                  {videos}
                </span>
              ) : null;
            })()}
          </span>
        )}
        {media?.kind === "external" && (
          <span className="absolute bottom-2 right-2 z-10 flex items-center gap-1 rounded border border-white/5 bg-ink-950/75 px-1.5 py-0.5 font-mono text-[10px] text-fog-300">
            <IconExternal className="h-3 w-3" />
            link
          </span>
        )}

        {isGallery && (
          <>
            <button
              type="button"
              onClick={step(-1)}
              aria-label="Previous frame"
              className="absolute left-1.5 top-1/2 z-20 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full border border-white/10 bg-ink-950/75 text-fog-100 opacity-0 transition-[transform,opacity,background-color,border-color,color] duration-200 [@media(hover:hover)]:group-hover:opacity-100 hover:border-white/30 hover:bg-ember-500 hover:text-ink-950 active:scale-90 [@media(pointer:coarse)]:opacity-80"
            >
              <IconChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={step(1)}
              aria-label="Next frame"
              className="absolute right-1.5 top-1/2 z-20 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full border border-white/10 bg-ink-950/75 text-fog-100 opacity-0 transition-[transform,opacity,background-color,border-color,color] duration-200 [@media(hover:hover)]:group-hover:opacity-100 hover:border-white/30 hover:bg-ember-500 hover:text-ink-950 active:scale-90 [@media(pointer:coarse)]:opacity-80"
            >
              <IconChevronRight className="h-3.5 w-3.5" />
            </button>

            <div className="absolute bottom-2 left-1/2 z-20 flex -translate-x-1/2 items-center gap-0.5">
              {items.map((g, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFrame(i);
                  }}
                  aria-label={`Go to frame ${i + 1}`}
                  className="grid h-6 w-6 place-items-center"
                >
                  <span
                    className={`block transition-[width,transform,background-color] duration-300 ${
                      g.kind === "video"
                        ? "h-1.5 w-1.5 rotate-45 rounded-[1px]"
                        : "h-1 rounded-full"
                    } ${
                      i === frameIdx
                        ? g.kind === "video"
                          ? "scale-125 bg-ember-500"
                          : "w-3.5 bg-ember-500"
                        : g.kind === "video"
                          ? "bg-white/60"
                          : "w-1 bg-white/50"
                    }`}
                  />
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="px-1 pt-2">
        <h3 className="line-clamp-2 text-[13.5px] font-medium leading-snug text-fog-100 transition-colors group-hover:text-ember-300">
          {post.title}
        </h3>
        <div className="mt-1.5 flex items-center gap-3 font-mono text-[10.5px] text-fog-500">
          <span className="flex items-center gap-1">
            <IconArrowUp className="h-3 w-3 text-ember-500/80" />
            {fmtScore(post.score)}
          </span>
          <span className="flex items-center gap-1">
            <IconComment className="h-3 w-3" />
            {fmtScore(post.num_comments ?? 0)}
          </span>
          <span className="ml-auto">{timeAgo(post.created_utc)}</span>
        </div>
      </div>
    </article>
  );
}

/* post ids that already revealed once — relayouts must not replay the animation */
const seenIds = new Set<string>();

const SKELETON_ASPECTS = ["3/4", "1/1", "4/3", "9/13", "16/11", "3/4", "1/1", "4/5", "16/10", "3/4", "1/1", "4/3"];

/* ------------------------- masonry columns ------------------------- */
/* CSS `columns` re-balances every item when a page is appended, which makes
   on-screen cards jump between columns. Instead we distribute cards into
   fixed vertical stacks with a shortest-column heuristic — deterministic,
   so existing cards never move when new ones arrive. */

const BREAKPOINTS = [
  { query: "(min-width: 1536px)", count: 5 },
  { query: "(min-width: 1280px)", count: 4 },
  { query: "(min-width: 640px)", count: 3 },
];

function columnCount(): number {
  for (const b of BREAKPOINTS) if (window.matchMedia(b.query).matches) return b.count;
  return 2;
}

function useColumnCount(): number {
  const [count, setCount] = useState(columnCount);
  useEffect(() => {
    const lists = BREAKPOINTS.map((b) => window.matchMedia(b.query));
    const update = () => setCount(columnCount());
    lists.forEach((l) => l.addEventListener("change", update));
    return () => lists.forEach((l) => l.removeEventListener("change", update));
  }, []);
  return count;
}

interface RenderItem {
  key: string;
  type: "card" | "skeleton";
  post?: RedditPost;
  media?: MediaInfo | null;
  gi?: number;
  aspect?: string;
}

function buildColumns(
  posts: RedditPost[],
  mediaMap: Map<string, MediaInfo | null>,
  cols: number,
  loading: boolean
): RenderItem[][] {
  const columns: RenderItem[][] = Array.from({ length: cols }, () => []);
  const heights = new Array(cols).fill(0);

  posts.forEach((post, gi) => {
    const media = mediaMap.get(post.id) ?? null;
    const t = gridThumb(media, post);
    const ratio = clampRatio(t?.w, t?.h) ?? (media?.kind === "video" ? 1.6 : 1);
    let shortest = 0;
    for (let i = 1; i < cols; i++) if (heights[i] < heights[shortest]) shortest = i;
    columns[shortest].push({ key: post.id, type: "card", post, media, gi });
    heights[shortest] += 1 / ratio + 0.42; // media height + title/meta block
  });

  /* shimmer placeholders hang off the column bottoms while the next page loads */
  if (loading && posts.length > 0) {
    columns.forEach((col, i) => {
      col.push({
        key: `sk-${i}`,
        type: "skeleton",
        aspect: SKELETON_ASPECTS[(posts.length + i) % SKELETON_ASPECTS.length],
      });
    });
  }
  return columns;
}

function SkeletonBlock({ aspect }: { aspect: string }) {
  return (
    <div className="anim-fade">
      <div className="skeleton rounded-none" style={{ aspectRatio: aspect.replace("/", " / ") }} />
      <div className="skeleton mt-2 h-3.5 w-4/5 rounded" />
      <div className="skeleton mt-1.5 h-3 w-1/2 rounded" />
    </div>
  );
}

export function HomeGrid({
  posts,
  mediaMap,
  initialLoading,
  error,
  onRetry,
  onOpen,
  onMediaDead,
  emptyTitle,
  emptyHint,
}: HomeGridProps) {
  const cols = useColumnCount();
  const columns = useMemo(
    () => buildColumns(posts, mediaMap, cols, initialLoading),
    [posts, mediaMap, cols, initialLoading]
  );

  if (initialLoading && posts.length === 0) {
    return (
      <div className="flex items-start gap-3 sm:gap-4">
        {Array.from({ length: cols }, (_, ci) => (
          <div key={ci} className="flex min-w-0 flex-1 flex-col gap-3 sm:gap-4">
            {SKELETON_ASPECTS.filter((_, i) => i % cols === ci).map((a, i) => (
              <SkeletonBlock key={i} aspect={a} />
            ))}
          </div>
        ))}
      </div>
    );
  }

  if (error && posts.length === 0) {
    const rate = error === "rate";
    return (
      <div className="anim-fade mx-auto max-w-md py-24 text-center">
        <IconAlert className={`mx-auto h-9 w-9 ${rate ? "text-gold-400" : "text-ember-400"}`} />
        <h2 className="mt-4 font-display text-2xl font-extrabold tracking-tight">
          {rate ? "The archive is throttling us" : "The feed stalled"}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-fog-500">
          {rate
            ? "The Arctic Shift archive limits how many requests it serves. Give it ~10 seconds, then try again."
            : "The Arctic Shift archive didn't answer (it times out under load). A retry usually clears it."}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-6 h-10 rounded-lg bg-ember-500 px-5 text-sm font-bold text-ink-950 transition-[transform,background-color] hover:bg-ember-400 active:scale-95"
        >
          Retry feed
        </button>
      </div>
    );
  }

  if (posts.length === 0) {
    return (
      <div className="anim-fade mx-auto max-w-md py-24 text-center">
        <IconLink className="mx-auto h-9 w-9 text-fog-600" />
        <h2 className="mt-4 font-display text-2xl font-extrabold tracking-tight">
          {emptyTitle ?? "Nothing to scroll"}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-fog-500">
          {emptyHint ??
            "No posts match the current filters. Try turning off “media posts only” or pick another subreddit."}
        </p>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3 sm:gap-4">
      {columns.map((col, ci) => (
        <div key={ci} className="flex min-w-0 flex-1 flex-col gap-3 sm:gap-4">
          {col.map((item) =>
            item.type === "card" ? (
              <GridCard
                key={item.key}
                post={item.post!}
                media={item.media ?? null}
                index={item.gi!}
                onOpen={onOpen}
                onMediaDead={onMediaDead}
              />
            ) : (
              <SkeletonBlock key={item.key} aspect={item.aspect!} />
            )
          )}
        </div>
      ))}
    </div>
  );
}
