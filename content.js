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

    /* Closing gaps: one grid over all of Facebook's card containers (see closeGaps). */
    [data-mlo-grid] {
      display: grid !important;
      grid-template-columns: repeat(var(--mlo-cols), minmax(0, 1fr)) !important;
      align-items: start !important;
    }
    [data-mlo-grid] [data-mlo-flat] { display: contents !important; }
    [data-mlo-grid] [data-mlo-slot] {
      flex: none !important; width: auto !important; min-width: 0 !important; max-width: none !important;
    }
    /* Helpers go to the end, collapsed to nothing but still on the page, in case one
       of them is what Facebook watches to know when to load more. */
    [data-mlo-grid] [data-mlo-break] {
      order: 1 !important; grid-column: 1 / -1 !important;
      height: 0 !important; min-height: 0 !important; overflow: hidden !important;
      margin: 0 !important; padding: 0 !important; border: 0 !important;
    }
    [data-mlo-grid] [data-mlo-wide] { grid-column: 1 / -1 !important; }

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

  function textLines(el) {
    const lines = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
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
  // invisible helpers (zero-height "breaks" that force a new row, small spacers).
  // Hiding a card leaves its row short, and the next container can't flow up into
  // the hole.
  //
  // Fix: find the element that holds all the card containers ("root") and make it a
  // CSS grid with Facebook's column count. The containers, and the wrappers between
  // them and the root, get display: contents, so every card becomes a cell of that
  // one grid. Zero-height and tiny helpers move to the end of the grid (not hidden,
  // in case one is what triggers loading more), full-width things like headings
  // span the row, and anything else card-sized keeps a cell of its own.
  const ROLES = ["grid", "flat", "slot", "break", "wide"];
  const ROLE_SELECTOR = ROLES.map((r) => `[data-mlo-${r}]`).join(",");
  let lastLayout = "";
  let gapsTrippedReason = null; // set when the safety check switches gap-closing off

  function median(nums) {
    const s = nums.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  // Where each listing sits: its grid cell and the container holding that cell.
  function plainUnit({ card }) {
    return { cell: card, box: card.parentElement, hidden: card.hasAttribute(HIDDEN_ATTR), lone: false };
  }

  // A container holding a single listing makes cardFor() climb past it, so the
  // "card" is really a wrapper around a whole container. Walk back down to it.
  // Only used for listings that aren't already in a normal multi-listing
  // container, and only accepts something shaped like a container (several
  // children). Otherwise a card with a "Just listed" badge beside its link would
  // look like a container, and its insides would be pulled apart.
  function loneUnit({ card, link }) {
    if (card.hasAttribute(HIDDEN_ATTR)) return null;
    let el = card;
    while (el.children.length === 1 && !el.matches(ITEM_LINK)) el = el.children[0];
    if (el.matches(ITEM_LINK) || el.children.length < 3) return null;
    const cell = [...el.children].find((k) => k.contains(link));
    return cell ? { cell, box: el, hidden: false, lone: true } : null;
  }

  function planGrid(pairs) {
    const count = new Map();
    for (const { card } of pairs) count.set(card.parentElement, (count.get(card.parentElement) || 0) + 1);
    const units = pairs
      .map((p) => (count.get(p.card.parentElement) >= 2 ? plainUnit(p) : loneUnit(p) || plainUnit(p)))
      .filter((u) => u.box && u.box !== document.body);
    const byBox = new Map();
    for (const u of units) {
      if (!byBox.has(u.box)) byBox.set(u.box, []);
      byBox.get(u.box).push(u);
    }
    // Real card containers hold at least two listings.
    const containers = [...byBox.keys()].filter((b) => byBox.get(b).length >= 2);
    if (!containers.length) return null;

    // Facebook's column count: the most visible cards sitting side by side in one
    // row of its own layout. (Card widths are unreliable: Facebook squeezes narrow
    // helper elements into rows, which shrinks the cards next to them.)
    const perRow = new Map();
    const boxIds = new Map();
    for (const u of units) {
      if (u.hidden || !byBox.has(u.box) || byBox.get(u.box).length < 2) continue;
      const r = u.cell.getBoundingClientRect();
      if (r.width < 1) continue;
      if (!boxIds.has(u.box)) boxIds.set(u.box, boxIds.size); // rows never span containers
      const row = boxIds.get(u.box) + ":" + Math.round(r.top / 4);
      perRow.set(row, (perRow.get(row) || 0) + 1);
    }
    const cols = perRow.size ? Math.max(...perRow.values()) : 0;
    if (cols < 2) return null;

    // The closest element holding every container.
    let root = containers[0];
    while (root && !containers.every((b) => root.contains(b))) root = root.parentElement;
    if (!root || root === document.body || root === document.documentElement) return null;

    // Single-listing containers count too, as long as they're inside the root.
    for (const [box, list] of byBox) {
      if (list.length === 1 && list[0].lone && box !== root && root.contains(box)) containers.push(box);
    }

    const cellSet = new Set(units.map((u) => u.cell));
    const flat = new Set();
    for (const box of containers) {
      for (let el = box; el && el !== root; el = el.parentElement) flat.add(el);
    }

    const rootWidth = root.clientWidth;
    const colWidth = rootWidth / cols;
    const roles = new Map([[root, "grid"]]);
    for (const el of flat) roles.set(el, "flat");
    const tally = { containers: containers.length, listings: 0, moved: 0, wide: 0, other: 0 };
    const otherSizes = [];

    // Everything the root grid will lay out: its children, and the children of
    // anything flattened, recursively.
    (function visit(parent) {
      for (const kid of parent.children) {
        if (flat.has(kid)) {
          visit(kid);
        } else if (cellSet.has(kid)) {
          roles.set(kid, "slot");
          tally.listings++;
        } else {
          const r = kid.getBoundingClientRect();
          // Helpers: zero-height breaks, and anything narrower than half a card
          // (on the real page, empty 74×353 elements beside the cards).
          if (r.height < 2 || r.width < colWidth / 2) {
            roles.set(kid, "break");
            tally.moved++;
          } else if (r.width > rootWidth * 0.9) {
            roles.set(kid, "wide");
            tally.wide++;
          } else {
            roles.set(kid, "slot");
            tally.other++;
            if (otherSizes.length < 5) otherSizes.push(`${Math.round(r.width)}×${Math.round(r.height)}`);
          }
        }
      }
    })(root);

    return { root, cols, roles, tally, otherSizes, cells: [...cellSet] };
  }

  function applyRoles(roles, plan, prevRoots) {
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
    for (const el of prevRoots) if (!plan || el !== plan.root) el.style.removeProperty("--mlo-cols");
    if (plan && plan.root.style.getPropertyValue("--mlo-cols") !== String(plan.cols)) {
      plan.root.style.setProperty("--mlo-cols", plan.cols);
    }
  }

  // After laying out the grid, make sure every listing came out card-sized. If one
  // is much wider than a column, or taller than a stack of several cards would be,
  // something on the page isn't what we expected, so we'd rather show gaps than a
  // broken page. Both limits are relative to the column width, not to other cards:
  // Facebook empties cards you've scrolled far past, so card heights vary a lot.
  function layoutProblem(plan) {
    const colWidth = plan.root.clientWidth / plan.cols;
    if (!colWidth) return null;
    for (const c of plan.cells) {
      if (c.hasAttribute(HIDDEN_ATTR)) continue;
      const r = c.getBoundingClientRect();
      if (r.width > colWidth * 1.25 || r.height > colWidth * 4) {
        return `a listing came out ${Math.round(r.width)}×${Math.round(r.height)}px ` +
          `in ${Math.round(colWidth)}px-wide columns`;
      }
    }
    return null;
  }

  function closeGaps(pairs) {
    // Switch the grid off first so we measure Facebook's own layout. Attribute
    // changes don't trigger our MutationObserver, and nothing paints before we
    // re-apply below, so this doesn't flicker.
    const prevRoots = [...document.querySelectorAll("[data-mlo-grid]")];
    for (const el of prevRoots) el.removeAttribute("data-mlo-grid");

    const wanted = settings.reflow && settings.mode === "hide" && pairs.length && !gapsTrippedReason;
    let plan = wanted ? planGrid(pairs) : null;
    applyRoles(plan ? plan.roles : new Map(), plan, prevRoots);

    const problem = plan && layoutProblem(plan);
    if (problem) {
      gapsTrippedReason = problem;
      applyRoles(new Map(), null, [plan.root]);
      plan = null;
      // Always shown, logging on or not: the user should know why gaps came back.
      console.warn(
        ...TAG,
        "Closing gaps turned itself off on this page because the layout looked wrong: " + problem +
          ". Listings are still filtered. Toggling “Close the gaps they leave” in the popup tries again."
      );
    }

    let layout = gapsTrippedReason ? "off after a layout problem (see warning)" : "off, fade mode, or no card container found";
    if (plan) {
      const t = plan.tally;
      layout =
        `${plan.cols} columns across ${t.containers} container(s); ${t.listings} listings, ` +
        `${t.moved} helpers moved to the end, ${t.wide} full-width, ${t.other} other cells` +
        (plan.otherSizes.length ? ` (${plan.otherSizes.join(", ")})` : "");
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
        if (card.getAttribute(HIDDEN_ATTR) !== settings.mode) {
          card.setAttribute(HIDDEN_ATTR, settings.mode);
          card.title = "Marketplace Local Only: " + verdict.reason;
        }
      } else if (card.hasAttribute(HIDDEN_ATTR)) {
        card.removeAttribute(HIDDEN_ATTR);
        card.removeAttribute("title");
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

    closeGaps(active ? pairs : []);
    hiddenPlaces = hiddenNow;
    allPlaces = allNow;
    logHiddenPlaces();

    if (settings.debug && changed.length) {
      const hiddenChanged = changed.filter((c) => c.verdict.hide).length;
      console.groupCollapsed(
        ...TAG,
        `${changed.length} new/changed listing(s): ${hiddenChanged} ${settings.mode === "dim" ? "faded" : "hidden"}, ` +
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

    if (count !== lastCount) {
      lastCount = count;
      try {
        browser.runtime.sendMessage({ type: "count", count }).catch(() => {});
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

  browser.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "retryGaps") {
      gapsTrippedReason = null;
      log("Closing gaps: retry requested from the popup");
      scan();
      return Promise.resolve({ ok: true });
    }
    if (msg && msg.type === "getStats") {
      return Promise.resolve({
        count: Math.max(lastCount, 0),
        onMarketplace: onMarketplace(),
        gapsOff: gapsTrippedReason,
        hiddenPlaces: MLO.suggestPlaces(hiddenPlaces, settings.allowedPlaces),
        allPlaces: MLO.suggestPlaces(allPlaces, settings.allowedPlaces),
      });
    }
  });
})();
