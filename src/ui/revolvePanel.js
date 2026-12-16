// Revolve / Sweep tab: side panel for the shapes selected on the 2D canvas.
//   Revolve: the shape is a side view, spun around its left edge, middle or right edge.
//   Sweep: a round, half-round, square or V-shaped bar runs along the shape's outline.
// Both are settings on the shape (geometry.js: shape.revolve, shape.sweep), so the shape can still
// be reshaped on the canvas; "Flat again" takes them off.
import { appState, subscribe } from '../core/appState.js';
import { selectedShapes, updateShapes } from '../core/document.js';
import { canRevolve, revolveOf, canSweep, sweepOf, REVOLVE_AXES, SWEEP_PROFILES } from '../core/geometry.js';
import { setStatus } from './shell.js';

const fmt = (v) => String(Math.round(v * 100) / 100);
const AXIS_LABELS = { left: 'Left edge', center: 'Middle', right: 'Right edge' };
const PROFILE_LABELS = { round: 'Round (a tube or ring)', half: 'Half-round (rounded top)', square: 'Square (a wall)', v: 'V (pointed top)' };

export function initRevolvePanel(host) {
  const revolveDraft = { axis: 'left', angle: 360 };
  const sweepDraft = { profile: 'round', width: 4 };
  const who = (shapes) => (shapes.length === 1 ? shapes[0].name : `${shapes.length} shapes`);

  const el = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const head = (text) => host.appendChild(el('div', { className: 'sel3d-section', textContent: text }));
  const note = (text, warn = false) => host.appendChild(el('p', { className: `hint small${warn ? ' warn-text' : ''}`, textContent: text }));
  function select(name, title, labels, value, onSet) {
    const label = el('label', { className: 'field', title });
    const sel = el('select', { className: 'palette-select' });
    for (const [v, t] of Object.entries(labels)) sel.add(new Option(t, v));
    sel.value = value;
    sel.addEventListener('change', () => onSet(sel.value));
    sel.addEventListener('keydown', (e) => e.stopPropagation());
    label.append(el('span', { textContent: name }), sel);
    return label;
  }
  function number(name, title, value, unit, onSet, { step = '1', min = '0', max } = {}) {
    const label = el('label', { className: 'field', title });
    const input = el('input', { type: 'number', step, min });
    if (max) input.max = max;
    input.value = value === '' ? '' : fmt(value);
    if (value === '') input.placeholder = 'mixed';
    input.addEventListener('change', () => { if (input.value !== '') onSet(Number(input.value)); });
    input.addEventListener('keydown', (e) => e.stopPropagation());
    label.append(el('span', { textContent: name }), input, el('span', { className: 'unit', textContent: unit }));
    return { label, input };
  }
  function button(text, title, primary, onClick) {
    const b = el('button', { type: 'button', className: primary ? 'action-btn primary' : 'action-btn', textContent: text, title });
    b.addEventListener('click', onClick);
    host.appendChild(b);
    return b;
  }

  function render() {
    host.replaceChildren();
    const shapes = selectedShapes();
    if (!shapes.length) {
      head('Revolve');
      note('Spins a shape around an axis, like a potter\'s wheel: draw the side view of a vase, a knob or a bowl, select it, and press Revolve. Its width becomes the radius and its height the height.');
      head('Sweep');
      note('Runs a bar along a shape\'s outline (open lines too): draw the path, select it, and press Sweep for a tube, a ring or a raised rim.');
      note('Select a shape on the canvas to start. Check the result in the 3D tab.');
      return;
    }
    renderRevolve(shapes);
    renderSweep(shapes);
  }

  function renderRevolve(shapes) {
    head('Revolve');
    if (!shapes.every(canRevolve)) {
      note(shapes.some((s) => s.type === 'mesh') ? 'Imported models can\'t be revolved.' : 'Open lines can\'t be revolved: close them first.');
      return;
    }
    const ids = shapes.map((s) => s.id);
    const done = shapes.filter(revolveOf);
    const all = done.length === shapes.length;
    const cur = all ? done[0].revolve : revolveDraft;
    const set = (patch) => {
      Object.assign(revolveDraft, patch);
      if (all) updateShapes(ids, (s) => { s.revolve = { ...s.revolve, ...patch }; });
      else render();
    };
    host.appendChild(select('Axis', 'The edge of the shape it spins around (as drawn on the canvas)', AXIS_LABELS, cur.axis, (v) => set({ axis: v })));
    const angles = all ? done.map((s) => s.revolve.angle ?? 360) : [revolveDraft.angle];
    const angle = number('Turn', 'How far it spins: 360° all the way round, less for part of a turn', angles.every((a) => a === angles[0]) ? angles[0] : '', '°',
      (v) => { if (v >= 1 && v <= 360) set({ angle: v }); else setStatus('The turn must be 1 to 360°', true); }, { step: '15', min: '1', max: '360' });
    host.appendChild(angle.label);
    button(all ? 'Flat again' : done.length ? 'Revolve all' : 'Revolve', all ? 'Take the revolve off: it prints as a flat shape again' : 'Spin it around the axis', !all, () => {
      if (all) {
        updateShapes(ids, (s) => { delete s.revolve; });
        setStatus(`${who(shapes)}: flat again`);
        return;
      }
      const a = Number(angle.input.value) || revolveDraft.angle;
      const rv = { axis: revolveDraft.axis, angle: Math.min(360, Math.max(1, a)) };
      updateShapes(ids, (s) => {
        s.revolve = { ...rv };
        delete s.sweep; delete s.form; delete s.edge;
        // As tall as it's drawn, so the profile keeps its proportions.
        if (!s.ownThickness) s.ownThickness = Math.round(s.height * 100) / 100;
      });
      setStatus(`Revolved ${who(shapes)} around its ${AXIS_LABELS[rv.axis].toLowerCase()} · see it in the 3D tab (Ctrl+Z to undo)`);
    });
    if (all) note(`Its height is its thickness (${fmt(shapes[0].thickness)} mm${shapes.length > 1 ? ' for the first' : ''}): change it in the Properties of the 2D tab or in 3D. Reshape the profile with the node tool.`);
  }

  function renderSweep(shapes) {
    head('Sweep');
    if (!shapes.every(canSweep)) {
      note(shapes.some((s) => s.type === 'mesh') ? 'Imported models can\'t be swept along.' : 'Text can\'t be swept along: convert it to a shape first.');
      return;
    }
    const ids = shapes.map((s) => s.id);
    const done = shapes.filter(sweepOf);
    const all = done.length === shapes.length;
    const cur = all ? done[0].sweep : sweepDraft;
    const set = (patch) => {
      Object.assign(sweepDraft, patch);
      if (all) updateShapes(ids, (s) => { s.sweep = { ...s.sweep, ...patch }; });
      else render();
    };
    host.appendChild(select('Profile', 'The shape of the bar, seen end-on', PROFILE_LABELS, cur.profile, (v) => set({ profile: v })));
    const widths = all ? done.map((s) => s.sweep.width) : [sweepDraft.width];
    const width = number('Width', 'How wide the bar is', widths.every((w) => w === widths[0]) ? widths[0] : '', 'mm',
      (v) => { if (v > 0) set({ width: v }); else setStatus('The width must be more than 0 mm', true); }, { step: '0.5', min: '0.1' });
    host.appendChild(width.label);
    button(all ? 'Flat again' : done.length ? 'Sweep all' : 'Sweep', all ? 'Take the sweep off: it prints as a flat shape again' : 'Run the bar along its outline', !all, () => {
      if (all) {
        updateShapes(ids, (s) => { delete s.sweep; });
        setStatus(`${who(shapes)}: flat again`);
        return;
      }
      const w = Number(width.input.value) > 0 ? Number(width.input.value) : sweepDraft.width;
      const sw = { profile: sweepDraft.profile, width: w };
      updateShapes(ids, (s) => {
        s.sweep = { ...sw };
        delete s.revolve; delete s.form; delete s.edge;
        // A round bar as tall as it is wide; half-round half as tall.
        if (sw.profile === 'round') s.ownThickness = w;
        else if (sw.profile === 'half') s.ownThickness = w / 2;
      });
      setStatus(`Swept a ${PROFILE_LABELS[sw.profile].split(' (')[0].toLowerCase()} bar ${fmt(w)} mm wide along ${who(shapes)} · see it in the 3D tab (Ctrl+Z to undo)`);
    });
    if (all) note('Its height is its thickness. Reshape the path with the node tool.');
  }

  let key = '';
  subscribe((state) => {
    if (state.mode !== 'revolve') { key = ''; return; }
    const sel = selectedShapes();
    const k = `${state.selection.join(',')}|${sel.map((s) => JSON.stringify([s.revolve, s.sweep, s.thickness, s.type, s.params.closed])).join('|')}`;
    if (k !== key) { key = k; render(); }
  });
}
