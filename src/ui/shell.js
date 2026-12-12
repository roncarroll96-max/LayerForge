// App shell wiring: mode tabs, palette swatches and the status line.
import { appState, setState, subscribe } from '../core/appState.js';
import { PALETTES } from '../core/palettes.js';
import { createLogger } from '../core/log.js';

const log = createLogger('shell');

export function initShell() {
  document.getElementById('appVersion').textContent = `v${appState.version}`;

  const tabs = [...document.querySelectorAll('.mode-tab')];
  const views = [...document.querySelectorAll('.view')];
  for (const tab of tabs) {
    tab.addEventListener('click', () => setState({ mode: tab.dataset.mode }));
  }

  function showMode() {
    for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.mode === appState.mode));
    for (const v of views) v.classList.toggle('active', v.dataset.view === appState.mode);
  }
  subscribe((state, patch) => { if ('mode' in patch) { showMode(); log.info(`mode: ${state.mode}`); } });
  showMode();

  renderSwatches();
}

function renderSwatches() {
  const box = document.getElementById('swatches');
  box.replaceChildren();
  for (const color of PALETTES[0].colors) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.background = color.hex;
    b.title = `${PALETTES[0].name} · ${color.name}`;
    b.addEventListener('click', () => setState({ currentFilament: color.id }));
    box.appendChild(b);
  }
}

export function setStatus(text, isError = false) {
  const el = document.getElementById('statusText');
  el.textContent = text;
  el.classList.toggle('err', isError);
}
