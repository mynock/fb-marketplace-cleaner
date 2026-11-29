// Firefox exposes the extension APIs as `browser`, Chrome as `chrome`. In
// Manifest V3 both return promises, so the rest of the code can use `browser`.
globalThis.browser = globalThis.browser || globalThis.chrome;
