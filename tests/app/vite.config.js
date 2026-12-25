import { mergeConfig } from 'vite';
import app from '../../vite.config.js';

// The app's own setup, with a cache folder apart: two dev servers can't share one, and LayerForge
// may well be open while the tests run.
export default mergeConfig(app, { cacheDir: 'node_modules/.vite-tests' });
