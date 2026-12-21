// Boolean Union, Subtract and Intersection (two or more items) and Weld (two or more shapes).
// An item is a shape or a whole selected group; a group counts as one shape whose outlines are
// filled with the even-odd rule, so a circle grouped with a smaller circle inside it is a donut.
// Items keep the order they were selected in: Subtract cuts every later item out of the first.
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

// The operations, in menu order. `pair` ones need two or more items.
export const BOOLEAN_OPS = {
  assistant: { label: 'Boolean Assistant', keys: 'Ctrl+B', title: 'See every result side by side and pick one' },
  union: { label: 'Boolean Union', keys: 'Alt++', pair: true, kind: 'union', title: 'Merge the selected items into one shape' },
  subtract: { label: 'Boolean Subtract', keys: 'Alt+−', pair: true, kind: 'difference', title: 'Cut every other selected item out of the one you selected first' },
  intersect: { label: 'Boolean Intersection', keys: 'Alt+*', pair: true, kind: 'intersection', title: 'Keep only the area that all the selected items share' },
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
  if (!shapes.length) return { pair: 'Select two or more shapes or groups first', weld: 'Select two or more shapes first' };
  const mesh = shapes.find((s) => s.type === 'mesh');
  const open = shapes.find((s) => !isClosed(s));
  const common = mesh ? `${mesh.name} is an imported model: the Boolean tools work on flat shapes only`
    : open ? `${open.name} is an open line: the Boolean tools need closed shapes` : '';
  let pair = common;
  if (!pair && units.length < 2) pair = 'Select two or more shapes or groups: Shift+click to add another';
  const weld = common || (shapes.length < 2 ? 'Select two or more shapes to weld' : '');
  return { pair, weld };
}

export function booleanReason(op, units = booleanUnits()) {
  const c = booleanCheck(units);
  return op === 'weld' ? c.weld : op === 'assistant' ? (c.pair && c.weld) : c.pair;
}

const unitPieces = (u) => (u.groupId && u.shapes.length > 1 ? evenOddPieces(u.shapes) : mergePieces(...u.shapes.map(shapePieces)));

// Subtract's roles: the item that is cut, and the items cut out of it. 'subtractReverse' cuts
// the others out of the item selected last.
const subtractRoles = (op, units) => (op === 'subtractReverse'
  ? { target: units.at(-1), cutters: units.slice(0, -1) } : { target: units[0], cutters: units.slice(1) });
const isSubtract = (op) => op === 'subtract' || op === 'subtractReverse';

// The items an operation uses up. A cutter that doesn't overlap the item being cut isn't used, so
// it stays in the design.
export function booleanUsed(op, units) {
  if (!isSubtract(op)) return units;
  const { target, cutters } = subtractRoles(op, units);
  const body = unitPieces(target);
  const used = new Set(cutters.filter((c) => Math.abs(piecesArea(intersectPieces(body, unitPieces(c)))) > 1e-6));
  return units.filter((u) => u === target || used.has(u));
}

// The result of `op` on the items as pieces (world mm). Nothing is changed.
export function booleanResult(op, units) {
  if (op === 'weld') return mergePieces(...units.flatMap((u) => u.shapes).map(shapePieces));
  if (op === 'union') return mergePieces(...units.map(unitPieces));
  if (op === 'intersect') return units.map(unitPieces).reduce((a, b) => intersectPieces(a, b));
  if (isSubtract(op)) {
    const { target, cutters } = subtractRoles(op, units);
    return subtractPieces(unitPieces(target), mergePieces(...cutters.map(unitPieces)));
  }
  return [];
}

// The item that gives the result its color, height and stacking: the one kept (for Subtract)
// or the first selected; within a group, its lowest shape.
export function booleanBase(op, units) {
  return (op === 'subtractReverse' ? units.at(-1) : units[0]).shapes[0];
}

// The operations that can keep their originals (Union and Weld always merge).
export const KEEPS_ORIGINALS = new Set(['subtract', 'subtractReverse', 'intersect']);

export function setBooleanKeep(on) {
  setState({ booleanKeep: !!on });
  try { localStorage.setItem('layerforge.booleanKeep', on ? '1' : '0'); } catch { /* private mode */ }
}

// 'A and B' for two items, '4 items' for more.
const nameList = (units, join = ' and ') => (units.length > 2 ? `${units.length} items` : units.map((u) => u.name).join(join));

// Run an operation on the selection, as one undo step. Returns a status message.
export function applyBoolean(op, units = booleanUnits()) {
  const reason = booleanReason(op === 'subtractReverse' ? 'subtract' : op, units);
  if (reason) return reason;
  const pieces = booleanResult(op, units);
  const used = booleanUsed(op, units);
  if (!pieces.length) {
    return op === 'intersect' ? `${units.length > 2 ? `There is no area that all ${units.length} items share` : `${nameList(units)} don't overlap`}, so nothing was changed`
      : 'Nothing would be left, so nothing was changed';
  }
  if (isSubtract(op) && used.length < 2) {
    const { target, cutters } = subtractRoles(op, units);
    return `${cutters.length > 1 ? 'None of the other items overlaps' : `${cutters[0].name} doesn't overlap`} ${target.name}, so there is nothing to cut`;
  }
  const allIds = used.flatMap((u) => u.shapes.map((s) => s.id));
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
  log.info(`${op}: ${used.length} item(s) -> ${pieces.length} piece(s)`);
  const count = pieces.length > 1 ? ` (${pieces.length} pieces)` : '';
  switch (op) {
    case 'union': return `Boolean Union: ${nameList(units, ' + ')} → ${result.name}${count}, color and height from ${base.name}`;
    case 'intersect': return `Boolean Intersection: kept where ${nameList(units)} ${units.length > 2 ? 'all ' : ''}overlap → ${result.name}${count}${kept}`;
    case 'weld': return `Welded ${allIds.length} shapes into ${result.name}${count}, color and height from ${base.name}`;
    default: {
      const { target } = subtractRoles(op, units);
      const missed = units.length - used.length;
      const left = missed ? ` · ${missed} that ${missed > 1 ? "don't" : "doesn't"} overlap left as ${missed > 1 ? 'they are' : 'it is'}` : '';
      return `Cut ${nameList(used.filter((u) => u !== target))} out of ${target.name} → ${result.name}${count}${kept}${left}. Wrong way round? Ctrl+Z, then select them in the other order or use the Boolean Assistant (Ctrl+B)`;
    }
  }
}
