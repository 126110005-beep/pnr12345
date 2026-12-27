// Train enquiries: one tool at a time, chosen from a sticky segmented tab bar.
(() => {
  const tabs = [
    { id: 'running', label: 'Running status', icon: 'train' },
    { id: 'liveStation', label: 'Station board', icon: 'station' },
    { id: 'between', label: 'Between stations', icon: 'swap' },
    { id: 'schedule', label: 'Schedule', icon: 'calendar' },
    { id: 'exception', label: 'Exceptions', icon: 'warning' },
    { id: 'station', label: 'Station info', icon: 'location' },
  ];
  const holder = document.querySelector('.section-jump');
  if (!holder || !document.getElementById('running')) return;

  const list = document.createElement('div');
  list.className = 'seg-tabs';
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', 'Train enquiry type');
  holder.insertBefore(list, holder.firstChild);
  document.body.classList.add('has-train-tabs');
  const copy = document.getElementById('copyTrainResults');
  if (copy) copy.setAttribute('aria-label', 'Copy visible results');

  const buttons = tabs.map(tab => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'seg-tab';
    button.id = 'tab-' + tab.id;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', tab.id);
    button.dataset.tab = tab.id;
    button.textContent = tab.label;
    list.appendChild(button);
    if (window.AppIcons) AppIcons.setButton(button, tab.icon, tab.label);
    const panel = document.getElementById(tab.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    return button;
  });

  function show(id, focusPanel) {
    if (!tabs.some(tab => tab.id === id)) id = 'running';
    tabs.forEach((tab, index) => {
      const active = tab.id === id;
      document.getElementById(tab.id).hidden = !active;
      buttons[index].setAttribute('aria-selected', String(active));
      buttons[index].tabIndex = active ? 0 : -1;
      buttons[index].classList.toggle('active', active);
    });
    const activeButton = buttons[tabs.findIndex(tab => tab.id === id)];
    if (activeButton.scrollIntoView) activeButton.scrollIntoView({ block: 'nearest', inline: 'center' });
    history.replaceState(null, '', '#' + id);
    if (focusPanel) document.getElementById(id).focus({ preventScroll: true });
    return id;
  }

  buttons.forEach((button, index) => {
    button.addEventListener('click', () => show(button.dataset.tab));
    button.addEventListener('keydown', event => {
      const next = event.key === 'ArrowRight' ? (index + 1) % buttons.length
        : event.key === 'ArrowLeft' ? (index - 1 + buttons.length) % buttons.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1;
      if (next < 0) return;
      event.preventDefault();
      show(buttons[next].dataset.tab);
      buttons[next].focus();
    });
  });
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));

  window.TrainTabs = {
    // Opens a tool and brings it into view (used when a result links to another tool).
    show(id) {
      show(id);
      const panel = document.getElementById(id);
      if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
  };
  show(location.hash.slice(1));
})();
