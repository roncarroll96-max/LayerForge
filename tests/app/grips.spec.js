// Grips: the right outline everywhere, lids that keep their wall, and knobs that fit bolts.
import { builtIn3d, expect, inPage, show3d, test } from './helpers.js';

const PI = Math.PI;
const knob = (grip, more) => ({ id: 'K', type: 'ellipse', width: 40, height: 40, ownThickness: 12, params: { grip }, ...more });
const ridges = { kind: 'ridges', count: 40, depth: 0.8 }, dents = { kind: 'dents', count: 8, depth: 2 };
const near = (a, b, by = 0.005) => expect(Math.abs(a - b), `${a} for ${b}`).toBeLessThan(Math.abs(b) * by + 0.01);
const ok = (r) => { expect(r.problems).toEqual([]); expect(r.floating).toEqual([]); for (const c of Object.values(r.colors)) expect(c.openEdges).toBe(0); return r.colors.white; };
// Area inside the wavy outline.
function area({ kind, count, depth }, R) {
  let sum = 0;
  for (let i = 0; i < 20000; i++) { const w = (1 - Math.cos((i / 20000) * count * 2 * PI)) / 2; sum += PI * (R - depth * (kind === 'dents' ? w ** 0.6 : w)) ** 2; }
  return sum / 20000;
}

for (const grip of [ridges, dents]) test(`${grip.kind}: volume and size, plain, coned, edged, hollow, tilted, face-down`, async ({ model }) => {
  const A = area(grip, 20);
  for (const quality of ['export', 'preview']) {
    await model.open([knob(grip)]);
    const b = ok(await model.build(quality));
    near(b.volume, A * 12);
    [-20, -20, 0, 20, 20, 12].forEach((v, i) => expect(Math.abs(b.box[i] - v)).toBeLessThan(0.02));
    await model.open([knob(grip, { form: { kind: 'taper', top: 0.5 } })]);
    near(ok(await model.build(quality)).volume, (A * 12 * 1.75) / 3, 0.01);
    await model.open([knob(grip, { edge: { kind: 'chamfer', size: 1, where: 'both' } })]);
    const e = ok(await model.build(quality)).volume;
    expect(e).toBeLessThan(A * 12);
    expect(e).toBeGreaterThan(A * 12 * 0.9);
    await model.open([knob(grip, { shell: { wall: 2, open: 'top' } })]);
    expect(ok(await model.build(quality)).volume).toBeLessThan(A * 5);
    await model.open([knob(grip, { tilt: { x: 90, y: 0 }, rotation: 20 })]);
    near(ok(await model.build(quality)).volume, A * 12);
  }
  await model.open([knob(grip, { rotation: 7 }), { id: 'h', type: 'ellipse', width: 10, height: 10, ownThickness: 14, lift: -1, cut: true }]);
  await model.faceDown(true);
  near(ok(await model.build('export')).volume, (A - 25 * PI) * 12);
  // Turned into a path it is the same.
  await model.open([knob(grip)]);
  await model.toPath(['K']);
  expect((await model.shapesNow())[0].type).toBe('path');
  near(ok(await model.build('export')).volume, A * 12);
});

test('a jar lid with a grip keeps its wall and its thread; a knob fits its bolt', async ({ model }) => {
  const sizes = { inside: 40, height: 50, wall: 2, room: 0.2 };
  const lid = async (grip) => {
    await model.open([]);
    await model.addThreaded('jar', { ...sizes, grip });
    ok(await model.build('export'));
    return (await model.shapesNow()).filter((s) => s.x > 0);
  };
  const plain = await lid('none'), before = plain[0].width;
  for (const kind of ['ridges', 'dents']) {
    const [cap, thread] = await lid(kind);
    expect(cap.width - 2 * cap.params.grip.depth).toBeCloseTo(before, 3);
    expect(thread.width).toBe(plain[1].width);
    expect(await model.thinWalls()).toEqual([]);
    const r = before / 2 - 0.05; // all of the old lid is still there
    expect((await model.solidAt(Array.from({ length: 90 }, (_, i) => [cap.x + r * Math.cos(i * 0.07), r * Math.sin(i * 0.07), 5]))).every(Boolean)).toBe(true);
  }
  for (const size of ['M5', 'M8', 'M12']) for (const grip of ['none', 'ridges', 'dents']) {
    await model.open([]);
    expect(await model.addThreaded('knob', { size, across: 30, room: 0.2, grip })).toContain('knob');
    ok(await model.build('export'));
    expect(await model.thinWalls()).toEqual([]);
    expect(await model.solidAt([[15 - 14.9, 0.1, 1], [0.1, 0.1, 3], [14.8, 0.03, 3]])).toEqual([true, false, true]);
  }
  expect(await model.makeProblem('knob', { size: 'M8', across: 10, room: 0.2, grip: 'ridges' })).toContain('at least 16 mm');
});

test('on a grip: holes go in, text is refused, pulling makes it wider', async ({ app }) => {
  await inPage(app, 'open', [knob(dents, { ownThickness: 24 })]);
  await show3d(app);
  const look = (p, n) => app.evaluate(([p, n]) => {
    const { camera, orbit, dom, partsGroup } = window.layerforge.viewport.internals, V = partsGroup.position.clone(), at = V.clone().set(...p);
    camera.position.copy(at).add(V.clone().set(n[0], n[1], n[2] + 0.1).multiplyScalar(120));
    orbit.target.copy(at); orbit.update(); camera.updateMatrixWorld();
    const v = at.clone().project(camera), r = dom.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, [p, n]);
  await app.keyboard.press('t');
  await app.locator('#sel3d').getByLabel('Words').fill('A');
  await app.mouse.click(...await look([0, -19.9, 12], [0, -1, 0]));
  await expect(app.locator('body')).toContainText('Text can\'t go on a grip');
  await app.keyboard.press('Escape');
  const before = (await inPage(app, 'build', 'export')).colors.white.volume;
  await app.keyboard.press('h');
  await app.locator('#sel3d').getByLabel('For').selectOption('plain');
  await app.locator('#sel3d').getByLabel('Hole Ø').fill('3'); await app.locator('#sel3d').getByLabel('Hole Ø').press('Enter');
  const a = PI / 8 - PI / 2; // the middle of a dent
  for (const [at, r] of [[-PI / 2, 19.9], [a, 17.95]]) {
    await inPage(app, 'open', [knob(dents, { ownThickness: 24 })]);
    await builtIn3d(app);
    await app.mouse.click(...await look([r * Math.cos(at), r * Math.sin(at), 12], [Math.cos(at), Math.sin(at), 0]));
    await expect(app.locator('body')).toContainText('straight into the face');
    await builtIn3d(app);
    const line = Array.from({ length: 80 }, (_, i) => [(i / 2 - 20 + 0.1) * Math.cos(at), (i / 2 - 20 + 0.1) * Math.sin(at), 12.03]);
    expect((await inPage(app, 'solidAt', line)).some(Boolean)).toBe(false); // through and through, no skin left
    const { colors, problems } = await inPage(app, 'build', 'export');
    expect(problems).toEqual([]);
    expect(before - colors.white.volume).toBeGreaterThan(2.25 * PI * 34);
  }
});

test('with the panel: put it on, change it, warnings, undo, take it off', async ({ app }) => {
  await inPage(app, 'open', [{ ...knob(undefined), params: {} }, { id: 'h', type: 'ellipse', width: 37, height: 37, ownThickness: 11, lift: 2, cut: true }]);
  await show3d(app);
  await app.keyboard.press('q');
  await app.evaluate(async () => (await import('/src/core/document.js')).setSelection(['K']));
  const panel = app.locator('#sel3d'), grip = async () => (await inPage(app, 'shapesNow'))[0].params.grip;
  await panel.getByLabel('Grip').selectOption('ridges');
  expect(await grip()).toEqual({ kind: 'ridges', count: 42, depth: 0.8 });
  await expect(panel).toContainText('leaves only 0.7 mm around the hole');
  await panel.getByLabel('Depth').fill('0.5'); await panel.getByLabel('Depth').press('Enter');
  await expect(panel).not.toContainText('leaves only');
  await panel.getByLabel('How many').fill('500'); await panel.getByLabel('How many').press('Enter');
  await expect(app.locator('body')).toContainText('Too many to print');
  expect((await grip()).count).toBe(42);
  await panel.getByLabel('Grip').selectOption('dents');
  expect((await grip()).kind).toBe('dents');
  await builtIn3d(app);
  await panel.getByLabel('Grip').selectOption('none');
  expect(await grip()).toBeUndefined();
  await app.keyboard.press('Control+z');
  expect((await grip()).kind).toBe('dents');
  // The window for ready-made parts.
  await app.getByRole('button', { name: 'Ready-made…' }).click();
  await app.getByLabel('Make').selectOption('knob');
  await app.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(app.locator('body')).toContainText('Added M8 knob');
});
