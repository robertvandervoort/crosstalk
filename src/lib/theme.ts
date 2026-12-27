export const THEME_STORAGE_KEY = "crosstalk-theme";

/**
 * Inlined in <head> so `data-theme` is set before first paint (no flash of the
 * wrong theme). An explicit choice wins; otherwise the OS preference is used,
 * including live changes to it.
 */
export const THEME_INIT_SCRIPT = `(function () {
  var query = window.matchMedia("(prefers-color-scheme: dark)");
  function apply() {
    var stored = null;
    try { stored = localStorage.getItem("${THEME_STORAGE_KEY}"); } catch (e) {}
    if (stored === "light" || stored === "dark") {
      document.documentElement.dataset.theme = stored;
    } else if (!document.documentElement.dataset.themeChosen) {
      document.documentElement.dataset.theme = query.matches ? "dark" : "light";
    }
  }
  apply();
  query.addEventListener("change", apply);
})();`;

export function toggleTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  // Keeps the choice for this page even when storage is blocked.
  root.dataset.themeChosen = "true";
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Storage unavailable (e.g. blocked by policy); the choice won't persist.
  }
}
