const test = require("node:test");
const assert = require("node:assert");
const { classify } = require("../filter.js");

const local = ["$40", "Oak dresser", "Portland, OR"];
const shipped = ["$25", "Phone case", "Ships to you"];
const far = ["$300", "Bike, 54cm", "Seattle, WA"];
const car = ["$8,500", "2012 Honda Civic", "Beaverton, OR", "120K miles"];
const discounted = ["$30", "$45", "Lamp", "Vancouver, WA"];

test("hides shipped listings by default", () => {
  assert.equal(classify(shipped, {}).hide, true);
  assert.equal(classify(local, {}).hide, false);
  assert.equal(classify(far, {}).hide, false); // no allowlist = anywhere is fine
});

test("hideShipped off keeps shipped listings", () => {
  assert.equal(classify(shipped, { hideShipped: false }).hide, false);
});

test("allowlist by state, city, and city+state", () => {
  assert.equal(classify(far, { allowedPlaces: ["OR"] }).hide, true);
  assert.equal(classify(local, { allowedPlaces: ["or"] }).hide, false);
  assert.equal(classify(car, { allowedPlaces: ["Beaverton"] }).hide, false);
  assert.equal(classify(local, { allowedPlaces: ["Beaverton"] }).hide, true);
  assert.equal(classify(discounted, { allowedPlaces: ["vancouver,wa"] }).hide, false);
  assert.equal(classify(far, { allowedPlaces: ["Portland, OR", "Vancouver, WA"] }).reason, "outside: Seattle, WA");
});

test("title with a comma is not mistaken for the location", () => {
  // "Bike, 54cm" isn't a place (digits), and location is last anyway
  assert.equal(classify(far, { allowedPlaces: ["WA"] }).hide, false);
});

test("cards without a recognisable location are left alone", () => {
  assert.equal(classify(["$10", "Mystery box"], { allowedPlaces: ["OR"] }).hide, false);
});

test("disabled does nothing", () => {
  assert.equal(classify(shipped, { enabled: false }).hide, false);
});

test("a title mentioning shipping is not treated as shipped", () => {
  assert.equal(classify(["$5", "Ships in a bottle decor", "Portland, OR"], {}).hide, false);
});

const { suggestPlaces } = require("../filter.js");

test("suggestions: same-state places first, then by count", () => {
  const counts = new Map([
    ["Austin, TX", { count: 1, titles: ["Slippers"] }],
    ["Vancouver, WA", { count: 12, titles: ["Lamp"] }],
    ["Gresham, OR", { count: 3, titles: ["Chair"] }],
    ["Denver, CO", { count: 2, titles: [] }],
  ]);
  const out = suggestPlaces(counts, ["Portland, OR", "Beaverton"]);
  assert.deepEqual(out.map((s) => s.place), ["Gresham, OR", "Vancouver, WA", "Denver, CO", "Austin, TX"]);
  assert.equal(out[0].sameState, true);
  assert.equal(out[0].region, "OR");
  assert.equal(out[1].city, "Vancouver");
});

test("suggestions with an empty list rank purely by count", () => {
  const counts = new Map([["Salem, OR", { count: 2 }], ["Portland, OR", { count: 9 }]]);
  const out = suggestPlaces(counts, []);
  assert.deepEqual(out.map((s) => [s.place, s.sameState]), [["Portland, OR", false], ["Salem, OR", false]]);
});

const { isAdTile } = require("../filter.js");

test("ad tiles are recognised by their Ad/Sponsored label", () => {
  assert.equal(isAdTile(["Amica Insurance", "Trust Amica Insurance", "Ad"]), true);
  assert.equal(isAdTile(["DUER Performance", "Pants from $39", "Sponsored"]), true);
  assert.equal(isAdTile(["$40", "Ad hoc shelving unit", "Portland, OR"]), false);
  assert.equal(isAdTile([]), false);
});

const { coverLabel } = require("../filter.js");

test("cover labels say why a tile is filtered", () => {
  assert.equal(coverLabel("shipped"), "Shipped");
  assert.equal(coverLabel("ad"), "Ad");
  assert.equal(coverLabel("outside: Seattle, WA"), "Seattle, WA\nnot on your list");
  assert.equal(coverLabel(undefined), "Filtered");
});
