// Minimal stand-in for the WebExtension APIs the content script and popup use,
// plus a card builder shaped like Facebook's markup.
//
// When loaded inside test/popup-harness.html, the mock page and the popup share one
// fake extension (storage + messaging) through the parent window, like the real
// popup talking to the real content script.
(function () {
  const ext =
    (window.parent !== window && window.parent.__ext) || { store: {}, changeListeners: [], msgListeners: [] };

  window.__msgs = [];
  window.browser = {
    storage: {
      local: {
        get: (defaults) => Promise.resolve(Object.assign({}, defaults, JSON.parse(JSON.stringify(ext.store)))),
        set: (patch) => {
          const changes = {};
          for (const k in patch) { changes[k] = { newValue: patch[k] }; ext.store[k] = patch[k]; }
          ext.changeListeners.forEach((l) => l(changes, "local"));
          return Promise.resolve();
        },
      },
      onChanged: { addListener: (l) => ext.changeListeners.push(l) },
    },
    runtime: {
      sendMessage: (m) => { window.__msgs.push(m); return Promise.resolve(); },
      onMessage: { addListener: (l) => ext.msgListeners.push(l) },
    },
    tabs: {
      query: () => Promise.resolve([{ id: 1 }]),
      sendMessage: (_tabId, msg) => {
        for (const l of ext.msgListeners) {
          const res = l(msg, {});
          if (res !== undefined) return res;
        }
        return Promise.reject(new Error("no listener"));
      },
    },
  };

  // The content script only acts on /marketplace paths. (The popup must keep its own URL.)
  if (!window.__noReplace) history.replaceState(null, "", "/marketplace/category/furniture");

  let id = 0;
  window.makeCard = function (price, title, place, extra) {
    const cell = document.createElement("div");
    cell.className = "cell";
    // A "Just listed" badge sits beside the link inside the card, so the card's
    // single-child chain branches before reaching the link (as on Facebook).
    const badge = extra && extra.badge ? `<div class="badge">Just listed</div>` : "";
    cell.innerHTML = `<div><div>${badge}<span><div><a href="/marketplace/item/${++id}/">
      <div class="img"></div>
      <div><span class="price">${price}</span>${extra && extra.old ? `<span class="old">${extra.old}</span>` : ""}</div>
      <div><span><span>${title}</span></span></div>
      <div><span><span>${place}</span></span></div>
      ${extra && extra.miles ? `<div><span>${extra.miles}</span></div>` : ""}
    </a></div></span></div></div>`;
    cell.dataset.expect = title;
    return cell;
  };
})();
