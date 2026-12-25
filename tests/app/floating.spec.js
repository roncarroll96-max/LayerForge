// The floating parts check, on real designs.
import { expect, test } from './helpers.js';

const plate = { id: 'plate', width: 60, height: 60 };
const ball = { id: 'ball', type: 'ellipse', ownThickness: 20, form: { kind: 'sphere' } };
const cup = { id: 'cup', width: 40, height: 40, ownThickness: 20, shell: { wall: 2, open: 'top' } };
const small = { width: 10, height: 10 };

// name: [shapes, what floats]
const DESIGNS = {
  'stacked': [[plate, { id: 'b', layer: 1 }, { id: 'c', layer: 2 }], []],
  'past the edge of the layer below': [[plate, { id: 'b', layer: 1, x: 100 }], ['b']],
  'a gap in height': [[plate, { id: 'b', layer: 1, lift: 3 }], ['b']],
  'a pair holding only each other': [[plate, { id: 'b', layer: 1, x: 100 }, { id: 'c', layer: 2, x: 100 }], ['b', 'c']],
  'an overhang is not floating': [[plate, { id: 'b', layer: 1, x: 38 }], []],
  'the whole design lifted': [[{ id: 'b', lift: 5 }], []],
  'an inlay': [[{ ...plate, ownThickness: 4 }, { id: 'b', lift: 1, colorId: 'red' }], []],
  'held by its side only': [[{ id: 'a', ownThickness: 6 }, { id: 'b', x: 20, lift: 2, colorId: 'red' }], []],
  'a gap beside it': [[{ id: 'a', ownThickness: 6 }, { id: 'b', x: 21, lift: 2, colorId: 'red' }], ['b']],
  'a cutter takes its support': [[{ ...plate, ownThickness: 4 }, { id: 'cut', cut: true, width: 30, height: 30, ownThickness: 6, lift: -2 }, { id: 'b', layer: 3, ...small }], ['b']],
  'a cutter severs an arm': [[{ ...plate, ownThickness: 10 }, { id: 'arm', x: 50, width: 60, height: 10, lift: 8 }, { id: 'cut', cut: true, x: 50, width: 4, height: 30, ownThickness: 20, lift: -2 }], ['part of arm']],
  'a tilted cutter severs an arm': [[{ ...plate, ownThickness: 10 }, { id: 'arm', x: 60, width: 80, height: 10, lift: 8 }, { id: 'cut', cut: true, x: 60, width: 4, height: 30, ownThickness: 40, lift: -15, tilt: { x: 0, y: 25 } }], ['part of arm']],
  'a drilled hole is fine': [[{ ...plate, ownThickness: 10 }, { id: 'cut', type: 'ellipse', cut: true, ...small, ownThickness: 40, lift: -10, tilt: { x: 25, y: 0 } }], []],
  'on top of a ball': [[ball, { id: 'b', lift: 20 }], []],
  'beside the top of a ball': [[ball, { id: 'b', lift: 19, x: 16 }], ['b']],
  'inside a cup, above its floor': [[cup, { id: 'b', lift: 8, ...small }], ['b']],
  'inside a cup, on its floor': [[cup, { id: 'b', lift: 2, ...small }], []],
  'tilted, resting on an edge': [[plate, { id: 't', layer: 1, tilt: { x: 30, y: 10 } }], []],
  'tilted, in the air': [[plate, { id: 't', layer: 1, lift: 2, tilt: { x: 30, y: 10 } }], ['t']],
  'an imported model on a post': [[{ id: 'tee', model: 'tee', lift: 10 }, { id: 'post', width: 6, height: 6, ownThickness: 10 }], []],
  'under an imported model\'s arm': [[{ id: 'tee', model: 'tee' }, { id: 'b', x: 14, width: 6, height: 6, lift: 6 }], ['b']],
  'on a step of an imported model': [[{ id: 'hook', model: 'hook' }, { id: 'b', x: -6, y: -6, width: 4, height: 4, lift: 6 }], []],
  'on a damaged model': [[{ id: 'm', model: 'damaged' }, { id: 'b', lift: 20 }], []],
};
for (const [name, [shapes, floating]] of Object.entries(DESIGNS)) {
  test(name, async ({ model }) => {
    await model.open(shapes);
    for (const quality of ['preview', 'export']) expect((await model.build(quality)).floating).toEqual(floating);
  });
}

// Made-up designs, always the same ones, against a flood fill of what is exported.
const DESIGN_SETS = 3, PER_SET = 12;
function randomDesign(seed) {
  let n = seed;
  const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
  const pick = (from, to, step) => from + Math.floor(rnd() * ((to - from) / step + 1)) * step;
  for (let i = 0; i < 5; i++) rnd();
  return Array.from({ length: 3 + Math.floor(rnd() * 5) }, (_, i) => {
    const kind = rnd();
    const s = {
      id: `r${i}`, type: rnd() < 0.7 ? 'rect' : 'ellipse', colorId: ['white', 'black', 'red', 'blue', 'gray'][i % 5],
      x: pick(-24, 24, 4) + 0.3, y: pick(-24, 24, 4) + 0.3, width: pick(8, 28, 4), height: pick(8, 28, 4), ownThickness: pick(2, 10, 2), lift: i ? pick(0, 6, 2) : 0,
    };
    if (i && kind < 0.22) Object.assign(s, { cut: true, width: pick(4, 40, 4), ownThickness: pick(6, 24, 2) }, rnd() < 0.3 ? { tilt: { x: pick(-40, 40, 20), y: 0 } } : {});
    else if (kind > 0.9) s.tilt = { x: pick(-30, 30, 15), y: 0 };
    else if (kind > 0.82) s.form = { kind: 'taper', top: 0.5 };
    else if (kind > 0.74) s.shell = { wall: 2, open: 'top' };
    return s;
  });
}
for (let set = 0; set < DESIGN_SETS; set++) {
  test(`agrees with a flood fill on random designs, set ${set + 1}`, async ({ model }) => {
    for (let i = 0; i < PER_SET; i++) {
      const seed = 1000 + set * 100_000 + i * 7919;
      await model.open(randomDesign(seed));
      const { floating } = await model.build('export');
      const loose = await model.floodFill();
      expect({ seed, floats: floating.length > 0 }, `check: [${floating}], flood fill leaves ${loose} mm³`).toEqual({ seed, floats: loose > 1.5 });
    }
  });
}
