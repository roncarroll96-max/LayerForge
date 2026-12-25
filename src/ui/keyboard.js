// Global keyboard shortcuts. Every shortcut here is also named in a tooltip or the properties panel.
import { appState, setState, is2dMode } from '../core/appState.js';
import {
  deleteSelected, duplicateSelected, selectAll, moveSelectedBy, reorderSelected,
  undo, redo, groupSelected,
} from '../core/document.js';
import { copySelected, cutSelected, pasteShapes } from '../core/clipboard.js';
import { combineSelected, breakApartSelected, alignSelected, centerOnPlate } from '../core/shapeCommands.js';
import { setStatus } from './shell.js';
import { ungroupSelection } from '../text/textCommands.js';
import { runBoolean, openBooleanAssistant } from './booleanTools.js';
import { TOOL_INFO } from '../view2d/tools2d.js';
import { openShortcuts } from './shortcuts.js';
import { isTyping } from '../view2d/canvas2d.js';

export function initKeyboard({ fileCommands, view2d }) {
  const toolByKey = Object.fromEntries(Object.entries(TOOL_INFO).map(([name, info]) => [info.key.toLowerCase(), name]));

  window.addEventListener('keydown', (e) => {
    if (isTyping(e) || document.querySelector('dialog[open]')) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();

    // File shortcuts work in every mode.
    if (ctrl && k === 's') { e.preventDefault(); e.shiftKey ? fileCommands.saveAs() : fileCommands.save(); return; }
    if (ctrl && k === 'o') { e.preventDefault(); fileCommands.open(); return; }
    if (ctrl && k === 'i') { e.preventDefault(); fileCommands.import(); return; }
    if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }

    if (e.key === '?') { e.preventDefault(); openShortcuts(); return; }

    if (is2dMode() && view2d.tools.key(e)) { e.preventDefault(); return; }

    // These work in the 3D view too.
    if (ctrl && !e.shiftKey && !e.altKey) {
      const run = { c: copySelected, x: cutSelected, v: pasteShapes }[k];
      // With text selected on the page, Ctrl+C copies that as usual.
      if (run && !(k === 'c' && String(window.getSelection()))) { e.preventDefault(); setStatus(run()); return; }
    }
    if (ctrl && k === 'a') { e.preventDefault(); selectAll(); return; }
    if (ctrl && k === 'd') { e.preventDefault(); duplicateSelected(); return; }
    if (ctrl && k === 'g') {
      e.preventDefault();
      if (!e.shiftKey) groupSelected();
      else ungroupSelection().then((m) => m && setStatus(m)).catch((err) => setStatus(err.message, true));
      return;
    }
    if (!is2dMode()) return;

    if (ctrl && k === 'k') { e.preventDefault(); setStatus(e.shiftKey ? breakApartSelected() : combineSelected()); return; }
    if (ctrl && k === 'b' && !e.shiftKey) { e.preventDefault(); openBooleanAssistant(); return; }
    if (ctrl) return;

    // Alt + plus / minus / * / W: Boolean Union, Subtract, Intersection and Weld.
    if (e.altKey) {
      const op = (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+' || e.key === '=') ? 'union'
        : (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-') ? 'subtract'
          : (e.code === 'NumpadMultiply' || e.key === '*' || (e.shiftKey && e.code === 'Digit8')) ? 'intersect'
            : (k === 'w' && !e.shiftKey) ? 'weld' : null;
      if (op) { e.preventDefault(); runBoolean(op); return; }
    }

    // Alt+arrows / Home / Page Up / Page Down: align the selection.
    const ALIGN_KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom', Home: 'centers', PageDown: 'hcenter', PageUp: 'vcenter' };
    if (e.altKey && !e.shiftKey && ALIGN_KEYS[e.key]) {
      e.preventDefault();
      if (appState.selection.length) setStatus(alignSelected(ALIGN_KEYS[e.key]));
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
    if (e.key === 'PageUp') { e.preventDefault(); reorderSelected(1); return; }
    if (e.key === 'PageDown') { e.preventDefault(); reorderSelected(-1); return; }
    if (e.key === 'Home' && e.shiftKey) { e.preventDefault(); setStatus(centerOnPlate()); return; }
    if (e.key === 'Home') { e.preventDefault(); view2d.fitPlate(); return; }
    if (e.key === '#') { setState({ snap: { ...appState.snap, enabled: !appState.snap.enabled } }); return; }

    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    if (arrows[e.key] && appState.selection.length) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      moveSelectedBy(arrows[e.key][0] * step, arrows[e.key][1] * step);
      return;
    }

    if (!e.altKey && !e.shiftKey && toolByKey[k]) { setState({ tool: toolByKey[k] }); }
  });
}
