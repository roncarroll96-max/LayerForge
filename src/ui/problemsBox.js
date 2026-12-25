// Printing problems, shown over the 3D view whenever the last build found any (whichever side
// panel tab is open). Click one to select its shape, or Edit in 2D for what is fixed there (text,
// outlines); click the heading to fold the list.
import { appState, setState, subscribe } from '../core/appState.js';
import { getShape, setSelection } from '../core/document.js';
import { setStatus } from './shell.js';

export function initProblemsBox(host, { showProperties }) {
  const box = document.createElement('details');
  box.className = 'problems';
  box.open = true;
  const head = document.createElement('summary');
  head.title = 'Things to check before printing. You can still export.';
  const list = document.createElement('div');
  list.className = 'problem-list';
  box.append(head, list);

  function select({ id, ids = [id], name }, mode) {
    const there = ids.filter((i) => getShape(i)); // some may be deleted since the last build
    if (!there.length) return;
    setSelection(there);
    if (!appState.selection.length) { setStatus(`${name}: on a locked layer. Unlock the layer to select it`, true); return; }
    if (mode) setState({ mode });
    showProperties();
  }

  let shown = '';
  function render() {
    const problems = appState.preview.problems || [];
    const key = JSON.stringify(problems);
    if (key === shown) return; // keeps the scroll position and focus while edits rebuild the model
    shown = key;
    if (!problems.length) { box.remove(); return; }
    head.textContent = `Printing problems (${problems.length})`;
    const button = (className, text, title, onClick) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className, textContent: text, title });
      b.addEventListener('click', onClick);
      return b;
    };
    list.replaceChildren(...problems.map((pr) => {
      const row = document.createElement('div');
      row.className = 'problem-row';
      row.append(
        button('problem-item', `${pr.name} ${pr.message}`, 'Select this shape and show its settings', () => select(pr)),
        button('mini-btn', 'Edit in 2D', 'Select this shape in the 2D view, to change its text or outline', () => select(pr, 'design2d')),
      );
      return row;
    }));
    if (!box.isConnected) host.append(box);
  }
  subscribe((s, patch) => { if ('preview' in patch) render(); });
  render();
}
