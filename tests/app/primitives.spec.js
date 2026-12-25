// The Add bar of the 3D view: each button makes a solid of the right size.
import { builtIn3d, expect, inPage, show3d, state, test } from './helpers.js';

const PI = Math.PI;
const VOLUME = {
  Box: 8000, Cylinder: PI * 2000, Cone: (PI * 2000) / 3, Pyramid: 8000 / 3, Sphere: (4 / 3) * PI * 1000, Dome: (2 / 3) * PI * 1000,
  Tube: PI * (100 - 64) * 20, Ring: 2 * PI * PI * 7.5 * 2.5 ** 2, Wedge: 4000,
};
const HEIGHT = { Dome: 10, Ring: 5 };
const add = async (app, name) => { await app.locator('.add3d-bar').getByRole('button', { name, exact: true }).click(); await builtIn3d(app); };
const built = async (app) => Object.values((await inPage(app, 'build', 'export')).colors)[0];
const start = async (app) => { await inPage(app, 'open', [], [2]); await show3d(app); };

test('every one has the right size and is watertight', async ({ app }) => {
  await start(app);
  for (const [name, volume] of Object.entries(VOLUME)) {
    await add(app, name);
    const { volume: v, box, openEdges } = await built(app);
    expect(Math.abs(v / volume - 1), `${name}: ${v} for ${volume}`).toBeLessThan(0.02);
    [-10, -10, 0, 10, 10, HEIGHT[name] || 20].forEach((want, i) => expect(Math.abs(box[i] - want), `${name}: box ${box}`).toBeLessThan(0.06));
    expect(openEdges, name).toBe(0);
    expect((await state(app)).shapes[0].name).toBe(`${name} 1`);
    await app.keyboard.press('Delete');
  }
});

test('the wedge is a ramp rising to the right', async ({ app }) => {
  await start(app);
  await add(app, 'Wedge');
  expect(await inPage(app, 'solidAt', [[8, 0.1, 15], [-8, 0.1, 15], [-8, 0.1, 1], [8, 9, 1]])).toEqual([true, false, true, true]);
});

test('tubes and rings: outside and wall', async ({ app }) => {
  await start(app);
  const panel = app.locator('#sel3d');
  const type = async (name, v) => { await panel.getByLabel(name).fill(v); await panel.getByLabel(name).press('Enter'); await builtIn3d(app); };
  await add(app, 'Tube');
  await type('Outside Ø', '40');
  await type('Wall width', '3');
  await expect(panel).toContainText('Inside Ø 34 mm');
  let b = await built(app);
  expect(Math.abs(b.volume / (PI * (400 - 289) * 20) - 1)).toBeLessThan(0.01);
  expect(b.box[3]).toBeCloseTo(20, 1);
  await type('Wall width', '25');
  await expect(app.locator('body')).toContainText('leave a hole in the middle');
  await expect(panel.getByLabel('Wall width')).toHaveValue('3');
  await app.keyboard.press('Delete');

  await add(app, 'Ring');
  await type('Wall width', '4');
  b = await built(app);
  expect(b.box[5]).toBeCloseTo(4, 2); // still a round bar
  expect(b.box[3]).toBeCloseTo(10, 1);
});
