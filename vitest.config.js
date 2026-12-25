import { defineConfig } from 'vitest/config';

// The quick tests: plain logic, no browser (tests/unit). The rest: playwright.config.js.
export default defineConfig({
  test: { include: ['tests/unit/**/*.test.js'], silent: 'passed-only' },
});
