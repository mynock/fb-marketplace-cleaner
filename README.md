# Marketplace Local Only

Hides shipped and out-of-area listings, and ads, on Facebook Marketplace, so the feed shows things you can pick up nearby. Works in Firefox and Chrome.

- Hides shipped listings by default.
- Optionally hides listings outside the cities or states you list, and suggests places from the page to add in one click.
- Hides the sponsored ad tiles mixed into the feed (on by default).
- Closes the gaps hidden listings leave in the feed.
- Hides listings, fades them, or covers them with a labelled panel, with a toolbar badge counting what's filtered.
- Runs entirely in your browser. See [Privacy](#privacy).

**Install:** [Chrome](#install-in-chrome) · [Firefox, temporary](#install-in-firefox-temporary-for-trying-it-out) · [Firefox, permanent](#install-in-firefox-permanent)

**Develop:** `npm install`, then `npm test`, `npm run lint`, `npm run build`. See [Development](#development).

## What it hides and how

A Firefox and Chrome extension that hides non-local listings on Facebook Marketplace:

- **Shipped listings** (the ones showing “Ships to you” instead of a town). These are hidden by default.
- **Listings outside places you list**, if you add any. Each line can be a city (`Beaverton`), a city and state (`Portland, OR`), or a state (`WA`).
- **Ads**: the sponsored tiles Facebook mixes into the feed (a card with a brand name, a tagline and a last line reading “Ad”). These are hidden by default; untick **Hide ads** in the popup to see them again. Ads follow the same **Hide them** / **Cover them** / **Fade them** choice as listings, and in Hide mode the gaps they leave are closed the same way.

Facebook stacks the feed in several containers: the first batch of cards shares one, and each later row arrives in its own. Each container also holds invisible "break" elements that force a new row, so hiding a card would normally leave a hole in its row. With **Close the gaps they leave** on (the default), the extension turns each container into a grid with the number of columns Facebook was showing. It moves the invisible helpers (zero-height row breaks, and empty elements narrower than half a card) to the end of their container and collapses them. The first batch closes up completely. In later rows, the remaining cards close up to the left, so a row with a hidden listing ends in a gap, and a row whose listings are all hidden disappears.

It deliberately never merges containers so cards could flow from one row into the next. Facebook unmounts listings you've scrolled past and decides what to show by watching where each container is on screen. Merging containers took away the boxes it watches. In testing on the real page, that caused blank tiles, stalled scrolling, and a screen-sized gray placeholder. The column count comes from how many cards Facebook shows side by side, measured with every card briefly showing. It re-measures when the window is resized.

As a safety net, after each layout pass it checks that every listing came out card-sized: no wider than a column, and no taller than four column-widths. If one isn't, gap-closing switches itself off for that page. The popup then says why and offers **Retry**, and a warning is logged in the console (shown even with logging off). Listings are still filtered; you just get Facebook's own layout, gaps included. If Facebook's page ever looks broken anyway, untick that option first.

**Cover instead of hide:** choose **Cover them** in the popup to keep every tile where Facebook put it, with each filtered tile covered by a plain panel saying why ("Shipped", "Seattle, WA / not on your list", "Ad"). Nothing moves, so there are no gaps and Facebook's own layout and loading are untouched. Panels stay solid when you hover, so photos don't flash up as you move the mouse across the grid; hovering shows the reason as a tooltip, and clicking still opens the listing.

The toolbar badge shows how many listings and ads are hidden on the current page. The popup shows the two counts separately, e.g. “12 listings filtered, 2 ads hidden on this page”.

**Finding local places you're hiding by accident:** the popup lists the places of listings it hid for being outside your list, with **+ City** and **+ all State** buttons to add them in one click. Places in a state already on your list are tagged *same state* and listed first, then the rest by how many listings show that place. Local places tend to repeat; far-off shipped listings usually appear once each. Hover a row to see example listings. With an empty list, the popup instead shows every place on the page, so you can start a list the same way. To check what's being caught, switch to **Fade them** in the popup; hovering a faded card shows the reason.

## Install in Chrome

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and pick this folder.
3. After changing the code, click the reload icon on the extension's card, then refresh Marketplace.

It stays installed across restarts. Chrome may show an "Errors" button mentioning `background.scripts`; that key is for Firefox and Chrome ignores it.

## Install in Firefox (temporary, for trying it out)

Needs Firefox 142 or newer.

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…** and pick `manifest.json` in this folder.

It stays loaded until Firefox restarts.

## Install in Firefox (permanent)

Needs Firefox 142 or newer. Regular Firefox only installs signed add-ons. Either:

- Sign it for yourself for free as an *unlisted* add-on on addons.mozilla.org (`npx web-ext sign --channel=unlisted` with your AMO API keys), then install the `.xpi` it produces; or
- Use Firefox Developer Edition or Nightly, set `xpinstall.signatures.required` to `false` in `about:config`, run `npm run build`, and install the zip in `web-ext-artifacts/` from `about:addons` → gear icon → **Install Add-on From File…**.

**Shipped listings in search:** Facebook's own search pages have a **Delivery method** filter. Setting it to *Local pickup* removes shipped listings on Facebook's side, with no gaps at all. The home feed has no such filter, which is where this extension helps most.

## Seeing what it's doing

Tick **Log decisions to the console** in the popup, then open the Web Console on the Marketplace tab (⌘⌥K on Mac, Ctrl+Shift+K elsewhere). Type `MLO` in the console's filter box to show only its messages.

- **Each scan** shows a collapsed group, e.g. `6 new/changed listing(s): 2 hidden, 4 kept`. Only new or changed listings appear, so scrolling doesn't repeat the whole page.
- **Inside the group** is a table (verdict, title, price, place, reason, link). Below it, each listing has a line with the card element: hover to highlight it on the page, or click to jump to it in the Inspector. The last value on each line is the exact text the extension read from the card, which helps when a listing gets misjudged.
- **Hidden places** are summarized whenever they change, as a collapsed group with a table of place, listing count, whether it's in a state on your list, and example titles.
- **Ads hidden** are logged whenever their count changes, e.g. `Ads hidden on this page: 2`. Hover a hidden or faded ad to see its "Marketplace Local Only: ad" tooltip.
- **Settings changes** and moving on or off Marketplace are logged too, as is gap-closing (e.g. `Closing gaps: 4 columns in 6 container(s); 40 listings, 100 helpers moved to the end, 0 full-width, 0 other cells`). Each container gets `data-mlo-grid`, and its children get `data-mlo-slot`, `data-mlo-break` (moved to the end) or `data-mlo-wide`. "Other cells" lists the sizes of anything unexpected that kept a cell of its own.
- **A warning** appears if most non-shipped listings have no readable "City, ST" line. That usually means Facebook changed its layout.

While logging is on, every listing also gets `data-mlo-verdict`, `data-mlo-reason` and `data-mlo-place` attributes. That lets you inspect any card in the Inspector, or query them from the console:

```js
document.querySelectorAll('[data-mlo-verdict="hide"]')
```

The toolbar popup itself, and the badge's background script, can be inspected from `about:debugging#/runtime/this-firefox` → **Inspect** next to the extension.

## One codebase, both browsers

- `compat.js` points `browser` at `chrome` in Chrome. Both are promise-based in Manifest V3.
- The manifest lists both `background.scripts` (used by Firefox) and `background.service_worker` (used by Chrome). `web-ext lint` warns that Firefox doesn't support `service_worker`; that's expected.
- Icons are PNG, since Chrome doesn't accept SVG icons. `icons/icon.svg` is the source.
- The content script answers the popup with `sendResponse`, not a returned promise, which Chrome doesn't support.

## How it works

Facebook's class names are randomized, so the extension uses page structure instead. It finds each `/marketplace/item/` link, climbs to that listing's grid cell, reads the card's text, and decides using [filter.js](filter.js). It takes the last “City, Region” line as the location. If it can't find a location, it leaves the card visible rather than guess.

Ads have no `/marketplace/item/` link, so they're found differently: in each of Facebook's card containers (an element holding two or more listings), any other child whose text has a line that is exactly “Ad” or “Sponsored” is treated as an ad (`isAdTile` in [filter.js](filter.js)).

If Facebook changes its wording for shipped items, add the new phrase to `SHIPPING_PATTERNS` in [filter.js](filter.js).

## Development

Install the dev tools once with `npm install` (Node 20 or newer). Then:

```bash
npm test                   # unit tests for the filtering rules
npm run lint               # Mozilla's extension linter (web-ext lint)
npm run build              # zip the extension into web-ext-artifacts/
npm run start:firefox      # launch a fresh Firefox with the extension loaded
```

`npm run lint` reports one warning, that Firefox ignores `background.service_worker`; that's expected (see below). Only errors fail it. CI runs `npm test` and `npm run lint` on every pull request and push to `main`. The build leaves out tests, docs and dev files; `web-ext-config.mjs` lists what's skipped.

`test/mock-marketplace.html` (flat grid) and `test/mock-marketplace-rows.html` (Facebook's real layout: per-row containers with row breaks) are fake Marketplace pages for testing the content script in a normal browser tab. To use them, serve this folder over http, for example with `python3 -m http.server 8765`, and open `/test/mock-marketplace-rows.html`. `test/shim.js` stands in for the extension APIs. `test/popup-harness.html` shows the real popup driving the row-layout mock side by side, so you can try the suggestion buttons.

## Privacy

Nothing leaves your browser. The extension makes no network requests and has no analytics. Your settings, including your list of places, are kept in the browser's extension storage (`storage.local`) on your device. It reads listing cards only on facebook.com pages, and only to decide what to hide.

## License

MIT. See [LICENSE](LICENSE).
