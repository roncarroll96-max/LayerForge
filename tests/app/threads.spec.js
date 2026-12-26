// Screw threads: the right size and shape, turning the right way, and nuts that fit bolts.
import { builtIn3d, expect, inPage, show3d, test } from './helpers.js';

const PI = Math.PI;
const metric = (more) => ({ style: 'metric', pitch: 2, room: 0, lead: 'none', ...more });
const rod = (more) => ({ id: 'rod', type: 'ellipse', width: 16, height: 16, ownThickness: 20, thread: metric(), ...more });
const near = (a, b, by = 0.01) => expect(Math.abs(a - b), `${a} for ${b}`).toBeLessThan(Math.abs(b) * by + 0.01);
const only = (r) => { expect(r.problems).toEqual([]); for (const c of Object.values(r.colors)) expect(c.openEdges).toBe(0); return r.colors.white; };

// Volume per mm of height of a thread, worked out from its profile.
function area(d, pitch, { depth, crest, slope }) {
  const N = 4000, R = d / 2, f = depth * Math.tan((slope * PI) / 180);
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const u = Math.abs((i + 0.5) / N - 0.5) - crest / 2; // from the edge of the crest, in pitches
    sum += PI * (R - depth * pitch * Math.min(1, Math.max(0, u / f))) ** 2;
  }
  return sum / N;
}
const METRIC = { depth: 0.5413, crest: 0.125, slope: 30 }, JAR = { depth: 0.3, crest: 0.2, slope: 45 };

test('a rod: exact volume, box and height, right-handed, both ways up', async ({ model }) => {
  for (const [thread, p] of [[metric(), METRIC], [metric({ style: 'jar', pitch: 4 }), JAR]]) {
    await model.open([rod({ thread })]);
    const r = only(await model.build('export'));
    near(r.volume, area(16, thread.pitch, p) * 20, 0.005);
    r.box.forEach((v, i) => expect(Math.abs(v - [-8, -8, 0, 8, 8, 20][i])).toBeLessThan(0.03));
  }
  for (const flip of [false, true]) {
    await model.open([rod()]);
    await model.faceDown(flip);
    // A crest goes a quarter of a pitch up per quarter turn against the clock, seen from above.
    const crest = async (deg) => {
      const zs = Array.from({ length: 80 }, (_, i) => 6 + i * 0.05 + 0.013), a = (deg * PI) / 180;
      const on = await model.solidAt(zs.map((z) => [7.9 * Math.cos(a), 7.9 * Math.sin(a), z]));
      const hit = zs.filter((_, i) => on[i]);
      return Math.atan2(hit.reduce((x, z) => x + Math.sin(PI * z), 0), hit.reduce((x, z) => x + Math.cos(PI * z), 0)) / PI; // its height, within a turn
    };
    const up = ((await crest(100)) - (await crest(10)) + 4) % 2;
    expect(up).toBeCloseTo(0.5, 1);
  }
});

test('gentle ends, and tilted, turned and raised', async ({ model }) => {
  await model.open([rod({ thread: metric({ lead: 'top' }) })]);
  only(await model.build());
  const [low, high, core] = [await model.solidAt(ringAt(7.7, 0.1)), await model.solidAt(ringAt(7.7, 19.9)), await model.solidAt(ringAt(6.7, 19.9))];
  expect(low.some(Boolean)).toBe(true);
  expect(high.some(Boolean)).toBe(false);
  expect(core.every(Boolean)).toBe(true);
  await model.open([rod({ thread: metric({ lead: 'top' }) })]);
  await model.faceDown(true); // the gentle end is at the plate now
  expect((await model.solidAt(ringAt(7.7, 0.1))).some(Boolean)).toBe(false);
  await model.open([rod({ x: 5, y: -3, rotation: 40, tilt: { x: 90, y: 0 }, lift: 2 })]);
  const r = only(await model.build('export'));
  near(r.volume, area(16, 2, METRIC) * 20, 0.005);
  near(r.box[5] - r.box[2], 16);
  near(r.box[2], 2, 0.02);
});
const ringAt = (r, z) => Array.from({ length: 24 }, (_, i) => [r * Math.cos((i / 24) * 2 * PI + 0.01), r * Math.sin((i / 24) * 2 * PI + 0.01), z]);

test('a threaded hole: in one color or several, tilted, in a model, preview and export', async ({ model }) => {
  const thread = metric({ room: 0.2 }), hole = { id: 'h', type: 'ellipse', width: 16, height: 16, ownThickness: 20.2, lift: -0.1, cut: true, thread };
  const grown = area(16.4, 2, { depth: 0.5413, crest: 0.125 + 0.2 * (1 / Math.cos(PI / 6) - Math.tan(PI / 6)), slope: 30 }) * 20;
  for (const quality of ['export', 'preview']) {
    await model.open([{ id: 'b', width: 30, height: 30, ownThickness: 20 }, hole]);
    near(only(await model.build(quality)).volume, 18000 - grown, 0.005);
    await model.open([{ id: 'b', width: 30, height: 30, ownThickness: 20 }, { id: 'red', x: 9, width: 12, height: 30, ownThickness: 12, colorId: 'red' }, hole]);
    const two = await model.build(quality);
    near(only(two).volume + two.colors.red.volume, 18000 - grown, 0.005);
    await model.open([{ id: 'b', width: 30, height: 30, ownThickness: 20, tilt: { x: 0, y: 30 } }, { ...hole, tilt: { x: 0, y: 30 } }]);
    const t = only(await model.build(quality));
    expect(t.volume).toBeLessThan(18000 - grown * 0.8);
  }
  await model.open([{ id: 'm', model: 'hook', width: 48, height: 40, ownThickness: 24 }, hole]);
  const m = await model.build('export');
  expect(m.problems).toEqual([]);
  expect(m.colors.white.openEdges).toBe(0);
  await model.open([{ id: 'c', type: 'ellipse', width: 24, height: 24, ownThickness: 20, form: { kind: 'dome' } }, hole]);
  only(await model.build('export'));
});

test('a printed thread is hollowed by ordinary cutters', async ({ model }) => {
  await model.open([rod(), { id: 'bore', type: 'ellipse', width: 8, height: 8, ownThickness: 20, cut: true }]);
  near(only(await model.build('export')).volume, (area(16, 2, METRIC) - PI * 16) * 20, 0.005);
});

// Puts the bolt in the nut (same turn, so ridge meets groove) and looks for places both fill.
test('bolt and nut, jar and lid: they fit, with the room asked for', async ({ model }) => {
  for (const [style, pitch, d, room] of [['metric', 1.25, 8, 0.19], ['metric', 2, 16, 0.2], ['jar', 4, 48, 0.2]]) {
    const thread = metric({ style, pitch }), t = 12;
    const bolt = { id: 'bolt', type: 'ellipse', width: d, height: d, ownThickness: t, thread }, nut = { id: 'nut', width: d + 8, height: d + 8, ownThickness: t };
    const hole = { ...bolt, id: 'hole', cut: true, thread: { ...thread, room } };
    const pts = [];
    for (let i = 0; i < 4000; i++) { const a = i * 2.39996, r = d / 2 - (i % 97) / 97 * pitch * 0.6 + 0.3; pts.push([r * Math.cos(a), r * Math.sin(a), 1 + ((i * 0.61803) % 1) * (t - 2)]); }
    await model.open([bolt]);
    const inBolt = await model.solidAt(pts);
    await model.open([nut, hole]);
    const inNut = await model.solidAt(pts);
    expect(inBolt.some(Boolean) && inNut.some(Boolean)).toBe(true);
    expect(pts.filter((_, i) => inBolt[i] && inNut[i])).toEqual([]);
    // Without the room for it, sideways play of more than the room does touch.
    const moved = await (async () => { await model.open([{ ...bolt, x: room * 2.6 }]); return model.solidAt(pts); })();
    expect(pts.some((_, i) => moved[i] && inNut[i])).toBe(true);
  }
});

test('ready-made parts build, stand on the plate and undo in one step', async ({ model }) => {
  test.setTimeout(60000);
  for (const [kind, sizes, box] of [
    ['bolt', { size: 'M8', length: 20 }, [13, 25.3]], ['nut', { size: 'M10', room: 0.2 }, [16, 8.4]], ['pair', { size: 'M5', length: 10, room: 0.12 }, [22, 13.5]],
    ['rod', { size: 'M24', length: 60 }, [24, 60]], ['jar', { inside: 40, height: 50, wall: 2, room: 0.2 }, [2 * (50.8 + 3), 50]],
  ]) {
    await model.open([]);
    await model.addThreaded(kind, sizes);
    for (const quality of ['preview', 'export']) {
      const r = await model.build(quality);
      expect(r.problems, kind).toEqual([]);
      expect(r.floating, kind).toEqual([]);
      const [c] = Object.values(r.colors);
      expect(c.openEdges, kind).toBe(0);
      expect(Math.abs(c.box[2]), kind).toBeLessThan(0.001);
      near(c.box[3] - c.box[0], box[0], 0.01); near(c.box[5], box[1], 0.01);
    }
    await model.undo();
    expect(await model.shapesNow(), kind).toEqual([]);
  }
});

test('too coarse: says so', async ({ model }) => {
  await model.open([rod({ width: 4, height: 4, thread: metric({ pitch: 4 }) })]);
  expect((await model.build()).problems.join()).toContain('too coarse');
});

test('in the 3D view: the window, the panel, and the Hole tool', async ({ app }) => {
  await show3d(app);
  // In a new project, with nothing in it yet.
  await inPage(app, 'addThreaded', 'jar', { inside: 34, height: 44, wall: 2, room: 0.2 });
  expect((await inPage(app, 'shapesNow')).map((s) => s.z)).toEqual([0, 35.75, 2, 0, 2]);
  await inPage(app, 'open', []);
  await app.click('#addThreaded');
  const dlg = app.locator('dialog[open]');
  await dlg.getByLabel('Make').selectOption('jar');
  await expect(dlg.getByLabel(/^Length/)).toBeHidden();
  await dlg.getByLabel(/^Height/).fill('5');
  await expect(dlg).toContainText('at least');
  await expect(dlg.getByRole('button', { name: 'Add' })).toBeDisabled();
  await dlg.getByLabel('Make').selectOption('bolt');
  await expect(dlg.getByLabel(/^Length/)).toBeVisible();
  await dlg.getByRole('button', { name: 'Add' }).click();
  await expect(app.locator('body')).toContainText('Added M8 × 25 bolt');
  expect(await inPage(app, 'shapesNow')).toHaveLength(2);

  await inPage(app, 'open', [rod({ thread: undefined, id: 'Post' })]);
  await app.evaluate(async () => (await import('/src/core/document.js')).selectAll());
  const panel = app.locator('#sel3d');
  await panel.getByLabel(/^Thread/).selectOption('metric');
  await expect(panel.getByLabel('Pitch')).toHaveValue('2');
  await panel.getByLabel('Pitch').fill('1.5'); await panel.getByLabel('Pitch').press('Enter');
  expect((await inPage(app, 'shapesNow'))[0].thread).toEqual({ style: 'metric', pitch: 1.5, room: 0.2, lead: 'both' });
  await panel.getByLabel('Pitch').fill('40'); await panel.getByLabel('Pitch').press('Enter');
  await expect(app.locator('body')).toContainText('too coarse');
  await panel.getByLabel(/^Thread/).selectOption('none');
  expect((await inPage(app, 'shapesNow'))[0].thread).toBeUndefined();

  await inPage(app, 'open', [{ id: 'Block', width: 40, height: 40, ownThickness: 15 }]);
  await app.click('[data-view3d="top"]');
  await app.keyboard.press('h');
  await panel.getByLabel('For').selectOption('thread');
  await expect(panel.getByLabel('Pitch')).toHaveValue('1.25');
  const [x, y] = await app.evaluate(() => { const { camera, dom, partsGroup } = window.layerforge.viewport.internals; const v = partsGroup.position.clone().set(5, 5, 15).project(camera), r = dom.getBoundingClientRect(); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]; });
  await app.mouse.click(x, y);
  await expect(app.locator('body')).toContainText('M8 threaded hole');
  await builtIn3d(app);
  const r = await inPage(app, 'build', 'export');
  expect(r.problems).toEqual([]);
  expect(r.colors.white.openEdges).toBe(0);
  near(24000 - r.colors.white.volume, area(8.376, 1.25, { depth: 0.5413, crest: 0.125 + 2 * 0.188 * (1 / Math.cos(PI / 6) - Math.tan(PI / 6)) / 1.25, slope: 30 }) * 15, 0.03);
});
