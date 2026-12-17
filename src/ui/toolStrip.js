// Vertical tool strip on the 2D view. One button = one tool; the tooltip names its key.
import { appState, setState, subscribe } from '../core/appState.js';
import { TOOL_INFO } from '../view2d/tools2d.js';

const ICONS = {
  select: '<path d="M5 3l12 8-5.5 1.2L14 18l-2.2 1-2.6-5.6L5 17z"/>',
  rect: '<rect x="4" y="6" width="16" height="12"/>',
  rounded: '<rect x="4" y="6" width="16" height="12" rx="4"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="6"/>',
  polygon: '<path d="M12 4l7.6 5.5-2.9 9H7.3l-2.9-9z"/>',
  star: '<path d="M12 3.5l2.5 5.6 6 .6-4.5 4 1.3 6-5.3-3.1-5.3 3.1 1.3-6-4.5-4 6-.6z"/>',
  line: '<path d="M4 19l5-9 6 5 5-10"/><circle cx="4" cy="19" r="1.4"/><circle cx="9" cy="10" r="1.4"/><circle cx="15" cy="15" r="1.4"/><circle cx="20" cy="5" r="1.4"/>',
  pencil: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
  // A fountain-pen nib, tip at bottom-left, so it does not read as the Line tool's polyline.
  pen: '<g transform="rotate(45 12 12)"><path d="M12 21 7.5 12.5Q7.5 9.5 9 7.5h6q1.5 2 1.5 5z"/><path d="M12 21v-6.5"/><circle cx="12" cy="12.5" r="1.3"/><rect x="8.5" y="3.5" width="7" height="2.5" rx=".5"/></g>',
  node: '<path d="M5 18C7 8 17 16 19 6"/><rect x="3" y="16" width="4" height="4"/><rect x="17" y="4" width="4" height="4"/><path d="M11.5 11.5l5.5 1.5"/><circle cx="17" cy="13" r="1.4"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  snap: '<path d="M4 4h16v16H4zM4 12h16M12 4v16"/>',
};

const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

export function initToolStrip(container, { onFit, afterTools }) {
  const order = ['select', 'node', 'rect', 'rounded', 'ellipse', 'polygon', 'star', 'line', 'pencil', 'pen', 'text'];
  const buttons = {};
  for (const name of order) {
    const info = TOOL_INFO[name];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tool-btn';
    b.innerHTML = svg(name);
    b.title = `${info.label} (${info.key})`;
    b.setAttribute('aria-label', info.label);
    b.addEventListener('click', () => setState({ tool: name }));
    container.appendChild(b);
    buttons[name] = b;
  }
  afterTools?.(container); // the stacked Boolean button sits right under the drawing tools

  container.appendChild(Object.assign(document.createElement('hr'), { className: 'tool-sep' }));

  const fit = document.createElement('button');
  fit.type = 'button';
  fit.className = 'tool-btn';
  fit.innerHTML = svg('fit');
  fit.title = 'Zoom to build plate (Home) · scroll wheel zooms · middle-drag or Space+drag pans';
  fit.addEventListener('click', onFit);
  container.appendChild(fit);

  const snap = document.createElement('button');
  snap.type = 'button';
  snap.className = 'tool-btn';
  snap.innerHTML = svg('snap');
  snap.addEventListener('click', () => setState({ snap: { ...appState.snap, enabled: !appState.snap.enabled } }));
  container.appendChild(snap);

  function refresh() {
    for (const [name, b] of Object.entries(buttons)) b.classList.toggle('active', appState.tool === name);
    snap.classList.toggle('active', appState.snap.enabled);
    snap.title = appState.snap.enabled
      ? `Snap to ${appState.snap.step} mm grid: always on (# key) · hold Alt while dragging to move freely`
      : `Snap to ${appState.snap.step} mm grid: only while you hold Alt (# key turns it always on) · letting go on a pink alignment guide always lines up exactly`;
  }
  subscribe((s, patch) => { if ('tool' in patch || 'snap' in patch) refresh(); });
  refresh();
}
