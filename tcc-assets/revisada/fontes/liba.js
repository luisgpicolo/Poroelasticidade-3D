// Shared helpers for figures D1, D3, D4, D5, D6, D13 (agent A).
const C = {
  ink: '#0B1F2A', sec: '#475569', mute: '#64748B', line: '#CBD5E1', line2: '#E2E8F0',
  card: '#FFFFFF', group: '#F1F5F9',
  teal: '#0F766E', tealT: '#CCFBF1', tealS: '#E6F4F1',
  amber: '#D97706', amberT: '#FEF3C7', amberD: '#92400E',
  red: '#B91C1C', redT: '#FEE2E2', redS: '#FEF2F2',
  sim: '#0F766E', vis: '#0369A1', ana: '#6D28D9', um: '#B45309', sk: '#475569',
  water: '#D3EAF8', waterD: '#0284C7',
};
const FONT = 'Arial, Helvetica, sans-serif';
const MONO = 'Consolas, monospace';

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

const _cv = document.createElement('canvas').getContext('2d');
function measure(s, size, weight = 400, mono = false) {
  _cv.font = `${weight} ${size}px ${mono ? 'Consolas' : 'Arial'}`;
  return _cv.measureText(s).width;
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
// mix color with white (t = 0 -> white, 1 -> color), returns hex
function tint(hex, t) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const f = (c) => Math.round(255 + (c - 255) * t).toString(16).padStart(2, '0');
  return '#' + f(r) + f(g) + f(b);
}

const MARK_COLORS = { ink: C.ink, sec: C.mute, teal: C.teal, red: C.red, amber: C.amber, blue: C.waterD,
  sim: C.sim, vis: C.vis, ana: C.ana, um: C.um, sk: C.sk, white: '#FFFFFF' };

function defs(extra = '') {
  let m = '';
  for (const [k, v] of Object.entries(MARK_COLORS)) {
    m += `<marker id="ah-${k}" viewBox="0 0 10 10" refX="9.2" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0,0.6 L10,5 L0,9.4 z" fill="${v}"/></marker>`;
    m += `<marker id="ahL-${k}" viewBox="0 0 10 10" refX="9.2" refY="5" markerUnits="userSpaceOnUse" markerWidth="14" markerHeight="14" orient="auto-start-reverse"><path d="M0,0.6 L10,5 L0,9.4 z" fill="${v}"/></marker>`;
  }
  return `<defs>
  <filter id="sh" x="-8%" y="-8%" width="116%" height="124%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#0F172A" flood-opacity="0.08"/></filter>
  ${m}${extra}</defs>`;
}

// text
function T(x, y, s, o = {}) {
  const size = o.size || 14, w = o.w || 400, fill = o.fill || C.ink, anchor = o.anchor || 'start';
  const fam = o.mono ? MONO : FONT;
  const extra = (o.ls ? ` letter-spacing="${o.ls}"` : '') + (o.style ? ` style="${o.style}"` : '') + (o.cls ? ` class="${o.cls}"` : '');
  const body = o.raw ? s : esc(s);
  return `<text x="${x}" y="${y}" font-family="${fam}" font-size="${size}" font-weight="${w}" fill="${fill}" text-anchor="${anchor}"${extra}>${body}</text>`;
}
// multi-line text; lh = line height
function TL(x, y, arr, o = {}) {
  const lh = o.lh || Math.round((o.size || 14) * 1.3);
  return arr.map((s, i) => T(x, y + i * lh, s, o)).join('');
}

function rect(x, y, w, h, o = {}) {
  const rx = o.rx == null ? 12 : o.rx;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${o.fill || C.card}" stroke="${o.stroke || 'none'}" stroke-width="${o.sw || 1}"${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}${o.shadow ? ' filter="url(#sh)"' : ''}/>`;
}
function card(x, y, w, h, o = {}) {
  return rect(x, y, w, h, Object.assign({ fill: C.card, stroke: C.line2, sw: 1, shadow: true, rx: 12 }, o));
}

// path arrow. color key from MARK_COLORS
function arrow(d, key = 'sec', o = {}) {
  const col = MARK_COLORS[key];
  const mk = o.large ? 'ahL' : 'ah';
  return `<path d="${d}" fill="none" stroke="${col}" stroke-width="${o.sw || 1.9}" stroke-linecap="round" stroke-linejoin="round"${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}${o.op ? ` opacity="${o.op}"` : ''}${o.noEnd ? '' : ` marker-end="url(#${mk}-${key})"`}${o.both ? ` marker-start="url(#${mk}-${key})"` : ''}/>`;
}

// pill label centred at (cx, cy)
function pill(cx, cy, s, o = {}) {
  const size = o.size || 13, w = o.w || 700, padX = o.padX || 10, h = o.h || size + 12;
  const tw = measure(s, size, w, o.mono);
  const W = Math.ceil(tw + padX * 2);
  return rect(cx - W / 2, cy - h / 2, W, h, { rx: h / 2, fill: o.fill || '#FFFFFF', stroke: o.stroke || C.line, sw: o.sw || 1 }) +
    T(cx, cy + size * 0.36, s, { size, w, fill: o.color || C.ink, anchor: 'middle', mono: o.mono });
}
function pillW(s, o = {}) { return Math.ceil(measure(s, o.size || 13, o.w || 700, o.mono) + (o.padX || 10) * 2); }

// multi-line pill (rounded rect) centred
function mpill(cx, cy, lines, o = {}) {
  const size = o.size || 13, lh = o.lh || 17, padX = o.padX || 11, padY = o.padY || 7;
  let W = 0;
  lines.forEach((l, i) => { W = Math.max(W, measure(l, size, (o.weights || [])[i] || 400)); });
  W = Math.ceil(W + padX * 2);
  const H = lines.length * lh + padY * 2 - (lh - size) + 2;
  let s = rect(cx - W / 2, cy - H / 2, W, H, { rx: o.rx || 10, fill: o.fill || '#FFFFFF', stroke: o.stroke || C.line });
  const y0 = cy - H / 2 + padY + size * 0.86 + 1;
  lines.forEach((l, i) => {
    s += T(cx, y0 + i * lh, l, { size, w: (o.weights || [])[i] || 400, fill: (o.colors || [])[i] || C.ink, anchor: 'middle' });
  });
  return s;
}

// Icons drawn on a 24x24 grid, stroke style
const ICONS = {
  code: '<polyline points="8,6.5 3,12 8,17.5"/><polyline points="16,6.5 21,12 16,17.5"/><line x1="14" y1="4.5" x2="10" y2="19.5"/>',
  tests: '<rect x="4.5" y="3" width="15" height="18" rx="2.5"/><polyline points="8.5,12.3 11,14.8 15.8,9.6"/>',
  pipeline: '<circle cx="5" cy="12" r="2.4"/><circle cx="19" cy="5.8" r="2.4"/><circle cx="19" cy="18.2" r="2.4"/><path d="M7.4 12H11.6M11.6 5.8V18.2M11.6 5.8H16.6M11.6 18.2H16.6"/>',
  gauge: '<circle cx="12" cy="13.5" r="7.8"/><path d="M12 13.5L15.6 9.9"/><path d="M9.6 2.8H14.4M12 2.8V5.7"/>',
  screen: '<rect x="2.5" y="3.8" width="19" height="13.2" rx="2"/><path d="M8.5 21H15.5M12 17V21"/><path d="M6 13.5L9.5 9.6L12.5 12.4L14.6 10.4L18 13.5"/>',
  cube: '<path d="M12 2.6L20.4 7.3V16.7L12 21.4L3.6 16.7V7.3Z"/><path d="M3.6 7.3L12 12L20.4 7.3M12 12V21.4"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.2"/><circle cx="12" cy="12" r="1.6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.6"/><path d="M15.4 15.4L21 21"/>',
  soil: '<path d="M2.5 15.2C5.6 13.6 8.6 16.8 12 15.2S18.4 13.6 21.5 15.2M2.5 19.8C5.6 18.2 8.6 21.4 12 19.8S18.4 18.2 21.5 19.8"/><path d="M12 2.5V10.5M8.6 7.2L12 10.6L15.4 7.2"/>',
  oil: '<path d="M12 2.8C15.6 7.3 18.2 10.4 18.2 13.9A6.2 6.2 0 0 1 5.8 13.9C5.8 10.4 8.4 7.3 12 2.8Z"/><path d="M9.2 14.6A2.9 2.9 0 0 0 12 17.4"/>',
  pulse: '<path d="M2.5 12.5H6.8L9 7L13.2 18L15.4 12.5H21.5"/>',
  couple: '<path d="M19.6 9A8 8 0 0 0 5.3 6.3"/><polyline points="4.8,2.4 5.3,6.3 9.2,5.8"/><path d="M4.4 15A8 8 0 0 0 18.7 17.7"/><polyline points="19.2,21.6 18.7,17.7 14.8,18.2"/>',
  check: '<polyline points="5,12.6 10,17.4 19.2,7.2"/>',
  alert: '<path d="M12 3.2L21.4 19.8H2.6Z"/><path d="M12 9.6V14.2"/><path d="M12 16.9V17.2"/>',
  shield: '<path d="M12 2.8L19.5 5.6V11.4C19.5 16 16.4 19.6 12 21.2C7.6 19.6 4.5 16 4.5 11.4V5.6Z"/>',
  link: '<path d="M10 14L14 10"/><path d="M8.8 11.3L6.6 13.5A3.6 3.6 0 0 0 11.7 18.6L13.9 16.4"/><path d="M15.2 12.7L17.4 10.5A3.6 3.6 0 0 0 12.3 5.4L10.1 7.6"/>',
  plug: '<path d="M9 2.8V7.5M15 2.8V7.5"/><path d="M6.5 7.5H17.5V11A5.5 5.5 0 0 1 6.5 11Z"/><path d="M12 16.5V21.2"/>',
};
function icon(name, cx, cy, size, color, sw = 2) {
  const s = size / 24;
  return `<g transform="translate(${cx - size / 2},${cy - size / 2}) scale(${s})" fill="none" stroke="${color}" stroke-width="${sw / s}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</g>`;
}
// icon inside tinted circle
function iconC(name, cx, cy, r, color, bg, size) {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${bg}"/>` + icon(name, cx, cy, size || r * 1.15, color);
}

function mount(W, H, body, extraDefs = '') {
  document.body.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs(extraDefs)}${body}</svg>`;
}
