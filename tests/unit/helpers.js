import { blankDocument } from '../../src/core/appState.js';
import { makeLayer } from '../../src/core/layers.js';
import { replaceDocument } from '../../src/core/document.js';

// A 20 mm square on the first layer, unless told otherwise.
export const shape = (id, more = {}) => ({
  id, name: id, type: 'rect', x: 0, y: 0, width: 20, height: 20, rotation: 0, colorId: 'white',
  visible: true, z: 0, thickness: 2, ownThickness: null, lift: 0, restsOn: null, groupId: null, params: {}, ...more,
});

// Opens a project with these layers ([[thickness, extra]]) and shapes (`layer`: which one, from 0).
export function openDoc(shapes, { layers = [[2]], groups = {} } = {}) {
  const doc = blankDocument();
  doc.layers = layers.map(([thickness, extra], i) => makeLayer(`Layer ${i + 1}`, thickness, extra));
  doc.groups = groups;
  doc.shapes = shapes.map(({ layer = 0, ...s }) => ({ ...s, layerId: doc.layers[layer].id }));
  replaceDocument(doc);
  return doc;
}
