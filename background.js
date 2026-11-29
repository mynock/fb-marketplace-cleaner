/* global browser */
// Shows how many listings are hidden on the current tab as a toolbar badge.
browser.action.setBadgeBackgroundColor({ color: "#1b74e4" });

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== "count" || !sender.tab) return;
  browser.action.setBadgeText({
    tabId: sender.tab.id,
    text: msg.count > 0 ? String(msg.count) : "",
  });
});
