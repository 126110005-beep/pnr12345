// Theme (dark / light / follow the phone) and small tap feedback. Runs early to avoid a flash.
(() => {
  const KEY = 'rail-theme';
  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  const saved = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  const effective = () => saved() || (media && media.matches ? 'light' : 'dark');
  const apply = () => {
    document.documentElement.dataset.theme = effective();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', effective() === 'light' ? '#f4efe3' : '#091426');
  };
  apply();
  if (media && media.addEventListener) media.addEventListener('change', () => { if (!saved()) apply(); });

  document.addEventListener('DOMContentLoaded', () => {
    const nav = document.querySelector('.topnav');
    if (nav) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'theme-toggle';
      const sync = () => {
        const light = effective() === 'light';
        button.textContent = light ? '\u263E' : '\u2600';
        button.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
        button.title = button.getAttribute('aria-label');
      };
      button.addEventListener('click', () => {
        try { localStorage.setItem(KEY, effective() === 'light' ? 'dark' : 'light'); } catch (e) { /* theme is optional */ }
        apply(); sync();
      });
      sync();
      nav.appendChild(button);
    }

    // A light haptic tick on main actions where the phone supports it (and motion is not reduced).
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced && navigator.vibrate) {
      document.addEventListener('click', event => {
        if (event.target.closest('.tabbar a, .go, .btn.primary, .step-nav .btn, .fav-star, .button.secondary')) navigator.vibrate(8);
      }, { passive: true });
    }
  });
})();
