(() => {
  const paths = {
    arrowLeft: ['M19 12H5', 'm12 19-7-7 7-7'],
    arrowRight: ['M5 12h14', 'm13 6 6 6-6 6'],
    bell: ['M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9', 'M10 21h4'],
    calendar: ['M8 2v4', 'M16 2v4', 'M3 9h18', 'M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2z', 'M8 13h.01', 'M12 13h.01', 'M16 13h.01', 'M8 17h.01', 'M12 17h.01'],
    clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
    check: ['m5 12 4 4L19 6'],
    clipboard: ['M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2', 'M9 3h6v4H9z'],
    copy: ['M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3', 'M5 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z'],
    contrast: ['M12 3a9 9 0 1 0 0 18V3z', 'M12 3a9 9 0 0 1 0 18'],
    download: ['M12 3v12', 'm7 10 5 5 5-5', 'M5 20h14'],
    externalLink: ['M14 3h7v7', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
    info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 11v5', 'M12 7h.01'],
    location: ['M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z', 'M12 10h.01'],
    lock: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4', 'M12 15v2'],
    map: ['m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z', 'M9 3v15', 'M15 6v15'],
    phone: ['M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.4 19.4 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7l.5 3a2 2 0 0 1-.6 1.8L7.1 10.4a16 16 0 0 0 6 6l1.9-1.9a2 2 0 0 1 1.8-.6l3 .5a2 2 0 0 1 1.7 2.5z'],
    plus: ['M12 5v14', 'M5 12h14'],
    pen: ['m12 19 7-7 3 3-7 7-4 1z', 'm18 13 3 3', 'M3 21h7'],
    printer: ['M6 9V3h12v6', 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2', 'M6 14h12v7H6z'],
    refresh: ['M20 7v5h-5', 'M20 12a8 8 0 1 1-2.34-5.66L20 9'],
    route: ['M5 6a2 2 0 1 0 0 .01z', 'M19 18a2 2 0 1 0 0 .01z', 'M5 8v2a4 4 0 0 0 4 4h6a4 4 0 0 1 4 4', 'M12 14V9a3 3 0 0 1 3-3h2'],
    save: ['M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z', 'M17 21v-8H7v8', 'M7 3v5h8'],
    search: ['M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16z', 'm17 17 4 4'],
    send: ['m22 2-7 20-4-9-9-4z', 'M22 2 11 13'],
    share: ['M12 16V4', 'm7 9 5-5 5 5', 'M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6'],
    station: ['M4 21h16', 'M6 21V7l6-4 6 4v14', 'M9 10h.01', 'M15 10h.01', 'M9 14h.01', 'M15 14h.01', 'M10 21v-3h4v3'],
    swap: ['M16 3l4 4-4 4', 'M20 7H4', 'M8 21l-4-4 4-4', 'M4 17h16'],
    ticket: ['M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4z', 'M13 5v2', 'M13 11v2', 'M13 17v2'],
    train: ['M7 3h10a3 3 0 0 1 3 3v11H4V6a3 3 0 0 1 3-3z', 'M4 12h16', 'M8 8h.01', 'M16 8h.01', 'm7 21 3-4', 'm17 21-3-4'],
    trash: ['M3 6h18', 'M8 6V4h8v2', 'm19 6-1 14H6L5 6', 'M10 11v5', 'M14 11v5'],
    type: ['M4 7V4h16v3', 'M12 4v16', 'M8 20h8'],
    upload: ['M12 16V4', 'm7 9 5-5 5 5', 'M5 20h14'],
    user: ['M20 21a8 8 0 0 0-16 0', 'M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
    warning: ['M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 'M12 9v4', 'M12 17h.01'],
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
