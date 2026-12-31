(function () {
  function saved(name) {
    try {
      return window.localStorage.getItem("polen-" + name) || window.localStorage.getItem("moss-" + name);
    } catch {
      return null;
    }
  }
  function savedChoice() {
    return saved("theme");
  }
  function savedMotion() {
    return saved("motion");
  }
  var choice = savedChoice();
  var prefersDark = Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  var dark = choice === "dark" || (choice !== "light" && prefersDark);
  var theme = dark ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  var motion = savedMotion();
  if (motion === "reduced") document.documentElement.dataset.motion = "reduce";
  if (motion === "full") document.documentElement.dataset.motion = "full";
  document.querySelectorAll('meta[name="theme-color"][data-theme]').forEach(function (meta) {
    meta.media = meta.dataset.theme === theme ? "all" : "not all";
  });
})();
