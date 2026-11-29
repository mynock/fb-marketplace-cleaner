/* global MLO, browser */
"use strict";

const $ = (id) => document.getElementById(id);
const saved = $("saved");
let saveTimer;

function flashSaved() {
  saved.textContent = "Saved";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => (saved.textContent = ""), 1200);
}

function save(patch) {
  browser.storage.local.set(patch).then(flashSaved);
}

browser.storage.local.get(MLO.DEFAULT_SETTINGS).then((s) => {
  $("enabled").checked = s.enabled;
  $("hideShipped").checked = s.hideShipped;
  $("hideAds").checked = s.hideAds;
  $("debug").checked = s.debug;
  $("reflow").checked = s.reflow;
  $("reflow").disabled = s.mode !== "hide";
  $("allowedPlaces").value = s.allowedPlaces.join("\n");
  for (const radio of document.querySelectorAll('input[name="mode"]')) {
    radio.checked = radio.value === s.mode;
  }
});

$("enabled").addEventListener("change", (e) => save({ enabled: e.target.checked }));
$("hideShipped").addEventListener("change", (e) => save({ hideShipped: e.target.checked }));
$("hideAds").addEventListener("change", (e) => {
  save({ hideAds: e.target.checked });
  setTimeout(refreshStats, 400);
});
$("debug").addEventListener("change", (e) => save({ debug: e.target.checked }));
$("reflow").addEventListener("change", (e) => save({ reflow: e.target.checked }));

let placesTimer;
$("allowedPlaces").addEventListener("input", (e) => {
  clearTimeout(placesTimer);
  placesTimer = setTimeout(() => {
    const places = e.target.value
      .split("\n")
      .map((p) => p.trim())
      .filter(Boolean);
    save({ allowedPlaces: places });
    setTimeout(refreshStats, 400);
  }, 400);
});

for (const radio of document.querySelectorAll('input[name="mode"]')) {
  radio.addEventListener("change", (e) => {
    $("reflow").disabled = e.target.value !== "hide"; // faded cards keep their slot
    save({ mode: e.target.value });
  });
}

// ---- live stats from the Marketplace tab -------------------------------------

let tabId = null;

function readPlaces() {
  return $("allowedPlaces").value.split("\n").map((p) => p.trim()).filter(Boolean);
}

function addPlace(term) {
  const places = readPlaces();
  if (!places.some((p) => p.toLowerCase() === term.toLowerCase())) places.push(term);
  $("allowedPlaces").value = places.join("\n");
  clearTimeout(placesTimer);
  save({ allowedPlaces: places });
  setTimeout(refreshStats, 400); // let the page re-filter, then refresh the list
}

function renderSuggestions(res) {
  const listEmpty = readPlaces().length === 0;
  // With no list yet, offer every place on the page to start one; otherwise
  // offer the places being hidden.
  const items = (listEmpty ? res.allPlaces : res.hiddenPlaces) || [];
  $("suggest").hidden = items.length === 0;
  $("suggestTitle").textContent = listEmpty ? "Places on this page" : "Hidden places on this page";
  $("suggestHint").textContent = listEmpty
    ? "Start your list: add the places you consider local."
    : "Most likely local first. Add any you want to see.";

  const ul = $("suggestList");
  ul.replaceChildren();
  for (const s of items.slice(0, 30)) {
    const li = document.createElement("li");
    li.title = s.titles.length ? "e.g. " + s.titles.join(" · ") : "";

    const info = document.createElement("div");
    info.className = "place";
    const name = document.createElement("b");
    name.textContent = s.place;
    info.append(name);
    if (s.sameState) {
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = "same state";
      info.append(tag);
    }
    const sub = document.createElement("span");
    sub.className = "muted";
    sub.textContent = `${s.count} listing${s.count === 1 ? "" : "s"}` + (s.titles[0] ? ` · ${s.titles[0]}` : "");
    info.append(sub);
    li.append(info);

    const addCity = document.createElement("button");
    addCity.type = "button";
    addCity.textContent = "+ " + s.city;
    addCity.title = `Show listings from ${s.place}`;
    addCity.addEventListener("click", () => addPlace(s.place));
    li.append(addCity);

    if (s.region) {
      const addRegion = document.createElement("button");
      addRegion.type = "button";
      addRegion.textContent = "+ all " + s.region;
      addRegion.title = `Show listings from anywhere in ${s.region}`;
      addRegion.addEventListener("click", () => addPlace(s.region));
      li.append(addRegion);
    }
    ul.append(li);
  }
}

function renderStats(res) {
  if (!res) return;
  if (res.onMarketplace) {
    const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
    const ads = res.adsHidden || 0;
    $("count").textContent =
      `${plural(res.count, "listing")} filtered` + (ads ? `, ${plural(ads, "ad")} hidden` : "") + " on this page";
  }
  $("gapsOff").hidden = !res.gapsOff;
  $("gapsOffReason").textContent = res.gapsOff || "";
  renderSuggestions(res);
}

function refreshStats() {
  if (tabId == null) return;
  browser.tabs
    .sendMessage(tabId, { type: "getStats" })
    .then(renderStats)
    .catch(() => {
      /* not a Facebook tab */
    });
}

$("retryGaps").addEventListener("click", () => {
  if (tabId == null) return;
  browser.tabs.sendMessage(tabId, { type: "retryGaps" }).then(() => setTimeout(refreshStats, 300));
});

browser.tabs
  .query({ active: true, currentWindow: true })
  .then(([tab]) => {
    tabId = tab.id;
    refreshStats();
  })
  .catch(() => {});
