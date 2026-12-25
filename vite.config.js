import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the built app works from any folder or a GitHub Pages sub-path.
  base: './',
  worker: { format: 'es' },
  optimizeDeps: {
    // These ship their own WebAssembly loaders; don't pre-bundle them.
    exclude: ['replicad-opencascadejs', 'manifold-3d'],
  },
  server: { port: 5180, strictPort: true },
});
