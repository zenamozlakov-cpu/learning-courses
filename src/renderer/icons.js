'use strict';

// All icons use the same stroke and a 24-unit grid.
window.icon = (() => {
  const paths = {
    pin: 'M15.5 3.5l5 5M16 4l-6.5 4.5L6 8l-2 2 10 10 2-2-.5-3.5L20 8M3 21l6-6',
    minus: 'M5 12h14',
    x: 'M6 6l12 12M6 18L18 6',
    shuffle: 'M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2.3 0 3.8-1.6 5.1-3.6m3.8-4.8C15.2 7.6 16.5 6 18 6h3m-3-3 3 3-3 3',
    refresh: 'M21 4v6h-6M20.8 10A9 9 0 1 0 20 16',
    star: 'M11.2 3a.9.9 0 0 1 1.6 0l2.6 5.3 5.8.8a.9.9 0 0 1 .5 1.55l-4.2 4.1 1 5.8a.9.9 0 0 1-1.3.95L12 18.75 6.8 21.5a.9.9 0 0 1-1.3-.95l1-5.8-4.2-4.1a.9.9 0 0 1 .5-1.55l5.8-.8z',
    settings: 'M10 2h4l.6 2.6 2 .9L19 4.1l2.7 3-1.5 2.3.6 1.8L23 12v3l-2.6.6-.9 1.8.8 2-3.2 2.1-2-1.5-2 .4-1.1 2.1-3.7-.9-.1-2.4-1.7-1.3-2.4.4-1.8-3.5 1.9-1.6v-2.1L2.5 9.5l1.8-3.4 2.5.4 1.9-1.3z M15.7 12a3.7 3.7 0 1 1-7.4 0 3.7 3.7 0 1 1 7.4 0',
    search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0M16 16l5 5',
    mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1m-7 8v4',
    book: 'M12 6C9 4 5.7 3.8 2 4.8v14C5.7 17.8 9 18 12 20c3-2 6.3-2.2 10-1.2v-14C18.3 3.8 15 4 12 6v14',
    arrow: 'M4 12h16m-6-6 6 6-6 6',
    external: 'M14 3h7v7m0-7L10 14m0-10H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-5',
    play: 'M6 4.7c0-1.2 1.1-1.8 2.2-1.2l12 7.3a1.4 1.4 0 0 1 0 2.4l-12 7.3c-1.1.6-2.2 0-2.2-1.2z',
    copy: 'M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z M15 6V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1',
    check: 'M4 12.5l5 5L20 6.5',
    folder: 'M2 7a3 3 0 0 1 3-3h4l2.5 3H19a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z',
    flame: 'M12 22c4 0 7-2.8 7-7 0-3.2-2.1-5.4-4.4-7.5-.5 2-1.5 3.1-2.5 3.7.3-3.8-1.3-6.8-3.4-9.2-.3 4.2-3.7 7.1-3.7 12 0 4.8 3 8 7 8z M9.5 17.5c0-1.8 1.2-2.8 2.5-4.5 1.3 1.7 2.5 2.7 2.5 4.5a2.5 2.5 0 0 1-5 0z',
    note: 'M5 3h10l4 4v14H5z M15 3v4h4 M8 12h8 M8 16h6',
    tag: 'M3 12V4h8l10 10-8 8z M7.5 8h.01',
    bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',
    trophy: 'M8 4h8v4a4 4 0 0 1-8 0z M8 6H4v2a3 3 0 0 0 3 3 M16 6h4v2a3 3 0 0 1-3 3 M12 12v5 M8 21h8 M9 17h6v4H9z',
    clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 6v6l4 2',
    sort: 'M8 5v14m0 0-3-3m3 3 3-3 M16 19V5m0 0-3 3m3-3 3 3',
    chevron: 'M6 9l6 6 6-6',
    download: 'M12 3v12m0 0 4-4m-4 4-4-4 M4 19h16',
    upload: 'M12 16V4m0 0 4 4m-4-4L8 8 M4 20h16',
    rollback: 'M3 5v6h6 M3.5 11A9 9 0 1 1 6 19',
    help: 'M9.2 9a3 3 0 1 1 5 2.3c-1.4 1-2.2 1.7-2.2 3.2 M12 18h.01',
    target: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12 M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    checkCircle: 'M22 11.1V12a10 10 0 1 1-5.9-9.1 M8 11l4 4L22 4',
  };
  const ns = 'http://www.w3.org/2000/svg';
  const templates = new Map();
  return function icon(name) {
    if (!templates.has(name)) {
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.classList.add('icon', 'icon-' + name);
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', paths[name]);
      svg.append(path);
      templates.set(name, svg);
    }
    return templates.get(name).cloneNode(true);
  };
})();
