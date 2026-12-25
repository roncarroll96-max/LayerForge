# Tests

    npm test             everything (under a minute)
    npm run test:unit    the quick ones: undo, clipboard, layers, project files… (a second or two)
    npm run test:app     in a real browser: drawing, saving, export, printing problems, 3D models

The first time, get the test browser with `npx playwright install chromium`.

- `unit/` runs plain logic, without a browser.
- `app/` opens LayerForge itself (on its own port, so it can run while you use the app).
  `app/page/model.js` runs inside the page: it builds designs with the app's own code and measures them.

One file only: `npx playwright test floating`. See it happen: add `--headed`.
