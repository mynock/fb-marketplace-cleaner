// Shows how many listings are hidden on the current tab as a toolbar badge.
// Firefox runs this as a background script, Chrome as a service worker (see the
// manifest), so it picks up whichever API namespace exists.
const ext = globalThis.browser || globalThis.chrome;

ext.action.setBadgeBackgroundColor({ color: "#1b74e4" });

ext.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== "count" || !sender.tab) return;
  ext.action.setBadgeText({
    tabId: sender.tab.id,
    text: msg.count > 0 ? String(msg.count) : "",
  });
});
