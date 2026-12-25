// The Repeat window.
import { expect, inPage, show3d, state, test } from './helpers.js';

const field = (page, name) => page.locator('.repeat-dialog').getByLabel(name);
const spots = async (page) => (await state(page)).shapes.map((s) => [s.x, s.y]);
const open = async (page, ...shapes) => {
  await inPage(page, 'open', shapes);
  await page.keyboard.press('Control+a');
};

test('a grid by gap, then one undo', async ({ app }) => {
  await open(app, { id: 'Plate', width: 20, height: 10 });
  await app.locator('#propsPanel').getByText('Repeat…').click();
  await field(app, 'Across').fill('3');
  await field(app, 'Deep').fill('2');
  await field(app, 'Side to side').fill('5');
  await field(app, 'Front to back').fill('4');
  await expect(app.locator('.repeat-preview use')).toHaveCount(6);
  await app.keyboard.press('Enter');
  await expect(app.locator('.repeat-dialog')).toHaveCount(0);
  expect(await spots(app)).toEqual([[0, 0], [25, 0], [50, 0], [0, 14], [25, 14], [50, 14]]);
  expect((await state(app)).selection).toHaveLength(6);
  await app.keyboard.press('Control+z');
  expect(await spots(app)).toEqual([[0, 0]]);
});

test('switching how spacing is measured keeps the copies where they are', async ({ app }) => {
  await open(app, { id: 'Plate', width: 20 });
  await app.locator('#propsPanel').getByText('Repeat…').click();
  await field(app, 'Side to side').fill('5');
  await field(app, 'Spacing').selectOption('center');
  await expect(field(app, 'Side to side')).toHaveValue('25');
  await field(app, 'Side to side').fill('30');
  await field(app, 'Spacing').selectOption('gap');
  await expect(field(app, 'Side to side')).toHaveValue('10');
});

test('a circle, from the 3D view', async ({ app }) => {
  await open(app, { id: 'Post', type: 'ellipse', width: 6, height: 6, x: 30 });
  await show3d(app);
  await app.locator('#sel3d').getByText('Repeat…').click();
  await app.locator('[data-kind="circle"]').click();
  await expect(field(app, 'Radius')).toHaveValue('30');
  await field(app, 'How many').fill('4');
  await app.locator('.repeat-dialog').getByRole('button', { name: 'Repeat', exact: true }).click();
  expect((await spots(app)).map((p) => p.map((v) => Math.round(v) + 0))).toEqual([[30, 0], [0, 30], [-30, 0], [0, -30]]);
});

test('says what is wrong, and warns about the plate', async ({ app }) => {
  await open(app, { id: 'Plate' });
  await app.locator('#propsPanel').getByText('Repeat…').click();
  const note = app.locator('.repeat-dialog [role="status"]'), ok = app.locator('.repeat-dialog button[type="submit"]');
  await field(app, 'Across').fill('');
  await expect(note).toHaveText('Fill in every number');
  await expect(ok).toBeDisabled();
  await field(app, 'Across').fill('8');
  await expect(note).toContainText('off the build plate');
  await expect(ok).toBeEnabled();
  await app.keyboard.press('Escape');
  await expect(app.locator('.repeat-dialog')).toHaveCount(0);
  expect(await spots(app)).toEqual([[0, 0]]);
});

test('the original stays exactly where it is on its own circle', async ({ app }) => {
  await open(app, { id: 'Post', x: 10, y: 21.234 });
  await app.locator('#propsPanel').getByText('Repeat…').click();
  await app.locator('[data-kind="circle"]').click();
  await field(app, 'How many').press('Enter');
  expect((await spots(app))[0]).toEqual([10, 21.234]);
});
