// The Hole tool on sides, slopes and round sides: straight in, and the right amount taken out.
import { builtIn3d, expect, inPage, show3d, test } from './helpers.js';

const disc = (d, h) => (Math.PI / 4) * d * d * h;
const S = Math.SQRT1_2;
const block = { id: 'Block', width: 40, height: 30, ownThickness: 20 };
const pillar = { id: 'P', type: 'ellipse', width: 30, height: 30, ownThickness: 24 };

// Looks at a point from outside, a little askew, and clicks it (in view coordinates).
async function click(app, p, n, off = [0, 0]) {
  const [x, y] = await app.evaluate(([p, n]) => {
    const { camera, orbit, dom, partsGroup } = window.layerforge.viewport.internals;
    const V = partsGroup.position.clone(), at = V.clone().set(...p);
    camera.position.copy(at).add(V.clone().set(n[0] + 0.12, n[1] - 0.1, n[2] + 0.15).multiplyScalar(110));
    orbit.target.copy(at); orbit.update(); camera.updateMatrixWorld();
    const v = at.clone().project(camera), r = dom.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, [p, n]);
  await app.mouse.click(x + off[0], y + off[1]);
}
async function start(app, shapes, { kind = 'plain', d, depth, flip } = {}) {
  await inPage(app, 'open', shapes);
  if (flip) await inPage(app, 'faceDown', true);
  await show3d(app);
  await app.keyboard.press('h');
  const panel = app.locator('#sel3d'), type = async (l, v) => { await panel.getByLabel(l).fill(String(v)); await panel.getByLabel(l).press('Enter'); };
  await panel.getByLabel('For').selectOption(kind);
  if (d) await type('Hole Ø', d);
  if (depth) { await panel.getByLabel('All the way through').uncheck(); await type('Depth', depth); }
}
const built = async (app) => { await builtIn3d(app); const { colors, problems } = await inPage(app, 'build', 'export'); expect(problems).toEqual([]); expect(colors.white.openEdges).toBe(0); return colors.white.volume; };
const near = (a, b, by = 0.02) => expect(Math.abs(a - b), `${a} for ${b}`).toBeLessThan(Math.abs(b) * by);

for (const [name, shapes, p, n, options, out] of [
  ['the side of a box, through', [block], [20, 6, 8], [1, 0, 0], { d: 6 }, disc(6, 40)],
  ['a pocket in its front', [block], [-8, -15, 12], [0, -1, 0], { d: 6, depth: 7 }, disc(6, 7)],
  ['face-down', [block], [20, 6, 8], [1, 0, 0], { d: 6, depth: 7, flip: true }, disc(6, 7)],
  ['a screw head in a side', [block], [20, 6, 9], [1, 0, 0], { kind: 'counterbore' }, disc(3.4, 36.8) + disc(5.7, 3.2)],
  ['a nut in a side', [block], [20, 6, 9], [1, 0, 0], { kind: 'nut' }, disc(3.4, 37.4) + S * Math.sqrt(1.5) * 5.7 ** 2 * 2.6],
  ['a countersunk one', [block], [20, 6, 9], [1, 0, 0], { kind: 'countersink' }, disc(3.4, 38.25) + (Math.PI * 1.75 * (1.7 ** 2 + 1.7 * 3.45 + 3.45 ** 2)) / 3],
  ['a tilted box', [{ ...block, tilt: { x: 0, y: 45 }, lift: 3 }], [14.142 + 7.071 - 7.071 * 0 - 7.071, 3, 0], null, { d: 6, depth: 7 }, disc(6, 7)],
  ['an imported model', [{ id: 'm', model: 'hook', width: 48, height: 36, ownThickness: 32 }], [24, -10, 20], [1, 0, 0], { d: 5 }, disc(5, 12)],
]) {
  test(`${name}`, async ({ app }) => {
    await start(app, shapes, options);
    const before = await built(app);
    if (n) await click(app, p, n);
    else {
      // The middle of its end, wherever the tilt puts it.
      const [{ at, turn }] = await inPage(app, 'centers');
      const dir = turn.map((r) => r[2]), top = at.map((v, i) => v + dir[i] * 10);
      await click(app, top, dir);
    }
    await expect(app.locator('body')).toContainText('straight into the face');
    near(before - (await built(app)), out);
  });
}

test('round sides: aimed at the middle, whatever flat was clicked', async ({ app }) => {
  await start(app, [pillar], { d: 5 });
  const a = 0.61;
  await click(app, [15 * Math.cos(a), 15 * Math.sin(a), 7], [Math.cos(a), Math.sin(a), 0]);
  await expect(app.locator('body')).toContainText('all the way through');
  // Two cylinders crossing: a little less than a plain one of the pillar's width.
  near(disc(30, 24) - (await built(app)), disc(5, 30) * (1 - 2.5 ** 2 / 15 ** 2 / 8), 0.03);
  const along = Array.from({ length: 29 }, (_, i) => [(i - 14) * Math.cos(a), (i - 14) * Math.sin(a), 7]);
  expect((await inPage(app, 'solidAt', along)).some(Boolean)).toBe(false);
  const beside = along.map(([x, y, z]) => [x - 2.6 * Math.sin(a), y + 2.6 * Math.cos(a), z]).slice(2, -2);
  expect((await inPage(app, 'solidAt', beside)).every(Boolean)).toBe(true);
});

test('from inside a tube: no skin left where the wall curves', async ({ app }) => {
  await start(app, [{ id: 'T', type: 'ellipse', width: 34, height: 34, ownThickness: 20, sweep: { profile: 'square', width: 6 } }], { d: 10 });
  const before = await built(app);
  await inPage(app, 'change', 'T', {});
  // Looking down into it from the far rim.
  const [x, y] = await app.evaluate(() => {
    const { camera, orbit, dom, partsGroup } = window.layerforge.viewport.internals;
    const at = partsGroup.position.clone().set(14, 0, 10);
    camera.position.set(-60, 2, 75); orbit.target.copy(at); orbit.update(); camera.updateMatrixWorld();
    const v = at.clone().project(camera), r = dom.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  });
  await app.mouse.click(x, y);
  await expect(app.locator('body')).toContainText('all the way through');
  near(before - (await built(app)), disc(10, 6), 0.05);
  const ring = Array.from({ length: 12 }, (_, i) => [14.0, 4.8 * Math.cos(i), 10 + 4.8 * Math.sin(i)]);
  expect((await inPage(app, 'solidAt', ring)).some(Boolean)).toBe(false);
});

test('catches the middle of a side, and stops at the object clicked', async ({ app }) => {
  await start(app, [block, { ...block, id: 'Other', x: -60, colorId: 'red' }], { d: 6 });
  await click(app, [20, 0, 10], [1, 0, 0], [4, -3]);
  await expect(app.locator('body')).toContainText('straight into the face');
  const { colors } = await inPage(app, 'build', 'export');
  near(24000 - colors.white.volume, disc(6, 40));
  near(colors.red.volume, 24000, 0.0001);
  expect(await inPage(app, 'solidAt', [[0, 0, 10], [0, 2.9, 10], [0, 3.1, 10], [0, 0, 13.1]])).toEqual([false, false, true, true]);
  await app.keyboard.press('Control+z');
  expect(await inPage(app, 'shapesNow')).toHaveLength(2);
});

test('too thin for the head: says so, and changes nothing', async ({ app }) => {
  await start(app, [{ id: 'Wall', width: 2, height: 40, ownThickness: 30 }], { kind: 'counterbore' });
  await click(app, [1, 5, 15], [1, 0, 0]);
  await expect(app.locator('body')).toContainText('only 2 mm thick here');
  expect(await inPage(app, 'shapesNow')).toHaveLength(1);
});

test('a cone: at right angles to its slope', async ({ app }) => {
  await start(app, [{ id: 'K', type: 'ellipse', width: 40, height: 40, ownThickness: 20, form: { kind: 'taper', top: 0 } }], { d: 4, depth: 5 });
  await click(app, [0, -10, 10], [0, -S, S]);
  await expect(app.locator('body')).toContainText('5 mm deep');
  await builtIn3d(app);
  const [, hole] = await inPage(app, 'centers');
  hole.turn.map((r) => r[2]).forEach((v, i) => expect(v).toBeCloseTo([0, -S, S][i], 2));
  const into = (d) => [0, -10 + d * S, 10 - d * S];
  expect(await inPage(app, 'solidAt', [into(0.3), into(4.8), into(5.3)])).toEqual([false, false, true]);
});
