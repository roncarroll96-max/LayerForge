// The stacked Boolean button on the tool strip, its menu, and the Boolean Assistant.
// A plain click runs the button's active operation (the Assistant at first). The arrow in the
// lower right corner, a click-and-hold or a right-click opens the menu; choosing an operation
// runs it and makes it the button's active operation.
import { appState, setState, subscribe } from '../core/appState.js';
import { colorHex } from '../core/colors.js';
import { shapePieces } from '../core/shapeOps.js';
import {
  BOOLEAN_OPS, booleanUnits, booleanCheck, booleanReason, booleanResult, booleanBase, applyBoolean, setBooleanKeep,
} from '../core/booleanCommands.js';

const KEEP_LABEL = 'Keep originals';
const KEEP_TITLE = 'Subtract and Intersection add the result as a new shape and leave both original shapes as they are';

// The "Keep originals" checkbox, shown in the menu, the Assistant and the Shape panel. Every copy
// follows the setting while it is on screen.
export function keepToggle(className) {
  const label = document.createElement('label');
  label.className = className;
  label.title = KEEP_TITLE;
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = appState.booleanKeep;
  box.addEventListener('change', () => setBooleanKeep(box.checked));
  const stop = subscribe((s, patch) => {
    if (!box.isConnected && label.dataset.shown) { stop?.(); return; }
    if (box.isConnected) label.dataset.shown = '1';
    if ('booleanKeep' in patch) box.checked = s.booleanKeep;
  });
  label.append(box, document.createTextNode(` ${KEEP_LABEL} (Subtract, Intersection)`));
  return label;
}
import { setStatus } from './shell.js';

const HOLD_MS = 450;

// 24×24 icons: two overlapping squares, solid lines for what you get, dotted for what goes.
export const BOOLEAN_ICONS = {
  assistant: '<path class="ba-accent" d="M14.5 9.5h6v11h-11v-6h5z"/><rect x="3.5" y="3.5" width="11" height="11"/><rect x="9.5" y="9.5" width="11" height="11"/>',
  union: '<path d="M3.5 3.5h11v6h6v11h-11v-6h-6z"/><path class="dot" d="M9.5 14.5v-5h5v5z"/>',
  subtract: '<path d="M3.5 3.5h11v6h-5v5h-6z"/><path class="dot" d="M14.5 9.5h6v11h-11v-6"/>',
  intersect: '<rect class="dot" x="3.5" y="3.5" width="11" height="11"/><rect class="dot" x="9.5" y="9.5" width="11" height="11"/><rect class="ba-fill" x="9.5" y="9.5" width="5" height="5"/>',
  weld: '<path d="M3 3h8v5h5v5h5v8h-8v-5h-5v-5h-5z"/><path class="dot" d="M8 11V8h3v3zM13 16v-3h3v3z"/>',
};
const ARROW = '<path class="ba-arrow" d="M23 18v5h-5z"/>';
const iconSvg = (op, extra = '') => `<svg viewBox="0 0 24 24" aria-hidden="true">${BOOLEAN_ICONS[op]}${extra}</svg>`;

const MENU_ORDER = ['assistant', 'union', 'subtract', 'intersect', 'weld'];

// Run an operation on the selection (the Assistant opens instead of running).
export function runBoolean(op) {
  if (op === 'assistant') { openBooleanAssistant(); return; }
  const reason = booleanReason(op);
  if (reason) { setStatus(reason, true); return; }
  setStatus(applyBoolean(op));
}

let assistant = null; // the open Assistant's controller

export function openBooleanAssistant() {
  if (appState.mode !== 'design2d') return;
  const reason = booleanReason('assistant');
  if (reason) { setStatus(reason, true); return; }
  if (!assistant) assistant = createAssistant();
  else assistant.refresh();
}

export function initBooleanTools(strip, viewEl) {
  host = viewEl;
  strip.appendChild(Object.assign(document.createElement('hr'), { className: 'tool-sep' }));
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tool-btn boolean-btn';
  btn.setAttribute('aria-haspopup', 'menu');
  strip.appendChild(btn);

  let holdTimer = null;
  let menuOpenedByPress = false;
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    menuOpenedByPress = false;
    const r = btn.getBoundingClientRect();
    if (e.clientX > r.right - 13 && e.clientY > r.bottom - 13) { // the corner arrow
      menuOpenedByPress = true;
      toggleMenu(btn);
      return;
    }
    holdTimer = setTimeout(() => { holdTimer = null; menuOpenedByPress = true; openMenu(btn); }, HOLD_MS);
  });
  const cancelHold = () => { clearTimeout(holdTimer); holdTimer = null; };
  btn.addEventListener('pointerleave', cancelHold);
  btn.addEventListener('click', () => {
    const wasHeld = menuOpenedByPress;
    cancelHold();
    menuOpenedByPress = false;
    if (wasHeld) return;
    closeMenu();
    runBoolean(appState.booleanOp);
  });
  btn.addEventListener('contextmenu', (e) => { e.preventDefault(); cancelHold(); openMenu(btn); });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); openMenu(btn, true); }
  });

  function refresh() {
    const op = appState.booleanOp;
    const info = BOOLEAN_OPS[op];
    const reason = booleanReason(op);
    btn.innerHTML = iconSvg(op, ARROW);
    btn.classList.toggle('unavailable', !!reason);
    btn.setAttribute('aria-label', info.label);
    btn.title = `${info.label} (${info.keys}): ${info.title}`
      + '\nClick the corner arrow, or click and hold, for the other Boolean tools'
      + (reason ? `\nNot available: ${reason}` : '');
  }
  subscribe((s, patch) => {
    if ('selection' in patch || 'docVersion' in patch || 'booleanOp' in patch) refresh();
    if ('mode' in patch && s.mode !== 'design2d') { closeMenu(); assistant?.close(); }
  });
  refresh();
}

// ---------- the menu ----------
let host = null;
let menu = null;

function toggleMenu(btn) { menu ? closeMenu() : openMenu(btn); }

function closeMenu() {
  if (!menu) return;
  menu.remove();
  menu = null;
  window.removeEventListener('pointerdown', onOutside, true);
  window.removeEventListener('keydown', onMenuKey, true);
}

function onOutside(e) {
  if (menu && !menu.contains(e.target) && !e.target.closest?.('.boolean-btn')) closeMenu();
}

function onMenuKey(e) {
  if (!menu) return;
  const items = [...menu.querySelectorAll('button')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeMenu(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault(); e.stopPropagation();
    items[e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length]?.focus();
  }
}

function openMenu(btn, focusFirst = false) {
  closeMenu();
  const units = booleanUnits();
  menu = document.createElement('div');
  menu.className = 'boolean-menu';
  menu.setAttribute('role', 'menu');
  for (const op of MENU_ORDER) {
    const info = BOOLEAN_OPS[op];
    const reason = booleanReason(op, units);
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.className = 'boolean-item';
    item.classList.toggle('active', op === appState.booleanOp);
    item.classList.toggle('unavailable', !!reason);
    item.setAttribute('aria-disabled', String(!!reason));
    item.innerHTML = `${iconSvg(op)}<span>${info.label}</span><kbd>${info.keys}</kbd>`;
    item.title = reason ? `${info.title}\nNot available: ${reason}` : info.title;
    item.addEventListener('click', () => {
      closeMenu();
      setState({ booleanOp: op });
      runBoolean(op);
    });
    menu.appendChild(item);
  }
  menu.appendChild(keepToggle('boolean-keep'));
  const hint = document.createElement('p');
  hint.className = 'boolean-menu-hint';
  hint.textContent = 'The one you pick becomes the button\'s default.';
  menu.appendChild(hint);
  host.appendChild(menu);
  const hr = host.getBoundingClientRect();
  const br = btn.getBoundingClientRect();
  menu.style.left = `${br.right - hr.left + 6}px`;
  menu.style.top = `${Math.max(4, Math.min(br.top - hr.top, hr.height - menu.offsetHeight - 4))}px`;
  window.addEventListener('pointerdown', onOutside, true);
  window.addEventListener('keydown', onMenuKey, true);
  if (focusFirst) menu.querySelector('button')?.focus();
}

// ---------- the Boolean Assistant ----------
// A floating panel beside the tool strip: every result as a small picture. Hovering one shows it
// on the design; clicking chooses it; OK applies the choice as one undo step.
function createAssistant() {
  const panel = document.createElement('div');
  panel.className = 'boolean-assistant';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Boolean Assistant');
  host.appendChild(panel);

  let units = [];
  let options = []; // [{ op, label, sub, pieces, reason }]
  let chosen = null;
  let hovered = null;

  function computeOptions() {
    units = booleanUnits();
    const check = booleanCheck(units);
    const [a, b] = units;
    const two = !check.pair;
    const list = [
      { op: 'union', label: 'Union', sub: 'Merge into one' },
      { op: 'subtract', label: 'Subtract', sub: two ? `${a.name} minus ${b.name}` : 'Second cut out of first' },
      { op: 'subtractReverse', label: 'Subtract', sub: two ? `${b.name} minus ${a.name}` : 'First cut out of second' },
      { op: 'intersect', label: 'Intersection', sub: 'Only the overlap' },
      { op: 'weld', label: 'Weld', sub: units.flatMap((u) => u.shapes).length > 2 ? 'Every shape merged' : 'Merge, ignore groups' },
    ];
    options = list.map((o) => {
      const reason = o.op === 'weld' ? check.weld : check.pair;
      const pieces = reason ? [] : booleanResult(o.op, units);
      return { ...o, reason: reason || (pieces.length ? '' : o.op === 'intersect' ? 'They don\'t overlap' : 'Nothing would be left'), pieces };
    });
    if (chosen && options.find((o) => o.op === chosen)?.reason) chosen = null;
  }

  function preview(op) {
    const o = options.find((x) => x.op === op && !x.reason);
    setState({
      booleanPreview: o ? {
        pieces: o.pieces,
        colorId: booleanBase(op, units).colorId,
        ids: units.flatMap((u) => u.shapes.map((s) => s.id)),
      } : null,
    });
  }

  function render() {
    const check = booleanCheck(units);
    const [a, b] = units;
    const intro = !check.pair
      ? `First: <b>${esc(a.name)}</b> · Second: <b>${esc(b.name)}</b>`
      : !check.weld ? `${esc(check.pair)}.` : esc(check.weld);
    const box = thumbBox(units);
    panel.innerHTML = `
      <div class="ba-head" title="Drag to move"><h3>Boolean Assistant</h3><button type="button" class="ba-close" title="Close (Esc)" aria-label="Close">×</button></div>
      <p class="ba-intro">${intro}</p>
      <div class="ba-grid">${options.map((o) => `
        <button type="button" class="ba-card${o.op === chosen ? ' chosen' : ''}${o.reason ? ' unavailable' : ''}" data-op="${o.op}"
          aria-pressed="${o.op === chosen}" ${o.reason ? `aria-disabled="true" title="${esc(o.reason)}"` : `title="Hover to preview on the design, click to choose, double-click to apply"`}>
          ${thumbSvg(o, box, units)}
          <span class="ba-label">${o.label}</span><span class="ba-sub">${esc(o.reason || o.sub)}</span>
        </button>`).join('')}
      </div>
      <p class="ba-hint">Hover a result to preview it on the design. Click to choose, then OK.</p>
      <div class="ba-actions">
        <button type="button" class="mini-btn" data-act="reset" title="Show the shapes as they are again">Reset</button>
        <span class="ba-spacer"></span>
        <span data-keep></span>
        <button type="button" class="mini-btn" data-act="cancel">Cancel</button>
        <button type="button" class="mini-btn primary" data-act="ok" ${chosen ? '' : 'disabled'}>OK</button>
      </div>`;
    panel.querySelector('[data-keep]').replaceWith(keepToggle('boolean-keep ba-keep'));
    panel.querySelector('.ba-close').addEventListener('click', close);
    makeDraggable(panel.querySelector('.ba-head'));
    panel.querySelector('[data-act="cancel"]').addEventListener('click', close);
    panel.querySelector('[data-act="reset"]').addEventListener('click', () => { chosen = null; hovered = null; preview(null); render(); });
    panel.querySelector('[data-act="ok"]').addEventListener('click', apply);
    for (const card of panel.querySelectorAll('.ba-card')) {
      const op = card.dataset.op;
      const unavailable = card.classList.contains('unavailable');
      card.addEventListener('pointerenter', () => { if (!unavailable) { hovered = op; preview(op); } });
      card.addEventListener('pointerleave', () => { if (hovered === op) { hovered = null; preview(chosen); } });
      card.addEventListener('focus', () => { if (!unavailable) preview(op); });
      card.addEventListener('blur', () => preview(hovered || chosen));
      card.addEventListener('click', () => {
        if (unavailable) { setStatus(card.title, true); return; }
        chosen = op;
        preview(op);
        for (const c of panel.querySelectorAll('.ba-card')) {
          c.classList.toggle('chosen', c.dataset.op === op);
          c.setAttribute('aria-pressed', String(c.dataset.op === op));
        }
        panel.querySelector('[data-act="ok"]').disabled = false;
      });
      card.addEventListener('dblclick', () => { if (!unavailable) { chosen = op; apply(); } });
    }
  }

  // Drag the panel by its title bar (it stays inside the design view).
  function makeDraggable(handle) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const hr = host.getBoundingClientRect();
      const pr = panel.getBoundingClientRect();
      const dx = e.clientX - pr.left, dy = e.clientY - pr.top;
      handle.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const x = Math.max(0, Math.min(ev.clientX - dx - hr.left, hr.width - pr.width));
        const y = Math.max(0, Math.min(ev.clientY - dy - hr.top, hr.height - 40));
        Object.assign(panel.style, { left: `${x}px`, top: `${y}px`, right: 'auto' });
      };
      const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
    });
  }

  function apply() {
    if (!chosen) return;
    const op = chosen;
    const u = units;
    close();
    setStatus(applyBoolean(op, u));
  }

  function refresh() {
    if (booleanReason('assistant')) { close(); return; }
    computeOptions();
    render();
    preview(hovered || chosen);
  }

  function onKey(e) {
    if (e.target.closest?.('input, textarea, select')) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
    else if (e.key === 'Enter' && !e.target.closest?.('.ba-actions, .ba-close')) {
      // Enter applies the chosen result; on a focused result it chooses and applies that one.
      const card = e.target.closest?.('.ba-card:not(.unavailable)');
      if (card && panel.contains(card)) chosen = card.dataset.op;
      if (!chosen) return;
      e.preventDefault(); e.stopImmediatePropagation(); apply();
    }
  }

  const unsubscribe = subscribe((s, patch) => {
    if ('selection' in patch || 'docVersion' in patch || 'colorsVersion' in patch) refresh();
  });
  window.addEventListener('keydown', onKey, true);

  function close() {
    unsubscribe();
    window.removeEventListener('keydown', onKey, true);
    panel.remove();
    assistant = null;
    setState({ booleanPreview: null });
  }

  computeOptions();
  render();
  panel.querySelector('.ba-card:not(.unavailable)')?.focus({ preventScroll: true });
  return { refresh, close };
}

// ---------- thumbnails ----------
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function thumbBox(units) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const originals = units.flatMap((u) => u.shapes).flatMap(shapePieces);
  for (const pc of originals) for (const [x, y] of pc.outer) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  if (!Number.isFinite(minX)) return null;
  const pad = Math.max(maxX - minX, maxY - minY) * 0.08 + 0.5;
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad, originals };
}

// SVG y points down; the plate's Y points up, so y is flipped.
const ringsPath = (pieces) => pieces.flatMap((pc) => [pc.outer, ...pc.holes])
  .map((r) => `M${r.map(([x, y]) => `${x.toFixed(2)} ${(-y).toFixed(2)}`).join('L')}Z`).join('');

function thumbSvg(option, box, units) {
  if (!box) return '<svg class="ba-thumb"></svg>';
  const w = box.maxX - box.minX, h = box.maxY - box.minY;
  const color = option.pieces.length ? colorHex(booleanBase(option.op, units).colorId) : '#000';
  return `<svg class="ba-thumb" viewBox="${box.minX} ${-box.maxY} ${w} ${h}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <path d="${ringsPath(box.originals)}" class="ba-ghost" vector-effect="non-scaling-stroke"/>
    ${option.pieces.length ? `<path d="${ringsPath(option.pieces)}" fill="${color}" fill-rule="evenodd" class="ba-result" vector-effect="non-scaling-stroke"/>` : ''}
  </svg>`;
}

