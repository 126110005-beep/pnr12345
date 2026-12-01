(() => {
  const paths = {
    arrowLeft: ['M19 12H5', 'm12 19-7-7 7-7'],
    arrowRight: ['M5 12h14', 'm13 6 6 6-6 6'],
    bell: ['M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9', 'M10 21h4'],
    check: ['m5 12 4 4L19 6'],
    clipboard: ['M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2', 'M9 3h6v4H9z'],
    copy: ['M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3', 'M5 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z'],
    download: ['M12 3v12', 'm7 10 5 5 5-5', 'M5 20h14'],
    pen: ['m12 19 7-7 3 3-7 7-4 1z', 'm18 13 3 3', 'M3 21h7'],
    printer: ['M6 9V3h12v6', 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2', 'M6 14h12v7H6z'],
    refresh: ['M20 7v5h-5', 'M20 12a8 8 0 1 1-2.34-5.66L20 9'],
    search: ['M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16z', 'm17 17 4 4'],
    send: ['m22 2-7 20-4-9-9-4z', 'M22 2 11 13'],
    share: ['M12 16V4', 'm7 9 5-5 5 5', 'M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6'],
    train: ['M7 3h10a3 3 0 0 1 3 3v11H4V6a3 3 0 0 1 3-3z', 'M4 12h16', 'M8 8h.01', 'M16 8h.01', 'm7 21 3-4', 'm17 21-3-4'],
    trash: ['M3 6h18', 'M8 6V4h8v2', 'm19 6-1 14H6L5 6', 'M10 11v5', 'M14 11v5'],
    type: ['M4 7V4h16v3', 'M12 4v16', 'M8 20h8'],
    upload: ['M12 16V4', 'm7 9 5-5 5 5', 'M5 20h14'],
    x: ['m18 6-12 12', 'm6 6 12 12'],
  };

  function makeIcon(name) {
    if (!paths[name]) throw new Error(`Unknown icon: ${name}`);
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    svg.setAttribute('class', 'ui-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    paths[name].forEach(d => {
      const path = document.createElementNS(namespace, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    });
    return svg;
  }

  function setButton(element, name, label) {
    element.dataset.icon = name;
    element.classList.add('has-ui-icon');
    element.replaceChildren(makeIcon(name));
    if (!element.hasAttribute('data-icon-only')) {
      const text = document.createElement('span');
      text.className = 'ui-icon-label';
      text.textContent = label;
      element.appendChild(text);
    }
  }

  window.AppIcons = {
    setButton,
    setLabel(element, label) {
      const text = element.querySelector('.ui-icon-label');
      if (text) text.textContent = label;
      else setButton(element, element.dataset.icon, label);
    },
  };

  document.querySelectorAll('[data-icon]').forEach(element => {
    setButton(element, element.dataset.icon, element.textContent.trim());
  });
})();
