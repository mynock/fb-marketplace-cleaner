# Marketplace Local Only

A Firefox extension that hides non-local listings on Facebook Marketplace:

- **Shipped listings** (the ones showing “Ships to you” instead of a town). These are hidden by default.
- **Listings outside places you list**, if you add any. Each line can be a city (`Beaverton`), a city and state (`Portland, OR`), or a state (`WA`).

Facebook stacks the feed in several containers (the first batch of cards shares one, and each later row arrives in its own). Each container also holds invisible "break" elements that force a new row, so hiding a card would normally leave a hole in its row. With **Close the gaps they leave** on (the default), the extension finds the element holding all those containers and turns it into one grid with the number of columns Facebook was showing. The containers dissolve into that grid, so cards flow across them and fill every row. The invisible helpers (zero-height row breaks, and empty elements narrower than half a card) are moved to the end of the grid and collapsed to zero height rather than hidden, in case one of them is what triggers loading more. The column count comes from how many cards Facebook shows side by side in a row. Headings stay full width. It re-measures when the window is resized.

As a safety net, after each layout pass it checks that every listing came out card-sized: no wider than a column, and no taller than four column-widths. If one isn't, gap-closing switches itself off for that page. The popup then says why and offers **Retry**, and a warning is logged in the console (shown even with logging off). Listings are still filtered; you just get Facebook's own layout, gaps included. If Facebook's page ever looks broken anyway, untick that option first.

The toolbar badge shows how many listings are hidden on the current page.

**Finding local places you're hiding by accident:** the popup lists the places of listings it hid for being outside your list, with **+ City** and **+ all State** buttons to add them in one click. Places in a state already on your list are tagged *same state* and listed first, then the rest by how many listings show that place. Local places tend to repeat; far-off shipped listings usually appear once each. Hover a row to see example listings. With an empty list, the popup instead shows every place on the page, so you can start a list the same way. To check what's being caught, switch to **Fade them** in the popup; hovering a faded card shows the reason.

## Install (temporary, for trying it out)

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…** and pick `manifest.json` in this folder.

It stays loaded until Firefox restarts.

## Install (permanent)

Regular Firefox only installs signed add-ons. Either:

- Sign it for yourself for free as an *unlisted* add-on on addons.mozilla.org (`npx web-ext sign --channel=unlisted` with your AMO API keys), then install the `.xpi` it produces; or
- Use Firefox Developer Edition or Nightly, set `xpinstall.signatures.required` to `false` in `about:config`, run `npx web-ext build`, and install the zip from `about:addons` → gear icon → **Install Add-on From File…**.

## Seeing what it's doing

Tick **Log decisions to the console** in the popup, then open the Web Console on the Marketplace tab (⌘⌥K on Mac, Ctrl+Shift+K elsewhere). Type `MLO` in the console's filter box to show only its messages.

- **Each scan** shows a collapsed group, e.g. `6 new/changed listing(s): 2 hidden, 4 kept`. Only new or changed listings appear, so scrolling doesn't repeat the whole page.
- **Inside the group** is a table (verdict, title, price, place, reason, link). Below it, each listing has a line with the card element: hover to highlight it on the page, or click to jump to it in the Inspector. The last value on each line is the exact text the extension read from the card, which helps when a listing gets misjudged.
- **Hidden places** are summarized whenever they change, as a collapsed group with a table of place, listing count, whether it's in a state on your list, and example titles.
- **Settings changes** and moving on or off Marketplace are logged too, as is gap-closing (e.g. `Closing gaps: 4 columns across 6 container(s); 40 listings, 100 helpers moved to the end, 0 full-width, 0 other cells`). The grid element gets `data-mlo-grid`, dissolved containers and wrappers get `data-mlo-flat`, and grid items get `data-mlo-slot`, `data-mlo-break` (moved to the end) or `data-mlo-wide`. "Other cells" lists the sizes of anything unexpected that kept a cell of its own.
- **A warning** appears if most non-shipped listings have no readable "City, ST" line. That usually means Facebook changed its layout.

While logging is on, every listing also gets `data-mlo-verdict`, `data-mlo-reason` and `data-mlo-place` attributes. That lets you inspect any card in the Inspector, or query them from the console:

```js
document.querySelectorAll('[data-mlo-verdict="hide"]')
```

The toolbar popup itself, and the badge's background script, can be inspected from `about:debugging#/runtime/this-firefox` → **Inspect** next to the extension.

## How it works

Facebook's class names are randomized, so the extension uses page structure instead. It finds each `/marketplace/item/` link, climbs to that listing's grid cell, reads the card's text, and decides using [filter.js](filter.js). It takes the last “City, Region” line as the location. If it can't find a location, it leaves the card visible rather than guess.

If Facebook changes its wording for shipped items, add the new phrase to `SHIPPING_PATTERNS` in [filter.js](filter.js).

## Development

```bash
node --test test/          # unit tests for the filtering rules
npx web-ext lint           # Mozilla's extension linter
npx web-ext run            # launch a fresh Firefox with the extension loaded
```

`test/mock-marketplace.html` (flat grid) and `test/mock-marketplace-rows.html` (Facebook's real layout: per-row containers with row breaks) are fake Marketplace pages for testing the content script in a normal browser tab. To use them, serve this folder over http, for example with `python3 -m http.server 8765`, and open `/test/mock-marketplace-rows.html`. `test/shim.js` stands in for the extension APIs. `test/popup-harness.html` shows the real popup driving the row-layout mock side by side, so you can try the suggestion buttons.
