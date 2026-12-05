// 24x24 stroke icons (static, trusted markup).
const P = {
  flame: 'M12 3c.4 3.2-3 4.8-3 8.6a3 3 0 0 0 6 0c0-1.1-.4-1.9-.9-2.6 2.6 1 4.9 3.2 4.9 6.5a7 7 0 0 1-14 0C5 10 10 8 12 3z',
  shield: 'M12 3l7 3v5.5c0 4.6-3 7.8-7 9.5-4-1.700-7-4.900-7-9.500V6z',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H4v1a4 4 0 0 0 4 4M16 6h4v1a4 4 0 0 1-4 4M12 13v4M8 21h8M10 17h4',
  bag: 'M6 8h12l-1 12H7zM9 8V6a3 3 0 0 1 6 0v2',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.500c.700.700 1 1.500 1 2.500h6c0-1 .300-1.800 1-2.500A6 6 0 0 0 12 3z',
  undo: 'M3 7v6h6M3.500 13a9 9 0 1 1 2.500 6.500',
  eraser: 'M20 20H9l-5-5L14 5l6 6-4.500 5.500M8 12l7 7',
  pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  share: 'M12 3v12M8 7l4-4 4 4M5 12v8h14v-8',
  copy: 'M9 9h11v11H9zM5 15V4h11',
  check: 'M5 12.500l5 5 9-10.500',
  back: 'M15 5l-7 7 7 7',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  star: 'M12 3l2.700 5.600 6.100.9-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.9z',
  palette: 'M12 3a9 9 0 1 0 0 18c1.500 0 2-1 1.500-2-.5-1 0-2 1.500-2h2a3 3 0 0 0 3-3A9 9 0 0 0 12 3zM7.500 11h.01M10 7.500h.01M14 7.500h.01',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
};

export function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `i ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', P[name] || P.grid);
  svg.append(path);
  return svg;
}
