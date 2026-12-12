import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built app works from any folder or a GitHub Pages sub-path.
  base: './',
  worker: { format: 'es' },
  optimizeDeps: {
    // The CAD engine ships its own WebAssembly loader; don't pre-bundle it.
    exclude: ['replicad-opencascadejs'],
  },
  server: { port: 5180, strictPort: true },
});
