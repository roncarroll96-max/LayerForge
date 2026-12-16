// First-launch tour: a few steps that point at the main parts of the screen. It starts by
// itself once (remembered in this browser) and can be taken again from the File menu.
// Esc or "Skip" ends it at any step.
import { appState, setState } from '../core/appState.js';

const DONE_KEY = 'layerforge.tourDone';

const STEPS = [
  {
    title: 'Welcome to LayerForge',
    text: 'You draw flat shapes in filament colors, and LayerForge stacks them into a multi-color 3D print. This tour takes about a minute.',
  },
  {
    target: '#toolStrip',
    title: 'Draw',
    text: 'Pick a tool and drag on the build plate to draw. Sizes are in millimetres. Select moves and resizes shapes; Node edit changes their points.',
    place: 'right',
  },
  {
    target: '.palette-bar .swatches',
    title: 'Colors',
    text: 'Each color is a filament. Click one to color the selected shapes; new shapes use it too. Shift+click colors a shape\'s outline instead.',
    place: 'top',
  },
  {
    target: '.panel-right',
    title: 'Properties and Layers',
    text: 'Properties shows the size, thickness and line of what you selected. Layers stacks your design: each layer is a slab of the print, bottom first.',
    place: 'left',
  },
  {
    target: '.mode-tabs',
    title: 'See it in 3D',
    text: '3D shows the stacked print. There you can move things up and down, hollow them out with Shell, and round their edges.',
    place: 'bottom',
  },
  {
    target: '#btnExport',
    title: 'Print it',
    text: 'Export 3MF makes a file for OrcaSlicer, ElegooSlicer or Bambu Studio, with one part per filament color.',
    place: 'bottom',
  },
  {
    target: '#btnFileMenu',
    title: 'Save, and get started',
    text: 'The File menu saves and opens projects. "New from template" has a keychain, a coin and a sign to start from, and you can take this tour again there.',
    place: 'bottom',
  },
];

let active = null;

export function tourDone() {
  try { return localStorage.getItem(DONE_KEY) === '1'; } catch { return true; }
}

function markDone() {
  try { localStorage.setItem(DONE_KEY, '1'); } catch { /* private mode: it just shows again */ }
}

export function startTour({ onTemplates } = {}) {
  active?.end(false);
  if (appState.mode !== 'design2d') setState({ mode: 'design2d' });
  let index = 0;
  const shade = Object.assign(document.createElement('div'), { className: 'tour-shade' });
  const spot = Object.assign(document.createElement('div'), { className: 'tour-spot' });
  const card = document.createElement('div');
  card.className = 'tour-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'tourTitle');
  document.body.append(shade, spot, card);

  const button = (label, cls, fn) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: label });
    b.addEventListener('click', fn);
    return b;
  };

  function place() {
    const step = STEPS[index];
    const el = step.target && document.querySelector(step.target);
    const r = el?.getBoundingClientRect();
    if (!r || !r.width) {
      spot.hidden = true;
      shade.hidden = false;
      card.style.left = `${Math.max(12, (innerWidth - card.offsetWidth) / 2)}px`;
      card.style.top = `${Math.max(12, (innerHeight - card.offsetHeight) / 2)}px`;
      return;
    }
    // The spotlight's huge shadow darkens everything else.
    shade.hidden = true;
    spot.hidden = false;
    const pad = 6;
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const cw = card.offsetWidth, ch = card.offsetHeight, gap = 14;
    let x, y;
    if (step.place === 'right') { x = r.right + gap; y = r.top; }
    else if (step.place === 'left') { x = r.left - cw - gap; y = r.top; }
    else if (step.place === 'top') { x = r.left; y = r.top - ch - gap; }
    else { x = r.left; y = r.bottom + gap; }
    card.style.left = `${Math.min(Math.max(12, x), innerWidth - cw - 12)}px`;
    card.style.top = `${Math.min(Math.max(12, y), innerHeight - ch - 12)}px`;
  }

  function show() {
    const step = STEPS[index];
    const last = index === STEPS.length - 1;
    card.replaceChildren();
    const count = Object.assign(document.createElement('div'), { className: 'tour-count', textContent: `${index + 1} of ${STEPS.length}` });
    const title = Object.assign(document.createElement('h3'), { id: 'tourTitle', textContent: step.title });
    const text = Object.assign(document.createElement('p'), { textContent: step.text });
    const actions = document.createElement('div');
    actions.className = 'tour-actions';
    actions.append(button(last ? 'Close' : 'Skip tour', 'link-btn', () => end(true)));
    const right = document.createElement('div');
    if (index > 0) right.append(button('Back', 'action-btn', () => { index--; show(); }));
    if (last && onTemplates) right.append(button('Templates…', 'action-btn', () => { end(true); onTemplates(); }));
    const next = button(last ? 'Start drawing' : index === 0 ? 'Show me' : 'Next', 'action-btn primary', () => {
      if (last) end(true); else { index++; show(); }
    });
    right.append(next);
    actions.append(right);
    card.append(count, title, text, actions);
    place();
    next.focus();
  }

  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(true); }
    else if (e.key === 'ArrowRight' && index < STEPS.length - 1) { e.stopPropagation(); index++; show(); }
    else if (e.key === 'ArrowLeft' && index > 0) { e.stopPropagation(); index--; show(); }
  };
  const onResize = () => place();

  function end(done) {
    if (done) markDone();
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    shade.remove();
    spot.remove();
    card.remove();
    active = null;
  }

  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  active = { end };
  show();
}

// On first launch, once nothing else (such as the recovery question) is showing.
export function maybeStartTour(options) {
  if (tourDone() || document.querySelector('dialog[open]')) return;
  startTour(options);
}
