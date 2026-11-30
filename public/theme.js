(function () {
  const KEY = "cc-theme";
  const root = document.documentElement;
  function apply(t) {
    root.setAttribute("data-theme", t);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "light" ? "#f3f5f9" : "#080b10");
  }
  const saved = localStorage.getItem(KEY);
  const preferred = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  apply(saved || preferred);
  window.toggleTheme = function () {
    const cur = root.getAttribute("data-theme") || "dark";
    const next = cur === "dark" ? "light" : "dark";
    localStorage.setItem(KEY, next);
    apply(next);
  };
  document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll("#theme-toggle, [data-theme-toggle]").forEach((b) => b.addEventListener("click", window.toggleTheme));
  });
})();
