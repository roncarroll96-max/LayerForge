// The Ready-made… window: asks for sizes, then core/threadParts.js adds the parts.
import { MAKE, addThreaded, fieldsFor, makeProblem } from '../core/threadParts.js';
import { GRIP_KINDS } from '../core/grips.js';
import { HOUSE, LIDS, WOOD_SCREWS } from '../core/houseParts.js';
import { METRIC, usualRoom } from '../core/threads.js';
import { setStatus } from './shell.js';

const last = Object.fromEntries(Object.entries(MAKE).map(([k, v]) => [k, { ...v.start }])); // what was typed before
let lastKind = 'hook';
const HINTS = {
  bolt: 'Printed standing on its head. For real loads use a metal one.',
  nut: 'Fits the bolts made here, and bought ones.',
  pair: 'Next to each other, ready to print.',
  rod: 'Threaded all along.',
  jar: 'A round jar and its lid, next to each other. Not guaranteed to be watertight.',
  hook: 'Printed on its side, which makes it strong. Test it before you hang anything heavy on it.',
  bracket: 'Printed on its side, which makes it strong. Test it with the load before you rely on it.',
  box: 'Rooms: walls inside, 1 × 1 for none. A lid that clicks has ridges that snap into the box, and a tab to open it.',
  knob: 'To screw onto a bolt. The threaded hole doesn\'t go all the way through.',
};
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

export function openThreaded() {
  const select = (options) => {
    const s = el('select', { className: 'palette-select' });
    for (const [k, text] of options) s.add(new Option(text, k));
    return s;
  };
  const number = (step, min = '0') => el('input', { type: 'number', step, min });
  const groups = { 'Hooks and boxes': Object.keys(HOUSE), Threaded: Object.keys(MAKE).filter((k) => !HOUSE[k]) };
  const kind = el('select', { className: 'palette-select' }, ...Object.entries(groups).map(([label, kinds]) => el('optgroup', { label }, ...kinds.map((k) => new Option(MAKE[k].label, k)))));
  kind.value = lastKind;
  // field: [label, what it is, input, unit]
  const FIELDS = {
    size: ['Size', 'The outside of the thread, in mm', select(Object.entries(METRIC).map(([k, [pitch]]) => [k, `${k} (pitch ${pitch} mm)`]))],
    length: ['Length', 'How long the thread is, without the head', number('1'), 'mm'],
    inside: ['Inside Ø', 'How wide the jar is inside', number('1'), 'mm'],
    height: ['Height', 'How high the jar is, without its lid', number('1'), 'mm'],
    across: ['Knob Ø', 'How wide the knob is', number('1'), 'mm'],
    gap: ['Opening', 'What fits in the hook', number('1'), 'mm'],
    plate: ['Back height', 'The straight part against the wall, with the screws', number('1'), 'mm'],
    legA: ['One leg', 'How long it is, from the corner', number('1'), 'mm'],
    legB: ['Other leg', 'How long it is, from the corner', number('1'), 'mm'],
    broad: ['Width', 'How wide it is, along the wall', number('1'), 'mm'],
    thick: ['Thickness', 'How thick the material is', number('0.5'), 'mm'],
    screw: ['Screws', 'Countersunk (flat head) screws of this thickness', select(WOOD_SCREWS.map((k) => [k, `${k} (${k.slice(1)} mm)`]))],
    long: ['Inside length', 'Left to right', number('1'), 'mm'],
    wide: ['Inside width', 'Front to back', number('1'), 'mm'],
    deep: ['Inside height', 'From the floor to the lid', number('1'), 'mm'],
    wall: ['Wall', 'How thick the walls and floor are', number('0.2'), 'mm'],
    corner: ['Round corners', 'The radius outside; 0 for sharp corners', number('1'), 'mm'],
    cols: ['Rooms across', 'Left to right', number('1', '1')],
    rows: ['Rooms deep', 'Front to back', number('1', '1')],
    lid: ['Lid', 'How the lid stays on', select(Object.entries(LIDS))],
    bite: ['Click', 'How far the ridges reach into the walls. More holds tighter, less opens easier', number('0.1'), 'mm'],
    room: ['Extra room', 'The gap between the two parts, on every side. More if it is too tight, less if it is loose', number('0.05'), 'mm'],
    grip: ['Grip', 'Around the lid or knob, so it is easy to turn', select([['none', 'None (smooth)'], ...Object.entries(GRIP_KINDS)])],
  };
  const inputs = Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, f[2]]));
  const field = (label, title, input, unit = '') => el('label', { className: 'field', title }, el('span', { textContent: label }), input, el('span', { className: 'unit', textContent: unit }));
  const rows = Object.fromEntries(Object.entries(FIELDS).map(([k, f]) => [k, field(...f)]));
  const load = () => { for (const [k, v] of Object.entries(last[kind.value])) inputs[k].value = String(v); };
  const hint = el('p', { className: 'hint small' }), note = el('p', { className: 'hint small warn-text', role: 'status' });
  const ok = el('button', { type: 'submit', className: 'action-btn primary', textContent: 'Add' });
  const cancel = el('button', { type: 'button', className: 'action-btn', textContent: 'Cancel' });
  const form = el('form', { noValidate: true }, el('div', { className: 'repeat-fields' }, field('Make', 'What to add', kind), ...Object.values(rows)), hint, note, el('div', { className: 'dialog-actions' }, cancel, ok));
  const dlg = el('dialog', { className: 'dialog split-dialog' }, el('h3', { textContent: 'Add ready-made parts' }), form);

  const settings = () => Object.fromEntries(MAKE[kind.value].fields.map((k) => { const { type, value } = inputs[k]; return [k, type !== 'number' ? value : value.trim() === '' ? NaN : Number(value)]; }));
  const update = () => {
    const asked = fieldsFor(kind.value, settings());
    for (const [k, row] of Object.entries(rows)) row.style.display = asked.includes(k) ? '' : 'none';
    hint.textContent = HINTS[kind.value];
    note.textContent = makeProblem(kind.value, settings());
    ok.disabled = !!note.textContent;
  };
  // Small threads need less room, or nothing is left to hold.
  const suit = () => { inputs.room.value = String(usualRoom(METRIC[inputs.size.value][0])); };
  kind.addEventListener('change', load);
  inputs.size.addEventListener('change', suit);
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (ok.disabled) return;
    const made = settings();
    const text = addThreaded(kind.value, made);
    last[lastKind = kind.value] = made;
    dlg.close();
    setStatus(text);
  });
  cancel.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  load();
  update();
  dlg.showModal();
  kind.focus();
}
