// Font registry. Three kinds of font:
//   built-in  — free fonts shipped with LayerForge (work offline, on every computer)
//   installed — fonts on this computer, via the browser's Local Font Access permission
//               (Chrome and Edge; asked once, when you click "Use my installed fonts")
//   file      — a .ttf / .otf / .woff file you load for this session
// A font reference saved in a shape: { source, key, family, style }.
import { setState, appState } from '../core/appState.js';
import { createLogger } from '../core/log.js';
import robotoRegular from '@fontsource/roboto/files/roboto-latin-400-normal.woff?url';
import robotoItalic from '@fontsource/roboto/files/roboto-latin-400-italic.woff?url';
import robotoBold from '@fontsource/roboto/files/roboto-latin-700-normal.woff?url';
import robotoBoldItalic from '@fontsource/roboto/files/roboto-latin-700-italic.woff?url';
import bebas from '@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff?url';
import pacifico from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff?url';

const log = createLogger('fonts');

const BUILTIN = [
  { family: 'Roboto', style: 'Regular', url: robotoRegular },
  { family: 'Roboto', style: 'Bold', url: robotoBold },
  { family: 'Roboto', style: 'Italic', url: robotoItalic },
  { family: 'Roboto', style: 'Bold Italic', url: robotoBoldItalic },
  { family: 'Bebas Neue', style: 'Regular', url: bebas },
  { family: 'Pacifico', style: 'Regular', url: pacifico },
];

// key -> { source, key, family, style, load: () => Promise<ArrayBuffer> }
const registry = new Map();
const parsed = new Map(); // key -> Promise<opentype.Font>

for (const f of BUILTIN) {
  const key = `builtin:${f.family}:${f.style}`;
  registry.set(key, { source: 'builtin', key, family: f.family, style: f.style, load: () => fetch(f.url).then((r) => r.arrayBuffer()) });
}

export const DEFAULT_FONT = { source: 'builtin', key: 'builtin:Roboto:Bold', family: 'Roboto', style: 'Bold' };

const bump = () => setState({ fontsVersion: (appState.fontsVersion || 0) + 1 });

export const localFontsSupported = () => typeof window.queryLocalFonts === 'function';
let localLoaded = false;
export const localFontsLoaded = () => localLoaded;

// Lists families with their styles, grouped by source (built-in first).
export function listFamilies() {
  const fams = new Map();
  for (const f of registry.values()) {
    const id = `${f.source}:${f.family}`;
    if (!fams.has(id)) fams.set(id, { source: f.source, family: f.family, styles: [] });
    fams.get(id).styles.push({ style: f.style, key: f.key });
  }
  const order = { builtin: 0, file: 1, local: 2 };
  return [...fams.values()].sort((a, b) => order[a.source] - order[b.source] || a.family.localeCompare(b.family));
}

export function fontAvailable(ref) {
  return !!ref && registry.has(ref.key);
}

export function fontRefFor(key) {
  const f = registry.get(key);
  return f ? { source: f.source, key: f.key, family: f.family, style: f.style } : null;
}

// Asks the browser for the installed fonts (needs a click; the browser shows a permission prompt
// the first time). Returns the number of fonts found.
export async function loadInstalledFonts() {
  if (!localFontsSupported()) throw new Error('This browser cannot list installed fonts. Use Chrome or Edge, or load a font file.');
  const fonts = await window.queryLocalFonts();
  for (const fd of fonts) {
    const key = `local:${fd.postscriptName}`;
    if (!registry.has(key)) {
      registry.set(key, {
        source: 'local', key, family: fd.family, style: fd.style,
        load: () => fd.blob().then((b) => b.arrayBuffer()),
      });
    }
  }
  localLoaded = true;
  log.info(`installed fonts: ${fonts.length}`);
  bump();
  return fonts.length;
}

// Loads the installed-font list without a prompt if permission was given before.
export async function restoreInstalledFonts() {
  try {
    if (!localFontsSupported() || !navigator.permissions) return;
    const status = await navigator.permissions.query({ name: 'local-fonts' });
    if (status.state === 'granted') await loadInstalledFonts();
  } catch (err) {
    log.warn('could not restore installed fonts', err.message);
  }
}

// A font file chosen by the user; available until the page is closed.
export async function loadFontFile(file) {
  const buffer = await file.arrayBuffer();
  const font = await parseFont(buffer);
  const family = font.names.fontFamily?.en || font.names.preferredFamily?.en || file.name.replace(/\.[^.]+$/, '');
  const style = font.names.fontSubfamily?.en || 'Regular';
  const key = `file:${family}:${style}`;
  registry.set(key, { source: 'file', key, family, style, load: async () => buffer });
  parsed.set(key, Promise.resolve(font));
  bump();
  return fontRefFor(key);
}

async function parseFont(buffer) {
  const mod = await import('opentype.js');
  const opentype = mod.default || mod;
  return opentype.parse(buffer);
}

// The parsed font for a reference (cached). Throws if the font isn't on this computer.
export function getFont(ref) {
  const entry = ref && registry.get(ref.key);
  if (!entry) return Promise.reject(new Error(`The font "${ref?.family} ${ref?.style}" isn't available on this computer`));
  if (!parsed.has(ref.key)) {
    const p = entry.load().then(parseFont);
    p.catch(() => parsed.delete(ref.key));
    parsed.set(ref.key, p);
  }
  return parsed.get(ref.key);
}
