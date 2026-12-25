// Text on a face: the right volume and place for every style, on flat, sloping and round faces.
import { builtIn3d, expect, inPage, show3d, test } from './helpers.js';

const PI = Math.PI, S = Math.SQRT1_2;
const near = (a, b, by, what = '') => expect(Math.abs(a - b), `${what}: ${a} for ${b}`).toBeLessThan(Math.abs(b) * by + 0.02);
const block = { id: 'Block', width: 40, height: 40, ownThickness: 20 };
const can = { id: 'Can', type: 'ellipse', width: 40, height: 40, ownThickness: 24 };
const cone = { id: 'Cone', type: 'ellipse', width: 60, height: 60, ownThickness: 30, form: { kind: 'taper', top: 0.5 } };
const tube = { id: 'Tube', type: 'ellipse', width: 44, height: 44, ownThickness: 24, sweep: { profile: 'square', width: 6 } };
const roundAt = (a, r, z, side = 1) => [[r * Math.cos(a), r * Math.sin(a), z], [side * Math.cos(a), side * Math.sin(a), 0]];
const FACES = {
  top: [block, [2, 1, 20], [0, 0, 1]],
  side: [block, [20, 2, 10], [1, 0, 0]],
  front: [block, [0, -20, 10], [0, -1, 0]],
  slope: [{ ...block, tilt: { x: 0, y: 45 } }, null, null],
  round: [can, ...roundAt(0.7, 20, 12)],
  cone: [cone, [22.5, 0, 15], [2 / Math.sqrt(5), 0, 1 / Math.sqrt(5)]],
  hollow: [tube, ...roundAt(2, 19, 12, -1)],
  model: [{ id: 'M', model: 'hook', width: 48, height: 36, ownThickness: 32 }, [24, -10, 20], [1, 0, 0]],
};

async function put(model, host, p, n, words, settings) {
  await model.open([host]);
  if (!p) {
    const [{ at, turn }] = await model.centers();
    n = turn.map((r) => r[2]); p = at.map((v, i) => v + n[i] * 10);
  }
  const whole = (await model.build('export')).colors.white.volume;
  const round = await model.roundFace(p, n);
  const r = await model.faceText(words, settings, { point: round?.point || p, normal: round?.normal || n, curve: round?.curve || null });
  expect(r.ok, r.text).toBe(true);
  const [text] = (await model.shapesNow()).filter((s) => s.type === 'text');
  await model.change(text.id, { colorId: 'red' });
  return { whole, text, r: round?.curve?.r || 0 };
}

for (const [name, [host, p, n]] of Object.entries(FACES)) {
  test(`every style on: ${name}`, async ({ model }) => {
    // How much the letters cover, from a plain flat text.
    await model.open([block]);
    await model.faceText('Ag8', { size: 9 }, { point: [0, 0, 20], normal: [0, 0, 1] });
    const flat = (await model.shapesNow()).find((s) => s.type === 'text');
    await model.open([{ ...flat, onFace: undefined, tilt: undefined, lift: 0, ownThickness: 1, thickness: 1, colorId: 'white' }]);
    const area = (await model.build('export')).colors.white.volume;
    for (const [style, depth] of [['raised', 1], ['cut', 0.8], ['flush', 0.8]]) {
      const { whole, r } = await put(model, host, p, n, 'Ag8', { size: 9, style, depth });
      expect(!!r).toBe(['round', 'cone', 'hollow'].includes(name));
      const [lo, hi] = style === 'raised' ? [-0.2, depth] : [-depth, 0], bent = r ? 1 + (lo + hi) / 2 / r : 1;
      for (const quality of ['export', 'preview']) {
        const b = await model.build(quality);
        expect(b.problems).toEqual([]);
        expect(b.floating).toEqual([]);
        for (const c of ['white', 'red']) if (b.colors[c]) expect(b.colors[c].openEdges, `${style} ${c}`).toBe(0);
        if (quality === 'preview') continue;
        const inside = style === 'raised' ? 0.2 : depth;
        near(whole - b.colors.white.volume, area * inside * (r ? 1 - inside / 2 / r : 1), r ? 0.12 : 0.02, `${style} taken out`);
        if (style === 'cut') expect(b.colors.red).toBeUndefined();
        else near(b.colors.red.volume, area * (hi - lo) * bent, 0.015, `${style} letters`);
      }
    }
  });
}

test('it follows the curve, upright, and stays there when changed', async ({ model }) => {
  // A row of bars around a can: each one stands out by the height, all along.
  const { text } = await put(model, can, ...roundAt(-PI / 2, 20, 12), 'IIIIIII', { size: 12, depth: 1.5 });
  const check = async (h) => {
    const ring = (r) => Array.from({ length: 400 }, (_, i) => { const a = -PI / 2 + (i / 399 - 0.5) * 1.3; return [r * Math.cos(a), r * Math.sin(a), 12.01]; });
    const [under, top, above] = [await model.solidAt(ring(20 + 0.1)), await model.solidAt(ring(20 + h - 0.05)), await model.solidAt(ring(20 + h + 0.05))];
    const bars = (l) => l.filter((v, i) => v && !l[i - 1]).length;
    expect(bars(under)).toBeGreaterThanOrEqual(5);
    expect(bars(top)).toBe(bars(under));
    expect(above.some(Boolean)).toBe(false);
  };
  await check(1.5);
  await model.updateText(text.id, { letterSpacing: 0.4 }); // as from the 2D panel
  await check(1.5);
  const [, now] = await model.shapesNow();
  expect(now.width).toBeGreaterThan(text.width + 2);
  // "L": its foot is at the bottom, to the right of the stem as seen from outside.
  for (const flip of [false, true]) {
    await model.open([block]);
    await model.faceDown(flip);
    await model.faceText('L', { size: 14, depth: 1 }, { point: [0, -20, 10], normal: [0, -1, 0] });
    const [, l] = await model.shapesNow();
    const w = l.width / 2 - 0.3, h = l.height / 2 - 0.3;
    const at = (x, up) => [x, -20.5, 10 + up]; // in the print, which turns over left to right too
    expect(await model.solidAt([at(-w, h), at(-w, -h), at(w, -h), at(w, h)])).toEqual([true, true, true, false]);
  }
});

test('turned, and running along a cylinder that lies down', async ({ model }) => {
  const lying = { ...can, ownThickness: 60, tilt: { x: 0, y: 90 } };
  for (const angle of [0, 90, 30]) {
    await model.open([lying]);
    const top = 40, r = await model.roundFace([0, 0, top], [0, 0, 1]);
    expect(Math.abs(r.curve.r)).toBeCloseTo(20, 3);
    await model.faceText('IIII', { size: 14, depth: 1, angle }, { point: r.point, normal: r.normal, curve: r.curve });
    const b = await model.build('export');
    expect(b.problems).toEqual([]);
    // Nothing stands out by more than the height, wherever it is.
    const [, s] = await model.shapesNow();
    await model.change(s.id, { colorId: 'red' });
    const red = await model.vertices('red');
    const out = red.map(([, y, z]) => Math.hypot(y, z - 20));
    expect(Math.max(...out)).toBeCloseTo(21, 1);
    expect(Math.min(...out)).toBeCloseTo(19.8, 1);
  }
});

test('refusals, and what is under a face-down print', async ({ model }) => {
  const under = { point: [0, 0, 0], normal: [0, 0, -1] };
  await model.open([block]);
  expect((await model.faceText('Hi', {}, under)).text).toContain('under the build plate');
  expect((await model.faceText('Hi', { style: 'cut' }, under)).ok).toBe(true);
  await model.open([block]);
  await model.faceDown(true);
  expect((await model.faceText('Hi', {}, under)).ok).toBe(true);
  const b = await model.build('export');
  expect([b.colors.white.box[2], b.colors.white.box[5]]).toEqual([0, 21]);
  expect(b.floating).toEqual([]);
  await model.undo();
  expect((await model.shapesNow()).map((s) => [s.id, s.lift])).toEqual([['Block', 0]]);
  await model.open([can]);
  const f = await model.roundFace(...roundAt(0, 20, 12));
  expect((await model.faceText('Much too long to go around this', { size: 12 }, f)).text).toContain('too long to go around');
  expect((await model.faceText('Hi', { style: 'flush', depth: 3 }, { ...f, room: 2 })).text).toContain('only 2 mm thick');
});

// Looks at a point from outside and gives where it is on the screen.
const look = (app, p, n) => app.evaluate(([p, n]) => {
  const { camera, orbit, dom, partsGroup } = window.layerforge.viewport.internals;
  const at = partsGroup.position.clone().set(...p);
  camera.position.copy(at).add(partsGroup.position.clone().set(n[0] + 0.1, n[1] - 0.05, n[2] + 0.2).multiplyScalar(120));
  orbit.target.copy(at); orbit.update(); camera.updateMatrixWorld();
  const v = at.clone().project(camera), r = dom.getBoundingClientRect();
  return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
}, [p, n]);

test('with the mouse: type, click, change, move, a second one, Esc', async ({ app }) => {
  await inPage(app, 'open', [can]);
  await show3d(app);
  await app.keyboard.press('t');
  const panel = app.locator('#sel3d'), body = app.locator('body');
  const texts = async () => (await inPage(app, 'shapesNow')).filter((s) => s.type === 'text');
  await panel.getByLabel('Words').fill('JAM');
  const [x, y] = await look(app, [0, -20, 14], [0, -1, 0]);
  await app.mouse.move(x, y);
  await app.mouse.click(x, y);
  await expect(body).toContainText('Added “JAM”');
  let [s] = await texts();
  expect(s.onFace).toMatchObject({ style: 'raised', slope: 0, turn: 0 });
  expect(s.onFace.r).toBeCloseTo(20, 3);
  await builtIn3d(app);

  // Typing changes it in place and keeps the cursor.
  const words = panel.getByLabel('Words');
  await words.click();
  await words.press('End');
  await words.pressSequentially('MY', { delay: 60 });
  await expect.poll(async () => (await texts())[0].params.text).toBe('JAMMY');
  await expect(words).toBeFocused();
  await words.press('Escape');
  await panel.getByLabel('Height').fill('2'); await panel.getByLabel('Height').press('Enter');
  await expect.poll(async () => (await texts())[0].thickness).toBe(2.2);
  await panel.getByLabel('Style').selectOption('cut');
  await expect.poll(async () => (await texts())[0].cut).toBe(true);
  await panel.getByLabel('Style').selectOption('raised');
  await panel.getByLabel('Angle').fill('15'); await panel.getByLabel('Angle').press('Enter');
  await expect.poll(async () => (await texts())[0].onFace.turn).toBeCloseTo(-15, 2);
  // Upright it would reach below the plate: refused, and the field goes back.
  await panel.getByLabel('Angle').fill('90'); await panel.getByLabel('Angle').press('Enter');
  await expect(body).toContainText('below the build plate');
  await expect(panel.getByLabel('Angle')).toHaveValue('15');
  await panel.getByLabel('Angle').fill('0'); await panel.getByLabel('Angle').press('Enter');
  await expect.poll(async () => (await texts())[0].onFace.turn).toBeCloseTo(0, 2);
  await builtIn3d(app);

  // Moving it by clicking on its own letters keeps it on the can.
  const before = (await texts())[0];
  await app.mouse.click(x + 6, y - 4);
  await expect(body).toContainText('Changed “JAMMY”');
  const all = await texts();
  expect(all).toHaveLength(1);
  const mid = Math.hypot(all[0].x, all[0].y);
  expect(mid).toBeCloseTo(Math.hypot(before.x, before.y), 2);
  expect(all[0].x).not.toBeCloseTo(before.x, 1);

  await app.keyboard.press('Escape');
  await panel.getByLabel('Words').fill('LID');
  await app.mouse.click(...await look(app, [0, 0, 24], [0, 0, 1]));
  await expect(body).toContainText('Added “LID”');
  expect((await texts()).map((t) => t.onFace.r === 0)).toEqual([false, true]);
  await app.keyboard.press('Escape');
  await app.keyboard.press('Escape');
  await expect(app.locator('[data-tool3d="select"]')).toHaveClass(/active/);
  await builtIn3d(app);
  expect((await inPage(app, 'build')).problems).toEqual([]);
});

test('warns when it hangs over the edge, and when its color won\'t show', async ({ app }) => {
  await inPage(app, 'open', [{ ...block, width: 12 }]);
  await show3d(app);
  await app.keyboard.press('t');
  const panel = app.locator('#sel3d');
  await panel.getByLabel('Words').fill('Wide words');
  const spot = await look(app, [0, -20, 10], [0, -1, 0]);
  await app.mouse.click(...spot);
  await expect(app.locator('body')).toContainText('hangs over the edge');
  await app.keyboard.press('Escape');
  await inPage(app, 'open', [{ ...block, colorId: 'white' }]);
  await builtIn3d(app);
  await panel.getByLabel('Words').fill('Hi');
  await panel.getByLabel('Style').selectOption('flush');
  await app.mouse.click(...await look(app, [0, -20, 10], [0, -1, 0]));
  await expect(app.locator('body')).toContainText('it won\'t show');
});

test('in 2D it is drawn from above, and can be laid flat', async ({ app }) => {
  // On top of a cylinder that lies down: bent, but not tilted.
  await inPage(app, 'open', [{ ...can, ownThickness: 60, tilt: { x: 0, y: 90 } }]);
  const r = await inPage(app, 'roundFace', [0, 0, 40], [0, 0, 1]);
  await inPage(app, 'faceText', 'Hi', {}, { point: r.point, normal: r.normal, curve: r.curve });
  await expect(app.locator('#propsPanel')).toContainText('on a face');
  await app.locator('#propsPanel textarea').fill('Hello');
  await expect.poll(async () => (await inPage(app, 'shapesNow'))[1].params.text).toBe('Hello');
  expect((await inPage(app, 'build')).problems).toEqual([]);
  await app.getByRole('button', { name: 'Lay it flat' }).click();
  expect((await inPage(app, 'shapesNow'))[1].onFace).toBeUndefined();
});
