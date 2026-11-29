/* global MLO, browser */
(function () {
  "use strict";

  const ITEM_LINK = 'a[href*="/marketplace/item/"]';
  const HIDDEN_ATTR = "data-mlo-hidden";
  const DEBUG_ATTRS = ["data-mlo-verdict", "data-mlo-reason", "data-mlo-place"];
  const PRICE = /^(free|[$€£¥₹]|\d[\d,.]*\s*[$€£]?$)/i;

  let settings = Object.assign({}, MLO.DEFAULT_SETTINGS);
  let scheduled = false;
  let lastCount = -1;
  let lastAdCount = -1;
  let lastBadge = -1;
  let hiddenAds = new Set(); // ad tiles we hid on the last pass
  let warnedNoPlaces = false;
  let wasOnMarketplace = null;
  // Last decision per card, so the log only shows cards that are new or changed.
  let lastVerdict = new WeakMap();
  // Places seen on the page, for the popup's "add to your list" suggestions.
  let hiddenPlaces = new Map(); // listings hidden for being outside your list
  let allPlaces = new Map(); // every listing with a readable place
  let lastPlacesKey = "";

  // ---- logging -------------------------------------------------------------

  const TAG = ["%cMLO", "color:#fff;background:#1b74e4;border-radius:3px;padding:0 4px;font-weight:bold"];
  const log = (...a) => settings.debug && console.log(...TAG, ...a);
  const warn = (...a) => settings.debug && console.warn(...TAG, ...a);

  // ---- page styles -----------------------------------------------------------

  // Styles live in the page so cards can be restored instantly when settings change.
  const style = document.createElement("style");
  style.textContent = `
    [${HIDDEN_ATTR}="dim"]  { opacity: 0.2 !important; filter: grayscale(1) !important; }

    /* Cover: the tile keeps its place, so Facebook's layout is untouched, but a plain
       panel saying why it's filtered sits on top. Drawn with a pseudo-element, so no
       elements are added to Facebook's page. Hover to peek; clicks still reach the tile. */
    [${HIDDEN_ATTR}="cover"] { position: relative !important; }
    [${HIDDEN_ATTR}="cover"]::after {
      content: attr(data-mlo-label);
      /* Flush with the tile's top (Facebook's photo starts there), inside its 4px side
         padding, and short of the bottom so rows of panels don't touch. */
      position: absolute; inset: 0 4px 10px; z-index: 3;
      display: flex; align-items: center; justify-content: center;
      padding: 12px; box-sizing: border-box;
      white-space: pre-line; text-align: center;
      font: 500 13px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
      color: var(--secondary-text, #65676b);
      background: var(--web-wash, #f0f2f5);
      border: 1px dashed var(--divider, #ced0d4);
      border-radius: 8px;
      pointer-events: none;
      transition: opacity 0.15s ease;
    }
    [${HIDDEN_ATTR}="cover"]:hover::after { opacity: 0.12; }

    /* Closing gaps: each of Facebook's card containers becomes a grid (see closeGaps). */
    [data-mlo-grid] {
      display: grid !important;
      grid-template-columns: repeat(var(--mlo-cols), minmax(0, 1fr)) !important;
      align-items: start !important;
    }
    [data-mlo-grid] > [data-mlo-slot] {
      flex: none !important; width: auto !important; min-width: 0 !important; max-width: none !important;
    }
    /* Helpers go to the end of their container, collapsed to nothing but still on
       the page, in case Facebook watches one of them. */
    [data-mlo-grid] > [data-mlo-break] {
      order: 1 !important; grid-column: 1 / -1 !important;
      height: 0 !important; min-height: 0 !important; overflow: hidden !important;
      margin: 0 !important; padding: 0 !important; border: 0 !important;
    }
    [data-mlo-grid] > [data-mlo-wide] { grid-column: 1 / -1 !important; }

    /* Last, and as specific as the rules above, so hidden always wins. */
    [data-mlo-grid] [${HIDDEN_ATTR}="hide"], [${HIDDEN_ATTR}="hide"] { display: none !important; }
  `;
  (document.head || document.documentElement).appendChild(style);

  function onMarketplace() {
    return location.pathname.startsWith("/marketplace");
  }

  // Facebook's class names are obfuscated, so we lean on structure instead:
  // climb from the item link until the next parent holds more than one listing.
  // The element we stop at is that listing's grid cell.
  function cardFor(link) {
    let el = link;
    while (el.parentElement && el.parentElement !== document.body) {
      if (el.parentElement.querySelectorAll(ITEM_LINK).length > 1) return el;
      el = el.parentElement;
    }
    return link;
  }

  // Text inside these isn't visible text. Facebook puts <style> tags inside some
  // tiles (ads, on the real page), whose CSS would otherwise read as text lines.
  const NOT_TEXT = new Set(["STYLE", "SCRIPT", "NOSCRIPT", "TEMPLATE"]);

  function textLines(el) {
    const lines = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement && NOT_TEXT.has(node.parentElement.tagName)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    let node;
    while ((node = walker.nextNode())) {
      const t = node.nodeValue.replace(/\s+/g, " ").trim();
      if (t) lines.push(t);
    }
    return lines;
  }

  function setDebugAttrs(card, verdict) {
    if (settings.debug) {
      card.setAttribute("data-mlo-verdict", verdict.hide ? settings.mode : "keep");
      card.setAttribute("data-mlo-reason", verdict.reason);
      card.setAttribute("data-mlo-place", verdict.place || "");
    } else if (card.hasAttribute("data-mlo-verdict")) {
      DEBUG_ATTRS.forEach((a) => card.removeAttribute(a));
    }
  }

  // ---- closing gaps ----------------------------------------------------------

  // Facebook's feed is a stack of flex containers: the first batch of cards shares
  // one, and each later row arrives in its own. Every container mixes cards with
  // invisible helpers (zero-height "breaks" that force a new row, narrow spacers).
  // Hiding a card leaves its row short, because the break after it still forces a
  // new line.
  //
  // Fix: turn each container into a CSS grid with Facebook's column count, and
  // move its helpers to the end, collapsed. Cards then pack together inside their
  // own container: the first batch closes up completely, and in later one-row
  // containers the remaining cards close up to the left.
  //
  // We deliberately never merge containers (e.g. with display: contents). Facebook
  // unmounts cards you've scrolled past and decides what to show by watching where
  // each container is on screen. A container without a box of its own can't be
  // watched, which led to blank tiles, stalled scrolling and a page-sized gray
  // placeholder (seen on the real page, Nov 2026).
  const ROLES = ["grid", "slot", "break", "wide"];
  const ROLE_SELECTOR = ROLES.map((r) => `[data-mlo-${r}]`).join(",");
  let lastLayout = "";
  let gapsTrippedReason = null; // set when the safety check switches gap-closing off

  // Most common value; ties go to the larger one.
  function mode(nums) {
    const counts = new Map();
    for (const n of nums) counts.set(n, (counts.get(n) || 0) + 1);
    let best = 0;
    let bestCount = 0;
    for (const [n, c] of counts) {
      if (c > bestCount || (c === bestCount && n > best)) {
        best = n;
        bestCount = c;
      }
    }
    return best;
  }

  function median(nums) {
    const s = nums.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  // Facebook's column count. In each container, count the tile-sized children side
  // by side in a row. That includes placeholders Facebook leaves for cards it has
  // unmounted, which is why we don't count cards alone. Take the most common
  // answer across containers, and remember it for this page width so it can't
  // flip while scrolling. (Measured on the real page, counting only cards
  // flipped between 4 and 3.)
  const colsByWidth = new Map();
  function columnCount(boxes) {
    const widthKey = Math.round(boxes[0][0].clientWidth / 10);
    if (colsByWidth.has(widthKey)) return colsByWidth.get(widthKey);
    const perBox = boxes.map(([box, cards]) => {
      const widths = cards.map((c) => c.getBoundingClientRect().width).filter((w) => w > 0);
      if (!widths.length) return 0;
      const minWidth = median(widths) * 0.5;
      const perRow = new Map();
      for (const kid of box.children) {
        const r = kid.getBoundingClientRect();
        if (r.width < minWidth || r.height < 2 || r.width > box.clientWidth * 0.9) continue;
        const row = Math.round(r.top / 4);
        perRow.set(row, (perRow.get(row) || 0) + 1);
      }
      return perRow.size ? Math.max(...perRow.values()) : 0;
    });
    const cols = mode(perBox.filter((n) => n > 0));
    if (cols >= 2) colsByWidth.set(widthKey, cols);
    return cols;
  }

  // Called while every card is showing, so this sees Facebook's own layout.
  function planGrids(pairs) {
    const byBox = new Map();
    for (const { card } of pairs) {
      const box = card.parentElement;
      if (!box || box === document.body) continue;
      if (!byBox.has(box)) byBox.set(box, []);
      byBox.get(box).push(card);
    }
    // Real card containers hold at least two listings.
    const boxes = [...byBox].filter(([, cards]) => cards.length >= 2);
    if (!boxes.length) return [];

    const cols = columnCount(boxes);
    if (cols < 2) return [];

    const plans = [];
    for (const [box, cards] of boxes) {
      const cardSet = new Set(cards);
      const width = box.clientWidth;
      const colWidth = width / cols;
      const roles = new Map([[box, "grid"]]);
      const tally = { listings: 0, moved: 0, wide: 0, other: 0 };
      const otherSizes = [];
      for (const kid of box.children) {
        if (cardSet.has(kid)) {
          roles.set(kid, "slot");
          tally.listings++;
          continue;
        }
        const r = kid.getBoundingClientRect();
        // Helpers: zero-height breaks, and anything narrower than half a card
        // (on the real page, empty 74×353 elements beside the cards).
        if (r.height < 2 || r.width < colWidth / 2) {
          roles.set(kid, "break");
          tally.moved++;
        } else if (r.width > width * 0.9) {
          roles.set(kid, "wide");
          tally.wide++;
        } else {
          roles.set(kid, "slot"); // card-sized, e.g. a placeholder for an unmounted card
          tally.other++;
          if (otherSizes.length < 5) otherSizes.push(`${Math.round(r.width)}×${Math.round(r.height)}`);
        }
      }
      plans.push({ box, cols, roles, tally, otherSizes, cards });
    }
    return plans;
  }

  function applyRoles(plans, prevBoxes) {
    const roles = new Map();
    for (const p of plans) for (const [el, role] of p.roles) roles.set(el, role);

    for (const [el, role] of roles) {
      for (const r of ROLES) {
        const attr = "data-mlo-" + r;
        if (r === role) {
          if (!el.hasAttribute(attr)) el.setAttribute(attr, "");
        } else if (el.hasAttribute(attr)) {
          el.removeAttribute(attr);
        }
      }
    }
    for (const el of document.querySelectorAll(ROLE_SELECTOR)) {
      if (!roles.has(el)) ROLES.forEach((r) => el.removeAttribute("data-mlo-" + r));
    }
    const boxes = new Set(plans.map((p) => p.box));
    for (const el of prevBoxes) if (!boxes.has(el)) el.style.removeProperty("--mlo-cols");
    for (const p of plans) {
      if (p.box.style.getPropertyValue("--mlo-cols") !== String(p.cols)) p.box.style.setProperty("--mlo-cols", p.cols);
    }
  }

  // After laying out, make sure every visible listing came out card-sized: no wider
  // than a column, no taller than four column-widths. Otherwise something on the
  // page isn't what we expected, and we'd rather show gaps than a broken page.
  function layoutProblem(plans) {
    for (const p of plans) {
      const colWidth = p.box.clientWidth / p.cols;
      if (!colWidth) continue;
      for (const c of p.cards) {
        if (c.hasAttribute(HIDDEN_ATTR)) continue;
        const r = c.getBoundingClientRect();
        if (r.width > colWidth * 1.25 || r.height > colWidth * 4) {
          return `a listing came out ${Math.round(r.width)}×${Math.round(r.height)}px ` +
            `in ${Math.round(colWidth)}px-wide columns`;
        }
      }
    }
    return null;
  }

  function closeGaps(pairs) {
    // Switch our grids off first so we measure Facebook's own layout. Attribute
    // changes don't trigger our MutationObserver, and nothing paints before we
    // re-apply below, so this doesn't flicker.
    const prevBoxes = [...document.querySelectorAll("[data-mlo-grid]")];
    for (const el of prevBoxes) el.removeAttribute("data-mlo-grid");

    const wanted =
      settings.enabled && settings.reflow && settings.mode === "hide" && pairs.length && !gapsTrippedReason;
    let plans = [];
    if (wanted) {
      // Measure with everything we hid showing (listings and ads): with many
      // hidden, rows look short and the column count comes out too low.
      const hiddenModes = new Map();
      for (const el of document.querySelectorAll(`[${HIDDEN_ATTR}]`)) {
        hiddenModes.set(el, el.getAttribute(HIDDEN_ATTR));
        el.removeAttribute(HIDDEN_ATTR);
      }
      try {
        plans = planGrids(pairs);
      } finally {
        for (const [el, m] of hiddenModes) el.setAttribute(HIDDEN_ATTR, m);
      }
    }
    applyRoles(plans, prevBoxes);

    const problem = plans.length && layoutProblem(plans);
    if (problem) {
      gapsTrippedReason = problem;
      applyRoles([], plans.map((p) => p.box));
      plans = [];
      // Always shown, logging on or not: the user should know why gaps came back.
      console.warn(
        ...TAG,
        "Closing gaps turned itself off on this page because the layout looked wrong: " + problem +
          ". Listings are still filtered. Retry from the toolbar popup."
      );
    }

    let layout = gapsTrippedReason ? "off after a layout problem (see warning)" : "off, fade mode, or no card container found";
    if (plans.length) {
      const sum = (k) => plans.reduce((n, p) => n + p.tally[k], 0);
      const others = plans.flatMap((p) => p.otherSizes).slice(0, 5);
      layout =
        `${plans[0].cols} columns in ${plans.length} container(s); ${sum("listings")} listings, ` +
        `${sum("moved")} helpers moved to the end, ${sum("wide")} full-width, ${sum("other")} other cells` +
        (others.length ? ` (${others.join(", ")})` : "");
    }
    if (layout !== lastLayout) {
      lastLayout = layout;
      log("Closing gaps: " + layout);
    }
  }

  // ---- place suggestions -----------------------------------------------------

  // With logging on, show which places are being hidden, most likely-local first,
  // whenever that changes. The popup shows the same list with one-click "add" buttons.
  function logHiddenPlaces() {
    if (!settings.debug) return;
    const ranked = MLO.suggestPlaces(hiddenPlaces, settings.allowedPlaces);
    const key = ranked.map((s) => s.place + "×" + s.count).join("|");
    if (key === lastPlacesKey) return;
    lastPlacesKey = key;
    if (!ranked.length) return;
    console.groupCollapsed(
      ...TAG,
      `Hidden for being outside your list: ${ranked.length} place(s). Top: ` +
        ranked.slice(0, 4).map((s) => `${s.place} ×${s.count}`).join(", ") +
        ". Any of these local? Add them from the toolbar popup."
    );
    console.table(
      ranked.map((s) => ({
        place: s.place,
        listings: s.count,
        "same state as your list": s.sameState ? "yes" : "",
        examples: s.titles.join(" · "),
      }))
    );
    console.groupEnd();
  }

  // ---- marking filtered tiles ------------------------------------------------

  function markFiltered(el, reason) {
    if (el.getAttribute(HIDDEN_ATTR) !== settings.mode) el.setAttribute(HIDDEN_ATTR, settings.mode);
    const title = "Marketplace Local Only: " + reason;
    if (el.title !== title) el.title = title;
    const label = MLO.coverLabel(reason);
    if (el.getAttribute("data-mlo-label") !== label) el.setAttribute("data-mlo-label", label);
  }

  function unmarkFiltered(el) {
    if (!el.hasAttribute(HIDDEN_ATTR)) return;
    el.removeAttribute(HIDDEN_ATTR);
    el.removeAttribute("data-mlo-label");
    el.removeAttribute("title");
  }

  // ---- ads -------------------------------------------------------------------

  // Sponsored tiles sit among the listings in Facebook's card containers, card-sized
  // but with no /marketplace/item/ link, and a last line reading "Ad". Look at the
  // other children of each container (the parent of 2+ listings) for that label.
  // Returns how many ads are hidden now.
  function hideAdTiles(pairs) {
    const ads = new Set();
    if (settings.enabled && settings.hideAds) {
      const perBox = new Map();
      for (const { card } of pairs) {
        const box = card.parentElement;
        if (box && box !== document.body) perBox.set(box, (perBox.get(box) || 0) + 1);
      }
      const cards = new Set(pairs.map((p) => p.card));
      for (const [box, n] of perBox) {
        if (n < 2) continue;
        for (const kid of box.children) {
          if (cards.has(kid) || kid.querySelector(ITEM_LINK)) continue;
          if (MLO.isAdTile(textLines(kid))) ads.add(kid);
        }
      }
    }
    for (const el of ads) markFiltered(el, "ad");
    for (const el of hiddenAds) if (!ads.has(el)) unmarkFiltered(el);
    hiddenAds = ads;
    return ads.size;
  }

  // ---- main pass -------------------------------------------------------------

  function scan() {
    scheduled = false;
    const active = onMarketplace();

    if (active !== wasOnMarketplace) {
      wasOnMarketplace = active;
      log(active ? "On Marketplace — filtering" : "Not on Marketplace — idle", location.pathname);
    }

    let count = 0;
    let total = 0;
    let pickup = 0; // listings that aren't shipped, so should show a town
    let withPlace = 0;
    const seen = new Set();
    const pairs = []; // { card, link } for each listing, for closeGaps
    const changed = [];
    const hiddenNow = new Map();
    const allNow = new Map();
    const tallyPlace = (map, place, lines) => {
      const entry = map.get(place) || { count: 0, titles: [] };
      entry.count++;
      const title = lines.find((l) => !PRICE.test(l) && l !== place);
      if (title && entry.titles.length < 3) entry.titles.push(title);
      map.set(place, entry);
    };

    for (const link of document.querySelectorAll(ITEM_LINK)) {
      const card = cardFor(link);
      if (seen.has(card)) continue;
      seen.add(card);
      pairs.push({ card, link });

      const lines = textLines(link);
      const verdict = active
        ? MLO.classify(lines, settings)
        : { hide: false, reason: "not on Marketplace", place: null };

      total++;
      if (!lines.some(MLO.isShippingLine)) pickup++;
      if (verdict.place) {
        withPlace++;
        if (active) tallyPlace(allNow, verdict.place, lines);
        if (verdict.hide && verdict.reason.startsWith("outside")) tallyPlace(hiddenNow, verdict.place, lines);
      }

      if (verdict.hide) {
        count++;
        markFiltered(card, verdict.reason);
      } else {
        unmarkFiltered(card);
      }
      setDebugAttrs(card, verdict);

      if (settings.debug && lines.length) {
        const key = verdict.hide + "|" + verdict.reason + "|" + lines.join("¦");
        if (lastVerdict.get(card) !== key) {
          lastVerdict.set(card, key);
          changed.push({ card, link, lines, verdict });
        }
      }
    }

    const ads = hideAdTiles(active ? pairs : []);

    closeGaps(active ? pairs : []);
    hiddenPlaces = hiddenNow;
    allPlaces = allNow;
    logHiddenPlaces();

    if (settings.debug && changed.length) {
      const hiddenChanged = changed.filter((c) => c.verdict.hide).length;
      console.groupCollapsed(
        ...TAG,
        `${changed.length} new/changed listing(s): ${hiddenChanged} ${{ dim: "faded", cover: "covered" }[settings.mode] || "hidden"}, ` +
          `${changed.length - hiddenChanged} kept · page total ${count}/${total} filtered`
      );
      console.table(
        changed.map(({ lines, verdict, link }) => ({
          verdict: verdict.hide ? settings.mode.toUpperCase() : "keep",
          title: lines.find((l) => !PRICE.test(l)) || "",
          price: lines.find((l) => PRICE.test(l)) || "",
          place: verdict.place || "—",
          reason: verdict.reason,
          url: link.getAttribute("href").split("?")[0],
        }))
      );
      // Element references: hover to highlight, click to reveal in the Inspector.
      for (const { card, lines, verdict } of changed) {
        console.log(verdict.hide ? "✕" : "✓", verdict.reason, card, lines);
      }
      console.groupEnd();
    }

    // If most pickup listings show no "City, ST" line, Facebook probably changed its layout.
    if (active && pickup >= 8 && withPlace / pickup < 0.2 && !warnedNoPlaces) {
      warnedNoPlaces = true;
      warn(
        `Could only read a location on ${withPlace} of ${pickup} non-shipped listings. ` +
          "Facebook may have changed its layout; place filtering won't work until filter.js is updated. " +
          "Expand a listing above to see the text lines the extension sees."
      );
    }

    if (ads !== lastAdCount) {
      if (lastAdCount !== -1 || ads) log(`Ads hidden on this page: ${ads}`);
      lastAdCount = ads;
    }
    lastCount = count;
    // The badge counts listings and ads together.
    const badge = count + ads;
    if (badge !== lastBadge) {
      lastBadge = badge;
      try {
        browser.runtime.sendMessage({ type: "count", count: badge }).catch(() => {});
      } catch (_) {
        /* extension context gone (e.g. reloaded) */
      }
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(scan, 150);
  }

  // Facebook shows more or fewer columns as the window changes width; re-measure.
  window.addEventListener("resize", schedule, { passive: true });

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  browser.storage.local.get(MLO.DEFAULT_SETTINGS).then((stored) => {
    settings = stored;
    log("Loaded settings", { ...settings });
    scan();
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [key, { newValue }] of Object.entries(changes)) settings[key] = newValue;
    if (changes.reflow) gapsTrippedReason = null; // toggling the option retries
    if (changes.debug && settings.debug) {
      lastVerdict = new WeakMap(); // re-log every card when logging is switched on
      lastPlacesKey = "";
      warnedNoPlaces = false;
      wasOnMarketplace = null;
    }
    log(
      "Settings changed",
      Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.newValue]))
    );
    scan();
  });

  // Replies via sendResponse rather than a returned promise: Chrome doesn't
  // support promise replies from onMessage listeners, and Firefox handles both.
  browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "retryGaps") {
      gapsTrippedReason = null;
      log("Closing gaps: retry requested from the popup");
      scan();
      sendResponse({ ok: true });
    } else if (msg && msg.type === "getStats") {
      sendResponse({
        count: Math.max(lastCount, 0),
        adsHidden: Math.max(lastAdCount, 0),
        onMarketplace: onMarketplace(),
        gapsOff: gapsTrippedReason,
        hiddenPlaces: MLO.suggestPlaces(hiddenPlaces, settings.allowedPlaces),
        allPlaces: MLO.suggestPlaces(allPlaces, settings.allowedPlaces),
      });
    }
    return false;
  });
})();
