// App shell wiring: mode tabs, side-panel sections and the status line.
import { appState, setState, subscribe } from '../core/appState.js';
import { createLogger } from '../core/log.js';

const log = createLogger('shell');
let statusTimer = null;

export function initShell() {
  document.getElementById('appVersion').textContent = `v${appState.version}`;

  const tabs = [...document.querySelectorAll('.mode-tab')];
  const views = [...document.querySelectorAll('.view')];
  const sections = [...document.querySelectorAll('.side-section')];
  for (const tab of tabs) tab.addEventListener('click', () => setState({ mode: tab.dataset.mode }));

  function showMode() {
    for (const t of tabs) t.setAttribute('aria-selected', String(t.dataset.mode === appState.mode));
    for (const v of views) v.classList.toggle('active', v.dataset.view.split(' ').includes(appState.mode));
    for (const s of sections) s.hidden = !s.dataset.for.split(' ').includes(appState.mode);
  }
  subscribe((state, patch) => { if ('mode' in patch) { showMode(); log.info(`mode: ${state.mode}`); } });
  showMode();
}

// Short messages (saved, opened, errors) show for a few seconds, then the tool hint returns.
let hint = '';
export function setHint(text) {
  hint = text;
  if (!statusTimer) render(hint, false);
}

export function setStatus(text, isError = false) {
  render(text, isError);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { statusTimer = null; render(hint, false); }, isError ? 8000 : 4000);
}

function render(text, isError) {
  const el = document.getElementById('statusText');
  el.textContent = text;
  el.title = text;
  el.classList.toggle('err', isError);
}

export function setEngineStatus(text, state) {
  const el = document.getElementById('engineStatus');
  el.textContent = text;
  el.dataset.state = state;
}

export function setCursorPos(pt) {
  document.getElementById('cursorPos').textContent = pt ? `X ${pt[0].toFixed(1)}  Y ${pt[1].toFixed(1)} mm` : '';
}
