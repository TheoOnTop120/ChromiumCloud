(function () {
  const KEY = 'cc-theme';
  function apply(t) {
    document.documentElement.setAttribute('data-theme', t);
  }
  const saved = localStorage.getItem(KEY);
  const preferred =
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark';
  apply(saved || preferred);
  window.toggleTheme = function () {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = cur === 'dark' ? 'light' : 'dark';
    localStorage.setItem(KEY, next);
    apply(next);
  };
  document.addEventListener('DOMContentLoaded', function () {
    document
      .querySelectorAll('[data-theme-toggle]')
      .forEach((b) => b.addEventListener('click', window.toggleTheme));
    document.querySelectorAll('[data-nav-toggle]').forEach((button) => {
      const navigation = document.getElementById(
        button.getAttribute('aria-controls'),
      );
      if (!navigation) return;

      button.addEventListener('click', function () {
        const isOpen = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!isOpen));
        button.setAttribute(
          'aria-label',
          isOpen ? 'Open navigation menu' : 'Close navigation menu',
        );
        navigation.classList.toggle('is-open', !isOpen);
      });

      navigation.querySelectorAll('a').forEach((link) =>
        link.addEventListener('click', function () {
          button.setAttribute('aria-expanded', 'false');
          button.setAttribute('aria-label', 'Open navigation menu');
          navigation.classList.remove('is-open');
        }),
      );
    });
  });
})();
