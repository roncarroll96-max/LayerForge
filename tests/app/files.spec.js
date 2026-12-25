// Saving, opening and exporting.
import fs from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { drawTwoShapes, expect, inPage, state, test } from './helpers.js';

const download = async (page, start) => {
  const [file] = await Promise.all([page.waitForEvent('download'), start()]);
  return { path: await file.path(), name: file.suggestedFilename() };
};

test('a saved project can be opened again', async ({ app }, info) => {
  app.on('dialog', (d) => d.accept(d.defaultValue())); // asks for a name
  await drawTwoShapes(app);
  const before = (await state(app)).shapes;
  const { path } = await download(app, () => app.keyboard.press('Control+s'));
  const file = info.outputPath('saved.lfp');
  fs.copyFileSync(path, file);
  await app.evaluate(() => window.layerforge.newDocument());
  expect((await state(app)).shapes).toEqual([]);
  await app.setInputFiles('#openFileInput', file);
  await expect.poll(async () => (await state(app)).shapes).toEqual(before);
});

test('Export 3MF writes one part per filament', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'a', width: 40 }, { id: 'b', layer: 1, colorId: 'red' }, { id: 'c', layer: 1, x: 15, colorId: 'red' }]);
  const { path, name } = await download(app, () => app.click('#btnExport'));
  expect(name).toMatch(/\.3mf$/);
  const files = unzipSync(fs.readFileSync(path));
  expect(strFromU8(files['3D/3dmodel.model']).match(/<mesh>/g)).toHaveLength(2);
  await expect(app.locator('#statusText')).toHaveText(/export/i);
});

test('Export warns about problems and can be called off', async ({ app }) => {
  await inPage(app, 'open', [{ id: 'Plate' }, { id: 'Badge', layer: 1, x: 100 }]);
  let asked = '';
  app.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await app.click('#btnExport');
  await expect(app.locator('#statusText')).toHaveText('Export cancelled');
  expect(asked).toContain('Badge is floating');
  app.once('dialog', (d) => d.accept());
  await download(app, () => app.click('#btnExport'));
});
