// Ready-made parts: bolts, nuts, rods, knobs, a jar with a screw lid, and those of houseParts.js. They are groups of ordinary
// shapes with threads (see threads.js).
import { appState } from './appState.js';
import { addGroupOf, beginGesture, endGesture, setSelection } from './document.js';
import { HOUSE, houseParts, houseProblem } from './houseParts.js';
import { gripFor } from './grips.js';
import { activeLayer } from './layers.js';
import { METRIC, PROFILE, nominal, threadProblem, usualPitch } from './threads.js';

const round = (v) => Math.round(v * 1000) / 1000;
const hexagon = (flats) => ({ type: 'polygon', width: flats, height: round(flats / Math.cos(Math.PI / 6)), params: { sides: 6 } });
const circle = (d) => ({ type: 'ellipse', width: round(d), height: round(d), params: {} });
const gripped = (across, kind) => ({ params: kind && kind !== 'none' ? { grip: gripFor(kind, across) } : {} });
const PAST = 0.1; // mm a hole sticks out of the faces it goes through

export const MAKE = {
  bolt: { label: 'Bolt', fields: ['size', 'length'], start: { size: 'M8', length: 25 } },
  nut: { label: 'Nut', fields: ['size', 'room'], start: { size: 'M8', room: 0.2 } },
  pair: { label: 'Bolt and nut', fields: ['size', 'length', 'room'], start: { size: 'M8', length: 25, room: 0.2 } },
  rod: { label: 'Threaded rod', fields: ['size', 'length'], start: { size: 'M8', length: 50 } },
  jar: { label: 'Jar with a screw lid', fields: ['inside', 'height', 'wall', 'room', 'grip'], start: { inside: 40, height: 50, wall: 2, room: 0.2, grip: 'ridges' } },
  knob: { label: 'Knob for a bolt', fields: ['size', 'across', 'room', 'grip'], start: { size: 'M8', across: 30, room: 0.2, grip: 'ridges' } },
  ...HOUSE,
};

// What a kind asks for, given what is chosen so far.
export const fieldsFor = (kind, o) => MAKE[kind].fields.filter((f) => f !== 'bite' || o.lid === 'click');
const CHOICES = new Set(['size', 'screw', 'grip', 'lid']), CAN_BE_0 = new Set(['room', 'corner']);
export function makeProblem(kind, o) {
  for (const f of fieldsFor(kind, o)) if (!CHOICES.has(f) && !CAN_BE_0.has(f) && !(o[f] > 0)) return 'Every size must be more than 0 mm';
  if (MAKE[kind].fields.includes('room') && !(o.room >= 0)) return 'The extra room can\'t be less than 0 mm';
  if (MAKE[kind].fields.includes('corner') && !(o.corner >= 0)) return 'The corners can\'t be less than 0 mm';
  if (HOUSE[kind]) return houseProblem(kind, o);
  if (kind === 'knob') {
    const least = Math.ceil((nominal(o.size) + 2 * o.room + 4) / (o.grip === 'none' ? 1 : 0.8));
    return o.across < least ? `The knob must be at least ${least} mm wide for ${o.size}` : threadProblem({ style: 'metric', pitch: METRIC[o.size][0], room: o.room }, nominal(o.size), nominal(o.size) * 1.25);
  }
  if (kind !== 'jar') return MAKE[kind].fields.includes('length') ? threadProblem({ style: 'metric', pitch: METRIC[o.size][0], room: 0 }, nominal(o.size), o.length) : '';
  if (o.wall < 0.8) return 'The wall must be at least 0.8 mm';
  if (o.inside < 8) return 'The inside must be at least 8 mm wide';
  const { neck } = jarSizes(o);
  return o.height < neck + o.wall + 3 ? `The jar must be at least ${Math.ceil(neck + o.wall + 3)} mm high to fit its thread` : '';
}

// thread: the neck's outside; neck: its height; outside: of the jar and the lid alike.
function jarSizes({ inside, wall, room }) {
  const pitch = usualPitch('jar', inside), thread = inside + 2 * (wall + PROFILE.jar.depth * pitch);
  return { pitch, thread, neck: Math.max(8, pitch * 2.75), outside: thread + 2 * (room + wall) };
}

// The parts as groups: [{ name, x, parts: [{ …shape, z, thickness }] }], standing on the plate.
export function makeParts(kind, o) {
  if (HOUSE[kind]) return houseParts(kind, o);
  if (kind === 'jar') {
    const { pitch, thread, neck, outside } = jarSizes(o), t = { style: 'jar', pitch, room: o.room };
    const lid = neck + 0.5, x = outside / 2 + 3; // the lid is a little deeper, so it closes on the shoulder
    // A grip is added outside the lid's wall, which keeps its strength.
    const grip = gripped(outside, o.grip), wide = outside + 2 * (grip.params.grip?.depth || 0);
    return [
      { name: 'Jar', x: -x, parts: [
        { ...circle(outside), name: 'Body', z: 0, thickness: o.height - neck },
        { ...circle(thread), name: 'Neck', z: o.height - neck, thickness: neck, thread: { ...t, room: 0, lead: 'top' } },
        { ...circle(o.inside), name: 'Inside', z: o.wall, thickness: o.height - o.wall + PAST, cut: true },
      ] },
      { name: 'Lid', x: wide / 2 + 3, parts: [
        { ...circle(wide), ...grip, name: 'Lid', z: 0, thickness: o.wall + lid },
        { ...circle(thread), name: 'Thread', z: o.wall, thickness: lid + PAST, cut: true, thread: { ...t, lead: 'top' } },
      ] },
    ];
  }
  const d = nominal(o.size), [pitch, flats, nutHigh, headHigh] = METRIC[o.size], t = { style: 'metric', pitch, room: 0, lead: 'both' };
  if (kind === 'knob') {
    const deep = round(d * 1.25), high = deep + 2;
    return [{ name: `${o.size} knob`, x: 0, parts: [
      { ...circle(o.across), ...gripped(o.across, o.grip), name: 'Knob', z: 0, thickness: high },
      { ...circle(d), name: 'Thread', z: 2, thickness: deep + PAST, cut: true, thread: { ...t, room: o.room, lead: 'top' } },
    ] }];
  }
  if (kind === 'rod') return [{ name: `${o.size} rod`, x: 0, parts: [{ ...circle(d), name: 'Rod', z: 0, thickness: o.length, thread: t }] }];
  const bolt = { name: `${o.size} × ${round(o.length)} bolt`, x: 0, parts: [
    { ...hexagon(flats), name: 'Head', z: 0, thickness: headHigh },
    { ...circle(d), name: 'Shank', z: headHigh, thickness: o.length, thread: { ...t, lead: 'top' } },
  ] };
  const nut = { name: `${o.size} nut`, x: 0, parts: [
    { ...hexagon(flats), name: 'Nut', z: 0, thickness: nutHigh },
    { ...circle(d), name: 'Thread', z: -PAST, thickness: nutHigh + 2 * PAST, cut: true, thread: { ...t, room: o.room } },
  ] };
  if (kind === 'bolt') return [bolt];
  if (kind === 'nut') return [nut];
  return [{ ...bolt, x: -(flats / 2 + 3) }, { ...nut, x: flats / 2 + 3 }];
}

// Adds them in the middle of the plate, as one undo step. Returns a message.
export function addThreaded(kind, o) {
  const active = activeLayer(), L = active && !active.inlay && !active.locked ? active : appState.doc.layers[0];
  const groups = makeParts(kind, o), made = [];
  beginGesture();
  try {
    for (const { name, x, parts } of groups) {
      made.push(...addGroupOf(name, parts.map(({ z, thickness, ...p }) => ({
        ...p, x: round(x + (p.x || 0)), y: round(p.y || 0), thickness: round(thickness), ownThickness: round(thickness), layerId: L.id, lift: round(z - (L.base || 0)), // (a new project has no heights yet)
      }))));
    }
  } finally { endGesture(); }
  setSelection(made.map((s) => s.id));
  return `Added ${groups.map((g) => g.name).join(' and ')} in the middle of the plate · Ctrl+Z undoes it`;
}
