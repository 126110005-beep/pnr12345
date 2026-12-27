// Phone bottom tab bar (shown by CSS on narrow screens only) shared by every main page.
(() => {
  const tabs = [
    { href: 'index.html', icon: 'ticket', label: 'PNR' },
    { href: 'requisition.html', icon: 'clipboard', label: 'Form' },
    { href: 'train-enquiries.html', icon: 'train', label: 'Trains' },
    { href: 'journey-tools.html', icon: 'route', label: 'Tools' },
  ];
  const current = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  const nav = document.createElement('nav');
  nav.className = 'tabbar no-print';
  nav.setAttribute('aria-label', 'Primary');
  tabs.forEach(tab => {
    const link = document.createElement('a');
    link.href = tab.href;
    link.textContent = tab.label;
    if (tab.href === current || (current === '' && tab.href === 'index.html')) link.setAttribute('aria-current', 'page');
    nav.appendChild(link);
    if (window.AppIcons) AppIcons.setButton(link, tab.icon, tab.label);
  });
  document.body.appendChild(nav);
  document.body.classList.add('has-tabbar');

  // Pages without a footer still need the privacy link now that the phone Pages menu is hidden.
  const main = document.querySelector('main');
  if (main && !main.querySelector('.site-footer')) {
    const line = document.createElement('p');
    line.className = 'legal-line no-print';
    line.innerHTML = '<a href="privacy.html">Privacy policy</a> · Independent utility, not an official Indian Railways app';
    main.appendChild(line);
  }
})();
