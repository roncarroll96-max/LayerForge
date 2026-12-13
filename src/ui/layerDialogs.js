// Asking before a layer with shapes on it is deleted: move its shapes to the next layer, or
// delete them too.
import { appState } from '../core/appState.js';
import { deleteLayer, shapesOnLayer, layerIndex } from '../core/layers.js';
import { setStatus } from './shell.js';

export function askDeleteLayer(L) {
  const layers = appState.doc.layers;
  if (layers.length < 2) { setStatus('There is always at least one layer', true); return; }
  const count = shapesOnLayer(L.id).length;
  if (!count) { setStatus(deleteLayer(L.id, 'move')); return; }
  const i = layerIndex(L.id);
  const target = layers[i > 0 ? i - 1 : 1];

  const dlg = document.createElement('dialog');
  dlg.className = 'dialog';
  const h = document.createElement('h3');
  h.textContent = `Delete ${L.name}?`;
  const p = document.createElement('p');
  p.className = 'hint';
  p.textContent = `It has ${count} shape${count > 1 ? 's' : ''} on it. Ctrl+Z brings everything back.`;
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const button = (label, cls, run) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `action-btn ${cls}`.trim();
    b.textContent = label;
    b.addEventListener('click', () => { dlg.close(); run?.(); });
    return b;
  };
  actions.append(
    button('Cancel', ''),
    button('Delete the shapes too', '', () => setStatus(deleteLayer(L.id, 'delete'))),
    button(`Move them to ${target.name}`, 'primary', () => setStatus(deleteLayer(L.id, 'move'))),
  );
  dlg.append(h, p, actions);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
  actions.lastChild.focus();
}
