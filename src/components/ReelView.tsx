import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from "react";
import type { RedditPost } from "../lib/reddit";
import * as nav from "../lib/nav";
import { useRoute } from "../lib/nav";
import {
  buildSourceList,
  cleanUrl,
  fmtDuration,
  fmtScore,
  resolveRedgifs,
  timeAgo,
  type GalleryImage,
  type MediaInfo,
} from "../lib/media";
import { CommentsSheet } from "./CommentsSheet";
import {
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
import { prefersReducedMotion, trapFocusTab } from "../lib/a11y";

const WINDOW = 2; // active ± 2 slides mount real media
const GALLERY_WINDOW = 1; // active ± 1 gallery frames mount real media

function useIsPhone(): boolean {
  const [isPhone, setIsPhone] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 767px)").matches : false
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsPhone(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return isPhone;
}

function selectReelImageUrls(media: MediaInfo, isPhone: boolean) {
  const isGif = /\.gif([?#]|$)/i.test(media.src);
  const sized = isGif
    ? media.src
    : isPhone
      ? media.previewUrl || media.displayUrl || media.src
      : media.reelUrl || media.previewUrl || media.displayUrl || media.src;
  return {
    sizedSrc: sized,
    fullSrc: media.src,
    fallbackSrc: media.displayUrl,
  };
}

function selectGalleryImageUrls(g: GalleryImage, isPhone: boolean) {
  const isGif = /\.gif([?#]|$)/i.test(g.source);
  const sized = isGif
    ? g.source
    : isPhone
      ? g.displayUrl || g.source
      : g.reelUrl || g.displayUrl || g.source;
  return {
    sizedSrc: sized,
    fullSrc: g.source,
    fallbackSrc: g.displayUrl,
  };
}

/* ------------------------------ image ------------------------------ */

function ReelImage({
  sizedSrc,
  fullSrc,
  fallbackSrc,
  alt,
  active,
  nearActive,
  zoomBtnPlacement = "top-right",
}: {
  sizedSrc: string;
  fullSrc: string;
  fallbackSrc?: string;
  alt: string;
  active: boolean;
  nearActive: boolean;
  zoomBtnPlacement?: "top-right" | "gallery";
}) {
  const imgRef = useRef<HTMLImageElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const decodeSeqRef = useRef(0);

  const candidates = useMemo(() => {
    const out: string[] = [];
    for (const u of [sizedSrc, fallbackSrc, fullSrc]) {
      if (u && !out.includes(u)) out.push(u);
    }
    return out;
  }, [sizedSrc, fallbackSrc, fullSrc]);

  const [candIdx, setCandIdx] = useState(0);
  const [ready, setReady] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [hdSrc, setHdSrc] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  const prevSizedRef = useRef(sizedSrc);
  if (prevSizedRef.current !== sizedSrc) {
    prevSizedRef.current = sizedSrc;
    setCandIdx(0);
    setReady(false);
    setHdSrc(null);
  }

  /* reset zoom state when leaving the active slide */
  useEffect(() => {
    if (!active) {
      setZoomed(false);
      setPan({ x: 0, y: 0 });
    }
  }, [active]);

  const baseSrc = candidates[candIdx] ?? fullSrc;
  const activeSrc = zoomed && hdSrc ? hdSrc : baseSrc;
  const hasHigherRes = !!fullSrc && fullSrc !== baseSrc;

  /* decode before fading in so we never paint a half-decoded frame mid-swipe */
  const decodeElement = useCallback((el: HTMLImageElement, seq: number) => {
    if (typeof el.decode === "function") {
      el.decode()
        .then(() => {
          if (decodeSeqRef.current === seq) setReady(true);
        })
        .catch(() => {
          if (decodeSeqRef.current === seq && el.naturalWidth > 0) setReady(true);
        });
    } else if (decodeSeqRef.current === seq) {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    decodeSeqRef.current += 1;
    const seq = decodeSeqRef.current;
    const el = imgRef.current;
    if (!el || !el.complete) return;
    if (el.naturalWidth > 0) {
      decodeElement(el, seq);
    } else if (candIdx + 1 < candidates.length) {
      setCandIdx((i) => i + 1);
    }
  }, [activeSrc, candIdx, candidates.length, decodeElement]);

  /* only fetch & decode the full original when the user zooms */
  useEffect(() => {
    if (!zoomed || !fullSrc || fullSrc === baseSrc || hdSrc === fullSrc) return;
    let alive = true;
    const loader = new Image();
    loader.decoding = "async";
    loader.onload = () => {
      if (!alive) return;
      if (typeof loader.decode === "function") {
        loader.decode()
          .then(() => {
            if (alive) setHdSrc(fullSrc);
          })
          .catch(() => {
            if (alive) setHdSrc(fullSrc);
          });
      } else {
        setHdSrc(fullSrc);
      }
    };
    loader.src = fullSrc;
    return () => {
      alive = false;
    };
  }, [zoomed, fullSrc, baseSrc, hdSrc]);

  const clampPan = useCallback((x: number, y: number) => {
    const el = containerRef.current;
    const maxX = el ? el.clientWidth * 0.5 : 220;
    const maxY = el ? el.clientHeight * 0.5 : 320;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }, []);

  const toggleZoom = useCallback(() => {
    setZoomed((z) => {
      if (z) setPan({ x: 0, y: 0 });
      return !z;
    });
  }, []);

  /* touch double-tap + zoomed pan (stops propagation so swipe-to-close / gallery don't fire) */
  const touchStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const lastTapRef = useRef(0);
  const suppressDblClickRef = useRef(false);
  const ptrPanRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const onTouchStart = (e: ReactTouchEvent) => {
    if (e.touches.length !== 1) return;
    if (zoomed) e.stopPropagation();
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const onTouchMove = (e: ReactTouchEvent) => {
    if (!zoomed || !touchStartRef.current || e.touches.length !== 1) return;
    e.stopPropagation();
    const dx = e.touches[0].clientX - touchStartRef.current.x;
    const dy = e.touches[0].clientY - touchStartRef.current.y;
    setPan(clampPan(touchStartRef.current.panX + dx, touchStartRef.current.panY + dy));
  };

  const onTouchEnd = (e: ReactTouchEvent) => {
    const s = touchStartRef.current;
    touchStartRef.current = null;
    if (zoomed) e.stopPropagation();
    if (!s) return;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (Math.hypot(dx, dy) < 12) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        lastTapRef.current = 0;
        suppressDblClickRef.current = true;
        toggleZoom();
      } else {
        lastTapRef.current = now;
      }
    }
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (!zoomed || e.pointerType !== "mouse") return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    ptrPanRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (!ptrPanRef.current) return;
    setPan(
      clampPan(
        ptrPanRef.current.panX + (e.clientX - ptrPanRef.current.x),
        ptrPanRef.current.panY + (e.clientY - ptrPanRef.current.y)
      )
    );
  };

  const onPointerUp = () => {
    ptrPanRef.current = null;
  };

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden ${zoomed ? "cursor-grab active:cursor-grabbing touch-none" : ""}`}
      onDoubleClick={() => {
        if (suppressDblClickRef.current) {
          suppressDblClickRef.current = false;
          return;
        }
        toggleZoom();
      }}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <img
        ref={imgRef}
        src={activeSrc}
        alt={alt}
        loading={nearActive ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        style={
          zoomed
            ? { transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(2)` }
            : undefined
        }
        className={`h-full w-full select-none object-contain ${
          zoomed ? "transition-opacity duration-200" : "transition-[opacity,transform] duration-200"
        } ${ready ? "opacity-100" : "opacity-0"}`}
        onLoad={(e) => {
          decodeElement(e.currentTarget, decodeSeqRef.current);
        }}
        onError={() => {
          if (candIdx + 1 < candidates.length) {
            setCandIdx((i) => i + 1);
          } else {
            setReady(true);
          }
        }}
      />

      {active && (hasHigherRes || zoomed) && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleZoom();
          }}
          aria-label={zoomed ? "Reset zoom" : "Load full resolution and zoom"}
          className={`absolute right-3 z-30 rounded-full border border-white/15 bg-ink-950/75 px-3 py-1 font-mono text-[11px] text-white/90 transition-[background-color,border-color] hover:bg-ink-900 md:right-6 ${
            zoomBtnPlacement === "gallery"
              ? "top-24 md:top-14"
              : "top-[max(1rem,env(safe-area-inset-top))]"
          }`}
        >
          {zoomed ? "1x" : "HD"}
        </button>
      )}
    </div>
  );
}

/* ------------------------------ video ------------------------------ */

interface HlsInstance {
  destroy: () => void;
  startLoad: (startPosition?: number) => void;
  stopLoad: () => void;
}

function VideoPlayer({ media, active }: { media: MediaInfo; active: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<HlsInstance | null>(null);
  const modeRef = useRef<"hlsjs" | "native" | "direct">("direct");
  const [srcIdx, setSrcIdx] = useState(0);
  const [hlsFailed, setHlsFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [flash, setFlash] = useState(0);
  const [resolvedRg, setResolvedRg] = useState<string | null>(null);
  const [rgPending, setRgPending] = useState(!!media.redgifsId && !media.iframeUrl);

  /* Redgifs: resolve a signed MP4 (carries the real audio track) only when active */
  useEffect(() => {
    if (!media.redgifsId) {
      setResolvedRg(null);
      setRgPending(false);
      return;
    }
    if (!active || resolvedRg) {
      if (!active && !media.iframeUrl && !resolvedRg) setRgPending(true);
      return;
    }
    let alive = true;
    setRgPending(!media.iframeUrl);
    resolveRedgifs(media.redgifsId).then((r) => {
      if (!alive) return;
      if (r?.url) {
        setResolvedRg(r.url);
        setHlsFailed(false);
        setSrcIdx(0);
      }
      setRgPending(false);
    });
    return () => {
      alive = false;
    };
  }, [media.redgifsId, media.iframeUrl, active, resolvedRg]);

  const iframeSrc = resolvedRg ?? media.iframeUrl;

  const sources = useMemo(() => {
    const base = buildSourceList(media);
    return resolvedRg ? [resolvedRg, ...base.filter((u) => u !== resolvedRg)] : base;
  }, [media, resolvedRg]);

  const activeRef = useRef(active);
  activeRef.current = active;

  /* audio on by default — opening a post is user activation, so unmuted
     playback is allowed; only degrade to silent if the browser still refuses
     and never resume if the slide already scrolled away */
  const tryPlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || !activeRef.current) return;
    v.play().catch(() => {
      if (!activeRef.current) return;
      v.muted = true;
      setMuted(true);
      v.play().catch(() => {});
    });
  }, []);

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v || failed) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    if (!v.muted && v.paused) {
      v.play().catch(() => {});
      setPaused(false);
    }
  };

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
    if (!video || failed || !!iframeSrc || rgPending) return;
    video.setAttribute("referrerpolicy", "no-referrer");
    let disposed = false;
    const useHls = srcIdx === 0 && !resolvedRg && !!media.hlsSource && !hlsFailed;

    if (useHls) {
      const hlsUrl = cleanUrl(media.hlsSource);
      modeRef.current = "hlsjs";
      import("hls.js")
        .then((mod) => {
          if (disposed) return;
          const Hls = mod.default;
          if (Hls.isSupported()) {
            const hls = new Hls({
              autoStartLoad: activeRef.current,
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
  }, [media, srcIdx, hlsFailed, failed, iframeSrc, rgPending, resolvedRg, sources, tryPlay]);

  /* play / pause and HLS segment loading on slide visibility */
  useEffect(() => {
    const v = videoRef.current;
    if (!v || failed || !!iframeSrc || rgPending) return;
    if (active) {
      hlsRef.current?.startLoad();
      tryPlay();
    } else {
      hlsRef.current?.stopLoad();
      v.pause();
      setPaused(false);
    }
  }, [active, failed, iframeSrc, rgPending, tryPlay]);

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

  if (iframeSrc) {
    return (
      <div className="relative flex h-full w-full items-center justify-center bg-black px-12 py-16 md:px-20 md:py-16">
        {active ? (
          <iframe
            src={iframeSrc}
            title="Redgifs video"
            className="h-full w-full border-0 bg-black"
            allow="autoplay; fullscreen; encrypted-media"
            allowFullScreen
            referrerPolicy="no-referrer"
          />
        ) : media.poster ? (
          <img src={media.poster} alt="" className="h-full w-full object-contain opacity-60" />
        ) : null}
      </div>
    );
  }

  return (
    <div className="relative h-full w-full">
      <video
        ref={videoRef}
        className="h-full w-full cursor-pointer object-contain"
        loop
        playsInline
        preload={active ? "auto" : "none"}
        poster={media.poster}
        onClick={toggle}
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
        onError={onVideoError}
      />

      {!failed && (
        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? "Unmute video" : "Mute video"}
          className="absolute right-3 top-[max(1rem,env(safe-area-inset-top))] z-30 rounded-full border border-white/15 bg-ink-950/75 px-3 py-1.5 font-mono text-[11px] text-white/90 transition-[background-color,border-color] hover:bg-ink-900 md:right-6"
        >
          {muted ? "Unmute" : "Mute"}
        </button>
      )}

      {flash > 0 && (
        <span
          key={flash}
          className="anim-flash pointer-events-none absolute left-1/2 top-1/2 -ml-7 -mt-7 grid h-14 w-14 place-items-center rounded-full bg-ink-950/75 text-white"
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
  `absolute top-1/2 z-20 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full border transition-[transform,background-color,border-color,color] duration-200 md:h-12 md:w-12 ${
    side === "left" ? "left-3" : "right-3"
  } ${
    disabled
      ? "cursor-default border-white/5 bg-ink-950/40 text-white/15"
      : "border-white/15 bg-ink-950/75 text-white hover:scale-105 hover:border-white/30 hover:bg-ember-500 hover:text-ink-950 active:scale-90"
  }`;

function GallerySlide({
  media,
  active,
  nearActive,
  isPhone,
  title,
}: {
  media: MediaInfo;
  active: boolean;
  nearActive: boolean;
  isPhone: boolean;
  title: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const frameRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const frameIoRef = useRef<IntersectionObserver | null>(null);
  const [idx, setIdx] = useState(0);
  const items = media.gallery ?? [];

  const registerFrame = useCallback((i: number, el: HTMLDivElement | null) => {
    const prev = frameRefs.current.get(i);
    if (prev === el) return;
    if (prev) frameIoRef.current?.unobserve(prev);
    if (el) {
      frameRefs.current.set(i, el);
      frameIoRef.current?.observe(el);
    } else {
      frameRefs.current.delete(i);
    }
  }, []);

  /* drive active gallery frame via IntersectionObserver rather than scroll math */
  useEffect(() => {
    const root = trackRef.current;
    if (!root || items.length < 2) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            const frameIdx = Number((e.target as HTMLElement).dataset.frame);
            if (!Number.isNaN(frameIdx)) setIdx((prev) => (prev === frameIdx ? prev : frameIdx));
          }
        }
      },
      { root, threshold: 0.6 }
    );
    frameIoRef.current = io;
    frameRefs.current.forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      frameIoRef.current = null;
    };
  }, [items.length]);

  const go = useCallback(
    (i: number) => {
      const el = trackRef.current;
      if (!el || items.length === 0) return;
      const target = Math.max(0, Math.min(i, items.length - 1));
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollTo({ left: target * el.clientWidth, behavior: reduceMotion ? "auto" : "smooth" });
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
    const urls = selectReelImageUrls(media, isPhone);
    return (
      <ReelImage
        sizedSrc={urls.sizedSrc}
        fullSrc={urls.fullSrc}
        fallbackSrc={urls.fallbackSrc}
        alt={title}
        active={active}
        nearActive={nearActive}
      />
    );
  }

  const current = items[idx];
  const videoCount = items.filter((g) => g.kind === "video").length;

  return (
    <div className="relative h-full w-full">
      <div
        ref={trackRef}
        className="no-scrollbar flex h-full w-full snap-x snap-mandatory overflow-x-auto"
      >
        {items.map((g, i) => {
          const inFrameWindow = Math.abs(i - idx) <= GALLERY_WINDOW;
          const frameActive = active && idx === i;
          return (
            <div
              key={i}
              ref={(el) => registerFrame(i, el)}
              data-frame={i}
              className="h-full w-full shrink-0 snap-center overflow-hidden bg-black"
            >
              {inFrameWindow ? (
                g.kind === "video" ? (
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
                    active={frameActive}
                  />
                ) : (
                  (() => {
                    const urls = selectGalleryImageUrls(g, isPhone);
                    return (
                      <ReelImage
                        sizedSrc={urls.sizedSrc}
                        fullSrc={urls.fullSrc}
                        fallbackSrc={urls.fallbackSrc}
                        alt={`${title} (${i + 1} of ${items.length})`}
                        active={frameActive}
                        nearActive={nearActive && Math.abs(i - idx) <= 1}
                        zoomBtnPlacement="gallery"
                      />
                    );
                  })()
                )
              ) : null}
            </div>
          );
        })}
      </div>

      {/* frame counter + media chips */}
      <div className="absolute right-3 top-16 z-10 flex items-center gap-2 md:top-5">
        {current?.kind === "video" && (
          <span className="flex items-center gap-1 rounded-md border border-white/20 bg-ink-950/75 px-2 py-0.5 font-mono text-[11px] text-ember-400">
            <IconPlay className="h-2.5 w-2.5" />
            video
          </span>
        )}
        <span className="rounded-md border border-white/10 bg-ink-950/75 px-2 py-0.5 font-mono text-[11px] text-white">
          {idx + 1} / {items.length}
          {videoCount > 0 && <span className="text-white/50"> · {videoCount} video{videoCount > 1 ? "s" : ""}</span>}
        </span>
      </div>

      {/* navigation arrows */}
      <button
        type="button"
        onClick={() => go(idx - 1)}
        disabled={idx === 0}
        aria-label="Previous frame"
        className={galleryArrowCls(idx === 0, "left")}
      >
        <IconChevronLeft className="h-6 w-6" />
      </button>
      <button
        type="button"
        onClick={() => go(idx + 1)}
        disabled={items.length - 1 === idx}
        aria-label="Next frame"
        className={galleryArrowCls(items.length - 1 === idx, "right")}
      >
        <IconChevronRight className="h-6 w-6" />
      </button>

      {/* dots — diamonds mark video frames, pills mark images */}
      <div className="absolute bottom-24 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 md:bottom-8">
        {items.map((g, i) => (
          <button
            key={i}
            type="button"
            onClick={() => go(i)}
            aria-label={`Go to frame ${i + 1}`}
            title={g.kind === "video" ? "video frame" : "image frame"}
            className="group grid h-6 w-6 place-items-center"
          >
            <span
              className={`block transition-[width,transform,background-color] duration-300 ${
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
      <div className="w-full max-w-sm rounded-none border border-white/10 bg-ink-900/90 p-6 text-center">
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
              loading="lazy"
              decoding="async"
              className="mx-auto mt-4 max-h-40 rounded-lg border border-white/10 object-contain"
            />
          )
        )}
        <a
          href={post.url}
          target="_blank"
          rel="noreferrer"
          className="mt-5 inline-flex h-9 items-center gap-2 rounded-lg bg-ember-500 px-4 text-sm font-bold text-ink-950 transition-[transform,background-color] hover:bg-ember-400 active:scale-95"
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
  title,
  ariaLabel,
  children,
}: {
  onClick?: () => void;
  label: string;
  title?: string;
  ariaLabel?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={ariaLabel ?? title ?? label}
      className="group flex flex-col items-center gap-1"
    >
      <span
        className="grid h-11 w-11 place-items-center rounded-full border border-white/15 bg-ink-950/75 text-white transition-[transform,background-color] duration-200 group-hover:scale-105 group-hover:bg-ink-900 group-active:scale-90"
      >
        {children}
      </span>
      <span className="font-mono text-[10px] font-medium text-white/90 drop-shadow">{label}</span>
    </button>
  );
}

const Slide = memo(function Slide({
  index,
  post,
  media,
  active,
  nearActive,
  inWindow,
  isPhone,
  registerRef,
  onComments,
  onToast,
}: {
  index: number;
  post: RedditPost;
  media: MediaInfo | null;
  active: boolean;
  nearActive: boolean;
  inWindow: boolean;
  isPhone: boolean;
  registerRef: (i: number, el: HTMLDivElement | null) => void;
  onComments: (p: RedditPost) => void;
  onToast: (msg: string, kind?: ToastKind) => void;
}) {
  const setRef = useCallback(
    (el: HTMLDivElement | null) => registerRef(index, el),
    [index, registerRef]
  );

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
      ref={setRef}
      data-index={index}
      inert={!active}
      aria-hidden={!active}
      className="relative flex h-dvh snap-start snap-always items-center justify-center overflow-hidden bg-black"
    >
      {inWindow && (
        <>
          {media?.kind === "video" ? (
            <VideoPlayer media={media} active={active} />
          ) : media?.kind === "image" ? (
            (() => {
              const urls = selectReelImageUrls(media, isPhone);
              return (
                <ReelImage
                  sizedSrc={urls.sizedSrc}
                  fullSrc={urls.fullSrc}
                  fallbackSrc={urls.fallbackSrc}
                  alt={post.title || ""}
                  active={active}
                  nearActive={nearActive}
                />
              );
            })()
          ) : media?.kind === "gallery" ? (
            <GallerySlide
              media={media}
              active={active}
              nearActive={nearActive}
              isPhone={isPhone}
              title={post.title || ""}
            />
          ) : (
            <LinkSlide post={post} media={media} />
          )}

          {/* action rail */}
          <div className="absolute bottom-28 right-2.5 z-20 flex flex-col items-center gap-3 md:bottom-auto md:right-5 md:top-1/2 md:-translate-y-1/2">
            <div className="flex flex-col items-center gap-1" title="Score">
              <span className="grid h-11 w-11 place-items-center rounded-full border border-white/15 bg-ink-950/75 text-white">
                <IconArrowUp className="h-5 w-5" />
              </span>
              <span className="font-mono text-[10px] font-medium text-white/90 drop-shadow">{fmtScore(post.score ?? 0)}</span>
            </div>
            <RailButton
              onClick={() => onComments(post)}
              label={fmtScore(post.num_comments ?? 0)}
              title="Comments"
              ariaLabel={`Comments (${fmtScore(post.num_comments ?? 0)})`}
            >
              <IconComment className="h-5 w-5" />
            </RailButton>
            <RailButton onClick={copy} label="copy" title="Copy reddit link" ariaLabel="Copy Reddit link">
              <IconLink className="h-5 w-5" />
            </RailButton>
            <a
              href={`https://www.reddit.com${post.permalink}`}
              target="_blank"
              rel="noreferrer"
              className="group flex flex-col items-center gap-1"
              title="Open on reddit.com"
              aria-label="Open post on reddit.com"
            >
              <span className="grid h-11 w-11 place-items-center rounded-full border border-white/15 bg-ink-950/75 text-white transition-[transform,background-color] duration-200 group-hover:scale-105 group-hover:bg-ink-900 group-active:scale-90">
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
                <span className="rounded border border-white/15 bg-ink-950/75 px-1.5 py-px text-[9px]">
                  {fmtDuration(media.duration)}
                </span>
              ) : null}
            </p>
            <h2 className="mt-1.5 line-clamp-2 max-w-2xl text-[15px] font-bold leading-snug text-white md:text-base">
              {post.title}
            </h2>
            {post.link_flair_text && (
              <span className="mt-2 inline-block rounded border border-white/15 bg-ink-950/75 px-2 py-0.5 font-mono text-[10px] text-white/80">
                {post.link_flair_text}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
});

/* ---------------------------- reel view ---------------------------- */

interface ReelViewProps {
  posts: RedditPost[];
  mediaMap: Map<string, MediaInfo | null>;
  startIndex: number;
  onClose: () => void;
  onActivePost?: (id: string) => void;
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
  onActivePost,
  onNeedMore,
  loadingMore,
  exhausted,
  onToast,
}: ReelViewProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragLayerRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const ioRef = useRef<IntersectionObserver | null>(null);
  const jumpingRef = useRef(startIndex > 0);
  const scrollWillChangeTimerRef = useRef<number | null>(null);
  const isPhone = useIsPhone();
  const [active, setActive] = useState(() => Math.min(startIndex, Math.max(0, posts.length - 1)));
  const [sheetPost, setSheetPost] = useState<RedditPost | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const registerRef = useCallback((i: number, el: HTMLDivElement | null) => {
    const prev = slideRefs.current.get(i);
    if (prev === el) return;
    if (prev) ioRef.current?.unobserve(prev);
    if (el) {
      slideRefs.current.set(i, el);
      ioRef.current?.observe(el);
    } else {
      slideRefs.current.delete(i);
    }
  }, []);

  /* lock body scroll and manage dialog focus */
  useEffect(() => {
    openerRef.current = document.activeElement as HTMLElement | null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();
    return () => {
      document.body.style.overflow = prev;
      openerRef.current?.focus();
    };
  }, []);

  /* jump to the clicked card before IO runs; double-rAF re-checks in case mobile dvh settles late */
  useLayoutEffect(() => {
    if (startIndex <= 0) {
      jumpingRef.current = false;
      return;
    }
    const el = slideRefs.current.get(startIndex);
    if (!el) {
      jumpingRef.current = false;
      return;
    }
    el.scrollIntoView({ behavior: "auto" });
    let cancelled = false;
    requestAnimationFrame(() => {
      if (cancelled) return;
      requestAnimationFrame(() => {
        if (cancelled) return;
        if (Math.abs(el.getBoundingClientRect().top) > 2) el.scrollIntoView({ behavior: "auto" });
        jumpingRef.current = false;
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* detect the visible slide via IntersectionObserver */
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            const idx = Number((e.target as HTMLElement).dataset.index);
            if (Number.isNaN(idx)) continue;
            if (jumpingRef.current && idx !== startIndex) continue;
            jumpingRef.current = false;
            setActive((prev) => (prev === idx ? prev : idx));
          }
        }
      },
      { root, threshold: 0.6 }
    );
    ioRef.current = io;
    slideRefs.current.forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      ioRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* pause every video in non-active slides so at most one video plays at a time */
  useEffect(() => {
    slideRefs.current.forEach((el, i) => {
      if (i === active) return;
      el.querySelectorAll("video").forEach((v) => {
        if (!v.paused) v.pause();
      });
    });
  }, [active]);

  /* preload only the next slide's media so swiping forward feels instant */
  useEffect(() => {
    const next = posts[active + 1];
    if (!next) return;
    const m = mediaMap.get(next.id);
    if (!m) return;

    let url: string | undefined;
    if (m.kind === "image") {
      url = selectReelImageUrls(m, isPhone).sizedSrc;
    } else if (m.kind === "gallery") {
      const first = m.gallery?.[0];
      if (first) {
        url =
          first.kind === "video"
            ? first.previewUrl || m.poster
            : selectGalleryImageUrls(first, isPhone).sizedSrc;
      }
    } else if (m.kind === "video") {
      url = m.poster;
    } else {
      url = m.src;
    }

    if (!url) return;
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    img.decode?.().catch(() => {});
  }, [active, posts, mediaMap, isPhone]);

  /* keep the feed stocked */
  useEffect(() => {
    if (posts.length > 0 && active >= posts.length - 6) onNeedMore();
  }, [active, posts.length, onNeedMore]);

  /* clean up any scroll will-change timer on unmount */
  useEffect(() => {
    return () => {
      if (scrollWillChangeTimerRef.current !== null) {
        window.clearTimeout(scrollWillChangeTimerRef.current);
      }
    };
  }, []);

  const onTrackScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (el.style.willChange !== "transform") el.style.willChange = "transform";
    if (scrollWillChangeTimerRef.current !== null) {
      window.clearTimeout(scrollWillChangeTimerRef.current);
    }
    scrollWillChangeTimerRef.current = window.setTimeout(() => {
      scrollWillChangeTimerRef.current = null;
      if (containerRef.current) containerRef.current.style.willChange = "";
    }, 150);
  }, []);

  const goTo = useCallback(
    (i: number) => {
      const clamped = Math.max(0, Math.min(i, posts.length - 1));
      slideRefs.current
        .get(clamped)
        ?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth" });
    },
    [posts.length]
  );

  /* comments sheet is a real history entry: `comments=<id>` in the URL.
     Opening pushes, Back (or any close control) pops, refresh/deep link re-opens it. */
  const commentsId = useRoute().comments;
  useEffect(() => {
    if (commentsId) {
      const p = posts.find((x) => x.id === commentsId);
      if (!p) return;
      setSheetPost(p);
      const raf = requestAnimationFrame(() => setSheetOpen(true));
      return () => cancelAnimationFrame(raf);
    }
    setSheetOpen(false);
    const t = window.setTimeout(() => setSheetPost(null), 320);
    return () => window.clearTimeout(t);
  }, [commentsId, posts]);

  const openComments = useCallback((p: RedditPost) => {
    nav.push({ ...nav.current(), comments: p.id });
  }, []);

  const closeComments = useCallback(() => {
    nav.closeTo({ ...nav.current(), comments: undefined });
  }, []);

  /* keep the URL's post=<id> in sync with the slide being viewed (debounced replace) */
  const activeId = posts[active]?.id;
  useEffect(() => {
    if (!activeId || !onActivePost) return;
    const t = window.setTimeout(() => onActivePost(activeId), 300);
    return () => window.clearTimeout(t);
  }, [activeId, onActivePost]);

  /* keyboard: trap Tab inside dialog + esc / arrows / j-k */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!sheetOpen) trapFocusTab(dialogRef.current, e);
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
  const swipeState = useRef<{ x: number; y: number; t: number; moved: boolean } | null>(null);

  const onSwipeStart = (e: ReactTouchEvent) => {
    jumpingRef.current = false;
    if (sheetOpenRef.current || galleryRef.current) {
      swipeState.current = null;
      return;
    }
    swipeState.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), moved: false };
  };
  const onSwipeMove = (e: ReactTouchEvent) => {
    const s = swipeState.current;
    const el = dragLayerRef.current;
    if (!s || !el) return;
    const dx = e.touches[0].clientX - s.x;
    const dy = e.touches[0].clientY - s.y;
    if (dx > 14 && dx > Math.abs(dy) * 1.4) {
      s.moved = true;
      el.style.willChange = "transform";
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
    if (s.moved) {
      el.style.transition = "transform 0.32s cubic-bezier(0.2,0.7,0.3,1)";
      el.style.transform = "";
    } else {
      el.style.willChange = "";
    }
    if (dx > 80 && dx > Math.abs(dy) * 1.6 && dt < 500) onClose();
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Reel viewer"
      className="anim-fade fixed inset-0 z-50 bg-black"
      onTouchStart={onSwipeStart}
      onTouchMove={onSwipeMove}
      onTouchEnd={onSwipeEnd}
    >
      {/* progress hairline */}
      <div
        className="absolute left-0 top-0 z-40 h-0.5 bg-ember-500 transition-[width] duration-300"
        style={{ width: `${progress}%` }}
      />

      <div
        ref={dragLayerRef}
        inert={sheetOpen}
        onTransitionEnd={(e) => {
          if (e.target === dragLayerRef.current && e.propertyName === "transform") {
            dragLayerRef.current.style.willChange = "";
          }
        }}
        className="relative h-full w-full"
      >
        <div
          ref={containerRef}
          onScroll={onTrackScroll}
          className="no-scrollbar h-dvh snap-y snap-mandatory overflow-y-auto overscroll-contain"
        >
          {posts.map((post, i) => (
            <Slide
              key={post.id}
              index={i}
              post={post}
              media={mediaMap.get(post.id) ?? null}
              active={i === active}
              nearActive={Math.abs(i - active) <= 1}
              inWindow={Math.abs(i - active) <= WINDOW}
              isPhone={isPhone}
              registerRef={registerRef}
              onComments={openComments}
              onToast={onToast}
            />
          ))}

          {exhausted && posts.length > 0 && (
            <div className="grid h-dvh snap-start place-items-center bg-black px-6">
              <div className="text-center">
                <span className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-white/20 bg-ember-500/10 text-ember-400">
                  <IconPlay className="h-5 w-5" />
                </span>
                <h2 className="mt-4 font-display text-2xl font-extrabold tracking-tight text-white">
                  You're all caught up
                </h2>
                <p className="mt-2 font-mono text-xs text-white/55">
                  {posts.length} posts scrolled · end of this feed
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="mt-6 h-10 rounded-lg bg-ember-500 px-5 text-sm font-bold text-ink-950 transition-[transform,background-color] hover:bg-ember-400 active:scale-95"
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
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            title="Close reel (Esc)"
            aria-label="Close reel"
            className="pointer-events-auto grid h-9 w-9 place-items-center rounded-full border border-white/15 bg-ink-950/75 text-white transition-[transform,background-color] hover:bg-ink-900 active:scale-90"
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
