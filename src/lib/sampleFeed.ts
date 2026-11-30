/* ------------------------------------------------------------------ */
/*  Offline sample feed                                                */
/*  Reddit's anonymous JSON is not reachable from every environment:   */
/*  the browser gets no CORS headers, and sandboxed previews block the */
/*  host entirely. When that happens the app falls back to this        */
/*  locally-generated demo feed so the grid, reel and comments UI can  */
/*  still be exercised with zero network access.                       */
/*  Every image is a generated inline SVG data-URI — nothing is        */
/*  fetched, nothing is hotlinked.                                     */
/* ------------------------------------------------------------------ */

import type { CommentNode, FeedPage, RedditPost, SubInfo } from "./reddit";

const PAGE_SIZE = 24;

interface Palette {
  a: string;
  b: string;
  c: string;
  ink: string;
}

const PALETTES: Palette[] = [
  { a: "#FF6B3D", b: "#8E1B3F", c: "#FFC470", ink: "#1B0A12" },
  { a: "#3DD6C4", b: "#0B4F6C", c: "#A8F0E4", ink: "#04222B" },
  { a: "#8B7BFF", b: "#2A1B6B", c: "#D9D2FF", ink: "#120A33" },
  { a: "#FFD166", b: "#C1440E", c: "#FFF3C4", ink: "#2A1405" },
  { a: "#6EE7A8", b: "#0F5132", c: "#D6FFE6", ink: "#052015" },
  { a: "#FF8FB1", b: "#7A1C4B", c: "#FFD8E4", ink: "#2A0716" },
  { a: "#7DD3FC", b: "#1E3A8A", c: "#E0F2FE", ink: "#0A1836" },
  { a: "#F4A261", b: "#264653", c: "#FFE8D6", ink: "#102028" },
];

const TITLES: Array<[string, string]> = [
  ["aww", "My cat has decided the printer is a heated bed"],
  ["aww", "Rescue pup's first day at the beach — pure joy"],
  ["pics", "Fog rolling over the ridge at 5:12am"],
  ["EarthPorn", "Two hours of hiking for this one frame"],
  ["oddlysatisfying", "Watch the paint pour settle into a perfect circle"],
  ["interestingasfuck", "The inside of a cathedral organ pipe"],
  ["food", "First attempt at hand-pulled noodles"],
  ["Art", "Ink study — 40 minutes, one brush"],
  ["mildlyinteresting", "This tomato grew a perfect seam down the middle"],
  ["nextfuckinglevel", "Street artist finishes a mural in one sitting"],
  ["pics", "The old library at closing time"],
  ["aww", "He waits by the door every single evening"],
  ["EarthPorn", "Desert bloom after three days of rain"],
  ["oddlysatisfying", "Sand raked into mathematically perfect rows"],
  ["interestingasfuck", "A 3,000-piece mechanical model, all brass"],
  ["food", "Cast iron pizza, week nine of trying"],
  ["Art", "Watercolour skyline I finished at 2am"],
  ["pics", "Found this abandoned greenhouse behind the orchard"],
  ["mildlyinteresting", "Every pencil in this set sharpened to the same length"],
  ["nextfuckinglevel", "Freehand copper wire sculpture"],
  ["aww", "New kitten meets the big dog. It went well."],
  ["EarthPorn", "Cloud inversion above the valley floor"],
  ["oddlysatisfying", "Glass marbles sorted by weight, not colour"],
  ["pics", "Rain on the window of a late train"],
  ["interestingasfuck", "Blueprints for a bridge that was never built"],
  ["food", "Sourdough crumb shot, finally got the open structure"],
  ["Art", "Paper cutout of the street I grew up on"],
  ["mildlyinteresting", "The bookshelf in this café is alphabetical by colour"],
  ["pics", "Neon reflections in a puddle on 4th street"],
  ["aww", "She stole a leaf and is very proud of it"],
  ["EarthPorn", "Glacial meltwater, impossibly blue"],
  ["oddlysatisfying", "A perfect spiral of stacked firewood"],
  ["nextfuckinglevel", "Hand-carved wooden bicycle. It rides."],
  ["food", "Dumplings, folded 120 times"],
  ["Art", "Charcoal portrait from a photo taken in 1962"],
  ["pics", "The last payphone in my hometown"],
  ["interestingasfuck", "Cross-section of a two-hundred-year-old oak"],
  ["aww", "Bath time is a controlled disaster"],
  ["mildlyinteresting", "This shop's door handle is a spoon"],
  ["oddlysatisfying", "Sweeping the ice rink between periods"],
  ["EarthPorn", "Stars over the salt flats, one exposure"],
  ["pics", "Morning fog inside the stadium bowl"],
  ["food", "Espresso in a cup I threw myself"],
  ["Art", "Mural on a wall that's about to be demolished"],
  ["nextfuckinglevel", "Restored a 1940s radio, dial lights and all"],
  ["aww", "He has claimed the warm laundry forever"],
  ["interestingasfuck", "The world's smallest working padlock"],
  ["pics", "Sunset through the cooling towers"],
];

const AUTHORS = [
  "quietpixel",
  "mossandrust",
  "tinysignals",
  "framewander",
  "saltlamp",
  "loworbit",
  "paperkiln",
  "slowmonday",
  "brickhouseowl",
  "glassyfern",
  "northwindow",
  "cupboardcat",
  "hollowpine",
  "amberdrift",
];

/** Deterministic PRNG so the demo feed is stable across reloads. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0xffffffff;
  };
}

/**
 * Generated abstract artwork: a gradient sky, a light source and a few
 * layered shapes. Rendered as an inline SVG so it needs no network.
 */
function artwork(i: number, w: number, h: number): string {
  const p = PALETTES[i % PALETTES.length];
  const r = rng(i * 2654435761 + 7);
  const style = i % 4;
  const parts: string[] = [];

  if (style === 0) {
    /* layered hills */
    parts.push(`<circle cx="${w * 0.72}" cy="${h * 0.3}" r="${h * 0.16}" fill="${p.c}" opacity=".85"/>`);
    for (let k = 0; k < 3; k++) {
      const y = h * (0.55 + k * 0.14);
      parts.push(
        `<path d="M0 ${y} Q ${w * 0.3} ${y - h * 0.16} ${w * 0.55} ${y} T ${w} ${y - h * 0.05} V ${h} H0 Z" fill="${k % 2 ? p.b : p.ink}" opacity="${0.75 - k * 0.18}"/>`
      );
    }
  } else if (style === 1) {
    /* concentric rings */
    for (let k = 0; k < 6; k++) {
      parts.push(
        `<circle cx="${w * 0.5}" cy="${h * 0.52}" r="${h * (0.1 + k * 0.075)}" fill="none" stroke="${k % 2 ? p.c : p.a}" stroke-width="${Math.max(2, h * 0.012)}" opacity="${0.8 - k * 0.1}"/>`
      );
    }
  } else if (style === 2) {
    /* stacked soft bars */
    const n = 7;
    for (let k = 0; k < n; k++) {
      const y = (h / n) * k;
      const inset = w * (0.06 + r() * 0.22);
      parts.push(
        `<rect x="${inset}" y="${y + h * 0.012}" width="${w - inset * 2}" height="${h / n - h * 0.024}" rx="${h * 0.02}" fill="${k % 3 === 0 ? p.c : k % 3 === 1 ? p.a : p.b}" opacity="${0.55 + r() * 0.35}"/>`
      );
    }
  } else {
    /* floating blobs */
    for (let k = 0; k < 5; k++) {
      const cx = w * (0.16 + r() * 0.68);
      const cy = h * (0.16 + r() * 0.68);
      const rad = h * (0.08 + r() * 0.18);
      parts.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${rad * 1.3}" ry="${rad}" fill="${k % 2 ? p.c : p.a}" opacity="${0.4 + r() * 0.35}"/>`
      );
    }
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0.6" y2="1">` +
    `<stop offset="0" stop-color="${p.a}"/><stop offset="1" stop-color="${p.b}"/>` +
    `</linearGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#g)"/>` +
    parts.join("") +
    `</svg>`;

  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const SIZES = [
  [1080, 1080],
  [1080, 1350],
  [1080, 720],
  [1080, 1440],
  [1080, 810],
];

const now = () => Math.floor(Date.now() / 1000);

/** All demo posts, newest signal first. */
function buildPosts(): RedditPost[] {
  const t0 = now();
  return TITLES.map(([sub, title], i) => {
    const r = rng(i * 97 + 13);
    const [w, h] = SIZES[i % SIZES.length];
    const src = artwork(i, w, h);
    const id = `demo${(i + 1).toString().padStart(3, "0")}`;
    const ratio = h / w;
    const resolutions = [
      { url: src, width: Math.round(w * 0.5), height: Math.round(h * 0.5) },
      { url: src, width: Math.round(w * 0.75), height: Math.round(h * 0.75) },
      { url: src, width: w, height: h },
    ];
    return {
      id,
      name: `t3_${id}`,
      subreddit: sub,
      subreddit_name_prefixed: `r/${sub}`,
      title,
      author: AUTHORS[i % AUTHORS.length],
      score: Math.round(300 + r() * 97500),
      upvote_ratio: 0.72 + r() * 0.27,
      num_comments: Math.round(4 + r() * 900),
      created_utc: t0 - Math.round(600 + i * 2930 + r() * 4000),
      permalink: `/r/${sub}/comments/${id}/${title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 40)}/`,
      url: src,
      domain: "i.redd.it",
      post_hint: "image",
      is_self: false,
      over_18: false,
      stickied: false,
      thumbnail: src,
      preview: {
        enabled: true,
        images: [
          {
            source: { url: src, width: w, height: h },
            resolutions,
            variants: {},
          },
        ],
      },
      /* ignored by the UI, kept so the object still looks like a post */
      demo: true,
      demo_ratio: ratio,
    };
  });
}

const POSTS = buildPosts();

const SAMPLE_SUBS = [
  "aww",
  "pics",
  "EarthPorn",
  "oddlysatisfying",
  "interestingasfuck",
  "food",
  "Art",
  "mildlyinteresting",
  "nextfuckinglevel",
  "gifs",
  "videos",
  "Damnthatsinteresting",
];

function pageOf(posts: RedditPost[], after: string): FeedPage {
  const start = Number(after.replace(/\D/g, "")) || 0;
  const slice = posts.slice(start, start + PAGE_SIZE);
  const next = start + PAGE_SIZE;
  return {
    posts: slice,
    afterToken: next < posts.length ? `sample-${next}` : "",
  };
}

/** One page of the demo feed. `after` is a `sample-N` cursor. */
export function sampleFeedPage(after = ""): FeedPage {
  return pageOf(POSTS, after);
}

/** Demo posts filtered by a free-text query. */
export function sampleSearchPage(query: string, after = ""): FeedPage {
  const q = query.trim().toLowerCase();
  const hits = POSTS.filter(
    (p) =>
      p.title.toLowerCase().includes(q) ||
      String(p.subreddit).toLowerCase().includes(q) ||
      String(p.author).toLowerCase().includes(q)
  );
  return pageOf(hits, after);
}

/** Demo subreddit autocomplete. */
export function sampleSubSearch(query: string): SubInfo[] {
  const q = query.trim().toLowerCase();
  const hits = SAMPLE_SUBS.filter((s) => s.toLowerCase().includes(q)).slice(0, 8);
  return hits.map((name) => sampleSubAbout(name)!);
}

/** Demo subreddit metadata. */
export function sampleSubAbout(name: string): SubInfo | null {
  const clean = name.replace(/^r\//i, "").split("+")[0].trim();
  const known = SAMPLE_SUBS.some((s) => s.toLowerCase() === clean.toLowerCase());
  if (!known) return null;
  const r = rng(clean.length * 7919 + clean.charCodeAt(0));
  return {
    name: clean,
    title: `${clean} — demo community`,
    subscribers: Math.round(120000 + r() * 24000000),
    icon: "",
    description: "Sample data. Reddit's public JSON is unreachable from this preview.",
  };
}

const REPLIES = [
  "This is genuinely lovely, thanks for posting it.",
  "the colours in this are unreal",
  "I keep coming back to this one.",
  "How long did this take you?",
  "That is a suspiciously good photo.",
  "my heart",
  "ok this made my morning",
  "The framing here is doing a lot of work and I respect it.",
  "no notes, perfect",
  "Saved. That's going in the folder.",
  "I have questions and all of them are about the lighting",
  "This subreddit never misses",
];

/** Deterministic demo comment tree for a permalink. */
export function sampleComments(permalink: string): CommentNode[] {
  const seed = [...permalink].reduce((a, c) => a + c.charCodeAt(0), 7);
  const r = rng(seed);
  const t0 = now();
  const count = 3 + Math.floor(r() * 4);
  const nodes: CommentNode[] = [];

  for (let i = 0; i < count; i++) {
    const replies: CommentNode[] = [];
    const replyCount = i === 0 ? 2 : r() > 0.6 ? 1 : 0;
    for (let k = 0; k < replyCount; k++) {
      replies.push({
        id: `demo_c${i}_${k}`,
        author: AUTHORS[(seed + i * 3 + k * 5) % AUTHORS.length],
        body: REPLIES[(seed + i + k * 4) % REPLIES.length],
        score: Math.round(r() * 400),
        created: t0 - Math.round(600 + i * 900 + k * 300),
        depth: 1,
        isOP: false,
        replies: [],
      });
    }
    nodes.push({
      id: `demo_c${i}`,
      author: i === 0 ? String(permalink).split("/")[4] ?? "op" : AUTHORS[(seed + i * 2) % AUTHORS.length],
      body:
        i === 0
          ? "Thanks all — happy to answer anything about how this was made."
          : REPLIES[(seed + i * 3) % REPLIES.length],
      score: Math.round(20 + r() * 3200),
      created: t0 - Math.round(300 + i * 1500),
      depth: 0,
      isOP: i === 0,
      replies,
    });
  }
  return nodes;
}
