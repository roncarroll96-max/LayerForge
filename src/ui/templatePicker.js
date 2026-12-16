// "New from template": a dialog of starter projects (see io/templates.js), each with a small
// drawing of what it makes, plus a blank project. Picking one opens it as a new, unsaved project.
import { replaceDocument, newDocument } from '../core/document.js';
import { shapesBBox, isFilled, hasLine, lineColorId } from '../core/geometry.js';
import { shapePieces, shapeParts } from '../core/shapeOps.js';
import { applyLayers } from '../core/layers.js';
import { colorHex } from '../core/colors.js';
import { TEMPLATES } from '../io/templates.js';
import { createLogger } from '../core/log.js';

const log = createLogger('templates');
const SVG = 'http://www.w3.org/2000/svg';

// A top-down drawing of a project: each shape's printed area in its colour, bottom layer first.
function preview(doc) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'template-preview');
  svg.setAttribute('aria-hidden', 'true');
  const b = shapesBBox(doc.shapes);
  if (!b) return svg;
  const pad = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.08;
  // Y points up in the design and down in SVG: draw with -y.
  svg.setAttribute('viewBox', `${b.minX - pad} ${-b.maxY - pad} ${b.maxX - b.minX + pad * 2} ${b.maxY - b.minY + pad * 2}`);
  const ring = (r) => `M${r.map(([x, y]) => `${x},${-y}`).join('L')}Z`;
  for (const s of doc.shapes) {
    let parts;
    try {
      parts = hasLine(s) || !isFilled(s) ? shapeParts(s) : [{ colorId: s.colorId, pieces: shapePieces(s) }];
    } catch (err) {
      log.warn(`no preview for ${s.name}`, err);
      continue;
    }
    for (const part of parts) {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', part.pieces.map((pc) => [pc.outer, ...pc.holes].map(ring).join('')).join(''));
      path.setAttribute('fill', colorHex(part.colorId || lineColorId(s)));
      path.setAttribute('fill-rule', 'evenodd');
      svg.appendChild(path);
    }
  }
  return svg;
}

let dialog = null;

export async function openTemplatePicker({ confirmDiscard, setStatus, onLoaded }) {
  dialog?.remove();
  dialog = document.createElement('dialog');
  dialog.className = 'dialog template-dialog';
  dialog.innerHTML = `
    <h3>Start a new project</h3>
    <p class="hint small">Pick a starter project to learn from and change, or start with an empty build plate.</p>
    <div class="template-grid"></div>
    <div class="dialog-actions"><button type="button" class="action-btn" data-close>Cancel</button></div>`;
  const grid = dialog.querySelector('.template-grid');
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  document.body.appendChild(dialog);
  dialog.showModal();

  const card = (title, blurb, art, onPick) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'template-card';
    const name = Object.assign(document.createElement('strong'), { textContent: title });
    const text = Object.assign(document.createElement('span'), { textContent: blurb });
    btn.append(art, name, text);
    btn.addEventListener('click', onPick);
    grid.appendChild(btn);
    return btn;
  };

  const blankArt = Object.assign(document.createElement('div'), { className: 'template-preview blank' });
  card('Blank', 'An empty build plate with one layer.', blankArt, () => {
    if (!confirmDiscard()) return;
    dialog.close();
    newDocument();
    setStatus('New project');
  }).focus();

  for (const t of TEMPLATES) {
    let doc;
    try {
      doc = await t.build();
      applyLayers(doc); // heights and thicknesses, for the drawing
    } catch (err) {
      log.error(`template ${t.id} failed`, err);
      continue;
    }
    if (!dialog.open) return;
    card(t.name, t.blurb, preview(doc), async () => {
      if (!confirmDiscard()) return;
      dialog.close();
      const fresh = await t.build(); // new ids each time
      replaceDocument(fresh);
      onLoaded?.(fresh);
      setStatus(`New project from the ${t.name} template · it isn't saved yet (Ctrl+S)`);
    });
  }
}
