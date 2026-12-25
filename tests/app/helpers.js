import { test as base, expect } from '@playwright/test';

export { expect };

// Opens LayerForge without the tour, and with plain downloads in place of the system's file
// windows, which a test can't press buttons in. Waits for the CAD engine.
export async function openApp(page) {
  await page.addInitScript(() => {
    localStorage.setItem('layerforge.tourDone', '1');
    window.showSaveFilePicker = undefined;
    window.showOpenFilePicker = undefined;
  });
  await page.goto('/');
  await page.waitForFunction(() => window.layerforge?.appState.engine.status === 'ready');
}

// Calls a function of page/model.js in the page.
export const inPage = (page, name, ...args) => page.evaluate(async ([fn, a]) => (await import('/tests/app/page/model.js'))[fn](...a), [name, args]);

export const test = base.extend({
  // `app`: LayerForge, freshly opened. Any error in the page fails the test.
  app: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openApp(page);
    await use(page);
    expect(errors).toEqual([]);
  },
  // `model`: the functions of page/model.js, on one page shared by the tests of a worker (opening
  // the CAD engine takes a second or so, building a small design a few milliseconds).
  model: [async ({ browser }, use, info) => {
    const page = await browser.newPage({ baseURL: info.project.use.baseURL });
    await openApp(page);
    await use(new Proxy({}, { get: (_, name) => (name === 'then' ? undefined : (...args) => inPage(page, name, ...args)) }));
    await page.close();
  }, { scope: 'worker' }],
});

// ---------- the app, as a user sees it ----------
export const state = (page) => page.evaluate(() => {
  const { doc, selection, mode } = window.layerforge.appState;
  return { mode, selection, shapes: doc.shapes.map(({ id, name, type, x, y, groupId }) => ({ id, name, type, x, y, groupId })) };
});

export async function drag(page, x, y, w, h) {
  const box = await page.locator('#canvas2d').boundingBox();
  await page.mouse.move(box.x + x, box.y + y);
  await page.mouse.down();
  await page.mouse.move(box.x + x + w, box.y + y + h, { steps: 4 });
  await page.mouse.up();
}

export async function drawTwoShapes(page) {
  await page.keyboard.press('r');
  await drag(page, 400, 300, 80, 60);
  await page.keyboard.press('e');
  await drag(page, 600, 300, 60, 60);
  await page.keyboard.press('v');
  await expect.poll(async () => (await state(page)).shapes.map((s) => s.type)).toEqual(['rect', 'ellipse']);
}

export async function show3d(page) {
  await page.click('[data-mode="view3d"]');
  await builtIn3d(page);
}
// Waits until the 3D view shows the design as it is now.
export const builtIn3d = (page) => page.waitForFunction(async () => {
  const { appState } = window.layerforge;
  const version = appState.docVersion;
  await new Promise((r) => { setTimeout(r, 300); }); // rebuilds start up to 250 ms after an edit
  return appState.docVersion === version && appState.preview.status === 'ready';
});
