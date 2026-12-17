// Applies the saved or system theme before the page is drawn (no light flash in dark mode).
// Kept in sync with web/src/theme.ts (same storage key).
(function () {
  var saved = localStorage.getItem("skelton.theme");
  var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  if (dark) document.documentElement.classList.add("dark");
})();
