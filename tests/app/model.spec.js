// The 3D models themselves: right size, watertight, and the same however they were arrived at.
import { expect, inPage, openApp, test } from './helpers.js';

// Curves are made of short straight pieces, so volumes are a touch off.
function expectSolid(color, volume) {
  expect(Math.abs(color.volume / volume - 1), `volume ${color.volume}, should be ${volume}`).toBeLessThan(0.005);
  expect(color.openEdges).toBe(0);
}
const { PI } = Math;

const SOLIDS = {
  'box': [{ id: 'a' }, 800, [-10, -10, 0, 10, 10, 2]],
  'cylinder': [{ id: 'a', type: 'ellipse' }, PI * 100 * 2, [-10, -10, 0, 10, 10, 2]],
  'cone': [{ id: 'a', type: 'ellipse', ownThickness: 12, form: { kind: 'taper', top: 0 } }, PI * 100 * 4, [-10, -10, 0, 10, 10, 12]],
  'sphere': [{ id: 'a', type: 'ellipse', ownThickness: 20, form: { kind: 'sphere' } }, (4 / 3) * PI * 1000, [-10, -10, 0, 10, 10, 20]],
  'open box': [{ id: 'a', ownThickness: 10, shell: { wall: 2, open: 'top' } }, 4000 - 16 * 16 * 8, [-10, -10, 0, 10, 10, 10]],
  'chamfered box': [{ id: 'a', ownThickness: 5, edge: { kind: 'chamfer', size: 1, where: 'top' } }, 1600 + (400 + 324 + 360) / 3, [-10, -10, 0, 10, 10, 5]],
  'line only': [{ id: 'a', noFill: true, stroke: { width: 1, colorId: null, align: 'inside', join: 'sharp' } }, (400 - 324) * 2, [-10, -10, 0, 10, 10, 2]],
  'turned and lifted': [{ id: 'a', width: 40, rotation: 90, x: 5, lift: 3 }, 1600, [-5, -20, 3, 15, 20, 5]],
};
for (const [name, [shape, volume, box]] of Object.entries(SOLIDS)) {
  test(`${name}: volume, size, watertight`, async ({ model }) => {
    await model.open([shape]);
    const { problems, colors } = await model.build('export');
    expect(problems).toEqual([]);
    expectSolid(colors.white, volume);
    colors.white.box.forEach((v, i) => expect(v).toBeCloseTo(box[i], 1));
  });
}

test('a tilted box keeps its volume and rests on the plate', async ({ model }) => {
  await model.open([{ id: 'a', ownThickness: 10, tilt: { x: 30, y: 0 } }]);
  const { white } = (await model.build('export')).colors;
  expectSolid(white, 4000);
  expect(white.box[2]).toBeCloseTo(0, 2);
  expect(white.box[5]).toBeCloseTo(20 * Math.sin(PI / 6) + 10 * Math.cos(PI / 6), 2);
});

test('where colors overlap, the higher shape wins and nothing is printed twice', async ({ model }) => {
  await model.open([{ id: 'a', ownThickness: 4 }, { id: 'b', x: 10, ownThickness: 2, colorId: 'red' }]);
  const { white, red } = (await model.build('export')).colors;
  expect(red.volume).toBeCloseTo(800, 0);
  expect(white.volume).toBeCloseTo(1600 - 400, 0);
  expect([white.openEdges, red.openEdges]).toEqual([0, 0]);
});

test('cutters take material away and print nothing', async ({ model }) => {
  const cutter = { id: 'c', cut: true, colorId: 'red', width: 10, height: 10, ownThickness: 30, lift: -10 };
  await model.open([{ id: 'a', ownThickness: 4 }, cutter]);
  const straight = await model.build('export');
  expect(Object.keys(straight.colors)).toEqual(['white']);
  expectSolid(straight.colors.white, 1200);
  await model.change('c', { tilt: { x: 20, y: 0 } });
  const tilted = await model.build('export');
  expectSolid(tilted.colors.white, 1600 - (100 / Math.cos(PI / 9)) * 4);
});

test('face-down turns the print over', async ({ model }) => {
  await model.open([{ id: 'a', x: 5 }, { id: 'b', x: 10, layer: 1, width: 10, height: 10, colorId: 'red' }]);
  await model.faceDown(true);
  const { white, red } = (await model.build('export')).colors;
  expect(red.box).toEqual([-15, -5, 0, -5, 5, 1]);
  expect(white.box).toEqual([-15, -10, 1, 5, 10, 3]);
  await model.faceDown(false);
});

test('shapes that can\'t be made are named; the rest is built', async ({ model }) => {
  await model.open([
    { id: 'fine' }, { id: 'Bow', x: 40, type: 'path', params: { closed: true, pts: [[-0.5, -0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, 0.5]] } },
    { id: 'Empty', x: 80, type: 'text', params: { text: '', pieces: [] } },
  ]);
  const { problems, colors } = await model.build('export');
  expect(problems).toEqual([expect.stringMatching(/^Empty .*no text/), expect.stringMatching(/^Bow .*crosses itself/)]);
  expect(colors.white.volume).toBeCloseTo(800, 0);
});

test('every template builds without problems', async ({ model }) => {
  for (const id of await model.templates()) {
    await model.openTemplate(id);
    const { problems, floating, colors } = await model.build('export');
    expect({ id, problems, floating }).toEqual({ id, problems: [], floating: [] });
    for (const c of Object.values(colors)) expect({ id, open: c.openEdges, printed: c.volume > 1 }).toEqual({ id, open: 0, printed: true });
  }
});

// Builds reuse what earlier builds made, so a result kept under too vague a key would show up in
// the wrong design. The same designs are built in order on one page and backwards on another: a
// wrongly reused result comes from the design before on one, and from the design after on the other.
const MIXED = [
  { id: 'base', width: 80, height: 50, params: { cornerRadius: 5 }, edge: { kind: 'fillet', size: 0.8, where: 'both' } },
  { id: 'star', type: 'star', layer: 1, x: -15, params: { points: 6, innerRatio: 0.5 }, colorId: 'blue', stroke: { width: 1, colorId: 'black', align: 'center', join: 'round' } },
  { id: 'cup', type: 'ellipse', layer: 1, x: 18, colorId: 'red', ownThickness: 6, shell: { wall: 1.2, open: 'top' } },
  { id: 'hole', type: 'ellipse', x: 30, y: 15, width: 6, height: 6, cut: true, ownThickness: 20, lift: -5 },
  { id: 'ramp', x: 0, y: 60, ownThickness: 5, colorId: 'red', tilt: { x: 20, y: 0 } },
  { id: 'tray', x: -60, y: 50, width: 24, colorId: 'blue', ownThickness: 6, shell: { wall: 1.5, open: 'top' } },
  { id: 'ball', type: 'ellipse', x: 60, y: 50, ownThickness: 20, form: { kind: 'sphere' } },
];
// Mostly one setting at a time: two together could hide one that is forgotten.
const EDITS = [
  ['tray', { rotation: 30 }], ['tray', { y: 55 }], ['tray', { height: 14 }], ['tray', { lift: 1 }],
  ['star', { x: 5, rotation: 25 }], ['base', { params: { cornerRadius: 9 } }], ['cup', { shell: { wall: 2, open: 'bottom' } }], ['cup', { colorId: 'green' }],
  ['hole', { x: 5, y: 0, width: 9 }], ['ramp', { tilt: { x: 20, y: 30 } }], ['ball', { ownThickness: 12 }], ['base', { edge: { kind: 'chamfer', size: 0.5, where: 'top' } }],
  ['star', { params: { points: 8, innerRatio: 0.7 } }], ['star', { stroke: { width: 2, colorId: 'black', align: 'inside', join: 'sharp' } }],
];
const DESIGNS = [MIXED];
for (const [id, patch] of EDITS) DESIGNS.push(DESIGNS.at(-1).map((s) => (s.id === id ? { ...s, ...patch } : s)));

for (const quality of ['preview', 'export']) {
  test(`every edit gives the right model, whatever was built before (${quality})`, async ({ app, browser, baseURL }) => {
    const other = await browser.newPage({ baseURL });
    await openApp(other);
    const buildAll = async (page, order) => {
      const made = [];
      for (const i of order) { await inPage(page, 'open', DESIGNS[i]); made[i] = await inPage(page, 'build', quality); }
      return made;
    };
    const order = DESIGNS.map((_, i) => i);
    const [forward, backward] = await Promise.all([buildAll(app, order), buildAll(other, order.toReversed())]);
    await other.close();
    forward.forEach((made, i) => expect(made, i ? `after ${JSON.stringify(EDITS[i - 1])}` : 'at the start').toEqual(backward[i]));
  });
}

test('an edit rebuilds only what changed', async ({ app }) => {
  // 40 rounded shapes: each needs the CAD engine once.
  await inPage(app, 'open', Array.from({ length: 40 }, (_, i) => ({
    id: `s${i}`, x: (i % 8) * 26 - 90, y: Math.floor(i / 8) * 26 - 50, width: 14 + i / 8, params: { cornerRadius: 3 }, edge: { kind: 'fillet', size: 0.5, where: 'top' },
  })));
  const first = await inPage(app, 'time');
  const edits = [];
  for (let i = 0; i < 5; i++) { await inPage(app, 'change', `s${i * 7}`, { rotation: 5 + i }); edits.push(await inPage(app, 'time')); }
  // Really about 100 times quicker; the wide margin is for busy computers.
  expect(edits.sort((a, b) => a - b)[2]).toBeLessThan(first / 5);
});
