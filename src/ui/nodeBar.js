// The Node Editing toolbar: shown while the node tool (A) is on. Each button works on the selected
// nodes of the path being edited:
//   node buttons (delete, smooth, corner, break) on every selected node;
//   line buttons (add node, delete line, line to curve, curve to line) on the lines between two
//   selected neighbouring nodes. With one node selected, Add node works on the line that starts
//   at it, and the two convert buttons on both lines that meet at it.
// The same edits are on the node tool's keys and right-click menu (nodeEdits.js).
import { appState, subscribe } from '../core/appState.js';
import { beginGesture, endGesture } from '../core/document.js';
import { editablePath, editNodes, addNodesBetweenSelected } from '../core/nodeCommands.js';
import { runNodeAction } from '../core/nodeEdits.js';
import { isCurve } from '../core/pathNodes.js';
import { setStatus } from './shell.js';

// 24×24 icons: the outline in the button color, nodes as small squares, green to add, red to
// remove or cut, blue for a smooth node.
const ICONS = {
  add: '<path d="M3 20C5 12 9 7 16 5"/><rect class="nb-node" x="6.5" y="11.5" width="4" height="4"/><path class="nb-add" d="M18 13v7M14.5 16.5h7"/>',
  deleteNode: '<path d="M3 20C5 12 9 7 16 5"/><rect class="nb-node" x="6.5" y="11.5" width="4" height="4"/><path class="nb-cut" d="M14.5 16.5h7"/>',
  deleteLine: '<path d="M3 21c1-2.5 2-4 3.5-5.5M15.5 7.5C17 6.5 19 5.5 21 5"/><path class="nb-cut" d="M11 7.5v8M7.5 9.5l7 4M14.5 9.5l-7 4"/>',
  smooth: '<path d="M3 19C6 9 18 9 21 19"/><path class="nb-handle" d="M4 11.5h16"/><circle class="nb-smooth" cx="12" cy="11.5" r="2.4"/>',
  corner: '<path d="M3 19L12 7.5 21 19"/><rect class="nb-corner" x="9.8" y="4.8" width="4.4" height="4.4"/>',
  break: '<path d="M3 20c2-5 4-7 6.5-8.5M14.5 9.5C17 8 19 6 21 4"/><path class="nb-cut" d="M9.5 6.5l5 7M14.5 6.5l-5 7"/>',
  toCurve: '<path d="M4 20C4 11 11 4 20 4"/><rect class="nb-node" x="2" y="18" width="4" height="4"/><rect class="nb-node" x="18" y="2" width="4" height="4"/>',
  toLine: '<path d="M4 20L20 4"/><rect class="nb-node" x="2" y="18" width="4" height="4"/><rect class="nb-node" x="18" y="2" width="4" height="4"/>',
};

const BUTTONS = [
  { id: 'add', label: 'Add a node on the selected line', key: 'I', needs: 'line' },
  { id: 'deleteNode', label: 'Delete node', key: 'D', needs: 'node' },
  { id: 'deleteLine', label: 'Delete the line or curve between two selected nodes', key: 'D on a line', needs: 'pair' },
  { id: 'smooth', label: 'Smooth node', key: 'S', needs: 'node' },
  { id: 'corner', label: 'Convert smooth node to corner node', key: 'C', needs: 'node' },
  { id: 'break', label: 'Break shape at node', key: 'B', needs: 'one' },
  { id: 'toCurve', label: 'Convert line to curve', key: 'S on a line', needs: 'line' },
  { id: 'toLine', label: 'Convert curve to line', key: 'L', needs: 'line' },
];

// The lines (segment indices) the line buttons work on. mode 'pairs': only lines with both end
// nodes selected; 'after': with one node selected, the line that starts at it; 'both': with one
// node selected, both lines that meet at it.
function selectedLines(shape, mode = 'after') {
  const n = editNodes(shape).length;
  const closed = !!shape.params.closed;
  const sel = new Set(appState.nodeSelection);
  const lines = [];
  for (let k = 0; k < (closed ? n : n - 1); k++) if (sel.has(k) && sel.has((k + 1) % n)) lines.push(k);
  if (lines.length || mode === 'pairs' || sel.size !== 1) return lines;
  const [k] = sel;
  if (mode === 'both') {
    const before = closed || k > 0 ? [(k - 1 + n) % n] : [];
    const after = closed || k < n - 1 ? [k] : [];
    return [...new Set([...before, ...after])];
  }
  if (closed || k < n - 1) return [k];
  return k > 0 ? [k - 1] : []; // the last node of a line: the line before it
}

// Why a button can't run now ('' = it can).
function reason(btn) {
  const shape = editablePath();
  if (!shape) return 'Select a path with the node tool first (click a shape to turn it into one)';
  const count = appState.nodeSelection.length;
  if (!count) return 'Select nodes first: click one, Shift+click for more, or drag a box';
  switch (btn.needs) {
    case 'one': return count === 1 ? '' : 'Select just one node';
    case 'pair': return selectedLines(shape, 'pairs').length === 1 ? '' : 'Select the two nodes at the ends of one line';
    case 'line': {
      const lines = selectedLines(shape, btn.id === 'add' ? 'after' : 'both');
      if (!lines.length) return 'Select two neighbouring nodes, or one node';
      if (btn.id === 'toLine' || btn.id === 'toCurve') {
        const nodes = editNodes(shape);
        const curved = lines.some((k) => isCurve(nodes[k], nodes[(k + 1) % nodes.length]));
        if (btn.id === 'toLine' && !curved) return 'The selected lines are already straight';
        if (btn.id === 'toCurve' && lines.every((k) => isCurve(nodes[k], nodes[(k + 1) % nodes.length]))) return 'The selected lines are already curves';
      }
      return '';
    }
    default: return '';
  }
}

// Run one button. Several lines at once are one undo step.
function run(btn) {
  const why = reason(btn);
  if (why) { setStatus(why, true); return; }
  const shape = editablePath();
  const first = { kind: 'node', k: appState.nodeSelection[0] };
  const onLines = (action) => {
    const lines = selectedLines(shape, 'both');
    beginGesture();
    let msg = '';
    for (const k of lines) msg = runNodeAction(action, { kind: 'segment', k, t: 0.5 }) || msg;
    endGesture();
    return msg;
  };
  let msg = '';
  switch (btn.id) {
    case 'add': msg = addNodesBetweenSelected(); break;
    case 'deleteNode': msg = runNodeAction('delete', first); break;
    case 'deleteLine': msg = runNodeAction('delete', { kind: 'segment', k: selectedLines(shape, 'pairs')[0], t: 0.5 }); break;
    case 'smooth': msg = runNodeAction('smooth', first); break;
    case 'corner': msg = runNodeAction('corner', first); break;
    case 'break': msg = runNodeAction('break', first); break;
    case 'toCurve': msg = onLines('smooth'); break;
    case 'toLine': msg = onLines('line'); break;
    default: break;
  }
  if (msg) setStatus(msg);
}

export function initNodeBar(viewEl) {
  const bar = document.createElement('div');
  bar.className = 'tool-strip node-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Node editing');
  bar.hidden = true;
  const buttons = BUTTONS.map((btn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tool-btn';
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[btn.id]}</svg>`;
    b.setAttribute('aria-label', btn.label);
    b.addEventListener('click', () => run(btn));
    bar.appendChild(b);
    return { btn, el: b };
  });
  viewEl.appendChild(bar);

  function refresh() {
    bar.hidden = appState.tool !== 'node';
    if (bar.hidden) return;
    for (const { btn, el } of buttons) {
      const why = reason(btn);
      el.classList.toggle('unavailable', !!why);
      el.title = `${btn.label} (${btn.key})${why ? `\nNot available: ${why}` : ''}`;
    }
  }
  subscribe((s, patch) => {
    if ('tool' in patch || 'selection' in patch || 'nodeSelection' in patch || 'nodeContour' in patch || 'docVersion' in patch) refresh();
  });
  refresh();
  return bar;
}
