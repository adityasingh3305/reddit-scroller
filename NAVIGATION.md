# ScrollX navigation contract

Router: `src/lib/nav.ts` (History API, no dependency). The URL is the source of truth.
All URLs are query-string URLs on the same path (`/?r=aww&…`) so the single `index.html`
build resolves on **any** static host, sub-path or refresh – no server rewrites needed.

| View | URL | Entered via | Back does | Close button / Esc / swipe |
|---|---|---|---|---|
| **List** | `/?r=<sub>&sort=<s>&t=<range>` | landing, picking a subreddit, shuffle, clearing a search → **push** | previous list/search entry; at the very first entry the browser leaves the app (normal web behaviour) | – |
| **Sort / time range / search scope** | same URL, params changed | **replace** (a refinement, not a destination) | skips it | – |
| **Search** | `/?r=<sub>&q=<text>&scope=sub\|global&sort=relevance&t=all` | submit a search → **push** | previous list or previous search | "Clear search" → push list |
| **Player (reel)** | list/search URL + `&post=<id>` | tap a card → **push** | closes the player, list is shown **at the same scroll position** | `closeTo(list)` = `history.back()` |
| ↳ moving between slides | `post=` updated | **replace** (debounced 300 ms, never adds entries) | – | – |
| **Detail (comments sheet)** | player URL + `&comments=<id>` | tap Comments → **push** | closes the sheet, player stays | `closeTo(player)` |
| **Modal (filters)** | list/search URL + `&modal=filters` | tap Filters → **push** | closes the modal, list stays | `closeTo(list)` |
| **Dropdowns / suggestions** | none | – | any Back/Forward dismisses them | outside tap / Esc |

## No previous entry (deep link, refresh, shared URL)

`closeTo(parent)` checks `history.state.sx` (how many entries *this app* pushed):

* `sx > 0` → real `history.back()` (history list stays honest; Forward re-opens the view).
* `sx === 0` (opened straight onto `?post=…`) → `replace` with the parent route
  (player → list, comments → player, modal → list). The user is never dumped out of the app
  by a close control, and no extra entry is created.
* Unknown `post=` id (stale link) → replaced by the parent list after the feed loads.

Pressing the **browser's own** Back on the first entry leaves the app. That is intentional:
the app does not inject fake entries on load (Chrome skips entries pushed without a user
gesture, so that trick is unreliable and is the classic "back trap").

## Scroll

`history.scrollRestoration = "manual"`. Each entry has a `key` in `history.state`; `scrollY`
is saved to `sessionStorage` under that key (debounced, on `pagehide`, and before every
push). On Back/Forward/refresh the feed is reloaded and, if needed, more pages are fetched
until the saved position exists, then `scrollTo` runs. A new list (push/replace) starts at 0.

## Tests

```
npx playwright install chromium webkit firefox
npx playwright test
```
