(() => {
  const menus = document.querySelectorAll('details.dropdown-menu');

  document.addEventListener('click', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    menus.forEach(menu => {
      if (menu.open && !menu.contains(target)) menu.open = false;
    });

    const link = target.closest('.jump-menu a[href^="#"]');
    if (!link) return;

    const menu = link.closest('details.dropdown-menu');
    const destination = document.querySelector(link.getAttribute('href'));
    if (menu) menu.open = false;
    if (destination instanceof HTMLElement) {
      window.setTimeout(() => destination.focus({ preventScroll: true }), 0);
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;

    const openMenus = Array.from(document.querySelectorAll('details.dropdown-menu[open]'));
    const menu = openMenus[openMenus.length - 1];
    if (!menu) return;

    menu.open = false;
    const summary = menu.querySelector('summary');
    if (summary) summary.focus();
    event.preventDefault();
  });
})();
