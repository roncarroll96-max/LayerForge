// The Bolt, jar… window: asks for sizes, then core/threadParts.js adds the parts.
import { MAKE, addThreaded, makeProblem } from '../core/threadParts.js';
import { GRIP_KINDS } from '../core/grips.js';
import { METRIC, usualRoom } from '../core/threads.js';
import { setStatus } from './shell.js';

const last = { kind: 'pair', size: 'M8', length: 25, inside: 40, height: 50, wall: 2, room: 0.2, across: 30, grip: 'ridges' };
const HINTS = {
  bolt: 'Printed standing on its head. For real loads use a metal one.',
  nut: 'Fits the bolts made here, and bought ones.',
  pair: 'Next to each other, ready to print.',
  rod: 'Threaded all along.',
  jar: 'A round jar and its lid, next to each other. Not guaranteed to be watertight.',
  knob: 'To screw onto a bolt. The threaded hole doesn\'t go all the way through.',
};
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

export function openThreaded() {
  const select = (options, value) => {
    const s = el('select', { className: 'palette-select' });
    for (const [k, text] of options) s.add(new Option(text, k));
    s.value = value;
    return s;
  };
  const number = (value, step, min = '0') => el('input', { type: 'number', value: String(value), step, min });
  const kind = select(Object.entries(MAKE).map(([k, v]) => [k, v.label]), last.kind);
  const inputs = {
    size: select(Object.entries(METRIC).map(([k, [pitch]]) => [k, `${k} (pitch ${pitch} mm)`]), last.size),
    length: number(last.length, '1'), inside: number(last.inside, '1'), height: number(last.height, '1'), wall: number(last.wall, '0.2'), room: number(last.room, '0.05'),
    across: number(last.across, '1'), grip: select([['none', 'None (smooth)'], ...Object.entries(GRIP_KINDS)], last.grip),
  };
  const field = (label, title, input, unit = '') => el('label', { className: 'field', title }, el('span', { textContent: label }), input, el('span', { className: 'unit', textContent: unit }));
  const rows = {
    size: field('Size', 'The outside of the thread, in mm', inputs.size),
    length: field('Length', 'How long the thread is, without the head', inputs.length, 'mm'),
    inside: field('Inside Ø', 'How wide the jar is inside', inputs.inside, 'mm'),
    height: field('Height', 'How high the jar is, without its lid', inputs.height, 'mm'),
    wall: field('Wall', 'How thick the walls and floor are', inputs.wall, 'mm'),
    room: field('Extra room', 'The gap between the threads, on every side. More if they turn too stiffly, less if they wobble', inputs.room, 'mm'),
    across: field('Knob Ø', 'How wide the knob is', inputs.across, 'mm'),
    grip: field('Grip', 'Around the lid or knob, so it is easy to turn', inputs.grip),
  };
  const hint = el('p', { className: 'hint small' }), note = el('p', { className: 'hint small warn-text', role: 'status' });
  const ok = el('button', { type: 'submit', className: 'action-btn primary', textContent: 'Add' });
  const cancel = el('button', { type: 'button', className: 'action-btn', textContent: 'Cancel' });
  const form = el('form', { noValidate: true }, el('div', { className: 'repeat-fields' }, field('Make', 'What to add', kind), ...Object.values(rows)), hint, note, el('div', { className: 'dialog-actions' }, cancel, ok));
  const dlg = el('dialog', { className: 'dialog split-dialog' }, el('h3', { textContent: 'Add threaded parts' }), form);

  const settings = () => ({ size: inputs.size.value, grip: inputs.grip.value, ...Object.fromEntries(['length', 'inside', 'height', 'wall', 'room', 'across'].map((k) => [k, inputs[k].value.trim() === '' ? NaN : Number(inputs[k].value)])) });
  const update = () => {
    for (const [k, row] of Object.entries(rows)) row.style.display = MAKE[kind.value].fields.includes(k) ? '' : 'none';
    hint.textContent = HINTS[kind.value];
    note.textContent = makeProblem(kind.value, settings());
    ok.disabled = !!note.textContent;
  };
  // Small threads need less room, or nothing is left to hold.
  const suit = () => { inputs.room.value = String(kind.value === 'jar' ? 0.2 : usualRoom(METRIC[inputs.size.value][0])); };
  kind.addEventListener('change', suit);
  inputs.size.addEventListener('change', suit);
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (ok.disabled) return;
    const made = settings();
    const text = addThreaded(kind.value, made);
    for (const k of MAKE[kind.value].fields) last[k] = made[k];
    last.kind = kind.value;
    dlg.close();
    setStatus(text);
  });
  cancel.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  update();
  dlg.showModal();
  kind.focus();
}
