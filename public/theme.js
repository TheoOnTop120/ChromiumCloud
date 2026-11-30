(function () {
  const KEY = "cc-theme";
  const root = document.documentElement;

  function applyTheme(theme, animate) {
    if (animate) {
      root.classList.add("theme-anim");
      clearTimeout(applyTheme.timer);
      applyTheme.timer = setTimeout(
        () => root.classList.remove("theme-anim"),
        380,
      );
    }
    root.setAttribute("data-theme", theme);
    const light = theme === "light";
    const label = light ? "Passer au thème sombre" : "Passer au thème clair";
    document
      .querySelectorAll("#theme-toggle, [data-theme-toggle]")
      .forEach((btn) => {
        btn.setAttribute("aria-label", label);
        btn.title = label;
      });
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", light ? "#f3f5f9" : "#080b10");
  }

  function currentTheme() {
    let t = null;
    try {
      t = localStorage.getItem(KEY);
    } catch (e) {}
    if (!t) {
      t =
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark";
    }
    return t;
  }

  function toggle() {
    const next =
      (root.getAttribute("data-theme") || "dark") === "light"
        ? "dark"
        : "light";
    applyTheme(next, true);
    try {
      localStorage.setItem(KEY, next);
    } catch (e) {}
  }

  // Apply before paint (theme-init.js already set data-theme, but keep in sync)
  applyTheme(root.getAttribute("data-theme") || currentTheme(), false);

  window.toggleTheme = toggle;

  document.addEventListener("DOMContentLoaded", function () {
    // Support both theo-server (#theme-toggle) and legacy ([data-theme-toggle])
    document
      .querySelectorAll("#theme-toggle, [data-theme-toggle]")
      .forEach((btn) => {
        btn.addEventListener("click", toggle);
      });

    // Mobile nav toggle (legacy ChromiumCloud pattern)
    document.querySelectorAll("[data-nav-toggle]").forEach((button) => {
      const navigation = document.getElementById(
        button.getAttribute("aria-controls"),
      );
      if (!navigation) return;
      button.addEventListener("click", function () {
        const isOpen = button.getAttribute("aria-expanded") === "true";
        button.setAttribute("aria-expanded", String(!isOpen));
        button.setAttribute(
          "aria-label",
          isOpen ? "Open navigation menu" : "Close navigation menu",
        );
        navigation.classList.toggle("is-open", !isOpen);
      });
      navigation.querySelectorAll("a").forEach((link) =>
        link.addEventListener("click", function () {
          button.setAttribute("aria-expanded", "false");
          button.setAttribute("aria-label", "Open navigation menu");
          navigation.classList.remove("is-open");
        }),
      );
    });
  });
})();
