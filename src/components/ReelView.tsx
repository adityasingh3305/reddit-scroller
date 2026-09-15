import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from "react";
import type { RedditPost } from "../lib/reddit";
import {
  buildSourceList,
  cleanUrl,
  fmtDuration,
  fmtScore,
  resolveRedgifs,
  timeAgo,
  type MediaInfo,
} from "../lib/media";
import { CommentsSheet } from "./CommentsSheet";
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronLeft,
  IconChevronRight,
  IconComment,
  IconExternal,
  IconLink,
  IconPause,
  IconPlay,
  IconSpinner,
  IconX,
} from "./icons";
import type { ToastKind } from "./Toasts";

/* ------------------------------ video ------------------------------ */

function VideoPlayer({ media, active }: { media: MediaInfo; active: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<{ destroy: () => void } | null>(null);
  const modeRef = useRef<"hlsjs" | "native" | "direct">("direct");
  const [srcIdx, setSrcIdx] = useState(0);
  const [hlsFailed, setHlsFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [flash, setFlash] = useState(0);
  const [resolvedRg, setResolvedRg] = useState<string | null>(null);

  /* Redgifs: resolve a signed HD mp4 (carries the real audio track) and
     restart the ladder from it — the CDN mobile file is often token-gated
     and Reddit's preview transcodes are silent. */
  useEffect(() => {
    if (!media.redgifsId) return;
    let alive = true;
    resolveRedgifs(media.redgifsId).then((r) => {
      if (alive && r?.url) {
        setResolvedRg(r.url);
        setHlsFailed(false);
        setSrcIdx(0);
      }
    });
    return () => {
      alive = false;
    };
  }, [media.redgifsId]);

  const sources = useMemo(() => {
    const base = buildSourceList(media);
    return resolvedRg ? [resolvedRg, ...base.filter((u) => u !== resolvedRg)] : base;
  }, [media, resolvedRg]);

  const activeRef = useRef(active);
  activeRef.current = active;

  /* audio on by default — opening a post is user activation, so unmuted
     playback is allowed; only degrade to silent if the browser still refuses */
  const tryPlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.play().catch(() => {
      v.muted = true;
      v.play().catch(() => {});
    });
  }, []);

  const advance = useCallback(() => {
    hlsRef.current?.destroy();
    hlsRef.current = null;
    setSrcIdx((i) => {
      if (i + 1 < sources.length) return i + 1;
      setFailed(true);
      return i;
    });
  }, [sources.length]);

  /* attach HLS, or fall through the direct-source ladder */
  useEffect(() => {
    const video = videoRef.current;
    if (!video || failed) return;
    video.setAttribute("referrerpolicy", "no-referrer");
    let disposed = false;
    const useHls = srcIdx === 0 && !!media.hlsSource && !hlsFailed;

    if (useHls) {
      const hlsUrl = cleanUrl(media.hlsSource);
      modeRef.current = "hlsjs";
      import("hls.js")
        .then((mod) => {
          if (disposed) return;
          const Hls = mod.default;
          if (Hls.isSupported()) {
            const hls = new Hls({
              maxBufferLength: 15,
              maxMaxBufferLength: 30,
              enableWorker: true,
              lowLatencyMode: true,
              backBufferLength: 5,
              startFragPrefetch: true,
              /* max quality: never cap the rendition to the player size,
                 and bias the ABR toward the top rendition from the start */
              capLevelToPlayerSize: false,
              abrEwmaDefaultEstimate: 5000000,
            });
            hlsRef.current = hls;
            hls.on(Hls.Events.MANIFEST_PARSED, () => {
              if (activeRef.current) tryPlay();
            });
            hls.on(Hls.Events.ERROR, (_e, d) => {
              if (d.fatal && !disposed) {
                hls.destroy();
                hlsRef.current = null;
                setHlsFailed(true); // → DASH / alternate-source ladder takes over
              }
            });
            hls.loadSource(hlsUrl);
            hls.attachMedia(video);
          } else {
            modeRef.current = "native"; // Safari plays HLS natively
            video.src = hlsUrl;
            if (activeRef.current) tryPlay();
          }
        })
        .catch(() => {
          if (!disposed) setHlsFailed(true);
        });
    } else {
      modeRef.current = "direct";
      video.src = sources[srcIdx] ?? "";
      if (activeRef.current) tryPlay();
    }

    return () => {
      disposed = true;
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.pause();
    };
  }, [media, srcIdx, hlsFailed, failed, sources, tryPlay]);

  /* play / pause on slide visibility */
  useEffect(() => {
    const v = videoRef.current;
    if (!v || failed) return;
    if (active) tryPlay();
    else {
      v.pause();
      setPaused(false);
    }
  }, [active, failed, tryPlay]);

  const onVideoError = () => {
    if (modeRef.current !== "hlsjs") advance();
  };

  const toggle = () => {
    const v = videoRef.current;
    if (!v || failed) return;
    if (v.paused) {
      v.play().catch(() => {});
      setPaused(false);
    } else {
      v.pause();
      setPaused(true);
    }
    setFlash((f) => f + 1);
  };

  return (
    <div className="relative h-full w-full">
      <video
        ref={videoRef}
        className="h-full w-full cursor-pointer object-contain"
        loop
        playsInline
        preload="metadata"
        poster={media.poster}
        onClick={toggle}
        onError={onVideoError}
      />

      {flash > 0 && (
        <span
          key={flash}
          className="anim-flash pointer-events-none absolute left-1/2 top-1/2 -ml-7 -mt-7 grid h-14 w-14 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm"
        >
          {paused ? <IconPlay className="h-6 w-6" /> : <IconPause className="h-6 w-6" />}
        </span>
      )}

      {failed && (
        <div className="absolute inset-0 grid place-items-center bg-black/70 p-6">
          <div className="w-full max-w-xs text-center">
            {media.poster && (
              <img
                src={media.poster}
                alt=""
                className="mx-auto mb-4 max-h-48 rounded-lg border border-white/10 object-contain"
              />
            )}
            <p className="font-mono text-xs text-white/70">
              This stream refused to play here (the host blocks hotlinking).
            </p>
            {media.externalUrl && (
              <a
                href={media.externalUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex h-9 items-center gap-2 rounded-lg bg-ember-500 px-4 text-sm font-bold text-ink-950 transition-all hover:bg-ember-400 active:scale-95"
              >
                Watch at source <IconExternal className="h-4 w-4" />
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ----------------------------- gallery ----------------------------- */

const galleryArrowCls = (disabled: boolean, side: "left" | "right") =>
  `absolute top-1/2 z-20 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full border backdrop-blur-md transition-all duration-200 md:h-12 md:w-12 ${
    side === "left" ? "left-3" : "right-3"
  } ${
    disabled
      ? "cursor-default border-white/5 bg-black/20 text-white/15"
      : "border-white/15 bg-black/50 text-white hover:scale-105 hover:border-ember-500 hover:bg-ember-500 hover:text-ink-950 active:scale-90"
  }`;

function GallerySlide({ media, active }: { media: MediaInfo; active: boolean }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(0);
  const items = media.gallery ?? [];

  const go = useCallback(
    (i: number) => {
      const el = trackRef.current;
      if (!el || items.length === 0) return;
      const target = Math.max(0, Math.min(i, items.length - 1));
      el.scrollTo({ left: target * el.clientWidth, behavior: "smooth" });
    },
    [items.length]
  );

  /* ← / → navigate frames while this slide is on screen */
  useEffect(() => {
    if (!active || items.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        go(idx - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        go(idx + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, idx, go, items.length]);

  if (items.length === 0) {
    return (
      <img
        src={media.src}
        alt=""
        draggable={false}
        className="h-full w-full select-none object-contain"
      />
    );
  }

  const current = items[idx];
  const videoCount = items.filter((g) => g.kind === "video").length;

  return (
    <div className="relative h-full w-full">
      <div
        ref={trackRef}
        onScroll={() => {
          const el = trackRef.current;
          if (el) setIdx(Math.min(items.length - 1, Math.round(el.scrollLeft / el.clientWidth)));
        }}
        className="no-scrollbar flex h-full w-full snap-x snap-mandatory overflow-x-auto"
      >
        {items.map((g, i) => (
          <div key={i} className="h-full w-full shrink-0 snap-center overflow-hidden bg-black">
            {g.kind === "video" ? (
              <VideoPlayer
                media={{
                  kind: "video",
                  src: g.source,
                  hlsSource: g.hlsSource,
                  poster: g.previewUrl || undefined,
                  w: g.w,
                  h: g.h,
                  duration: g.duration,
                }}
                active={active && idx === i}
              />
            ) : (
              <img
                src={g.source}
                alt=""
                draggable={false}
                className="h-full w-full select-none object-contain"
                onError={(e) => {
                  /* full-res refused → drop one rung to the mid-res version */
                  const el = e.currentTarget;
                  if (g.displayUrl && el.src !== g.displayUrl) el.src = g.displayUrl;
                }}
              />
            )}
          </div>
        ))}
      </div>

      {/* frame counter + media chips */}
      <div className="absolute right-3 top-16 z-10 flex items-center gap-2 md:top-5">
        {current?.kind === "video" && (
          <span className="flex items-center gap-1 rounded-md border border-ember-500/30 bg-black/55 px-2 py-0.5 font-mono text-[11px] text-ember-400 backdrop-blur-sm">
            <IconPlay className="h-2.5 w-2.5" />
            video
          </span>
        )}
        <span className="rounded-md border border-white/10 bg-black/55 px-2 py-0.5 font-mono text-[11px] text-white backdrop-blur-sm">
          {idx + 1} / {items.length}
          {videoCount > 0 && <span className="text-white/50"> · {videoCount} video{videoCount > 1 ? "s" : ""}</span>}
        </span>
      </div>

      {/* navigation arrows */}
      <button
        onClick={() => go(idx - 1)}
        disabled={idx === 0}
        aria-label="Previous frame"
        className={galleryArrowCls(idx === 0, "left")}
      >
        <IconChevronLeft className="h-6 w-6" />
      </button>
      <button
        onClick={() => go(idx + 1)}
        disabled={items.length - 1 === idx}
        aria-label="Next frame"
        className={galleryArrowCls(idx === items.length - 1, "right")}
      >
        <IconChevronRight className="h-6 w-6" />
      </button>

      {/* dots — diamonds mark video frames, pills mark images */}
      <div className="absolute bottom-24 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 md:bottom-8">
        {items.map((g, i) => (
          <button
            key={i}
            onClick={() => go(i)}
            aria-label={`Go to frame ${i + 1}`}
            title={g.kind === "video" ? "video frame" : "image frame"}
            className="group grid h-5 w-4 place-items-center"
          >
            <span
              className={`block transition-all duration-300 ${
                g.kind === "video" ? "h-2 w-2 rotate-45 rounded-[2px]" : "h-1.5 rounded-full"
              } ${
                i === idx
                  ? g.kind === "video"
                    ? "scale-125 bg-ember-500"
                    : "w-5 bg-ember-500"
                  : g.kind === "video"
                    ? "bg-white/50 group-hover:bg-white/80"
                    : "w-1.5 bg-white/40 group-hover:bg-white/70"
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

/* --------------------------- link / text --------------------------- */

function LinkSlide({ post, media }: { post: RedditPost; media: MediaInfo | null }) {
  let domain = "";
  try {
    domain = new URL(post.url).hostname.replace(/^www\./, "");
  } catch {
    domain = post.domain ?? "link";
  }
  return (
    <div className="grid h-full w-full place-items-center p-6">
      <div className="w-full max-w-sm rounded-xl border border-white/10 bg-white/[0.06] p-6 text-center backdrop-blur-sm">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-white/10 bg-white/10 text-ember-400">
          <IconLink className="h-5 w-5" />
        </span>
        <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.14em] text-white/60">
          {domain}
        </p>
        <h2 className="mt-2 font-display text-lg font-bold leading-snug text-white">
          {post.title}
        </h2>
        {post.selftext ? (
          <p className="mt-3 line-clamp-5 text-left text-[13px] leading-relaxed text-white/70">
            {post.selftext}
          </p>
        ) : (
          media?.src && (
            <img
              src={media.src}
              alt=""
              className="mx-auto mt-4 max-h-40 rounded-lg border border-white/10 object-contain"
            />
          )
        )}
        <a
          href={post.url}
          target="_blank"
          rel="noreferrer"
          className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg bg-ember-500 px-4 text-sm font-bold text-ink-950 transition-all hover:bg-ember-400 active:scale-95"
        >
          Open link <IconExternal className="h-4 w-4" />
        </a>
      </div>
    </div>
  );
}

/* ------------------------------ slide ------------------------------ */

function RailButton({
  onClick,
  label,
  tone = "idle",
  title,
  children,
}: {
  onClick?: () => void;
  label: string;
  tone?: "idle" | "ember" | "peri";
  title?: string;
  children: ReactNode;
}) {
  const toneClass =
    tone === "ember"
      ? "border-ember-400 bg-ember-500 text-ink-950"
      : tone === "peri"
        ? "border-peri-400 bg-peri-400 text-ink-950"
        : "border-white/15 bg-black/45 text-white hover:bg-black/65";
  return (
    <button onClick={onClick} title={title} className="group flex flex-col items-center gap-1">
      <span
        className={`grid h-11 w-11 place-items-center rounded-full border backdrop-blur-md transition-all duration-200 group-hover:scale-105 group-active:scale-90 ${toneClass}`}
      >
        {children}
      </span>
      <span className="font-mono text-[10px] font-medium text-white/90 drop-shadow">{label}</span>
    </button>
  );
}

function Slide({
  index,
  post,
  media,
  active,
  registerRef,
  onComments,
  onToast,
}: {
  index: number;
  post: RedditPost;
  media: MediaInfo | null;
  active: boolean;
  registerRef: (i: number, el: HTMLDivElement | null) => void;
  onComments: (p: RedditPost) => void;
  onToast: (msg: string, kind?: ToastKind) => void;
}) {
  const [vote, setVote] = useState<0 | 1 | -1>(0);
  const score = (post.score ?? 0) + vote;

  const copy = async () => {
    const url = `https://www.reddit.com${post.permalink}`;
    try {
      await navigator.clipboard.writeText(url);
      onToast("Reddit link copied", "success");
    } catch {
      onToast("Couldn't access the clipboard", "error");
    }
  };

  return (
    <div
      ref={(el) => registerRef(index, el)}
      data-index={index}
      className="relative flex h-dvh snap-start snap-always items-center justify-center overflow-hidden bg-black"
    >
      {media?.kind === "video" ? (
        <VideoPlayer media={media} active={active} />
      ) : media?.kind === "image" ? (
        <img
          src={media.src}
          alt=""
          draggable={false}
          className="h-full w-full select-none object-contain"
          onError={(e) => {
            /* full-res blocked or missing → drop one rung down the ladder */
            const el = e.currentTarget;
            const fallback = media.displayUrl;
            if (fallback && el.src !== fallback) el.src = fallback;
          }}
        />
      ) : media?.kind === "gallery" ? (
        <GallerySlide media={media} active={active} />
      ) : (
        <LinkSlide post={post} media={media} />
      )}

      {/* action rail */}
      <div className="absolute bottom-28 right-2.5 z-20 flex flex-col items-center gap-3 md:bottom-auto md:right-5 md:top-1/2 md:-translate-y-1/2">
        <RailButton
          onClick={() => setVote((v) => (v === 1 ? 0 : 1))}
          tone={vote === 1 ? "ember" : "idle"}
          label={fmtScore(score)}
          title="Upvote (local)"
        >
          <IconArrowUp className="h-5 w-5" />
        </RailButton>
        <RailButton
          onClick={() => setVote((v) => (v === -1 ? 0 : -1))}
          tone={vote === -1 ? "peri" : "idle"}
          label=""
          title="Downvote (local)"
        >
          <IconArrowDown className="h-5 w-5" />
        </RailButton>
        <RailButton
          onClick={() => onComments(post)}
          label={fmtScore(post.num_comments ?? 0)}
          title="Comments"
        >
          <IconComment className="h-5 w-5" />
        </RailButton>
        <RailButton onClick={copy} label="copy" title="Copy reddit link">
          <IconLink className="h-5 w-5" />
        </RailButton>
        <a
          href={`https://www.reddit.com${post.permalink}`}
          target="_blank"
          rel="noreferrer"
          className="group flex flex-col items-center gap-1"
          title="Open on reddit.com"
        >
          <span className="grid h-11 w-11 place-items-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md transition-all duration-200 group-hover:scale-105 group-hover:bg-black/65 group-active:scale-90">
            <IconExternal className="h-5 w-5" />
          </span>
          <span className="font-mono text-[10px] font-medium text-white/90 drop-shadow">reddit</span>
        </a>
      </div>

      {/* meta */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pr-20 pt-16 md:px-6 md:pr-28">
        <p className="flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-white/75">
          <span className="font-bold text-ember-400">r/{post.subreddit}</span>
          <span className="text-white/40">·</span>
          <span>u/{post.author}</span>
          <span className="text-white/40">·</span>
          <span>{timeAgo(post.created_utc)}</span>
          {media?.kind === "video" && media.duration ? (
            <span className="rounded border border-white/15 bg-black/40 px-1.5 py-px text-[9px]">
              {fmtDuration(media.duration)}
            </span>
          ) : null}
        </p>
        <h2 className="mt-1.5 line-clamp-2 max-w-2xl text-[15px] font-semibold leading-snug text-white md:text-base">
          {post.title}
        </h2>
        {post.link_flair_text && (
          <span className="mt-2 inline-block rounded border border-white/15 bg-white/10 px-2 py-0.5 font-mono text-[10px] text-white/80">
            {post.link_flair_text}
          </span>
        )}
      </div>
    </div>
  );
}

/* ---------------------------- reel view ---------------------------- */

interface ReelViewProps {
  posts: RedditPost[];
  mediaMap: Map<string, MediaInfo | null>;
  startIndex: number;
  onClose: () => void;
  onNeedMore: () => void;
  loadingMore: boolean;
  exhausted: boolean;
  onToast: (msg: string, kind?: ToastKind) => void;
}

export function ReelView({
  posts,
  mediaMap,
  startIndex,
  onClose,
  onNeedMore,
  loadingMore,
  exhausted,
  onToast,
}: ReelViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragLayerRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const [active, setActive] = useState(() => Math.min(startIndex, Math.max(0, posts.length - 1)));
  const [sheetPost, setSheetPost] = useState<RedditPost | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const registerRef = useCallback((i: number, el: HTMLDivElement | null) => {
    if (el) slideRefs.current.set(i, el);
    else slideRefs.current.delete(i);
  }, []);

  /* lock body scroll */
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  /* jump to the clicked card (double-rAF: mobile layout settles late) */
  useLayoutEffect(() => {
    if (startIndex > 0) {
      const el = slideRefs.current.get(startIndex);
      if (el) requestAnimationFrame(() => requestAnimationFrame(() => el.scrollIntoView()));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* detect the visible slide */
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            const idx = Number((e.target as HTMLElement).dataset.index);
            if (!Number.isNaN(idx)) setActive(idx);
          }
        }
      },
      { root, threshold: 0.6 }
    );
    slideRefs.current.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [posts.length]);

  /* keep the feed stocked */
  useEffect(() => {
    if (posts.length > 0 && active >= posts.length - 6) onNeedMore();
  }, [active, posts.length, onNeedMore]);

  const goTo = useCallback(
    (i: number) => {
      const clamped = Math.max(0, Math.min(i, posts.length - 1));
      slideRefs.current.get(clamped)?.scrollIntoView({ behavior: "smooth" });
    },
    [posts.length]
  );

  const openComments = useCallback((p: RedditPost) => {
    setSheetPost(p);
    requestAnimationFrame(() => setSheetOpen(true));
  }, []);

  const closeComments = useCallback(() => {
    setSheetOpen(false);
    window.setTimeout(() => setSheetPost(null), 320);
  }, []);

  /* keyboard: esc / arrows / j-k */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") {
        if (sheetOpen) closeComments();
        else onClose();
      } else if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        goTo(active + 1);
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        goTo(active - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, sheetOpen, goTo, onClose, closeComments]);

  const progress = posts.length ? ((active + 1) / posts.length) * 100 : 0;

  /* swipe right anywhere in the reel to return to the grid — galleries own
     horizontal swipes, and the comment sheet has its own drag-to-close */
  const activeIsGallery =
    posts.length > 0 && mediaMap.get(posts[active]?.id ?? "")?.kind === "gallery";
  const sheetOpenRef = useRef(sheetOpen);
  sheetOpenRef.current = sheetOpen;
  const galleryRef = useRef(activeIsGallery);
  galleryRef.current = activeIsGallery;
  const swipeState = useRef<{ x: number; y: number; t: number } | null>(null);

  const onSwipeStart = (e: ReactTouchEvent) => {
    if (sheetOpenRef.current || galleryRef.current) {
      swipeState.current = null;
      return;
    }
    swipeState.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  };
  const onSwipeMove = (e: ReactTouchEvent) => {
    const s = swipeState.current;
    const el = dragLayerRef.current;
    if (!s || !el) return;
    const dx = e.touches[0].clientX - s.x;
    const dy = e.touches[0].clientY - s.y;
    if (dx > 14 && dx > Math.abs(dy) * 1.4) {
      el.style.transition = "none";
      el.style.transform = `translateX(${Math.min(dx * 0.45, 180)}px)`;
    }
  };
  const onSwipeEnd = (e: ReactTouchEvent) => {
    const s = swipeState.current;
    const el = dragLayerRef.current;
    swipeState.current = null;
    if (!s || !el) return;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    const dt = Date.now() - s.t;
    el.style.transition = "transform 0.32s cubic-bezier(0.2,0.7,0.3,1)";
    el.style.transform = "";
    if (dx > 80 && dx > Math.abs(dy) * 1.6 && dt < 500) onClose();
  };

  return (
    <div
      className="anim-fade fixed inset-0 z-50 bg-black"
      onTouchStart={onSwipeStart}
      onTouchMove={onSwipeMove}
      onTouchEnd={onSwipeEnd}
    >
      {/* progress hairline */}
      <div
        className="absolute left-0 top-0 z-40 h-0.5 bg-ember-500 transition-all duration-300"
        style={{ width: `${progress}%` }}
      />

      <div ref={dragLayerRef} className="relative h-full w-full will-change-transform">
        <div
          ref={containerRef}
          className="no-scrollbar h-dvh snap-y snap-mandatory overflow-y-auto overscroll-contain"
        >
        {posts.map((post, i) => (
          <Slide
            key={post.id}
            index={i}
            post={post}
            media={mediaMap.get(post.id) ?? null}
            active={i === active}
            registerRef={registerRef}
            onComments={openComments}
            onToast={onToast}
          />
        ))}

        {exhausted && posts.length > 0 && (
          <div className="grid h-dvh snap-start place-items-center bg-black px-6">
            <div className="text-center">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-ember-500/40 bg-ember-500/10 text-ember-400">
                <IconPlay className="h-5 w-5" />
              </span>
              <h2 className="mt-4 font-display text-2xl font-extrabold tracking-tight text-white">
                You're all caught up
              </h2>
              <p className="mt-2 font-mono text-xs text-white/55">
                {posts.length} posts scrolled · end of this feed
              </p>
              <button
                onClick={onClose}
                className="mt-6 h-10 rounded-lg bg-ember-500 px-5 text-sm font-bold text-ink-950 transition-all hover:bg-ember-400 active:scale-95"
              >
                Back to the grid
              </button>
            </div>
          </div>
        )}
      </div>

      {/* top chrome */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center gap-3 bg-gradient-to-b from-black/80 via-black/35 to-transparent px-4 pb-8 pt-[max(1rem,env(safe-area-inset-top))]">
        <button
          onClick={onClose}
          title="Close reel (Esc)"
          className="pointer-events-auto grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md transition-all hover:bg-black/70 active:scale-90"
        >
          <IconX className="h-4.5 w-4.5" />
        </button>
        <p className="font-mono text-[11px] text-white/80">
          <span className="font-bold text-ember-400">{String(active + 1).padStart(2, "0")}</span>
          <span className="text-white/40"> / {posts.length}</span>
        </p>
          {loadingMore && (
            <span className="flex items-center gap-1.5 font-mono text-[10px] text-white/60">
              <IconSpinner className="h-3.5 w-3.5 text-ember-400" /> loading more
            </span>
          )}
        </div>
      </div>

      {/* comments sheet */}
      {sheetPost && (
        <div
          className={`absolute inset-0 z-40 transition-transform duration-300 ease-out ${
            sheetOpen ? "translate-y-0" : "pointer-events-none translate-y-full"
          }`}
        >
          <div
            className="absolute inset-0 bg-black/45 transition-opacity duration-300"
            style={{ opacity: sheetOpen ? 1 : 0 }}
            onClick={closeComments}
          />
          <CommentsSheet post={sheetPost} onClose={closeComments} />
        </div>
      )}
    </div>
  );
}
