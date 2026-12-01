// Classic script run from <head> before the stylesheets (MV3 forbids inline scripts), so the
// first paint already has the right colours. chrome.storage.local stays the source of truth;
// theme-state.ts mirrors the setting into localStorage and corrects it after load.
// color-scheme comes from tokens.css via data-theme, so it follows later theme switches.
// The id list must match src/ui/theme/profiles (a unit test runs this file against it).
(function () {
  var root = document.documentElement;
  var dark = {
    "darpan-dark": 1,
    dracula: 1,
    monochrome: 1,
    "solarized-dark": 1,
    "high-contrast": 1,
  };
  var light = { light: 1, "solarized-light": 1 };
  var id = "darpan-dark";
  try {
    var s = localStorage.getItem("darpan.theme");
    if (s === "system") {
      id = matchMedia("(prefers-color-scheme: dark)").matches ? "darpan-dark" : "light";
    } else if (s && (dark[s] || light[s])) {
      id = s;
    }
  } catch {
    // Storage unavailable: keep the default.
  }
  root.setAttribute("data-theme", id);
})();
