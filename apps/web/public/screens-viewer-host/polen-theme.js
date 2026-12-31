(() => {
  const hostChoiceKeys = ["polen-theme", "moss-theme"];
  const viewerThemeKey = "screenbook.theme";
  const root = document.documentElement;

  function hostRoot() {
    try {
      return window.parent !== window ? window.parent.document.documentElement : null;
    } catch {
      return null;
    }
  }

  function storedChoice() {
    try {
      for (const key of hostChoiceKeys) {
        const value = window.localStorage.getItem(key);
        if (value) return value;
      }
      return null;
    } catch {
      return null;
    }
  }

  function remember(theme) {
    try {
      window.localStorage.setItem(viewerThemeKey, theme);
    } catch {
      return;
    }
  }

  const host = hostRoot();
  const media = window.matchMedia("(prefers-color-scheme: dark)");

  function chosenTheme() {
    const applied = host?.dataset.theme;
    if (applied === "dark" || applied === "light") return applied;
    const choice = storedChoice();
    if (choice === "dark" || choice === "light") return choice;
    return media.matches ? "dark" : "light";
  }

  function follow() {
    const theme = chosenTheme();
    remember(theme);
    if (root.dataset.theme !== theme) root.dataset.theme = theme;
  }

  follow();
  root.classList.add("polen-host");
  new MutationObserver(follow).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  if (host) new MutationObserver(follow).observe(host, { attributes: true, attributeFilter: ["data-theme"] });
  media.addEventListener("change", follow);
})();
