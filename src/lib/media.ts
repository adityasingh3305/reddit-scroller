import type { RedditPost } from "./reddit";

/* ------------------------------------------------------------------ */
/*  Media normalization: reddit post → playable/viewable media object  */
/*  Video handling mirrors the original scroller pipeline:             */
/*  v.redd.it DASH_1080 + HLS · gifv/mp4/webm · redgifs · oembed ·     */
/*  gif→mp4 variants · link posts that are secretly videos             */
/* ------------------------------------------------------------------ */

export type MediaKind = "video" | "image" | "gallery" | "external";

export interface MediaSource {
  src: string;
  type: string;
}

/** One rung of a preview ladder — small → large, last entry = full. */
export interface MediaResolution {
  url: string;
  w: number;
  h: number;
}

export interface GalleryImage {
  /** Frames can be plain images or inline reddit videos / encoded gifs */
  kind: "image" | "video";
  /** Full-res image, or the playable video source (DASH mp4 / HLS) */
  source: string;
  /** Mid-res image used inside the reel (video frames: same as source) */
  displayUrl: string;
  /** Smallest image rung — grid thumbnail / video poster */
  previewUrl: string;
  resolutions: MediaResolution[];
  w?: number;
  h?: number;
  /** video frames only */
  hlsSource?: string;
  duration?: number;
}

export interface MediaInfo {
  kind: MediaKind;
  /** Full-res / primary source (i.redd.it original, DASH_1080, …) */
  src: string;
  /** Extra <source>-style fallbacks, tried in order after `src` */
  sources?: MediaSource[] | null;
  /** HLS playlist for hls.js / native Safari playback */
  hlsSource?: string;
  dashSource?: string;
  poster?: string;
  /** Mid-res rung for grid rendering (`resolutions[3] || [2]`) */
  displayUrl?: string;
  /** Smallest rung (`resolutions[0]`) */
  previewUrl?: string;
  resolutions?: MediaResolution[] | null;
  w?: number;
  h?: number;
  gallery?: GalleryImage[];
  externalUrl?: string;
  duration?: number;
  /** When set, the player resolves a signed audio-bearing MP4 via the Redgifs API */
  redgifsId?: string;
}

export const POPULAR_SUBS = [
  "aww",
  "pics",
  "gifs",
  "videos",
  "mildlyinteresting",
  "EarthPorn",
  "nextfuckinglevel",
  "oddlysatisfying",
  "Art",
  "food",
  "interestingasfuck",
  "Damnthatsinteresting",
];

/** Reddit HTML-escapes ampersands inside JSON URLs. */
export const cleanUrl = (u?: string): string => (u ? u.replace(/&amp;/g, "&") : u ?? "");

/* --------------------------- Redgifs ------------------------------ */

export function extractRedgifsId(url?: string): string | null {
  if (!url) return null;
  try {
    const parts = new URL(url).pathname.split("/");
    const last = parts.pop() || parts.pop() || "";
    const id = last
      .replace("-mobile", "")
      .replace(".jpg", "")
      .replace(".mp4", "")
      .split("-")[0];
    return id || null;
  } catch {
    return null;
  }
}

/** True when either the post or its reddit_video_preview declares an audio track. */
export function postHasAudio(post: RedditPost): boolean {
  return !!(post.has_audio || post.hasAudio || post.preview?.reddit_video_preview?.has_audio);
}

/* The Redgifs CDN often refuses anonymous hotlinks (and Reddit's preview
   transcodes are silent), so the player can resolve a signed HD MP4 with
   the real audio track through the anonymous-token API. The token is
   cached for the session. */
let rgTokenPromise: Promise<string> | null = null;

function redgifsToken(): Promise<string> {
  if (!rgTokenPromise) {
    rgTokenPromise = fetch("https://api.redgifs.com/v2/auth/temporary", { credentials: "omit" })
      .then((r) => {
        if (!r.ok) throw new Error(`redgifs auth ${r.status}`);
        return r.json();
      })
      .then((d) => {
        if (!d?.token) throw new Error("redgifs auth: empty token");
        return d.token as string;
      })
      .catch((e) => {
        rgTokenPromise = null; // allow a retry on the next slide
        throw e;
      });
  }
  return rgTokenPromise;
}

export async function resolveRedgifs(
  id: string
): Promise<{ url: string; poster?: string } | null> {
  try {
    const token = await redgifsToken();
    const res = await fetch(`https://api.redgifs.com/v2/gifs/${id}`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: "omit",
    });
    if (!res.ok) return null;
    const data = await res.json();
    const urls = data?.gif?.urls ?? {};
    const url: string | undefined = urls.hd || urls.sd;
    return url ? { url, poster: urls.poster } : null;
  } catch {
    return null;
  }
}

/* --------------------------- previews ----------------------------- */

/** Poster straight from the preview resolution ladder, like the original. */
function posterFromPreview(post: RedditPost): string | undefined {
  const r: any[] = post.preview?.images?.[0]?.resolutions ?? [];
  const raw: string = r[2]?.url || r[1]?.url || r[0]?.url || "";
  return raw ? cleanUrl(raw) : undefined;
}

/** Full small→large ladder from `preview.images[0].resolutions`. */
function resolutionsFromPreview(post: RedditPost): MediaResolution[] | null {
  const r: any[] = post.preview?.images?.[0]?.resolutions ?? [];
  if (!r.length) return null;
  return r.map((x) => ({ url: cleanUrl(x.url), w: x.width, h: x.height }));
}

function previewImage(post: RedditPost): { url: string; w: number; h: number } | null {
  const p = post.preview?.images?.[0];
  if (!p) return null;
  const resolutions: any[] = Array.isArray(p.resolutions) ? p.resolutions : [];
  const pick = [...resolutions].reverse().find((r) => r.width <= 720) ?? p.source;
  if (!pick?.url) return null;
  return { url: cleanUrl(pick.url), w: pick.width, h: pick.height };
}

/** Best available thumbnail for grid cards. */
export function thumbnailFor(post: RedditPost): { url: string; w: number; h: number } | null {
  const pv = previewImage(post);
  if (pv) return pv;
  const t = post.thumbnail;
  if (typeof t === "string" && /^https?:/.test(t)) return { url: cleanUrl(t), w: 140, h: 140 };
  if (post.media?.oembed?.thumbnail_url)
    return { url: cleanUrl(post.media.oembed.thumbnail_url), w: 480, h: 270 };
  return null;
}

/**
 * Grid thumbnail source — mid-res fast preview (`displayUrl`, ~640px)
 * so masonry cards load quickly while ReelView retains the full original.
 */
export function gridThumb(
  media: MediaInfo | null,
  post: RedditPost
): { url: string; w?: number; h?: number } | null {
  if (media?.kind === "image") {
    return { url: media.displayUrl || media.src, w: media.w, h: media.h };
  }
  if (media?.kind === "gallery") {
    const first = media.gallery?.[0];
    if (first) {
      /* video frames: use the thumbnail rung — `source` there is an mp4, not an image */
      const url =
        first.kind === "video"
          ? first.previewUrl || first.displayUrl
          : first.displayUrl || first.source;
      return { url, w: first.w, h: first.h };
    }
  }
  if (media?.kind === "video") {
    const r: any[] = post.preview?.images?.[0]?.resolutions ?? [];
    const pick = r[3] ?? r[2] ?? (r.length ? r[r.length - 1] : null);
    if (pick?.url) return { url: cleanUrl(pick.url), w: pick.width, h: pick.height };
    if (media.poster) return { url: media.poster, w: media.w, h: media.h };
  }
  const t = thumbnailFor(post);
  if (t) return t;
  if (media?.poster) return { url: media.poster, w: media.w, h: media.h };
  return null;
}

/** A low-res rung to blur-up from while the full-HD thumbnail loads. */
export function gridThumbLow(media: MediaInfo | null): string | undefined {
  if (media?.kind === "image") return media.previewUrl ?? media.displayUrl;
  if (media?.kind === "gallery") return media.gallery?.[0]?.previewUrl;
  if (media?.kind === "video") return media.poster;
  return undefined;
}

/**
 * Ordered playback ladder for a media object: primary source first, then
 * every alternate <source> — with v.redd.it DASH/CMAF urls expanded into a
 * rendition ladder. Shared by the reel player and grid previews.
 */
export function buildSourceList(media: MediaInfo): string[] {
  const list: string[] = [];
  const push = (u: string) => {
    if (u && !list.includes(u)) list.push(u);
  };
  const expand = (raw?: string) => {
    if (!raw) return;
    const u = cleanUrl(raw);
    const match = u.match(/^(https:\/\/v\.redd\.it\/[^/]+\/)(DASH|CMAF)_(\d+)\.mp4(.*)$/);
    if (match) {
      const [, base, fmt, resStr, qs] = match;
      const maxRes = Number(resStr) || 1080;
      push(u);
      for (const n of [1080, 720, 480, 360, 240]) {
        if (n <= maxRes) push(`${base}${fmt}_${n}.mp4${qs}`);
      }
    } else {
      push(u);
    }
  };
  expand(media.src);
  media.sources?.forEach((s) => expand(s.src));
  return list;
}

/* ------------------------- main normalize ------------------------- */

export function normalizeMedia(post: RedditPost): MediaInfo | null {
  const url: string = post.url ?? "";
  const domain: string = post.domain ?? "";
  const rvp = post.preview?.reddit_video_preview;

  /* 1 — v.redd.it / native reddit video → DASH/CMAF + HLS (or preview.redd.it mp4) */
  const rv =
    post.media?.reddit_video ??
    post.secure_media?.reddit_video ??
    post.crosspost_parent_list?.[0]?.media?.reddit_video ??
    post.crosspost_parent_list?.[0]?.secure_media?.reddit_video;
  if (domain === "v.redd.it" || (post.is_video && rv)) {
    if (!rv) return null;
    const fallback = cleanUrl(rv.fallback_url);
    const vMatch = fallback.match(/^(https:\/\/v\.redd\.it\/[^/]+\/)(DASH|CMAF)_(\d+)\.mp4/);
    const bestSource = vMatch ? `${vMatch[1]}${vMatch[2]}_${vMatch[3]}.mp4` : fallback;
    const sources: MediaSource[] = [];
    if (fallback && fallback !== bestSource) {
      sources.push({ src: fallback, type: "video/mp4" });
    }
    return {
      kind: "video",
      src: bestSource || cleanUrl(rv.hls_url),
      sources: sources.length ? sources : null,
      hlsSource: rv.hls_url ? cleanUrl(rv.hls_url) : undefined,
      dashSource: rv.dash_url ? cleanUrl(rv.dash_url) : undefined,
      poster: posterFromPreview(post),
      w: rv.width,
      h: rv.height,
      duration: rv.duration,
    };
  }

  /* 2 — direct .gifv / .mp4 / .webm links (imgur & friends) */
  if (url.includes(".gifv") || /\.(mp4|webm)([?#]|$)/i.test(url)) {
    const preview: any = rvp ?? {};
    const source = url.includes(".gifv")
      ? url.replace(".gifv", ".mp4")
      : preview.fallback_url || url;
    return {
      kind: "video",
      src: cleanUrl(source),
      hlsSource: preview.hls_url ? cleanUrl(preview.hls_url) : undefined,
      dashSource: preview.dash_url ? cleanUrl(preview.dash_url) : undefined,
      poster: posterFromPreview(post),
      w: preview.width || post.preview?.images?.[0]?.source?.width || 0,
      h: preview.height || post.preview?.images?.[0]?.source?.height || 0,
      duration: preview.duration,
    };
  }

  /* 3 — Redgifs: audio preview first, then oembed id → mobile mp4 + reddit preview fallback.
     Reddit's preview HLS of a redgifs link is a silent transcode, so it is
     only used as the adaptive stream when it actually carries audio —
     otherwise audio comes from the mp4 ladder + the signed API resolve. */
  if (domain.includes("redgifs")) {
    const id = extractRedgifsId(post.media?.oembed?.thumbnail_url ?? url);
    const hasAudio = postHasAudio(post);
    if (rvp?.fallback_url && hasAudio) {
      return {
        kind: "video",
        src: cleanUrl(rvp.fallback_url),
        hlsSource: rvp.hls_url ? cleanUrl(rvp.hls_url) : undefined,
        poster: posterFromPreview(post),
        w: rvp.width,
        h: rvp.height,
        duration: rvp.duration,
        externalUrl: url,
      };
    }
    const o = post.media?.oembed;
    const poster =
      posterFromPreview(post) ??
      (id ? `https://media.redgifs.com/${id}-mobile.jpg` : undefined);
    const sources: MediaSource[] = [];
    if (id) sources.push({ src: `https://media.redgifs.com/${id}-mobile.mp4`, type: "video/mp4" });
    if (rvp?.fallback_url) sources.push({ src: cleanUrl(rvp.fallback_url), type: "video/mp4" });
    if (sources.length || rvp?.hls_url) {
      return {
        kind: "video",
        src: sources[0]?.src ?? cleanUrl(rvp?.hls_url),
        sources: sources.length ? sources : null,
        hlsSource: (hasAudio || !rvp?.fallback_url) && rvp?.hls_url ? cleanUrl(rvp.hls_url) : undefined,
        poster,
        w: o?.width ?? rvp?.width,
        h: o?.height ?? rvp?.height,
        duration: rvp?.duration,
        externalUrl: url,
        redgifsId: id ?? undefined,
      };
    }
    /* no audio preview, no oembed, no id — fall through to the generic
       oembed / link-post checks below, exactly like the original pipeline */
  }

  /* 4 — generic oembed video (Redgifs in disguise vs external embeds like YouTube) */
  if (post.media?.oembed?.type === "video") {
    const o = post.media.oembed;
    const isRedgifsOembed =
      String(o.provider_name ?? "").toLowerCase().includes("redgifs") ||
      String(o.thumbnail_url ?? "").includes("redgifs.com") ||
      url.includes("redgifs.com");

    if (isRedgifsOembed) {
      const id = extractRedgifsId(o.thumbnail_url ?? url);
      const hasAudio = postHasAudio(post);
      const poster =
        posterFromPreview(post) ??
        (id ? `https://media.redgifs.com/${id}-mobile.jpg` : undefined);
      const sources: MediaSource[] = [];
      if (id) sources.push({ src: `https://media.redgifs.com/${id}-mobile.mp4`, type: "video/mp4" });
      if (rvp?.fallback_url) sources.push({ src: cleanUrl(rvp.fallback_url), type: "video/mp4" });
      return {
        kind: "video",
        src: id ? `https://media.redgifs.com/${id}-mobile.mp4` : cleanUrl(rvp?.fallback_url ?? ""),
        hlsSource: (hasAudio || !rvp?.fallback_url) && rvp?.hls_url ? cleanUrl(rvp.hls_url) : undefined,
        sources: sources.length ? sources : null,
        poster,
        w: o.width,
        h: o.height,
        duration: rvp?.duration,
        externalUrl: url,
        redgifsId: id ?? undefined,
      };
    }

    if (rvp?.fallback_url) {
      return {
        kind: "video",
        src: cleanUrl(rvp.fallback_url),
        hlsSource: rvp.hls_url ? cleanUrl(rvp.hls_url) : undefined,
        poster: posterFromPreview(post) ?? (o.thumbnail_url ? cleanUrl(o.thumbnail_url) : undefined),
        w: rvp.width || o.thumbnail_width || o.width,
        h: rvp.height || o.thumbnail_height || o.height,
        duration: rvp.duration,
        externalUrl: url,
      };
    }

    const thumb = posterFromPreview(post) ?? (o.thumbnail_url ? cleanUrl(o.thumbnail_url) : "");
    if (thumb) {
      return {
        kind: "external",
        src: thumb,
        w: o.thumbnail_width || o.width,
        h: o.thumbnail_height || o.height,
        externalUrl: url,
      };
    }
  }

  /* 5 — image post whose gif has an encoded mp4 variant */
  if (post.post_hint === "image" && /\.gif([?#]|$)/i.test(url)) {
    const img = post.preview?.images?.[0];
    const mp4Src: string | undefined = img?.variants?.mp4?.source?.url;
    if (mp4Src) {
      return {
        kind: "video",
        src: cleanUrl(mp4Src),
        poster: posterFromPreview(post),
        w: img?.source?.width || 640,
        h: img?.source?.height || 480,
      };
    }
    /* no mp4 variant — fall through and render the gif as an image */
  }

  /* 6 — link posts that are actually videos (gifv / gfycat / previews) */
  if (post.post_hint === "link" && url) {
    const isGifv = url.includes(".gifv");
    if (
      isGifv ||
      /\.(mp4|webm)([?#]|$)/i.test(url) ||
      url.includes("gfycat.com") ||
      rvp ||
      rv
    ) {
      return {
        kind: "video",
        src: cleanUrl(
          isGifv
            ? url.replace(".gifv", ".mp4")
            : rvp?.fallback_url || rv?.fallback_url || url
        ),
        hlsSource: (rvp?.hls_url || rv?.hls_url) ? cleanUrl(rvp?.hls_url || rv?.hls_url) : undefined,
        dashSource: (rvp?.dash_url || rv?.dash_url) ? cleanUrl(rvp?.dash_url || rv?.dash_url) : undefined,
        poster: posterFromPreview(post),
        w: rvp?.width || post.preview?.images?.[0]?.source?.width || rv?.width || 0,
        h: rvp?.height || post.preview?.images?.[0]?.source?.height || rv?.height || 0,
        duration: rvp?.duration ?? rv?.duration,
        externalUrl: url.includes("gfycat.com") ? url : undefined,
      };
    }
  }

  /* 7 — galleries: mixed image + video frames, per-item ladder from media_metadata */
  if (post.gallery_data?.items?.length && post.media_metadata) {
    const images: GalleryImage[] = [];
    for (const item of post.gallery_data.items) {
      const m = post.media_metadata?.[item.media_id];
      if (m?.status !== "valid") continue;

      const resolutions: MediaResolution[] = (m.p ?? []).map((r: any) => ({
        url: cleanUrl(r.u),
        w: r.x,
        h: r.y,
      }));
      const thumb = resolutions[0]?.url;

      /* video frame (e === "RedditVideo"): HLS playlist in `x`, DASH mp4 in `s.u` */
      if (m.e === "RedditVideo") {
        const hls = typeof m.x === "string" ? cleanUrl(m.x) : undefined;
        let src = m.s?.u ? cleanUrl(m.s.u) : "";
        if (!src && hls) {
          const v = hls.match(/https:\/\/v\.redd\.it\/([^/?]+)\//);
          if (v) src = `https://v.redd.it/${v[1]}/DASH_1080.mp4`;
        }
        if (!src && !hls) continue;
        images.push({
          kind: "video",
          source: src || hls!,
          displayUrl: src || hls!,
          previewUrl: thumb ?? "",
          resolutions,
          w: m.s?.x || undefined,
          h: m.s?.y || undefined,
          hlsSource: hls,
          duration: m.s?.duration,
        });
        continue;
      }

      /* gif frame with an encoded mp4 → play it as a video */
      if (m.e === "AnimatedImage" && m.s?.mp4) {
        images.push({
          kind: "video",
          source: cleanUrl(m.s.mp4),
          displayUrl: cleanUrl(m.s.mp4),
          previewUrl: thumb ?? cleanUrl(m.s.u),
          resolutions,
          w: m.s.x || undefined,
          h: m.s.y || undefined,
        });
        continue;
      }

      if (!m.s?.u) continue;
      const source = cleanUrl(m.s.u);
      resolutions.push({ url: source, w: m.s.x || 0, h: m.s.y || 0 }); // last = full
      images.push({
        kind: "image",
        source,
        displayUrl: resolutions[2]?.url || source,
        previewUrl: thumb ?? source,
        resolutions,
        w: m.s.x || 0,
        h: m.s.y || 0,
      });
    }
    if (images.length) {
      return {
        kind: "gallery",
        src: images[0].source,
        gallery: images,
        poster: images[0].previewUrl,
        w: images[0].w || undefined,
        h: images[0].h || undefined,
      };
    }
  }

  /* 8 — plain images: full source + resolution ladder */
  const pv = previewImage(post);
  const resolutions = resolutionsFromPreview(post);
  const fullW = post.preview?.images?.[0]?.source?.width || 0;
  const fullH = post.preview?.images?.[0]?.source?.height || 0;
  if (dest_is_image(post, url, domain)) {
    return {
      kind: "image",
      src: cleanUrl(url.replace(/\.gifv$/i, ".gif")), // full quality original
      resolutions,
      displayUrl: resolutions?.[3]?.url || resolutions?.[2]?.url, // grid = mid
      previewUrl: resolutions?.[0]?.url, // smallest thumb
      w: fullW || pv?.w,
      h: fullH || pv?.h,
      externalUrl: domain.includes("imgur") ? cleanUrl(url) : undefined,
    };
  }
  if (
    pv &&
    (post.post_hint === "image" ||
      domain === "i.redd.it" ||
      /^https:\/\/preview\.redd\.it\//.test(pv.url))
  ) {
    /* max quality: the largest preview rung, not the 720px pick */
    const topSrc: string | undefined = post.preview?.images?.[0]?.source?.url;
    return {
      kind: "image",
      src: topSrc ? cleanUrl(topSrc) : pv.url,
      resolutions,
      displayUrl: resolutions?.[3]?.url || resolutions?.[2]?.url,
      previewUrl: resolutions?.[0]?.url,
      w: fullW || pv.w,
      h: fullH || pv.h,
    };
  }

  /* 9 — external link cards */
  if (post.post_hint === "link" && pv) {
    return { kind: "external", src: pv.url, w: pv.w, h: pv.h, externalUrl: url };
  }

  return null; // text / unsupported post
}

function dest_is_image(post: RedditPost, url: string, domain: string): boolean {
  if (!url) return false;
  if (/\.(jpe?g|png|webp|gif)([?#]|$)/i.test(url)) return true;
  if (domain === "i.redd.it") return true;
  if (/\.imgur\.com$/.test(domain) && !url.includes("/a/") && !url.includes("/gallery/"))
    return true;
  void post;
  return false;
}

/* --------------------------- formatting --------------------------- */

export function fmtScore(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${sign}${abs}`;
}

export function timeAgo(utcSeconds: number): string {
  const diff = Math.max(1, Math.floor(Date.now() / 1000 - utcSeconds));
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}d`;
  if (diff < 86400 * 365) return `${Math.floor(diff / (86400 * 30))}mo`;
  return `${Math.floor(diff / (86400 * 365))}y`;
}

export function fmtDuration(seconds?: number): string {
  if (!seconds) return "";
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export const clampRatio = (w?: number, h?: number): number | null => {
  if (!w || !h) return null;
  return Math.min(2.2, Math.max(0.45, w / h));
};
