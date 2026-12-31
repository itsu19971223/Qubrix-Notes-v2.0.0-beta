// Loaded synchronously in <head> so the theme is set before first paint.
(() => {
  const SETTINGS_KEY = "qubrix-settings";
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  const readPreference = () => {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_KEY))?.theme || "system";
    } catch {
      return "system";
    }
  };

  let preference = readPreference();

  const apply = (next = preference) => {
    preference = next;
    const theme =
      next === "light" || next === "dark"
        ? next
        : systemDark.matches ? "dark" : "light";

    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#0d1625" : "#ffffff");
  };

  apply();
  systemDark.addEventListener("change", () => apply());
  // Keep other open tabs, and pages restored with Back, up to date.
  window.addEventListener("storage", (event) => {
    if (event.key === SETTINGS_KEY || event.key === null) apply(readPreference());
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) apply(readPreference());
  });

  window.qubrixTheme = { apply };
})();
