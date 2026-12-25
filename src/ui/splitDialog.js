// The Split window: asks how the two pieces should fit together, then core/split.js cuts them.
import { appState, setState } from '../core/appState.js';
import { splitAt, splitName, splitProblem, splitTargets } from '../core/split.js';
import { createLogger } from '../core/log.js';
import { setStatus } from './shell.js';

const log = createLogger('split');
const last = { kind: 'loose', count: 2, width: '', depth: '', room: 0.2, keep: true };
const KINDS = { loose: 'Loose pegs, printed next to it', fixed: 'Pegs on one part, holes in the other', none: 'No pegs' };
const HINTS = {
  loose: 'Both parts get holes, and the pegs are glued in between. Best when you want to print the cut faces flat on the plate.',
  fixed: 'Nothing extra to print, but the part with the pegs can\'t lie on its cut face.',
  none: 'Two flat faces, to glue together.',
};
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

// cut: { axis, at } as the section view shows it.
export function openSplit(cut) {
  const targets = splitTargets(cut);
  if (!targets.length) {
    setStatus(appState.selection.length ? 'The cut doesn\'t go through what is selected: move the cut, or press Esc to split everything it goes through' : 'The cut doesn\'t go through anything: move it first', true);
    return;
  }
  const field = (label, title, input, unit = '') => el('label', { className: 'field', title }, el('span', { textContent: label }), input, el('span', { className: 'unit', textContent: unit }));
  const number = (value, more) => el('input', { type: 'number', value: String(value), ...more });
  const kind = el('select', { className: 'palette-select' });
  for (const [k, text] of Object.entries(KINDS)) kind.add(new Option(text, k));
  kind.value = last.kind;
  const count = number(last.count, { min: '1', max: '10', step: '1' });
  const width = number(last.width, { min: '1', step: '0.5', placeholder: 'auto' });
  const depth = number(last.depth, { min: '1', step: '0.5', placeholder: 'auto' });
  const room = number(last.room, { min: '0', step: '0.05' });
  const keep = el('input', { type: 'checkbox', checked: last.keep });
  const sizes = el('div', { className: 'repeat-fields' },
    field('Pegs per cut face', 'Two or more keep the parts from turning', count),
    field('Peg width', 'Empty: as wide as fits, up to 5 mm', width, 'mm'),
    field('Into each part', 'How far a peg goes in. Empty: as fits, up to 6 mm', depth, 'mm'),
    field('Extra room', 'How much wider the holes are than the pegs. More if they are too tight, less if they are loose', room, 'mm'));
  const hint = el('p', { className: 'hint small' });
  const note = el('p', { className: 'hint small', role: 'status' });
  const ok = el('button', { type: 'submit', className: 'action-btn primary', textContent: 'Split' });
  const cancel = el('button', { type: 'button', className: 'action-btn', textContent: 'Cancel' });
  const form = el('form', { noValidate: true }, field('Join', 'How the two parts fit together', kind), hint, sizes,
    el('label', { className: 'check', title: 'The parts are finished models: to change the design, show the original in the Layers list, edit it and split it again' }, keep, 'Keep the original, hidden'),
    note, el('div', { className: 'dialog-actions' }, cancel, ok));
  const dlg = el('dialog', { className: 'dialog split-dialog' }, el('h3', { textContent: `Split ${splitName(targets)} in two` }), form);

  const optional = (input) => (input.value.trim() === '' && !input.validity.badInput ? null : Number(input.value));
  const settings = () => ({ kind: kind.value, count: Number(count.value), width: optional(width), depth: optional(depth), room: room.value.trim() === '' ? NaN : Number(room.value) });
  const say = (text, bad) => { note.textContent = text; note.classList.toggle('warn-text', bad); };
  const update = () => {
    const problem = splitProblem(settings());
    sizes.hidden = kind.value === 'none';
    hint.textContent = HINTS[kind.value];
    ok.disabled = !!problem;
    say(problem, !!problem);
  };
  let busy = false;
  form.addEventListener('input', update);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (ok.disabled || busy) return;
    busy = ok.disabled = cancel.disabled = true;
    say('Splitting…', false);
    let r;
    try {
      r = await splitAt(cut, settings(), { keepOriginal: keep.checked });
    } catch (err) {
      log.error(err);
      r = { ok: false, text: `It could not be split: ${err.message}` };
    }
    busy = ok.disabled = cancel.disabled = false;
    if (!r.ok) { say(r.text, true); return; }
    Object.assign(last, { kind: kind.value, count: Number(count.value), width: width.value, depth: depth.value, room: Number(room.value), keep: keep.checked });
    dlg.close();
    setState({ section: { ...appState.section, on: false } });
    setStatus(r.text, r.warn);
  });
  dlg.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });
  cancel.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  update();
  dlg.showModal();
  ok.focus();
}
