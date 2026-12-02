/* This runs before paint in both workspaces. The Tender sidebar mounts after sign-in. */
(() => {
  const root = document.documentElement;
  const storageKey = 'tec-theme';
  const toggle = '#theme-toggle, [data-theme-toggle]';
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  if (new URLSearchParams(location.search).get('workspace') === 'tenders') root.dataset.workspace = 'tenders';

  function preference() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {}
    return null;
  }

  let choice = preference();
  function apply() {
    const theme = choice || (media.matches ? 'dark' : 'light');
    root.dataset.theme = theme;
    root.classList.toggle('dark', theme === 'dark');
    document.querySelectorAll(toggle).forEach(button => {
      const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-pressed', String(theme === 'dark'));
    });
  }

  apply();
  document.addEventListener('DOMContentLoaded', apply);
  document.addEventListener('click', event => {
    if (!(event.target instanceof Element) || !event.target.closest(toggle)) return;
    choice = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(storageKey, choice); } catch {}
    apply();
  });
  media.addEventListener('change', () => { if (!choice) apply(); });
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) { choice = preference(); apply(); }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) { choice = preference(); apply(); }
  });
})();
