// Starter templates: small finished projects to learn from and change (a coin, a keychain, a
// sign). Each is built in code, so it always matches the current shape format, and opens as a new,
// unsaved project. They show off layers, lines, holes, text, fillets and chamfers.
import { blankDocument } from '../core/appState.js';
import { newId } from '../core/document.js';
import { makeLayer } from '../core/layers.js';
import { regionFromWorldPieces } from '../core/geometry.js';
import { shapePieces, subtractPieces } from '../core/shapeOps.js';
import { textShapeProps } from '../text/textCommands.js';

function shape(layer, props) {
  return {
    id: newId(), rotation: 0, visible: true, z: 0, thickness: layer.thickness, layerId: layer.id,
    ownThickness: null, restsOn: null, groupId: null, lift: 0, ...props, params: { ...(props.params || {}) },
  };
}

const rect = (w, h, r = 0, x = 0, y = 0) => ({ type: 'rect', x, y, width: w, height: h, params: { cornerRadius: r } });
const circle = (d, x = 0, y = 0) => ({ type: 'ellipse', x, y, width: d, height: d, params: {} });

// A plate with round holes punched through it, as one shape.
function withHoles(outline, holes) {
  const pieces = subtractPieces(shapePieces(shape({ id: 'x' }, outline)), holes.flatMap((h) => shapePieces(shape({ id: 'x' }, h))));
  return { type: 'region', ...regionFromWorldPieces(pieces) };
}

function project(name, layers, shapes) {
  const doc = blankDocument();
  doc.name = name;
  doc.layers = layers;
  doc.activeLayerId = layers[layers.length - 1].id;
  doc.shapes = shapes;
  return doc;
}

export const TEMPLATES = [
  {
    id: 'keychain',
    name: 'Keychain',
    blurb: 'A name tag with a hole for the ring and rounded top edges. Double-click the name to change it.',
    async build() {
      const base = makeLayer('Tag', 3);
      const top = makeLayer('Name', 1);
      const tag = withHoles(rect(64, 24, 7), [circle(5, -25.5, 0)]);
      const name = await textShapeProps('NAME', [4, 0], { size: 11 });
      return project('Keychain', [base, top], [
        shape(base, { ...tag, name: 'Tag', colorId: 'blue', edge: { kind: 'fillet', size: 1, where: 'top' } }),
        shape(top, { ...name, name: 'Name', colorId: 'white' }),
      ]);
    },
  },
  {
    id: 'coin',
    name: 'Coin',
    blurb: 'A 40 mm token: a gold disc with bevelled edges, a raised rim and a star.',
    async build() {
      const base = makeLayer('Disc', 3);
      const top = makeLayer('Design', 1);
      return project('Coin', [base, top], [
        shape(base, { ...circle(40), name: 'Disc', colorId: 'gold', edge: { kind: 'chamfer', size: 0.6, where: 'both' } }),
        shape(top, {
          ...circle(36), name: 'Rim', colorId: 'brown', noFill: true,
          stroke: { width: 1.6, colorId: null, align: 'inside', join: 'round' },
        }),
        shape(top, { type: 'star', x: 0, y: 0, width: 22, height: 22, params: { points: 5, innerRatio: 0.45 }, name: 'Star', colorId: 'brown' }),
      ]);
    },
  },
  {
    id: 'sign',
    name: 'Sign',
    blurb: 'A 120 × 50 mm door sign with a border, two screw holes and lettering. Change the text to suit.',
    async build() {
      const base = makeLayer('Board', 3);
      const top = makeLayer('Lettering', 1);
      const board = withHoles(rect(120, 50, 4), [circle(4, -53, 0), circle(4, 53, 0)]);
      const words = await textShapeProps('WELCOME', [0, 0], { size: 16 });
      return project('Sign', [base, top], [
        shape(base, { ...board, name: 'Board', colorId: 'white', edge: { kind: 'chamfer', size: 0.8, where: 'top' } }),
        shape(top, {
          ...rect(98, 40, 3), name: 'Border', colorId: 'black', noFill: true,
          stroke: { width: 1.5, colorId: null, align: 'inside', join: 'round' },
        }),
        shape(top, { ...words, name: 'Lettering', colorId: 'black' }),
      ]);
    },
  },
];
