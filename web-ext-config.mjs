// Files web-ext leaves out of `web-ext build` and `web-ext lint`.
// Dotfiles (.github, .gitignore, .editorconfig, ...) and node_modules are skipped
// by web-ext already; they're listed too so the intent is clear.
export default {
  ignoreFiles: [
    "test",
    "README.md",
    "web-ext-config.mjs",
    "package.json",
    "package-lock.json",
    "node_modules",
    "web-ext-artifacts",
    ".github",
    ".editorconfig",
    ".gitignore",
  ],
};
