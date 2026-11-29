// Pure decision logic, kept separate from the DOM code so it is easy to test.
// Exposed as a global (content scripts share one scope) and as a CommonJS module.

(function (root) {
  "use strict";

  const DEFAULT_SETTINGS = {
    enabled: true,
    hideShipped: true,
    // Places you consider local, one per line: "Portland, OR", "Beaverton", "WA".
    // Empty means "don't filter by place, only hide shipped listings".
    allowedPlaces: [],
    // "hide" removes the card; "dim" fades it so you can see what would be hidden;
    // "cover" keeps its place in the grid but covers it with a plain labelled panel.
    mode: "hide",
    // Hide sponsored tiles mixed into the feed.
    hideAds: true,
    // Merge Facebook's fixed rows into one wrapping grid so hidden cards leave no holes.
    reflow: true,
    // Log each decision to the tab's Web Console and tag cards with data-mlo-* attributes.
    debug: false,
  };

  // Phrases Facebook shows in place of a pickup location on shipped listings.
  // Kept to whole-line matches so titles like "Ships in a bottle" don't trip them.
  const SHIPPING_PATTERNS = [
    /^ships to you$/i,
    /^(free )?shipping( available)?$/i,
    /^shipped$/i,
  ];

  // "City, ST" / "City, Region" — letters, spaces, dots, apostrophes and hyphens.
  const PLACE_PATTERN = /^([\p{L}][\p{L}\s.'’-]*),\s*([\p{L}][\p{L}\s.'’-]*)$/u;

  function norm(s) {
    return s.toLowerCase().replace(/\s+/g, " ").replace(/\s*,\s*/g, ", ").trim();
  }

  function isShippingLine(line) {
    return SHIPPING_PATTERNS.some((re) => re.test(line));
  }

  // Location comes after price and title, so the last "City, Region" line wins.
  // (Vehicle cards add a mileage line after it, which the pattern skips.)
  function findPlace(lines) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = lines[i].match(PLACE_PATTERN);
      if (m) return { full: lines[i], city: m[1].trim(), region: m[2].trim() };
    }
    return null;
  }

  function placeMatches(place, term) {
    const t = norm(term);
    if (!t) return false;
    return (
      norm(place.full) === t ||
      norm(place.city) === t ||
      norm(place.region) === t
    );
  }

  /**
   * Decide what to do with one listing card.
   * @param {string[]} lines  visible text pieces of the card, in order
   * @param {object} settings
   * @returns {{hide: boolean, reason: string, place: string|null}}
   *   `reason` explains the decision either way, for the debug log.
   */
  function classify(lines, settings) {
    const s = Object.assign({}, DEFAULT_SETTINGS, settings);
    const found = findPlace(lines);
    const place = found ? found.full : null;
    const result = (hide, reason) => ({ hide, reason, place });

    if (!s.enabled) return result(false, "filtering off");

    if (s.hideShipped && lines.some(isShippingLine)) return result(true, "shipped");

    const allowed = (s.allowedPlaces || []).filter((p) => norm(p));
    if (!allowed.length) return result(false, "not shipped (no place list set)");

    // If we can't find a location we leave the card alone rather than guess.
    if (!found) return result(false, "no location found on card");

    const match = allowed.find((term) => placeMatches(found, term));
    return match
      ? result(false, `local: matches "${match}"`)
      : result(true, "outside: " + place);
  }

  // Sponsored tiles look like listings but carry an "Ad" (or "Sponsored") line where
  // a listing shows its town. Only checked on tiles that aren't listings.
  const AD_LABEL = /^(ad|sponsored)$/i;
  function isAdTile(lines) {
    return lines.some((l) => AD_LABEL.test(l));
  }

  // Short text for the panel covering a filtered tile in "cover" mode.
  function coverLabel(reason) {
    if (reason === "shipped") return "Shipped";
    if (reason === "ad") return "Ad";
    if (reason && reason.startsWith("outside: ")) return reason.slice(9) + "\nnot on your list";
    return "Filtered";
  }

  /**
   * Rank places for the "add to your list" suggestions.
   * @param {Map<string, {count: number, titles: string[]}>} counts  place → listings seen
   * @param {string[]} allowedPlaces
   * @returns {{place, city, region, count, titles, sameState}[]}
   *   Places in a state/region already on the list come first (most likely to be
   *   local ones you missed), then by how many listings show that place.
   */
  function suggestPlaces(counts, allowedPlaces) {
    const regions = new Set();
    for (const term of allowedPlaces || []) {
      const t = norm(term);
      if (!t) continue;
      const comma = t.lastIndexOf(", ");
      regions.add(comma >= 0 ? t.slice(comma + 2) : t); // "portland, or" → "or"; "wa" → "wa"
    }
    return [...counts]
      .map(([place, info]) => {
        const m = place.match(PLACE_PATTERN);
        const city = m ? m[1].trim() : place;
        const region = m ? m[2].trim() : "";
        return {
          place,
          city,
          region,
          count: info.count,
          titles: info.titles || [],
          sameState: !!region && regions.has(norm(region)),
        };
      })
      .sort((a, b) => b.sameState - a.sameState || b.count - a.count || a.place.localeCompare(b.place));
  }

  const api = { DEFAULT_SETTINGS, classify, findPlace, isShippingLine, suggestPlaces, isAdTile, coverLabel };
  root.MLO = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
