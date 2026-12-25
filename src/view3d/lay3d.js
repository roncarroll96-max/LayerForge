// The Lay on face tool of the 3D view (F): click a flat face, and the object turns to lie on it.
import { appState } from '../core/appState.js';
import { setSelection, withGroups } from '../core/document.js';
import { createFaceTint } from './faceTint.js';
import { cuttersOf, layOnFace } from '../core/transform3d.js';
import { followersOf, rootOf } from '../core/together.js';

export function initLay(viewport, { rayFrom, frame, shapeAt, onText, done }) {
  const { dom, partsGroup, section } = viewport.internals;
  const tint = createFaceTint(viewport), draw = tint.show;
  let on = false, queued = null;

  const hitAt = (e) => {
    const hit = section.firstHit(rayFrom(e), partsGroup.children.filter((m) => !m.userData.ghost));
    return hit && !hit.cut ? hit : null;
  };

  function move(e) {
    if (queued) { queued = e; return; }
    queued = e;
    requestAnimationFrame(() => {
      const at = queued;
      queued = null;
      if (on) draw(hitAt(at));
    });
  }

  function click(e) {
    const hit = hitAt(e);
    const shape = hit && rootOf(shapeAt(hit)); // text goes by what it is on
    if (!shape) { onText(hint(), 'Click a flat face of an object that isn\'t locked', true); return; }
    // Everything selected turns together; otherwise the object with its group. Its holes come along.
    const ids = appState.selection.includes(shape.id) ? [...appState.selection] : withGroups([shape.id]);
    const mine = followersOf(ids).map((s) => s.id), holes = cuttersOf(ids).filter((id) => !mine.includes(id));
    const { x, y, z } = hit.normal, k = frame().flip ? -1 : 1;
    const turned = layOnFace([...ids, ...mine, ...holes], [x * k, y, z * k]);
    draw(null);
    setSelection([...ids, ...holes]);
    const name = ids.length === 1 ? shape.name : `${ids.length} shapes`;
    if (turned) done();
    onText(hint(), turned ? `${name} now lies on that face${holes.length + mine.length ? ', holes and all' : ''} (Ctrl+Z to undo)` : `${name} already lies on that face`);
  }
  const hint = () => 'Click the face that should lie on the build plate · Esc leaves';

  function show(v) {
    on = v;
    if (!on) draw(null);
  }
  dom.addEventListener('pointerleave', () => { if (on) draw(null); });
  return { move, click, show, clear: () => draw(null) };
}
