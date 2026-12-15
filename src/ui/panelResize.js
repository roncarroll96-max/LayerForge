// Drag edges on the side panels (now only the right-hand Properties | Layers panel's left edge). Drag to make a panel wider or narrower, double-click for the standard width, or
// focus the edge and use the arrow keys. Widths are remembered in this browser (a view setting,
// not part of the project). The design view in the middle always keeps at least MIN_WORK px.
const MIN = 180;
const MIN_WORK = 320;

export function initPanelResize(app, { panel, side, key, label, standard = 280 }) {
  const DEFAULT = standard;
  const cssVar = side === 'left' ? '--left-w' : '--right-w';
  const other = document.querySelector(side === 'left' ? '.panel-right' : '.panel-left');
  const max = () => {
    const room = window.innerWidth - (other?.getBoundingClientRect().width || 0) - MIN_WORK;
    return Math.max(MIN, Math.min(720, window.innerWidth * 0.5, room));
  };
  const clamp = (w) => Math.round(Math.min(max(), Math.max(MIN, w)));
  const apply = (w) => app.style.setProperty(cssVar, `${clamp(w)}px`);
  const width = () => panel.getBoundingClientRect().width;
  const save = () => localStorage.setItem(key, String(width()));

  const saved = Number(localStorage.getItem(key));
  apply(saved > 0 ? saved : DEFAULT);

  const edge = document.createElement('div');
  edge.className = `panel-resizer ${side}`;
  edge.setAttribute('role', 'separator');
  edge.setAttribute('aria-orientation', 'vertical');
  edge.setAttribute('aria-label', `Resize the ${label} panel`);
  edge.tabIndex = 0;
  edge.title = `Drag to resize the ${label} panel · double-click for the standard width · arrow keys work too`;
  panel.appendChild(edge);

  // Dragging toward the middle of the window makes the panel wider.
  const grow = side === 'left' ? 1 : -1;

  edge.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    edge.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = width();
    document.body.classList.add('resizing-panel');
    const move = (ev) => apply(startW + grow * (ev.clientX - startX));
    const up = () => {
      edge.removeEventListener('pointermove', move);
      edge.removeEventListener('pointerup', up);
      edge.removeEventListener('pointercancel', up);
      document.body.classList.remove('resizing-panel');
      save();
    };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('pointerup', up);
    edge.addEventListener('pointercancel', up);
  });

  edge.addEventListener('dblclick', () => { apply(DEFAULT); save(); });

  edge.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 50 : 10;
    if (e.key === 'ArrowLeft') apply(width() - grow * step);
    else if (e.key === 'ArrowRight') apply(width() + grow * step);
    else return;
    e.preventDefault();
    e.stopPropagation();
    save();
  });

  // Keep the panels from crowding out the design view if the window gets smaller.
  window.addEventListener('resize', () => apply(width()));
}
