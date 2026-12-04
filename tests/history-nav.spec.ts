import { expect, test, type Page } from "@playwright/test";

/* ------------------------------------------------------------------ *
 * Deterministic mock of the Reddit archive API (no real network).     *
 * ------------------------------------------------------------------ */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

function makePosts(sub: string, title = "") {
  const now = Math.floor(Date.now() / 1000);
  return Array.from({ length: 40 }, (_, i) => ({
    id: `${sub.replace(/\W/g, "")}${i}`,
    title: `${title ? title + " " : ""}${sub} post ${i}`,
    subreddit: sub,
    author: "tester",
    score: 100 + i,
    num_comments: 3,
    created_utc: now - 3600 - i * 60,
    permalink: `/r/${sub}/comments/${sub.replace(/\W/g, "")}${i}/post/`,
    url: `https://i.redd.it/${sub.replace(/\W/g, "")}${i}.jpg`,
    domain: "i.redd.it",
    post_hint: "image",
    over_18: false,
    stickied: false,
    preview: {
      images: [{ source: { url: `https://i.redd.it/p${i}.jpg`, width: 800, height: 600 }, resolutions: [] }],
    },
  }));
}

async function mockApi(page: Page) {
  await page.route(/arctic-shift\.photon-reddit\.com\/api\/posts\/search/, async (route) => {
    const u = new URL(route.request().url());
    const sub = u.searchParams.get("subreddit") ?? "aww";
    const title = u.searchParams.get("title") ?? "";
    // only the first page has data -> feed ends cleanly, no endless loading
    const data = u.searchParams.get("before") ? [] : makePosts(sub, title);
    await route.fulfill({ json: { data } });
  });
  await page.route(/arctic-shift\.photon-reddit\.com\/api\/subreddits/, (route) => {
    const u = new URL(route.request().url());
    const name = u.searchParams.get("subreddit_prefix") ?? u.searchParams.get("subreddit") ?? "aww";
    return route.fulfill({ json: { data: [{ display_name: name, title: name, subscribers: 1234 }] } });
  });
  await page.route(/arctic-shift\.photon-reddit\.com\/api\/comments/, (route) =>
    route.fulfill({ json: { data: [] } })
  );
  await page.route(/api\.pullpush\.io/, (route) => route.abort());
  await page.route(/(i|preview|external-preview)\.redd\.it\//, (route) =>
    route.fulfill({ body: PNG, contentType: "image/png" })
  );
}

/* ------------------------------ helpers ------------------------------ */
type View = "list" | "player" | "comments" | "filters";

const reel = (page: Page) => page.getByRole("dialog", { name: "Reel viewer" });
const sheet = (page: Page) => page.getByRole("button", { name: "Close comments" });
const filtersHeading = (page: Page) => page.getByRole("heading", { name: "Feed filters" });
const cards = (page: Page) => page.locator("main article");
const params = (page: Page) => new URL(page.url()).searchParams;

async function expectView(page: Page, view: View) {
  await expect(reel(page))[view === "player" || view === "comments" ? "toBeVisible" : "toBeHidden"]();
  await expect(sheet(page))[view === "comments" ? "toBeVisible" : "toBeHidden"]();
  await expect(filtersHeading(page))[view === "filters" ? "toBeVisible" : "toBeHidden"]();
  if (view === "list") await expect(cards(page).first()).toBeVisible();
}

function visibleCommentsIndex(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('button[aria-label^="Comments"]')].findIndex((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight;
    })
  );
}

async function gotoSub(page: Page, sub: string) {
  const input = page.getByRole("combobox", { name: "Jump to subreddit" });
  await input.fill(sub);
  // wait for the real "r/<sub>" suggestion (not the "Search all of Reddit" row that renders first)
  await expect(page.getByRole("option").filter({ hasText: `r/${sub}` }).first()).toBeVisible();
  await input.press("Enter");
  await expect.poll(() => params(page).get("r")).toBe(sub);
  await expect(cards(page).first()).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

/* ------------------------------------------------------------------ *
 * 1. The main walk: list A -> list B -> player -> comments, then      *
 *    Back x4 and Forward x4, asserting URL + visible view each step.  *
 * ------------------------------------------------------------------ */
test("Back/Forward walk: list → list → player → comments", async ({ page }) => {
  // A — landing list (r defaults to saved/default subreddit "aww")
  await page.goto("/");
  await expectView(page, "list");
  expect(params(page).has("post")).toBe(false);
  const urlA = page.url();

  // B — jump to another subreddit (push)
  await gotoSub(page, "cats");
  await expectView(page, "list");
  const urlB = page.url();
  expect(urlB).not.toBe(urlA);

  // scroll the list so we can verify scroll restoration later
  await page.evaluate(() => window.scrollTo(0, 500));
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeGreaterThan(300);
  await page.waitForTimeout(250); // let the debounced scroll-save run

  // C — open the player from a card that is already on screen (push)
  const onScreen = await page.evaluate(() =>
    [...document.querySelectorAll("main article")].findIndex((el) => {
      const r = el.getBoundingClientRect();
      return r.top > 120 && r.bottom < window.innerHeight;
    })
  );
  expect(onScreen).toBeGreaterThanOrEqual(0);
  await cards(page).nth(onScreen).click();
  await expectView(page, "player");
  const scrollAtOpen = await page.evaluate(() => Math.round(window.scrollY));
  expect(scrollAtOpen).toBeGreaterThan(300); // we really were scrolled down when we left the list
  await expect.poll(() => params(page).get("post")).toMatch(/^cats\d+$/);
  const post0 = params(page).get("post")!;
  expect(params(page).get("r")).toBe("cats");

  // player keeps the URL in sync with the slide via replace (no new entry)
  const lenBefore = await page.evaluate(() => history.length);
  await page.keyboard.press("j");
  await expect.poll(() => params(page).get("post"), { timeout: 5_000 }).not.toBe(post0);
  const post1 = params(page).get("post")!;
  expect(await page.evaluate(() => history.length)).toBe(lenBefore);
  const urlCnext = page.url();

  // D — comments (push)
  // click the Comments button that is on screen (only slides near the active one render it)
  const commentButtons = page.locator('button[aria-label^="Comments"]');
  await expect.poll(() => visibleCommentsIndex(page)).toBeGreaterThanOrEqual(0);
  await commentButtons.nth(await visibleCommentsIndex(page)).click();
  await expectView(page, "comments");
  expect(params(page).get("comments")).toBe(post1);
  const urlD = page.url();

  // ---- Back x3 ----
  await page.goBack(); // D -> C
  await expectView(page, "player");
  await expect(page).toHaveURL(urlCnext);

  await page.goBack(); // C -> B  (overlay closes, scroll restored)
  await expectView(page, "list");
  await expect(page).toHaveURL(urlB);
  await expect
    .poll(() => page.evaluate((y) => Math.abs(Math.round(window.scrollY) - y), scrollAtOpen), { timeout: 5_000 })
    .toBeLessThanOrEqual(2);

  await page.goBack(); // B -> A
  await expectView(page, "list");
  await expect(page).toHaveURL(urlA);

  // ---- Forward x3 ----
  await page.goForward(); // A -> B
  await expect(page).toHaveURL(urlB);
  await expectView(page, "list");

  await page.goForward(); // B -> player
  await expectView(page, "player");
  expect(params(page).get("post")).toBeTruthy();
  expect(params(page).has("comments")).toBe(false);

  await page.goForward(); // player -> comments
  await expectView(page, "comments");
  await expect(page).toHaveURL(urlD);
});

/* ------------------------------------------------------------------ *
 * 2. Search and filters modal are real entries and close on Back.     *
 * ------------------------------------------------------------------ */
test("search and filters modal: Back closes them", async ({ page }) => {
  await page.goto("/?r=cats");
  await expectView(page, "list");
  const urlList = page.url();

  // search (push)
  await page.getByRole("button", { name: /Search post titles in r\// }).click();
  const box = page.getByRole("searchbox");
  await box.fill("kitten");
  await box.press("Enter");
  await expect.poll(() => params(page).get("q")).toBe("kitten");
  await expect(cards(page).first()).toBeVisible();
  const urlSearch = page.url();

  // filters modal over the search view (push)
  await page.getByRole("button", { name: "Feed filters" }).click();
  await expectView(page, "filters");
  expect(params(page).get("modal")).toBe("filters");

  await page.goBack(); // modal closes, still on the search results
  await expectView(page, "list");
  await expect(page).toHaveURL(urlSearch);
  expect(params(page).get("q")).toBe("kitten");

  await page.goBack(); // search -> plain list
  await expect(page).toHaveURL(urlList);
  expect(params(page).has("q")).toBe(false);

  await page.goForward(); // list -> search
  await expect(page).toHaveURL(urlSearch);
  await page.goForward(); // search -> filters
  await expectView(page, "filters");
});

/* ------------------------------------------------------------------ *
 * 3. Close controls use the same contract as Back.                    *
 * ------------------------------------------------------------------ */
test("close buttons pop history instead of stacking new entries", async ({ page }) => {
  await page.goto("/?r=cats");
  await expectView(page, "list");
  const urlList = page.url();
  const len0 = await page.evaluate(() => history.length);

  await cards(page).first().click();
  await expectView(page, "player");
  expect(await page.evaluate(() => history.length)).toBe(len0 + 1);

  await page.getByRole("button", { name: "Close reel" }).click();
  await expectView(page, "list");
  await expect(page).toHaveURL(urlList);

  // the closed player is still reachable with Forward
  await page.goForward();
  await expectView(page, "player");
});

/* ------------------------------------------------------------------ *
 * 4. Direct loads and refreshes work on every route.                  *
 * ------------------------------------------------------------------ */
test("direct load + refresh: list, search, player, comments, modal", async ({ page }) => {
  const routes: Array<[string, View]> = [
    ["/?r=cats", "list"],
    ["/?r=cats&q=kitten&scope=sub&sort=relevance&t=all", "list"],
    ["/?r=cats&post=cats2", "player"],
    ["/?r=cats&post=cats2&comments=cats2", "comments"],
    ["/?r=cats&modal=filters", "filters"],
  ];
  for (const [url, view] of routes) {
    await page.goto(url);
    await expectView(page, view);
    await page.reload();
    await expectView(page, view);
    // the URL we asked for must survive the refresh (same params, nothing dropped)
    const want = new URL(url, "http://x").searchParams;
    for (const [k, v] of want) expect(params(page).get(k)).toBe(v);
  }
});

test("deep link into player: Close falls back to the parent list (no exit, no new entry)", async ({ page }) => {
  await page.goto("/?r=cats&post=cats2");
  await expectView(page, "player");
  const len = await page.evaluate(() => history.length);

  await page.getByRole("button", { name: "Close reel" }).click();
  await expectView(page, "list");
  expect(params(page).get("r")).toBe("cats");
  expect(params(page).has("post")).toBe(false);
  expect(await page.evaluate(() => history.length)).toBe(len); // replaced, not pushed
});

test("deep link to a post that doesn't exist falls back to the list", async ({ page }) => {
  await page.goto("/?r=cats&post=doesnotexist");
  await expectView(page, "list");
  await expect.poll(() => params(page).has("post")).toBe(false);
  expect(params(page).get("r")).toBe("cats");
});
