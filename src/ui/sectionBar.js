// The section view's switch and its bar: which way to cut, and where.
import { appState, setState, subscribe } from '../core/appState.js';
import { openSplit } from './splitDialog.js';
import { setStatus } from './shell.js';

const AXES = { y: 1, x: 0, z: 2 };

export function initSectionBar(viewport, bar) {
  const toggle = document.getElementById('sectionToggle');
  const axis = bar.querySelector('select'), slider = bar.querySelector('input[type="range"]');
  const number = bar.querySelector('input[type="number"]'), flip = bar.querySelector('#sectionFlip');
  const set = (patch) => setState({ section: { ...appState.section, ...patch } });
  let range = null; // [from, to] of the model along the axis, or null when there is none

  // Starts in the middle, with the side facing you taken off.
  const start = (name) => {
    const r = viewport.extent(AXES[name]);
    set({ on: true, axis: name, at: r ? Math.round((r[0] + r[1]) * 5) / 10 : 0, side: viewport.internals.camera.position.getComponent(AXES[name]) > (r ? (r[0] + r[1]) / 2 : 0) ? -1 : 1 });
  };
  toggle.addEventListener('change', () => (toggle.checked ? start(appState.section.axis) : set({ on: false })));
  axis.addEventListener('change', () => { start(axis.value); axis.blur(); }); // so the tools' keys work again
  slider.addEventListener('input', () => set({ at: Number(slider.value) }));
  number.addEventListener('change', () => { if (number.value !== '') set({ at: Number(number.value) }); refresh(); });
  number.addEventListener('keydown', (e) => e.stopPropagation());
  flip.addEventListener('click', () => set({ side: -appState.section.side }));

  // Split cuts where the section view does: the first press shows the cut, to be put in place.
  const split = () => {
    if (!appState.section.on) {
      start(appState.section.axis);
      setStatus('Drag the slider to where it should be cut, then press Split here…');
      return;
    }
    if (!range) { setStatus('There is nothing to split yet', true); return; }
    if (appState.exploded?.on && appState.section.axis === 'z') { setStatus('Turn Exploded off first: it moves the layers away from their real heights', true); return; }
    openSplit({ axis: appState.section.axis, at: Number(number.value) });
  };
  document.getElementById('splitBtn').addEventListener('click', split);
  bar.querySelector('#splitHere').addEventListener('click', split);

  function refresh() {
    const { on, axis: name, at, side } = appState.section;
    toggle.checked = on;
    bar.hidden = !on;
    if (!on) { viewport.section.set(null); return; }
    range = viewport.extent(AXES[name]);
    slider.disabled = number.disabled = flip.disabled = !range;
    const [lo, hi] = range || [0, 1];
    // The model may have become smaller: stay on it.
    const pos = Math.min(hi, Math.max(lo, at));
    slider.min = Math.floor(lo * 10) / 10;
    slider.max = Math.ceil(hi * 10) / 10;
    slider.value = pos;
    axis.value = name;
    if (document.activeElement !== number || !on) number.value = String(Math.round(pos * 100) / 100);
    viewport.section.set(range ? { axis: AXES[name], pos, side } : null);
  }
  number.addEventListener('blur', refresh);
  subscribe((s, patch) => {
    // The model is in place by the time a build is reported ready, and layers by the next frame.
    if ('section' in patch || patch.preview?.status === 'ready') refresh();
    else if (s.section.on && 'exploded' in patch) requestAnimationFrame(refresh);
  });
  refresh();
}
