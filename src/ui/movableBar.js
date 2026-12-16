// Movable toolbars: a grip at the start of the bar drags it anywhere inside its view. The spot is
// remembered between visits; double-clicking the grip puts the bar back where it started.
const MARGIN = 2; // px kept between the bar and the view's edge

export function makeMovable(bar, storageKey, { vertical = false } = {}) {
  const grip = document.createElement('div');
  grip.className = `bar-grip ${vertical ? 'grip-top' : 'grip-left'}`;
  grip.title = 'Drag to move this toolbar · double-click to put it back';
  grip.setAttribute('aria-hidden', 'true');
  bar.prepend(grip);

  let pos = load(); // { x, y } in px from the view's top left, or null for the stylesheet's spot

  function load() {
    try {
      const p = JSON.parse(localStorage.getItem(storageKey) || 'null');
      return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
    } catch { return null; }
  }
  function save() {
    try { pos ? localStorage.setItem(storageKey, JSON.stringify(pos)) : localStorage.removeItem(storageKey); } catch { /* private mode */ }
  }

  // Keep the bar fully inside its view (when the view is on screen).
  function place() {
    if (!pos) { bar.style.left = bar.style.top = ''; return; }
    const host = bar.offsetParent;
    if (!host || !host.clientWidth) return; // hidden view: place it when it shows
    const x = Math.max(MARGIN, Math.min(pos.x, host.clientWidth - bar.offsetWidth - MARGIN));
    const y = Math.max(MARGIN, Math.min(pos.y, host.clientHeight - bar.offsetHeight - MARGIN));
    bar.style.left = `${x}px`;
    bar.style.top = `${y}px`;
  }

  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY, left: bar.offsetLeft, top: bar.offsetTop };
    grip.setPointerCapture(e.pointerId);
    bar.classList.add('moving');
    const move = (ev) => {
      pos = { x: start.left + ev.clientX - start.x, y: start.top + ev.clientY - start.y };
      place();
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      bar.classList.remove('moving');
      if (pos) pos = { x: bar.offsetLeft, y: bar.offsetTop }; // where it ended up after clamping
      save();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
  grip.addEventListener('dblclick', () => { pos = null; save(); place(); });

  // Re-fit when the view is resized or shown again (switching modes).
  // (Watching the bar too catches a hidden bar being shown.)
  const watch = new ResizeObserver(place);
  if (bar.parentElement) watch.observe(bar.parentElement);
  watch.observe(bar);
  window.addEventListener('resize', place);
  place();
}
