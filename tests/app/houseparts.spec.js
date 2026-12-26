// Ready-made hooks, brackets and boxes: right sizes and volumes, screws that go through, lids that fit.
import { builtIn3d, expect, inPage, show3d, test } from './helpers.js';

const PI = Math.PI;
const near = (a, b, by = 0.004) => expect(Math.abs(a - b), `${a} for ${b}`).toBeLessThan(Math.abs(b) * by + 0.01);
const whole = (r, from = 0) => { expect(r.problems).toEqual([]); expect(r.floating).toEqual([]); const c = r.colors.white; expect(c.openEdges).toBe(0); expect(Math.abs(c.box[2] - from)).toBeLessThan(0.002); return c; };
const size = (c) => [0, 1, 2].map((k) => c.box[k + 3] - c.box[k]);
const HEAD = { M3: 6.9, M4: 9.2, M5: 11.4, M6: 13.6 }, HOLE = { M3: 3.4, M4: 4.5, M5: 5.5, M6: 6.6 };
// What a countersunk hole takes out of a plate.
const sunk = (m, t) => { const R = HEAD[m] / 2, r = HOLE[m] / 2, h = R - r; return (PI * h * (R * R + R * r + r * r)) / 3 + PI * r * r * (t - h); };
const rounded = (w, d, r) => w * d - (4 - PI) * r * r;

test('hooks', async ({ model }) => {
  for (const o of [{ gap: 20, plate: 50, broad: 15, thick: 5, screw: 'M4' }, { gap: 8, plate: 40, broad: 12, thick: 4, screw: 'M3' }, { gap: 60, plate: 90, broad: 25, thick: 8, screw: 'M6' }]) {
    const { gap, plate, broad, thick: t, screw } = o;
    await model.open([]);
    expect(await model.makeProblem('hook', o)).toBe('');
    await model.addThreaded('hook', o);
    const area = plate * t + (PI / 2) * ((gap / 2 + t) ** 2 - (gap / 2) ** 2) + (gap / 2) * t + (PI / 8) * t * t;
    for (const quality of ['preview', 'export']) {
      const c = whole(await model.build(quality));
      near(c.volume, area * broad - 2 * sunk(screw, t), 0.006);
      size(c).forEach((v, k) => near(v, [2 * t + gap, plate + gap / 2 + t, broad][k]));
    }
    // Straight through both holes, from in front of the tip to the wall; solid next to them.
    const holes = (await model.shapesNow()).filter((s) => s.cut && s.name === 'Hole');
    expect(holes).toHaveLength(2);
    const x0 = -(2 * t + gap) / 2;
    for (const h of holes) expect((await model.solidAt(Array.from({ length: 40 }, (_, i) => [x0 + 0.05 + (i / 40) * (2 * t + gap), h.y + 0.02, broad / 2 + 0.02]))).some(Boolean)).toBe(false);
    for (const h of holes) expect(await model.solidAt([[x0 + 0.2, h.y + HOLE[screw], broad / 2], [x0 + 0.2, h.y, 1]])).toEqual([true, true]);
  }
  expect(await model.makeProblem('hook', { gap: 20, plate: 30, broad: 15, thick: 5, screw: 'M4' })).toContain('back must be at least');
  expect(await model.makeProblem('hook', { gap: 20, plate: 50, broad: 15, thick: 2, screw: 'M4' })).toContain('thick');
  expect(await model.makeProblem('hook', { gap: 20, plate: 50, broad: 9, thick: 5, screw: 'M4' })).toContain('at least 11.2 mm');
  // The sizes it asks for are enough.
  const least = Number((await model.makeProblem('hook', { gap: 20, plate: 30, broad: 15, thick: 5, screw: 'M4' })).match(/\d+/)[0]);
  expect(await model.makeProblem('hook', { gap: 20, plate: least, broad: 15, thick: 5, screw: 'M4' })).toBe('');
});

test('brackets', async ({ model }) => {
  for (const [o, n] of [[{ legA: 60, legB: 60, broad: 25, thick: 4, screw: 'M4' }, 4], [{ legA: 100, legB: 30, broad: 30, thick: 6, screw: 'M5' }, 3], [{ legA: 25, legB: 25, broad: 15, thick: 3, screw: 'M3' }, 2]]) {
    const { legA: a, legB: b, broad, thick: t, screw } = o;
    await model.open([]);
    expect(await model.makeProblem('bracket', o)).toBe('');
    await model.addThreaded('bracket', o);
    expect((await model.shapesNow()).filter((s) => s.name === 'Hole')).toHaveLength(n);
    for (const quality of ['preview', 'export']) {
      const c = whole(await model.build(quality));
      near(c.volume, (a * t + (b - t) * t) * broad + ((a - t) * 0.8 * (b - t) * 0.8 * t) / 2 - n * sunk(screw, t), 0.006);
      size(c).forEach((v, k) => near(v, [a, b, broad][k]));
    }
  }
  expect(await model.makeProblem('bracket', { legA: 60, legB: 12, broad: 25, thick: 4, screw: 'M4' })).toContain('Both legs');
});

test('boxes, with rooms, and lids that fit', async ({ model }) => {
  const base = { long: 80, wide: 50, deep: 30, wall: 2, corner: 5, cols: 1, rows: 1, room: 0.15 };
  for (const more of [{}, { corner: 0 }, { cols: 3, rows: 2 }, { cols: 3, corner: 0 }, { cols: 3, rows: 2, corner: 2 }, { long: 30, wide: 60, corner: 12, wall: 1.2, room: 0.3 }, { long: 6, wide: 6, deep: 5, corner: 1, wall: 1 }]) {
    const o = { ...base, ...more }, { long: l, wide: w, deep, wall: t, corner, cols, rows, room } = o;
    await model.open([]);
    expect(await model.makeProblem('box', o)).toBe('');
    await model.addThreaded('box', o);
    const inner = Math.max(0, corner - t), lip = Math.min(4, deep * 0.4), W = l + 2 * t, D = w + 2 * t, rim = Math.max(1.2, t);
    const rw = (l - (cols - 1) * t) / cols, rd = (w - (rows - 1) * t) / rows, top = lip + 0.5;
    const body = rounded(W, D, corner) * (deep + t) - (cols * rows === 1 ? rounded(l, w, inner) * deep : rounded(l, w, inner) * top + cols * rows * rounded(rw, rd, inner) * (deep - top));
    const [iw, id] = [l - 2 * room, w - 2 * room], hollow = Math.min(iw, id) - 2 * rim > 2 ? rounded(iw - 2 * rim, id - 2 * rim, Math.max(0, inner - room - rim)) : 0;
    const lid = rounded(W, D, corner) * t + (rounded(iw, id, Math.max(0, inner - room)) - hollow) * lip;
    for (const quality of ['preview', 'export']) near(whole(await model.build(quality)).volume, body + lid);
    // Turn the lid over and put it on: with its extra room it touches nowhere, and without any it would be
    // snug. (One at a time: a cutter also cuts what is put in its way.)
    const all = await model.shapesNow(), box = all.find((s) => s.name === 'Box'), plate = all.find((s) => s.name === 'Lid');
    const lids = all.filter((s) => s.groupId === plate.groupId), rest = all.filter((s) => s.groupId === box.groupId);
    const pts = [];
    for (let i = 0; i < 60; i++) for (let k = 0; k < 9; k++) for (const e of [0.05, 0.25, 0.6, 2.5]) {
      const a = (i / 60) * 2 * PI + 0.003, f = Math.min((l / 2 + 0.3 - e) / Math.abs(Math.cos(a)), (w / 2 + 0.3 - e) / Math.abs(Math.sin(a)));
      pts.push([f * Math.cos(a), f * Math.sin(a), deep + t - lip - 0.7 + (k * (lip + 1)) / 8 + 0.013]);
    }
    const alone = async (list, move) => { await model.open(list.map((s) => ({ ...s, groupId: null, layer: 0, lift: s.z }))); await move?.(); return model.solidAt(pts); };
    const home = (s, o2) => ({ ...s, x: s.x - o2.x, y: s.y - o2.y });
    const inBox = await alone(rest.map((s) => home(s, box)));
    const inLid = await alone(lids.map((s) => home(s, plate)), async () => {
      const ids = lids.map((s) => s.id);
      await model.arrange('mirror3d', ids, 'z');
      const down = (await model.shapesNow()).find((s) => s.id === plate.id);
      await model.transform('moveShapes3d', ids, { dz: deep + t - down.z });
      near(whole({ ...(await model.build('export')), problems: [], floating: [] }, deep + t - lip).volume, lid);
    });
    expect(inBox.some(Boolean) && inLid.some(Boolean)).toBe(true);
    expect(pts.filter((_, i) => inBox[i] && inLid[i])).toEqual([]);
  }
  expect(await model.makeProblem('box', { ...base, cols: 30 })).toContain('at least 5 mm');
  expect(await model.makeProblem('box', { ...base, cols: 1.5 })).toContain('whole number');
  expect(await model.makeProblem('box', { ...base, corner: 40 })).toContain('at most 27 mm');
  expect(await model.makeProblem('box', { ...base, corner: -1 })).toContain('corners');
});

test('the window keeps each part\'s own sizes; one undo; everything moves together', async ({ app }) => {
  await show3d(app);
  await inPage(app, 'open', []);
  const dlg = app.locator('dialog[open]'), start = () => app.getByRole('button', { name: 'Ready-made…' }).click();
  await start();
  await expect(dlg.getByLabel('Make')).toHaveValue('hook');
  await dlg.getByLabel('Opening').fill('30');
  await dlg.getByLabel('Make').selectOption('box');
  await expect(dlg.getByLabel('Opening')).toBeHidden();
  await dlg.getByLabel('Rooms across').fill('2');
  await dlg.getByLabel('Inside height').fill('');
  await expect(dlg.getByRole('button', { name: 'Add' })).toBeDisabled();
  await dlg.getByLabel('Inside height').fill('20');
  await dlg.getByRole('button', { name: 'Add' }).click();
  await expect(app.locator('body')).toContainText('Added Box and Lid');
  await builtIn3d(app);
  expect(await inPage(app, 'shapesNow')).toHaveLength(7);
  await start();
  await expect(dlg.getByLabel('Rooms across')).toHaveValue('2');
  await dlg.getByLabel('Make').selectOption('jar');
  await expect(dlg.getByLabel('Inside Ø')).toHaveValue('40');
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await app.keyboard.press('Control+z');
  expect(await inPage(app, 'shapesNow')).toEqual([]);
});
