// The Repeat window: evenly spaced copies of the selection, in rows or around a circle, with a
// picture of the result. core/repeat.js does the work.
import { appState } from '../core/appState.js';
import { selectedShapes } from '../core/document.js';
import { colorHex } from '../core/colors.js';
import { solidBBox } from '../core/geometry.js';
import { shapePieces } from '../core/shapeOps.js';
import { centerOf, placements, repeatProblem, repeatSelected } from '../core/repeat.js';
import { setStatus } from './shell.js';

const SVG = 'http://www.w3.org/2000/svg';
const fmt = (v) => String(Math.round(v * 100) / 100);

// What was typed last time, for the next one.
const last = { kind: 'grid', across: 3, down: 1, spacing: 'gap', gapX: 5, gapY: 5, count: 6, angle: 360, turn: true };

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};
const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

export function openRepeat() {
  const src = selectedShapes();
  const box = src.length && solidBBox(src);
  if (!box) { setStatus('Select what to repeat first', true); return; }
  const middle = centerOf(src);
  const width = box.maxX - box.minX, depth = box.maxY - box.minY;

  const number = (label, value, title, { unit = 'mm', step = 1, min } = {}) => {
    const input = el('input', { type: 'number', step: String(step), value: fmt(value) });
    if (min !== undefined) input.min = String(min);
    return { input, row: el('label', { className: 'field', title }, el('span', { textContent: label }), input, el('span', { className: 'unit', textContent: unit })) };
  };
  const f = {
    across: number('Across', last.across, 'How many side by side, the original included', { unit: '', min: 1 }),
    down: number('Deep', last.down, 'How many rows, front to back, the original included', { unit: '', min: 1 }),
    gapX: number('Side to side', 0, 'Less than 0 runs to the left'),
    gapY: number('Front to back', 0, 'Less than 0 runs towards the front'),
    count: number('How many', last.count, 'In total, the original included', { unit: '', min: 1 }),
    radius: number('Radius', 0, 'From the middle of the circle to the middle of each copy', { min: 0 }),
    angle: number('Fill', last.angle, '360° goes all the way round; less makes a fan. Less than 0 goes clockwise.', { unit: '°', step: 15 }),
    centerX: number('Center X', 0, 'The middle of the circle: 0, 0 is the middle of the build plate'),
    centerY: number('Center Y', 0, 'The middle of the circle: 0, 0 is the middle of the build plate'),
  };
  const val = (name) => (f[name].input.value.trim() === '' ? NaN : Number(f[name].input.value));
  // The space can be typed as the gap between copies, or from one middle to the next.
  const sizes = { gapX: width, gapY: depth };
  const spacing = el('select', { className: 'palette-select' });
  spacing.add(new Option('Gap between', 'gap'));
  spacing.add(new Option('Center to center', 'center'));
  spacing.value = last.spacing;
  const showSpacing = (steps) => { for (const k of ['gapX', 'gapY']) f[k].input.value = fmt(spacing.value === 'gap' ? steps[k] - sizes[k] : steps[k]); };
  const steps = () => Object.fromEntries(['gapX', 'gapY'].map((k) => [k, spacing.value === 'gap' ? val(k) + sizes[k] : val(k)]));
  showSpacing({ gapX: last.gapX + width, gapY: last.gapY + depth });
  let current = steps();
  const turn = el('input', { type: 'checkbox', checked: last.turn });

  // The radius follows the circle's middle until one is typed.
  let ownRadius = false, away = 0;
  const autoRadius = () => {
    if (ownRadius) return;
    away = Math.hypot(middle[0] - val('centerX'), middle[1] - val('centerY'));
    f.radius.input.value = away > 0.01 ? fmt(away) : away >= 0 ? fmt(Math.max(30, Math.hypot(width, depth))) : '';
  };
  autoRadius();

  const kinds = { grid: 'Row or grid', circle: 'Circle' };
  let kind = last.kind;
  const tabs = Object.entries(kinds).map(([k, text]) => {
    const b = el('button', { type: 'button', className: 'mini-btn', textContent: text });
    b.dataset.kind = k;
    b.addEventListener('click', () => { kind = k; update(); });
    return b;
  });
  const gridFields = el('div', { className: 'repeat-fields' }, f.across.row, f.down.row,
    el('label', { className: 'field', title: 'How the space between copies is measured' }, el('span', { textContent: 'Spacing' }), spacing), f.gapX.row, f.gapY.row);
  const circleFields = el('div', { className: 'repeat-fields' }, f.count.row, f.radius.row, f.angle.row, f.centerX.row, f.centerY.row,
    el('label', { className: 'check', title: 'Off: every copy faces the same way as the original' }, turn, 'Turn copies to follow the circle'));

  const picture = svgEl('svg', { class: 'repeat-preview', 'aria-hidden': 'true' });
  const note = el('p', { className: 'hint small', role: 'status' });
  const ok = el('button', { type: 'submit', className: 'action-btn primary', textContent: 'Repeat' });
  const cancel = el('button', { type: 'button', className: 'action-btn', textContent: 'Cancel' });
  const form = el('form', {}, el('div', { className: 'repeat-kinds' }, ...tabs),
    el('div', { className: 'repeat-body' }, el('div', {}, gridFields, circleFields), picture), note,
    el('div', { className: 'dialog-actions' }, cancel, ok));
  const dlg = el('dialog', { className: 'dialog repeat-dialog' },
    el('h3', { textContent: `Repeat ${src.length === 1 ? src[0].name : `${src.length} shapes`}` }), form);

  const settings = () => {
    if (kind === 'grid') {
      // A gap that isn't used needn't make sense.
      const s = steps();
      return { kind, across: val('across'), down: val('down'), stepX: val('across') > 1 ? s.gapX : 1, stepY: val('down') > 1 ? s.gapY : 1 };
    }
    return { kind, count: val('count'), radius: !ownRadius && away > 0.01 ? away : val('radius'), angle: val('angle'), center: [val('centerX'), val('centerY')], turn: turn.checked };
  };

  // One copy, drawn once and then placed as often as needed. Y points down in SVG: draw with -y.
  const ring = (r) => `M${r.map(([x, y]) => `${fmt(x - middle[0])},${fmt(middle[1] - y)}`).join('L')}Z`;
  const outline = src.map((s) => {
    let pieces = [];
    try { pieces = shapePieces(s); } catch { /* its box will do */ }
    const b = solidBBox([s]);
    const d = pieces.length ? pieces.flatMap((p) => [p.outer, ...p.holes].map(ring)).join('')
      : b ? ring([[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]]) : '';
    return svgEl('path', { d, fill: colorHex(s.colorId) || '#ccc', 'fill-rule': 'evenodd' });
  });

  function update() {
    for (const b of tabs) { b.classList.toggle('active', b.dataset.kind === kind); b.setAttribute('aria-pressed', String(b.dataset.kind === kind)); }
    gridFields.hidden = kind !== 'grid';
    circleFields.hidden = kind !== 'circle';
    const s = settings();
    const problem = repeatProblem(s, src.length);
    ok.disabled = !!problem;
    note.classList.toggle('warn-text', !!problem);
    note.textContent = problem;
    if (problem) return;
    const places = placements(s, middle);
    const { width: W, depth: D } = appState.plate;
    const one = svgEl('g', { id: 'repeat-one' });
    one.append(...outline);
    const defs = svgEl('defs');
    defs.append(one);
    const reach = Math.hypot(width, depth) / 2;
    let [x0, x1, y0, y1] = [-W / 2, W / 2, -D / 2, D / 2], off = 0;
    const copies = places.map((p, i) => {
      const x = middle[0] + p.dx, y = middle[1] + p.dy;
      const a = (p.angle * Math.PI) / 180, c = Math.abs(Math.cos(a)), n = Math.abs(Math.sin(a));
      const hw = (width * c + depth * n) / 2, hd = (width * n + depth * c) / 2;
      if (x - hw < -W / 2 - 0.01 || x + hw > W / 2 + 0.01 || y - hd < -D / 2 - 0.01 || y + hd > D / 2 + 0.01) off++;
      x0 = Math.min(x0, x - reach); x1 = Math.max(x1, x + reach); y0 = Math.min(y0, y - reach); y1 = Math.max(y1, y + reach);
      return svgEl('use', { href: '#repeat-one', transform: `translate(${x} ${-y}) rotate(${-p.angle})`, opacity: i ? 0.65 : 1 });
    });
    const pad = Math.max(x1 - x0, y1 - y0) * 0.02;
    picture.setAttribute('viewBox', `${x0 - pad} ${-y1 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}`);
    picture.replaceChildren(defs, svgEl('rect', { x: -W / 2, y: -D / 2, width: W, height: D, class: 'repeat-plate' }), ...copies);
    note.textContent = off ? `${places.length} in total · ${off === 1 ? '1 is' : `${off} are`} partly or fully off the build plate` : `${places.length} in total`;
    note.classList.toggle('warn-text', off > 0);
  }

  f.radius.input.addEventListener('input', () => { ownRadius = true; });
  for (const k of ['centerX', 'centerY']) f[k].input.addEventListener('input', autoRadius);
  for (const k of ['gapX', 'gapY']) f[k].input.addEventListener('input', () => { current = steps(); });
  spacing.addEventListener('change', () => showSpacing(current));
  form.addEventListener('input', update);
  form.noValidate = true; // the note under the fields says what is wrong
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (ok.disabled) return;
    const s = settings(), st = steps();
    Object.assign(last, { kind, spacing: spacing.value, turn: turn.checked });
    if (kind === 'grid') {
      Object.assign(last, { across: s.across, down: s.down });
      if (Number.isFinite(st.gapX)) last.gapX = st.gapX - width;
      if (Number.isFinite(st.gapY)) last.gapY = st.gapY - depth;
    } else Object.assign(last, { count: s.count, angle: s.angle });
    dlg.close();
    setStatus(repeatSelected(s));
  });
  cancel.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  update();
  dlg.showModal();
  const start = f[kind === 'grid' ? 'across' : 'count'].input;
  start.focus();
  start.select();
}
