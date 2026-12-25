import { defineConfig } from '@playwright/test';

// Tests in a real browser (tests/app): the interface, and the 3D models the CAD engine makes.
const PORT = 5199; // not the app's own port, so the tests can run while you use LayerForge

export default defineConfig({
  testDir: 'tests/app',
  fullyParallel: false, // the tests in one file share a page where they can
  workers: process.env.CI ? 2 : 3,
  retries: process.env.CI ? 1 : 0, // publishing waits for these: one hiccup shouldn't stop it
  timeout: 30_000,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1400, height: 850 }, screenshot: 'only-on-failure' },
  webServer: {
    // Vite itself rather than npx, so that stopping it frees the port. Its one-server-per-project
    // lock guards the cache folder, and the tests have their own (tests/app/vite.config.js).
    command: `node node_modules/vite/bin/vite.js --config tests/app/vite.config.js --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
