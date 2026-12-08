const SVG_NS = 'http://www.w3.org/2000/svg';

function svgIcon(paths: string, size = 18): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = paths;
  return svg;
}

export const icons = {
  stickerSound: (size = 20) =>
    svgIcon(
      `<path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z"/>
       <path d="M15 3v6h6"/>
       <path d="M8 14v2"/>
       <path d="M11 12v6"/>
       <path d="M14 14v2"/>`,
      size,
    ),
  close: (size = 18) =>
    svgIcon(`<path d="M18 6 6 18"/><path d="m6 6 12 12"/>`, size),
  expand: (size = 16) =>
    svgIcon(
      `<polyline points="15 3 21 3 21 9"/>
       <polyline points="9 21 3 21 3 15"/>
       <line x1="21" y1="3" x2="14" y2="10"/>
       <line x1="3" y1="21" x2="10" y2="14"/>`,
      size,
    ),
  collapse: (size = 16) =>
    svgIcon(
      `<polyline points="4 14 10 14 10 20"/>
       <polyline points="20 10 14 10 14 4"/>
       <line x1="14" y1="10" x2="21" y2="3"/>
       <line x1="3" y1="21" x2="10" y2="14"/>`,
      size,
    ),
  upload: (size = 16) =>
    svgIcon(
      `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
       <polyline points="17 8 12 3 7 8"/>
       <line x1="12" y1="3" x2="12" y2="15"/>`,
      size,
    ),
  mic: (size = 16) =>
    svgIcon(
      `<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
       <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
       <line x1="12" y1="19" x2="12" y2="22"/>`,
      size,
    ),
  square: (size = 14) =>
    svgIcon(`<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>`, size),
  play: (size = 15) =>
    svgIcon(`<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>`, size),
  pause: (size = 15) =>
    svgIcon(
      `<rect x="6" y="4" width="4" height="16" fill="currentColor" stroke="none"/>
       <rect x="14" y="4" width="4" height="16" fill="currentColor" stroke="none"/>`,
      size,
    ),
  trash: (size = 15) =>
    svgIcon(
      `<path d="M3 6h18"/>
       <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
       <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>`,
      size,
    ),
  chevronRight: (size = 16) =>
    svgIcon(`<path d="m9 18 6-6-6-6"/>`, size),
  check: (size = 16) => svgIcon(`<polyline points="20 6 9 17 4 12"/>`, size),
  bookmark: (size = 15) =>
    svgIcon(`<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>`, size),
  crop: (size = 15) =>
    svgIcon(
      `<path d="M6 2v14a2 2 0 0 0 2 2h14"/>
       <path d="M18 22V8a2 2 0 0 0-2-2H2"/>`,
      size,
    ),
  text: (size = 15) =>
    svgIcon(
      `<polyline points="4 7 4 4 20 4 20 7"/>
       <line x1="9" y1="20" x2="15" y2="20"/>
       <line x1="12" y1="4" x2="12" y2="20"/>`,
      size,
    ),
  music: (size = 15) =>
    svgIcon(
      `<path d="M9 18V5l12-2v13"/>
       <circle cx="6" cy="18" r="3"/>
       <circle cx="18" cy="16" r="3"/>`,
      size,
    ),
  info: (size = 15) =>
    svgIcon(
      `<circle cx="12" cy="12" r="9"/>
       <line x1="12" y1="16" x2="12" y2="12"/>
       <line x1="12" y1="8" x2="12.01" y2="8"/>`,
      size,
    ),
  rotateCw: (size = 15) =>
    svgIcon(
      `<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/>
       <path d="M21 3v5h-5"/>`,
      size,
    ),
  flipH: (size = 15) =>
    svgIcon(
      `<path d="M12 3v18"/>
       <path d="m8 7-5 5 5 5V7Z"/>
       <path d="m16 7 5 5-5 5V7Z"/>`,
      size,
    ),
  link: (size = 14) =>
    svgIcon(
      `<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
       <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>`,
      size,
    ),
  unlink: (size = 14) =>
    svgIcon(
      `<path d="m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
       <path d="m5.17 11.75-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
       <line x1="2" y1="2" x2="22" y2="22"/>`,
      size,
    ),
  undo: (size = 15) =>
    svgIcon(
      `<path d="M3 7v6h6"/>
       <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>`,
      size,
    ),
  redo: (size = 15) =>
    svgIcon(
      `<path d="M21 7v6h-6"/>
       <path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/>`,
      size,
    ),
  plus: (size = 14) =>
    svgIcon(`<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>`, size),
  reset: (size = 14) =>
    svgIcon(
      `<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/>
       <path d="M3 3v5h5"/>`,
      size,
    ),
  alignLeft: (size = 14) =>
    svgIcon(
      `<line x1="21" y1="6" x2="3" y2="6"/>
       <line x1="15" y1="12" x2="3" y2="12"/>
       <line x1="17" y1="18" x2="3" y2="18"/>`,
      size,
    ),
  alignCenter: (size = 14) =>
    svgIcon(
      `<line x1="21" y1="6" x2="3" y2="6"/>
       <line x1="17" y1="12" x2="7" y2="12"/>
       <line x1="19" y1="18" x2="5" y2="18"/>`,
      size,
    ),
  alignRight: (size = 14) =>
    svgIcon(
      `<line x1="21" y1="6" x2="3" y2="6"/>
       <line x1="21" y1="12" x2="9" y2="12"/>
       <line x1="21" y1="18" x2="7" y2="18"/>`,
      size,
    ),
  film: (size = 13) =>
    svgIcon(
      `<rect x="2" y="4" width="20" height="16" rx="2"/>
       <path d="M7 4v16"/>
       <path d="M17 4v16"/>`,
      size,
    ),
  volume: (size = 13) =>
    svgIcon(
      `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
       <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>`,
      size,
    ),
};
