// Boolean Union, Subtract and Intersection (exactly two items) and Weld (any number of shapes).
// An item is a shape or a whole selected group; a group counts as one shape whose outlines are
// filled with the even-odd rule, so a circle grouped with a smaller circle inside it is a donut.
// Items keep the order they were selected in: Subtract cuts the second item out of the first.
// With appState.booleanKeep on, Subtract and Intersection keep both items and add the result as a
// new shape on top of them.
import { appState, setState } from './appState.js';
import {
  selectionUnitsOf, groupMembers, groupForNewShape, replaceShapes, changeDoc, setSelection,
} from './document.js';
import { isClosed } from './geometry.js';
import {
  shapePieces, evenOddPieces, mergePieces, subtractPieces, intersectPieces, piecesArea,
} from './shapeOps.js';
import { regionFrom } from './shapeCommands.js';
import { createLogger } from './log.js';

const log = createLogger('boolean');

// The operations, in menu order. `pair` ones need exactly two items.
export const BOOLEAN_OPS = {
  assistant: { label: 'Boolean Assistant', keys: 'Ctrl+B', title: 'See every result side by side and pick one' },
  union: { label: 'Boolean Union', keys: 'Alt++', pair: true, kind: 'union', title: 'Merge the two items into one shape' },
  subtract: { label: 'Boolean Subtract', keys: 'Alt+−', pair: true, kind: 'difference', title: 'Cut the second item you selected out of the first' },
  intersect: { label: 'Boolean Intersection', keys: 'Alt+*', pair: true, kind: 'intersection', title: 'Keep only the area the two items share' },
  weld: { label: 'Weld', keys: 'Alt+W', kind: 'weld', title: 'Merge any number of shapes into one (every shape counts on its own, even in a group)' },
};

// Selected items in the order they were selected: [{ groupId, name, shapes (stack order) }].
export function booleanUnits() {
  const doc = appState.doc;
  const order = new Map(appState.selection.map((id, i) => [id, i]));
  return selectionUnitsOf(doc, appState.selection).map((u) => {
    const ids = new Set(u.groupId ? groupMembers(u.groupId, doc) : [u.shapeId]);
    const shapes = doc.shapes.filter((s) => ids.has(s.id));
    return {
      groupId: u.groupId || null,
      name: u.groupId ? doc.groups[u.groupId]?.name || 'Group' : shapes[0].name,
      shapes,
      rank: Math.min(...[...ids].map((id) => order.get(id) ?? Infinity)),
    };
  }).sort((a, b) => a.rank - b.rank);
}

// Why the tools can't run on this selection ('' = they can): { pair, weld }.
export function booleanCheck(units = booleanUnits()) {
  const shapes = units.flatMap((u) => u.shapes);
  if (!shapes.length) return { pair: 'Select two shapes or groups first', weld: 'Select two or more shapes first' };
  const mesh = shapes.find((s) => s.type === 'mesh');
  const open = shapes.find((s) => !isClosed(s));
  const common = mesh ? `${mesh.name} is an imported model: the Boolean tools work on flat shapes only`
    : open ? `${open.name} is an open line: the Boolean tools need closed shapes` : '';
  let pair = common;
  if (!pair && units.length < 2) pair = 'Select exactly two shapes or groups: Shift+click the second one';
  if (!pair && units.length > 2) pair = `Select exactly two shapes or groups (${units.length} are selected); Weld works with any number`;
  const weld = common || (shapes.length < 2 ? 'Select two or more shapes to weld' : '');
  return { pair, weld };
}

export function booleanReason(op, units = booleanUnits()) {
  const c = booleanCheck(units);
  return op === 'weld' ? c.weld : op === 'assistant' ? (c.pair && c.weld) : c.pair;
}

const unitPieces = (u) => (u.groupId && u.shapes.length > 1 ? evenOddPieces(u.shapes) : mergePieces(...u.shapes.map(shapePieces)));

// The result of `op` on the items as pieces (world mm). 'subtractReverse' cuts the first out of
// the second. Nothing is changed.
export function booleanResult(op, units) {
  if (op === 'weld') return mergePieces(...units.flatMap((u) => u.shapes).map(shapePieces));
  const [a, b] = units.map(unitPieces);
  switch (op) {
    case 'union': return mergePieces(a, b);
    case 'subtract': return subtractPieces(a, b);
    case 'subtractReverse': return subtractPieces(b, a);
    case 'intersect': return intersectPieces(a, b);
    default: return [];
  }
}

// The item that gives the result its color, height and stacking: the one kept (for Subtract)
// or the first selected; within a group, its lowest shape.
export function booleanBase(op, units) {
  return (op === 'subtractReverse' ? units[1] : units[0]).shapes[0];
}

// The operations that can keep their originals (Union and Weld always merge).
export const KEEPS_ORIGINALS = new Set(['subtract', 'subtractReverse', 'intersect']);

export function setBooleanKeep(on) {
  setState({ booleanKeep: !!on });
  try { localStorage.setItem('layerforge.booleanKeep', on ? '1' : '0'); } catch { /* private mode */ }
}

// Run an operation on the selection, as one undo step. Returns a status message.
export function applyBoolean(op, units = booleanUnits()) {
  const reason = booleanReason(op === 'subtractReverse' ? 'subtract' : op, units);
  if (reason) return reason;
  const pieces = booleanResult(op, units);
  const [first, second] = op === 'subtractReverse' ? [units[1], units[0]] : units;
  if (!pieces.length) {
    return op === 'intersect' ? `${first.name} and ${second.name} don't overlap, so there is nothing in common`
      : 'Nothing would be left, so nothing was changed';
  }
  if ((op === 'subtract' || op === 'subtractReverse') && Math.abs(piecesArea(pieces) - piecesArea(unitPieces(first))) < 1e-6) {
    return `${second.name} doesn't overlap ${first.name}, so there is nothing to cut`;
  }
  const allIds = units.flatMap((u) => u.shapes.map((s) => s.id));
  const doc = appState.doc;
  const groupId = units.length === 1 && units[0].groupId
    ? doc.groups[units[0].groupId]?.parentId || null
    : groupForNewShape(allIds);
  const kind = BOOLEAN_OPS[op === 'subtractReverse' ? 'subtract' : op].kind;
  const base = booleanBase(op, units);
  const result = { ...regionFrom(base, pieces, kind), groupId };
  const keep = appState.booleanKeep && KEEPS_ORIGINALS.has(op);
  if (keep) {
    // Leave both items as they are; the result goes just above the topmost of them.
    changeDoc((d) => {
      const ids = new Set(allIds);
      let at = -1;
      d.shapes.forEach((s, i) => { if (ids.has(s.id)) at = i; });
      d.shapes.splice(at + 1, 0, result);
    });
    setSelection([result.id]);
  } else {
    replaceShapes(allIds, [result]);
  }
  const kept = keep ? ' · originals kept' : '';
  log.info(`${op}: ${units.length} item(s) -> ${pieces.length} piece(s)`);
  const count = pieces.length > 1 ? ` (${pieces.length} pieces)` : '';
  switch (op) {
    case 'union': return `Boolean Union: ${first.name} + ${second.name} → ${result.name}${count}, color and height from ${base.name}`;
    case 'intersect': return `Boolean Intersection: kept where ${first.name} and ${second.name} overlap → ${result.name}${count}${kept}`;
    case 'weld': return `Welded ${allIds.length} shapes into ${result.name}${count}, color and height from ${base.name}`;
    default: return `Cut ${second.name} out of ${first.name} → ${result.name}${count}${kept}. Wrong way round? Ctrl+Z, then select them in the other order or use the Boolean Assistant (Ctrl+B)`;
  }
}
