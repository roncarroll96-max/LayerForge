// Right-hand properties panel for the 2D view. Typed values apply on Enter or when the field
// loses focus. Positions are shape centres, in mm, with Y pointing up like the printer bed.
import { openRepeat } from './repeatDialog.js';
import { appState, setState, subscribe } from '../core/appState.js';
import {
  selectedShapes, updateShapes, selectionBBox, changeDoc, resolveHeights, topGroupId, reorderSelected, duplicateSelected,
} from '../core/document.js';
import {
  activeLayer, layerById, layerIndex, updateLayer, addLayer, duplicateLayer, moveLayer, selectLayerShapes,
  moveShapesToLayer, setOwnThickness, setFaceDown,
} from '../core/layers.js';
import { askDeleteLayer } from './layerDialogs.js';
import { findColor, customColors, colorHex } from '../core/colors.js';
import { PALETTES } from '../core/palettes.js';
import { isClosed, isFilled, hasLine, lineColorId, shellOf, edgeOf, EDGE_WHERE_TEXT, DEFAULT_LINE, formOf, isCutter, revolveOf, sweepOf, faceTextOf, gripOf, threadOf, tiltOf } from '../core/geometry.js';
import { icon } from './icons.js';
import {
  combineSelected, breakApartSelected, separatePiecesSelected,
  canBreakApart, canSeparatePieces, offsetSelected, alignSelected, centerOnPlate, distributeSelected, ALIGN_EDGES, silhouetteSelected, makeCircleSelected, roundCirclesSelected,
  flipSelected,
} from '../core/shapeCommands.js';
import { CIRCLE_LEVELS } from '../core/circles.js';
import { setStatus } from './shell.js';
import { runBoolean, keepToggle } from './booleanTools.js';
import { setLift } from '../core/transform3d.js';
import { BOOLEAN_OPS, booleanReason } from '../core/booleanCommands.js';
import { updateText, effectiveSize, setEffectiveSize, convertSelectedTextToShape, ungroupSelection } from '../text/textCommands.js';
import {
  listFamilies, fontAvailable, fontRefFor, localFontsSupported, localFontsLoaded, loadInstalledFonts, loadFontFile,
} from '../text/fonts.js';
import {
  canConvertToPath, convertSelectedToPath, joinSelectedLines, smoothSelectedNodes, cornerSelectedNodes,
  deleteSelectedNodes, addNodesBetweenSelected, joinEnds, breakAtSelected, activeContour, deleteActiveContour,
  canSimplify, simplifyShapes, SIMPLIFY_LEVELS,
} from '../core/nodeCommands.js';
import { contourCount } from '../core/pathNodes.js';
import { normalizeAngle } from '../view2d/tools2d.js';
import { hostOf } from '../core/together.js';

const fmt = (n) => (Math.round(n * 100) / 100).toString();

export function initPropertiesPanel(body, title) {
  let signature = '';
  let host = body; // where the builders below put what they make (the panel, or a flyout)

  function render() {
    const shapes = selectedShapes();
    const sig = (shapes.map((s) => s.id + s.type + (s.params.closed ? 'c' : '') + s.layerId + (s.ownThickness ?? '') + ':' + (s.lift || 0)
      + (s.noFill ? 'n' : '') + JSON.stringify(s.stroke || '') + JSON.stringify(s.shell || '') + JSON.stringify(s.edge || '') + JSON.stringify([s.form, s.cut, s.revolve, s.sweep, s.tilt])).join('|') || 'none')
      + `|${appState.tool === 'node' ? `node${appState.nodeSelection.length}c${appState.nodeContour}o${Object.keys(appState.nodeOthers || {}).length}` : ''}`
      + `|${shapes.length === 1 && shapes[0].type === 'path' ? contourCount(shapes[0]) : ''}`
      + `|snap${appState.snap.enabled}|${appState.alignTo}|${appState.keyId}`
      + `|${JSON.stringify(shapes.length ? '' : activeLayer())}|${appState.doc.layers.length}|${appState.doc.faceDown}|${appState.dimOtherLayers}`;
    // Rebuild unless the user is typing in one of the panel's fields (a focused button doesn't count).
    const typing = body.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (sig !== signature || !typing) {
      signature = sig;
      body.replaceChildren();
      if (!shapes.length) renderDocument();
      else if (shapes.length === 1) renderSingle(shapes[0]);
      else renderMulti(shapes);
    }
  }

  // ---------- builders ----------
  function section(label) {
    const h = document.createElement('div');
    h.className = 'props-section';
    h.textContent = label;
    host.appendChild(h);
  }

  function row(...children) {
    const r = document.createElement('div');
    r.className = 'props-row';
    r.append(...children);
    host.appendChild(r);
    return r;
  }

  function numField(label, value, onCommit, { unit = 'mm', min = -Infinity, max = Infinity, step = 0.1, title = '' } = {}) {
    const wrap = document.createElement('label');
    wrap.className = 'field';
    if (title) wrap.title = title;
    const span = document.createElement('span');
    span.textContent = label;
    const input = document.createElement('input');
    input.type = 'number';
    input.step = String(step);
    input.value = fmt(value);
    // Enter commits and then blurs the field, and the blur fires 'change' too: once a value is
    // applied it becomes the field's current value, so it is never applied twice. (Applying a
    // "scale to this width" twice overshot: 139 typed as 160 ended at 184.)
    const commit = () => {
      const v = parseFloat(input.value);
      if (!Number.isFinite(v)) { input.value = fmt(value); return; }
      const clamped = Math.min(max, Math.max(min, v));
      if (clamped !== value) {
        value = clamped;
        onCommit(clamped);
      }
      input.value = fmt(clamped);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { commit(); input.blur(); } if (e.key === 'Escape') { input.value = fmt(value); input.blur(); } });
    input.addEventListener('change', commit);
    const u = document.createElement('em');
    u.textContent = unit;
    wrap.append(span, input, u);
    return wrap;
  }

  function checkbox(label, checked, onChange, title = '') {
    const wrap = document.createElement('label');
    wrap.className = 'check';
    if (title) wrap.title = title;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    wrap.append(input, document.createTextNode(` ${label}`));
    return wrap;
  }

  function colorRow(colorId) {
    const c = findColor(colorId);
    const sw = document.createElement('span');
    sw.className = 'color-dot';
    sw.style.background = c?.hex || '#bbb';
    const t = document.createElement('span');
    t.textContent = c ? `${c.name} · ${c.brand}` : 'Unknown color';
    const r = row(sw, t);
    r.title = 'Click a color in the bottom bar to change it';
  }

  // ---------- views ----------
  function renderDocument() {
    title.textContent = 'Project';
    section('Build plate');
    // Plate size is saved in the project, so it is an undoable document change.
    const setPlate = (patch) => changeDoc(() => setState({ plate: { ...appState.plate, ...patch } }));
    row(
      numField('Width', appState.plate.width, (v) => setPlate({ width: v }), { min: 20, max: 1000, step: 1 }),
      numField('Depth', appState.plate.depth, (v) => setPlate({ depth: v }), { min: 20, max: 1000, step: 1 }),
    );
    section('Snapping');
    row(checkbox('Snap to grid', appState.snap.enabled, (v) => setState({ snap: { ...appState.snap, enabled: v } }), 'Off: hold Alt while dragging to snap to the grid · on: always snap, Alt to move freely · shortcut: # · letting go on a pink alignment guide always lines up exactly'));
    row(numField('Grid step', appState.snap.step, (v) => setState({ snap: { ...appState.snap, step: v } }), { min: 0.1, max: 50, step: 0.5 }));
    renderLayer();
    section('Printing');
    row(checkbox('Print face-down', !!appState.doc.faceDown, (v) => setFaceDown(v),
      'Design it the way it will be seen. The 3D view and the 3MF turn the print over (layer order flipped, design mirrored left to right), so text reads right when you turn the finished piece over.'));
    section('New shapes use');
    colorRow(appState.currentFilament);
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'Pick a drawing tool on the left, or press its key: V select, R rectangle, U rounded, E ellipse, N polygon, S star, L line, F pencil (freehand), P pen.';
    host.appendChild(p);
  }

  // The active layer: one slab of the print. Click a layer in the Objects list to pick it.
  function renderLayer() {
    const L = activeLayer();
    if (!L) return;
    const i = layerIndex(L.id);
    const layers = appState.doc.layers;
    section(`Active layer (${i + 1} of ${layers.length}, from the bottom)`);
    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'name-input';
    name.value = L.name;
    name.title = 'Layer name';
    name.addEventListener('change', () => { const v = name.value.trim(); if (v) updateLayer(L.id, { name: v }); });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
    row(name);
    row(numField(L.inlay ? 'Depth' : 'Thickness', L.thickness, (v) => updateLayer(L.id, { thickness: v }, { coalesce: 'layer-thickness' }), {
      min: 0.05, max: 500, title: L.inlay ? 'How deep the inlay sinks into the layer below' : 'Every shape on this layer gets this thickness (unless it has its own)',
    }));
    const inlay = checkbox('Inlay into the layer below', !!L.inlay, (v) => updateLayer(L.id, { inlay: v }),
      i === 0 ? 'The bottom layer has nothing below it to sink into' : 'Sink this layer\'s shapes into the layer below, flush with its top, with matching cut-outs: both colors show on one flat face');
    if (i === 0) inlay.querySelector('input').disabled = true;
    row(inlay);
    const info = document.createElement('p');
    info.className = 'hint small';
    info.textContent = `From ${fmt(L.base ?? 0)} to ${fmt(L.top ?? 0)} mm`
      + `${L.clamped ? ` · limited to ${fmt(L.depth)} mm deep so it doesn't cut through the layer below` : ''}`;
    host.appendChild(info);
    row(checkbox('Dim other layers in 2D', appState.dimOtherLayers, (v) => setState({ dimOtherLayers: v }), 'Fade shapes that aren\'t on the active layer'));
    buttonGrid([
      cmdButton('+ Layer above', 'Add a new layer above this one', () => { addLayer({ aboveId: L.id }); }),
      cmdButton('Duplicate', 'Copy this layer and its shapes', () => duplicateLayer(L.id)),
      cmdButton('Move up', 'Move this layer up one', () => { moveLayer(L.id, 1); }),
      cmdButton('Move down', 'Move this layer down one', () => { moveLayer(L.id, -1); }),
      cmdButton('Select shapes', 'Select every shape on this layer', () => selectLayerShapes(L.id)),
      cmdButton('Delete…', layers.length < 2 ? 'There is always at least one layer' : 'Delete this layer', () => { askDeleteLayer(L); }),
    ]);
  }

  // ---------- selected shapes ----------
  // One layout for one shape or several: Transform, Appearance (fill and line), the shape's own
  // settings, 3D height, Align and Quick Actions. Actions with settings open a small flyout.
  function renderSingle(s) {
    renderSelection([s]);
  }

  function renderMulti(shapes) {
    renderSelection(shapes);
  }

  function renderSelection(shapes) {
    const one = shapes.length === 1 ? shapes[0] : null;
    title.textContent = ''; // the Properties tab says it already
    const kinds = new Set(shapes.map((s) => kindLabel(s)));
    host.appendChild(Object.assign(document.createElement('div'), {
      className: 'props-kind', textContent: one ? kindLabel(one) : `${shapes.length} shapes${kinds.size === 1 ? ` · ${[...kinds][0]}` : ''}`,
    }));
    if (one) {
      const name = document.createElement('input');
      name.type = 'text';
      name.className = 'name-input';
      name.value = one.name;
      name.title = 'Name';
      name.addEventListener('change', () => { const v = name.value.trim(); if (v) updateShapes([one.id], (sh) => { sh.name = v; }); });
      name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
      row(name);
    }
    renderTransform(shapes);
    renderAppearance(shapes);
    if (one) renderOwnSettings(one);
    if (one?.type === 'text') renderText(one);
    if (one?.type === 'path' && appState.tool === 'node') renderNodes(one);
    renderHeight(shapes);
    renderAlign(shapes);
    renderQuickActions(shapes);
  }

  function kindLabel(s) {
    if (s.type === 'path') return isClosed(s) ? 'Path' : 'Line';
    return { rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', star: 'Star', region: 'Shape', text: 'Text', mesh: 'Imported model' }[s.type] || 'Shape';
  }

  // ---------- icons and flyouts ----------
  function iconButton(name, tip, run, cls = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `icon-btn ${cls}`.trim();
    b.title = tip;
    b.setAttribute('aria-label', tip.split(' (')[0]);
    b.innerHTML = icon(name);
    b.addEventListener('click', () => { const msg = run(b); if (msg) setStatus(msg); });
    return b;
  }

  // A small panel under `anchor` (above it if there is no room), built with the same builders as
  // the properties panel. Closes on a click outside, Escape, or when the selection changes.
  let pop = null;
  function closeFlyout() {
    if (!pop) return;
    pop.remove();
    pop = null;
    document.removeEventListener('pointerdown', outsideFlyout, true);
    window.removeEventListener('keydown', escFlyout, true);
  }
  // Escape closes an open flyout and nothing else (it would otherwise also clear the selection).
  function escFlyout(e) {
    if (e.key !== 'Escape' || !pop) return;
    e.stopPropagation();
    e.preventDefault();
    closeFlyout();
  }
  function outsideFlyout(e) {
    if (pop && !pop.contains(e.target) && !pop.anchor?.contains(e.target)) closeFlyout();
  }
  function flyout(anchor, build) {
    const same = pop && pop.key === anchor.dataset.flyout;
    closeFlyout();
    if (same) return ''; // a second click on the same button closes it
    const el = document.createElement('div');
    el.className = 'props-pop';
    el.anchor = anchor;
    el.key = anchor.dataset.flyout;
    const saved = host;
    host = el;
    try { build(el); } finally { host = saved; }
    document.body.appendChild(el);
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
    const below = r.bottom + 4;
    el.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : below}px`;
    pop = el;
    setTimeout(() => document.addEventListener('pointerdown', outsideFlyout, true));
    window.addEventListener('keydown', escFlyout, true);
    return '';
  }
  const flyoutButton = (label, tip, key, build, cls = '') => {
    const b = cmdButton(label, tip, () => flyout(b, build), cls);
    b.dataset.flyout = key;
    return b;
  };

  // ---------- transform ----------
  function renderTransform(shapes) {
    section('Transform');
    const one = shapes.length === 1 ? shapes[0] : null;
    const ids = shapes.map((s) => s.id);
    const lock = appState.lockProportions;
    const grid = document.createElement('div');
    grid.className = 'xf-grid';
    const posTip = 'Position of the centre, in mm (Y points up, like the printer bed)';
    let x, y, w, h;
    if (one) {
      x = numField('X', one.x, (v) => updateShapes(ids, (sh) => { sh.x = v; }), { title: posTip });
      y = numField('Y', one.y, (v) => updateShapes(ids, (sh) => { sh.y = v; }), { title: posTip });
      w = numField('W', one.width, (v) => updateShapes(ids, (sh) => {
        if (lock && sh.width && sh.height) sh.height *= v / sh.width;
        sh.width = v;
      }), { min: 0.1, title: 'Width' });
      h = numField('H', one.height, (v) => updateShapes(ids, (sh) => {
        if (lock && sh.width && sh.height) sh.width *= v / sh.height;
        sh.height = v;
      }), { min: one.height ? 0.1 : 0, title: 'Height' });
    } else {
      const b = selectionBBox();
      const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
      const bw = b.maxX - b.minX, bh = b.maxY - b.minY;
      const scaleAll = (fx, fy) => updateShapes(ids, (s) => {
        s.x = cx + (s.x - cx) * fx; s.y = cy + (s.y - cy) * fy;
        s.width *= fx; s.height *= fy;
      });
      x = numField('X', cx, (v) => updateShapes(ids, (s) => { s.x += v - cx; }), { title: 'Centre of the selection, in mm' });
      y = numField('Y', cy, (v) => updateShapes(ids, (s) => { s.y += v - cy; }), { title: 'Centre of the selection, in mm' });
      w = numField('W', bw, (v) => { const f = v / bw; scaleAll(f, lock ? f : 1); }, { min: 0.1, title: 'Width of the selection' });
      h = numField('H', bh, (v) => { const f = v / bh; scaleAll(lock ? f : 1, f); }, { min: 0.1, title: 'Height of the selection' });
    }
    const link = iconButton('link', lock ? 'Proportions locked: typed width and height keep their ratio (click to unlock)' : 'Lock proportions: typed width and height keep their ratio',
      () => { setState({ lockProportions: !appState.lockProportions }); }, `link${lock ? ' active' : ''}`);
    grid.append(x, w, link, y, h);
    host.appendChild(grid);

    const r = document.createElement('div');
    r.className = 'icon-row';
    if (one) {
      const rot = numField('', one.rotation, (v) => updateShapes(ids, (sh) => { sh.rotation = normalizeAngle(v); }), { unit: '°', step: 1, title: 'Rotation, counter-clockwise' });
      rot.classList.add('rot-field');
      rot.querySelector('span').innerHTML = icon('rotate');
      r.append(rot);
    }
    r.append(
      iconButton('flipH', 'Flip left to right', () => flipSelected('h')),
      iconButton('flipV', 'Flip upside down', () => flipSelected('v')),
    );
    host.appendChild(r);
  }

  // ---------- appearance: fill and line ----------
  // Closed shapes have a fill and an optional line (see geometry.js); unfilled with a line they
  // print as a thin wall, with neither they are guides. An open line is its own line: its color
  // is the shape's color. Imported models only have a color.
  function renderAppearance(shapes) {
    section('Appearance');
    const ids = shapes.map((s) => s.id);
    const styled = shapes.filter((s) => isClosed(s) && s.type !== 'mesh');
    const open = shapes.filter((s) => !isClosed(s));

    // Fill
    const fillIds = new Set(shapes.filter((s) => isClosed(s)).map((s) => s.colorId));
    const noFill = styled.length && styled.length === shapes.length && styled.every((s) => !isFilled(s));
    if (shapes.length > open.length) {
      const state = noFill ? 'none' : fillIds.size > 1 ? 'mixed' : [...fillIds][0];
      host.appendChild(paintRow('fill', state, 'Fill', {
        tip: 'Fill color · click for colors, or None to leave the inside empty',
        none: styled.length === shapes.length - open.length,
        pick: (id) => updateShapes(ids, (sh) => {
          if (!isClosed(sh)) return;
          if (id === null) {
            if (sh.type === 'mesh') return;
            sh.noFill = true;
            if (!(sh.stroke?.width > 0)) sh.stroke = { ...DEFAULT_LINE }; // unfilled means a thin wall
          } else {
            sh.colorId = id;
            delete sh.noFill;
          }
        }),
      }));
    }

    // Line
    if (!styled.length && !open.length) return;
    const lined = styled.filter(hasLine);
    const lineColors = new Set([...lined.map(lineColorId), ...open.map((s) => s.colorId)]);
    const hasAny = lined.length + open.length > 0;
    const lineState = !hasAny ? 'none' : lineColors.size > 1 ? 'mixed' : [...lineColors][0];
    const width = open[0]?.params.strokeWidth || lined[0]?.stroke.width || DEFAULT_LINE.width;
    const setLine = (patch) => updateShapes(ids, (sh) => {
      if (!isClosed(sh)) return;
      if (sh.type === 'mesh') return;
      sh.stroke = { ...(sh.stroke?.width > 0 ? sh.stroke : DEFAULT_LINE), ...patch };
    });
    const r = paintRow('line', lineState, 'Line', {
      tip: 'Line color · click for colors, Same as fill, or None',
      none: !open.length,
      same: styled.length > 0 && !open.length,
      pick: (id) => updateShapes(ids, (sh) => {
        if (!isClosed(sh)) { if (id) sh.colorId = id; return; }
        if (sh.type === 'mesh') return;
        if (id === null) { delete sh.stroke; return; }
        sh.stroke = { ...(sh.stroke?.width > 0 ? sh.stroke : DEFAULT_LINE), colorId: id === 'same' ? null : id };
      }),
      options: styled.length ? (anchor) => flyout(anchor, () => lineOptions(lined[0]?.stroke || DEFAULT_LINE, setLine)) : null,
    });
    const wf = numField('', width, (v) => updateShapes(ids, (sh) => {
      if (!isClosed(sh)) { sh.params.strokeWidth = v; delete sh.params.hairline; return; }
      if (sh.type === 'mesh') return;
      sh.stroke = { ...(sh.stroke?.width > 0 ? sh.stroke : DEFAULT_LINE), width: v };
    }), { min: 0.05, max: 100, title: 'Line width in mm (adds a line if there is none). For an unfilled shape this is its wall thickness.' });
    wf.classList.add('width-field');
    const input = wf.querySelector('input');
    input.setAttribute('list', 'lineWidths');
    if (!hasAny) { input.value = ''; input.placeholder = fmt(DEFAULT_LINE.width); }
    r.appendChild(wf);
    host.appendChild(r);
    ensureWidthList();

    const note = noFill && styled.every((s) => !hasLine(s)) ? 'No fill and no line: a guide. Drawn dashed in 2D, not built in 3D or the 3MF.'
      : noFill ? `Prints as a ${fmt(lined[0]?.stroke.width ?? width)} mm wall along the outline.`
        : open.some((s) => s.params.hairline) ? 'Broken open: shown as a thin line until you close it again (Join ends) or set a width. In 3D it is still this width.' : '';
    if (note) host.appendChild(Object.assign(document.createElement('p'), { className: 'hint small', textContent: note }));
  }

  // Common line widths for 3D printing, offered by the width field.
  function ensureWidthList() {
    if (document.getElementById('lineWidths')) return;
    const dl = document.createElement('datalist');
    dl.id = 'lineWidths';
    for (const v of [0.4, 0.8, 1, 1.2, 1.6, 2, 3, 4, 5]) dl.appendChild(new Option(`${v} mm`, String(v)));
    document.body.appendChild(dl);
  }

  // Swatch + arrow + label. state: a color id, 'none' or 'mixed'. opts.options (line): the
  // label opens the line's settings.
  function paintRow(kind, state, label, { tip, none, same, pick, options }) {
    const r = document.createElement('div');
    r.className = 'paint-row';
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = `paint-swatch ${kind}${state === 'none' ? ' none' : state === 'mixed' ? ' mixed' : ''}`;
    if (state !== 'none' && state !== 'mixed') sw.style.setProperty('--sw', colorHex(state));
    sw.title = tip;
    sw.setAttribute('aria-label', `${label} color`);
    sw.dataset.flyout = `paint-${kind}`;
    const arrow = iconButton('chevron', tip, () => flyout(sw, () => swatchPicker(state, { none, same, pick })), 'chevron');
    sw.addEventListener('click', () => flyout(sw, () => swatchPicker(state, { none, same, pick })));
    let lab;
    if (options) {
      lab = document.createElement('button');
      lab.type = 'button';
      lab.className = 'link-label';
      lab.textContent = label;
      lab.title = 'Line settings: where it sits and its corners';
      lab.dataset.flyout = 'line-options';
      lab.addEventListener('click', () => options(lab));
    } else {
      lab = Object.assign(document.createElement('span'), { className: 'paint-label', textContent: label });
    }
    r.append(sw, arrow, lab);
    return r;
  }

  function swatchPicker(current, { none, same, pick }) {
    const grid = document.createElement('div');
    grid.className = 'pop-swatches';
    const choose = (id) => { pick(id); closeFlyout(); };
    const add = (id, hex, name, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      if (hex) b.style.background = hex;
      b.title = name;
      b.setAttribute('aria-label', name);
      if (id === current || (id === null && current === 'none')) b.classList.add('current');
      b.addEventListener('click', () => choose(id));
      grid.appendChild(b);
    };
    if (none) add(null, '', 'None', 'swatch-none');
    const pal = PALETTES.find((p) => p.id === appState.activePalette) || PALETTES[0];
    const seen = new Set();
    const used = new Set(appState.doc.shapes.map((s) => s.colorId));
    const project = Object.entries(appState.doc.embeddedColors || {}).filter(([id]) => used.has(id)).map(([id, c]) => ({ id, ...c }));
    for (const c of [...pal.colors, ...customColors(), ...project]) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      add(c.id, c.hex, c.name);
    }
    host.appendChild(Object.assign(document.createElement('div'), { className: 'pop-title', textContent: pal.name }));
    host.appendChild(grid);
    if (same) buttonGrid([cmdButton('Same as fill', 'The line takes the shape\'s own color', () => { choose('same'); return ''; })], 1);
  }

  function lineOptions(st, setLine) {
    host.appendChild(Object.assign(document.createElement('div'), { className: 'pop-title', textContent: 'Line' }));
    row(selectField('Sits', [['center', 'On the outline'], ['inside', 'Inside'], ['outside', 'Outside']], st.align || 'center', (v) => setLine({ align: v }),
      'Where the line lies: centred on the outline, or wholly inside or outside it (inside keeps the outer size exact)'));
    row(selectField('Corners', [['sharp', 'Sharp'], ['round', 'Round']], st.join === 'round' ? 'round' : 'sharp', (v) => setLine({ join: v })));
    host.appendChild(Object.assign(document.createElement('p'), {
      className: 'hint small', textContent: 'Tip: Shift+click a color in the bottom bar to color the line.',
    }));
  }

  function selectField(label, options, value, onChange, title = '') {
    const wrap = document.createElement('label');
    wrap.className = 'field wide';
    if (title) wrap.title = title;
    const sel = document.createElement('select');
    sel.className = 'palette-select';
    for (const [v, t] of options) sel.add(new Option(t, v));
    sel.value = value;
    sel.addEventListener('change', () => onChange(sel.value));
    wrap.append(Object.assign(document.createElement('span'), { textContent: label }), sel);
    return wrap;
  }

  // ---------- the shape's own settings ----------
  function renderOwnSettings(s) {
    const ids = [s.id];
    if (s.type === 'rect') {
      section('Corners');
      row(numField('Radius', s.params.cornerRadius || 0, (v) => updateShapes(ids, (sh) => { sh.params.cornerRadius = v; }), { min: 0, max: Math.min(s.width, s.height) / 2 }));
    } else if (s.type === 'polygon') {
      section('Polygon');
      row(numField('Sides', s.params.sides, (v) => updateShapes(ids, (sh) => { sh.params.sides = Math.round(v); }), { unit: '', min: 3, max: 64, step: 1 }));
    } else if (s.type === 'star') {
      section('Star');
      row(
        numField('Points', s.params.points, (v) => updateShapes(ids, (sh) => { sh.params.points = Math.round(v); }), { unit: '', min: 3, max: 64, step: 1 }),
        numField('Inner', s.params.innerRatio * 100, (v) => updateShapes(ids, (sh) => { sh.params.innerRatio = v / 100; }), { unit: '%', min: 5, max: 95, step: 5, title: 'Inner points as a percentage of the outer size' }),
      );
    } else if (s.type === 'region') {
      const pieces = s.params.pieces.length;
      const holes = s.params.pieces.reduce((n, pc) => n + pc.holes.length, 0);
      host.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small', textContent: `${pieces} piece${pieces > 1 ? 's' : ''}${holes ? `, ${holes} hole${holes > 1 ? 's' : ''}` : ''}`,
      }));
    } else if (s.type === 'mesh') {
      const n = s.params.natural;
      host.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small',
        textContent: `${Number(s.params.triangles || 0).toLocaleString()} triangles · original size ${n.w.toFixed(1)} × ${n.h.toFixed(1)} × ${n.d.toFixed(1)} mm. Thickness under 3D sets its height.`,
      }));
    }
  }

  function cmdButton(label, title, run, cls = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `mini-btn ${cls}`.trim();
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', () => { const msg = run(); if (msg) setStatus(msg); });
    return b;
  }

  function buttonGrid(buttons, cols = 2) {
    const g = document.createElement('div');
    g.className = 'btn-grid';
    g.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    g.append(...buttons);
    host.appendChild(g);
  }

  // ---------- text ----------
  function runText(id, patch) {
    updateText(id, patch).catch((err) => setStatus(err.message, true));
  }

  function renderText(s) {
    const p = s.params;
    section('Text');
    const ta = document.createElement('textarea');
    ta.id = 'textInput';
    ta.className = 'text-input';
    ta.rows = Math.min(6, Math.max(2, p.text.split('\n').length + 1));
    ta.value = p.text;
    ta.title = 'Type the text; Enter starts a new line';
    let timer = null;
    ta.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => runText(s.id, { text: ta.value }), 200);
    });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Escape') ta.blur(); e.stopPropagation(); });
    host.appendChild(ta);

    // Font family + style.
    const families = listFamilies();
    const famSel = document.createElement('select');
    famSel.className = 'palette-select wide-select';
    famSel.title = 'Font';
    const groups = { builtin: 'Built-in (work everywhere)', file: 'Loaded font files', local: 'Installed on this computer' };
    for (const [src, label] of Object.entries(groups)) {
      const fams = families.filter((f) => f.source === src);
      if (!fams.length) continue;
      const og = document.createElement('optgroup');
      og.label = label;
      for (const f of fams) og.appendChild(new Option(f.family, `${f.source}:${f.family}`));
      famSel.appendChild(og);
    }
    const available = fontAvailable(p.font);
    if (!available) famSel.add(new Option(`${p.font.family} (not on this computer)`, 'missing'), 0);
    famSel.value = available ? `${p.font.source}:${p.font.family}` : 'missing';
    const styleSel = document.createElement('select');
    styleSel.className = 'palette-select';
    styleSel.title = 'Style';
    const fillStyles = () => {
      styleSel.replaceChildren();
      const fam = families.find((f) => `${f.source}:${f.family}` === famSel.value);
      if (!fam) { styleSel.add(new Option(p.font.style, '')); return; }
      for (const st of fam.styles) styleSel.add(new Option(st.style, st.key));
      styleSel.value = fam.styles.some((st) => st.key === p.font.key) ? p.font.key : fam.styles[0].key;
    };
    fillStyles();
    famSel.addEventListener('change', () => {
      fillStyles();
      const fam = families.find((f) => `${f.source}:${f.family}` === famSel.value);
      if (!fam) return;
      const want = fam.styles.find((st) => st.style === p.font.style) || fam.styles.find((st) => /^regular$/i.test(st.style)) || fam.styles[0];
      styleSel.value = want.key;
      runText(s.id, { font: fontRefFor(want.key) });
    });
    styleSel.addEventListener('change', () => { if (styleSel.value) runText(s.id, { font: fontRefFor(styleSel.value) }); });
    row(famSel);
    row(styleSel);
    if (!available) {
      const warn = document.createElement('p');
      warn.className = 'hint small warn-text';
      warn.textContent = 'This font isn\'t on this computer. The text keeps its shape, but pick an available font to edit it.';
      host.appendChild(warn);
    }

    const fontBtns = [];
    if (localFontsSupported() && !localFontsLoaded()) {
      fontBtns.push(cmdButton('Use my installed fonts', 'List the fonts installed on this computer (your browser asks for permission the first time)', () => {
        loadInstalledFonts().then((n) => setStatus(`${n} installed fonts available`)).catch((err) => setStatus(err.message, true));
        return '';
      }));
    }
    fontBtns.push(cmdButton('Load font file…', 'Use a .ttf, .otf or .woff font file for this session', () => {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.ttf,.otf,.woff' });
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        if (!file) return;
        loadFontFile(file)
          .then((ref) => { runText(s.id, { font: ref }); setStatus(`Loaded ${ref.family} ${ref.style}`); })
          .catch((err) => setStatus(`Could not read that font: ${err.message}`, true));
      });
      input.click();
      return '';
    }));
    buttonGrid(fontBtns, fontBtns.length);

    row(
      numField('Size', effectiveSize(s), (v) => setEffectiveSize(s, v), { min: 0.5, max: 500, title: 'Font size in mm (the em size: capital letters are about 70% of this)' }),
      numField('Spacing', p.letterSpacing, (v) => runText(s.id, { letterSpacing: v }), { min: -20, max: 50, title: 'Extra space between letters' }),
    );
    row(numField('Line gap', Math.round(p.lineSpacing * 100), (v) => runText(s.id, { lineSpacing: v / 100 }), { unit: '%', min: 50, max: 400, step: 5, title: 'Distance between lines (100% = the font\'s normal spacing)' }));
    const alignBtns = ['left', 'center', 'right'].map((a) => {
      const b = cmdButton(a[0].toUpperCase() + a.slice(1), `Align lines ${a}`, () => { runText(s.id, { align: a }); return ''; });
      if (p.align === a) b.classList.add('active');
      return b;
    });
    buttonGrid(alignBtns, 3);
    buttonGrid([
      cmdButton('Ungroup into letters', 'Split the text into one editable path per letter, to move or node-edit each letter on its own (Ctrl+Shift+G). The text is no longer editable.', () => {
        ungroupSelection().then((m) => m && setStatus(m)).catch((err) => setStatus(err.message, true));
        return '';
      }),
      cmdButton('Convert to shape', 'Turn the text into a plain shape, so booleans, offset and Separate pieces work on the letters. The text is no longer editable.', convertSelectedTextToShape),
    ], 2);
  }

  // New text, or a double-click on text: bring the Text box into view (the Properties tab, if
  // the Layers tab is open) and put the cursor in it, with the words selected ready to type over.
  window.addEventListener('layerforge:edit-text', () => {
    const ta = body.querySelector('#textInput');
    if (!ta) return;
    const page = ta.closest('[data-panel-page]');
    if (page?.hidden) document.querySelector(`[data-panel-tab="${page.dataset.panelPage}"]`)?.click();
    ta.scrollIntoView({ block: 'nearest' });
    ta.focus();
    ta.select();
  });

  function renderNodes(s) {
    section('Nodes');
    const otherOutlines = Object.values(appState.nodeOthers || {}).filter((ks) => ks.length);
    const n = appState.nodeSelection.length + otherOutlines.reduce((t, ks) => t + ks.length, 0);
    if (appState.tool !== 'node') {
      buttonGrid([cmdButton('Edit nodes', 'Switch to the node tool (A) to move points and curve handles', () => { setState({ tool: 'node' }); return ''; })], 1);
      return;
    }
    const info = document.createElement('p');
    info.className = 'hint small';
    info.textContent = n ? `${n} node${n > 1 ? 's' : ''} selected${otherOutlines.length ? ` on ${otherOutlines.length + 1} outlines` : ''}` : 'Click a node to select it; Shift+click or drag a box for more';
    host.appendChild(info);
    const outlines = contourCount(s);
    if (outlines > 1) {
      const where = document.createElement('p');
      where.className = 'hint small';
      where.textContent = `Editing outline ${activeContour(s) + 1} of ${outlines} (pieces and holes): click another outline to edit it`;
      host.appendChild(where);
    }
    const btns = [
      cmdButton('Smooth', 'Round the selected nodes so the curve flows through them (or double-click a node)', smoothSelectedNodes),
      cmdButton('Corner', 'Make the selected nodes sharp corners with straight sides', cornerSelectedNodes),
      cmdButton('Add node', 'Add a node halfway between selected neighbours (or double-click the outline)', addNodesBetweenSelected),
      cmdButton('Delete node', 'Remove the selected nodes (Delete key)', deleteSelectedNodes),
    ];
    if (!s.params.closed) btns.push(cmdButton('Join ends', 'Join the two ends so the line becomes a filled shape', joinEnds));
    else btns.push(cmdButton('Break here', 'Open the shape at the selected node, turning it into a line', breakAtSelected));
    for (const b of btns.slice(0, 4)) b.disabled = !n;
    if (s.params.closed) btns[4].disabled = n !== 1;
    if (outlines > 1) btns.push(cmdButton('Delete outline', 'Remove the whole outline being edited (a piece or a hole)', deleteActiveContour));
    buttonGrid(btns);
    row(checkbox('Snap nodes to grid', appState.snap.enabled, (v) => setState({ snap: { ...appState.snap, enabled: v } }),
      `Dragged nodes land on the ${appState.snap.step} mm grid · shortcut: # · off: hold Alt while dragging to snap · on: Alt to move freely`));
    const tip = document.createElement('p');
    tip.className = 'hint small';
    tip.textContent = 'Drag a line between two nodes to bend it into a curve.';
    host.appendChild(tip);
  }

  // ---------- align ----------
  function renderAlign(shapes) {
    const units = new Set(shapes.map((s) => topGroupId(s) || s.id)).size;
    section('Alignment');
    const r = document.createElement('div');
    r.className = 'icon-row';
    const a = (name, edge, keys) => iconButton(name, `${ALIGN_EDGES[edge]} (${keys})`, () => alignSelected(edge));
    const more = iconButton('more', 'More: what to align to, by centers, center on plate, even spacing', () => flyout(more, () => alignMore(shapes, units)));
    more.dataset.flyout = 'align-more';
    r.append(
      a('alignLeft', 'left', 'Alt+Left'), a('alignHCenter', 'hcenter', 'Alt+Page Down'), a('alignRight', 'right', 'Alt+Right'),
      a('alignTop', 'top', 'Alt+Up'), a('alignVCenter', 'vcenter', 'Alt+Page Up'), a('alignBottom', 'bottom', 'Alt+Down'),
      more,
    );
    host.appendChild(r);
    if (units > 1 && appState.alignTo === 'key') {
      const key = shapes.find((s) => s.id === appState.keyId);
      host.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small',
        textContent: key ? `Aligning to the key object: ${key.name} (marked KEY). Click another selected item to change it.` : 'Click one of the selected items to make it the key object.',
      }));
    }
  }

  function alignMore(shapes, units) {
    host.appendChild(Object.assign(document.createElement('div'), { className: 'pop-title', textContent: 'Align' }));
    if (units > 1) {
      row(selectField('Align to', [['selection', 'Selection (box around all)'], ['key', 'Key object (stays put)'], ['plate', 'Build plate']], appState.alignTo,
        (v) => setState({ alignTo: v }), 'What the items line up to. Key object: the item you clicked last stays where it is and the others line up to it.'));
    }
    buttonGrid([
      cmdButton('By centers', `${ALIGN_EDGES.centers} (Alt+Home)`, () => alignSelected('centers')),
      cmdButton('Center on plate', 'Move the whole selection to the middle of the build plate; the items keep their spacing (Shift+Home)', centerOnPlate),
    ]);
    if (units >= 3) {
      buttonGrid([
        cmdButton('Space across', 'Equal gaps left to right; the outer two stay put', () => distributeSelected('x')),
        cmdButton('Space up/down', 'Equal gaps top to bottom; the outer two stay put', () => distributeSelected('y')),
      ]);
    }
  }

  // ---------- quick actions ----------
  function renderQuickActions(shapes) {
    section('Quick Actions');
    const one = shapes.length === 1 ? shapes[0] : null;
    const mesh = shapes.some((s) => s.type === 'mesh');
    const btns = [];
    if (shapes.length >= 2 && !mesh) {
      btns.push(flyoutButton('Boolean…', 'Union, Subtract, Intersection, Weld or the Boolean Assistant', 'boolean', booleanFlyout));
      btns.push(cmdButton('Combine', 'Join the selected shapes into one shape without merging them: each keeps its own outline and holes (Ctrl+K). Separate pieces splits them again.', combineSelected));
    }
    if (canBreakApart(shapes)) btns.push(cmdButton('Break Apart', 'Make every outline a solid shape of its own, holes included (Ctrl+Shift+K). The shape a hole was cut from is filled in, and the former holes lie on top in the same color, selected so you can move, recolor or delete them. To keep holes cut out, use Separate pieces.', breakApartSelected));
    if (canSeparatePieces(shapes)) btns.push(cmdButton('Separate pieces', 'Make each separate solid piece its own shape, with its holes still cut out, e.g. the letters of converted text', separatePiecesSelected));
    if (!mesh) btns.push(flyoutButton('Offset Path…', 'Grow or shrink the outline, as a copy or the shape itself', 'offset', offsetFlyout));
    const simplifiable = shapes.filter(canSimplify);
    if (simplifiable.length) btns.push(flyoutButton('Simplify…', 'Redraw with fewer nodes', 'simplify', () => simplifyFlyout(simplifiable)));
    if (!mesh && shapes.some((s) => isClosed(s) && s.type !== 'text')) btns.push(flyoutButton('Circles…', 'Make circle, or make near-circles perfectly round', 'circles', renderCircles));
    btns.push(flyoutButton('Silhouette…', 'One outline around everything selected, for a backing or a cut-out', 'silhouette', renderSilhouette));
    if (one?.type === 'path') {
      btns.push(cmdButton('Edit nodes', 'Switch to the node tool (A) to move points and curve handles', () => { setState({ tool: 'node' }); return ''; }));
    } else if (shapes.some((s) => s.type !== 'path' && canConvertToPath(s))) {
      btns.push(cmdButton('Convert to path', 'Turn the shape into a path whose nodes you can edit with the node tool (A)', convertSelectedToPath));
    }
    if (shapes.length === 2 && shapes.every((x) => x.type === 'path' && !x.params.closed)) {
      btns.push(cmdButton('Join lines', 'Join the two lines into one at their nearest ends', joinSelectedLines));
    }
    if (one?.type === 'text') btns.push(cmdButton('Convert to shape', 'Turn the text into a plain shape, so booleans, offset and Separate pieces work on the letters. The text is no longer editable.', convertSelectedTextToShape));
    btns.push(
      cmdButton('Bring to Front', 'Put the selection on top of everything else in the stack', () => { reorderSelected('top'); return ''; }),
      cmdButton('Send to Back', 'Put the selection under everything else in the stack', () => { reorderSelected('bottom'); return ''; }),
      cmdButton('Duplicate', 'Copy the selection (Ctrl+D)', () => { duplicateSelected(); return ''; }),
      cmdButton('Repeat…', 'Evenly spaced copies in a row, a grid or a circle', () => { openRepeat(); return ''; }),
      cmdButton('Hide', 'Hide the selection (show it again with the eye in the Objects list)', () => {
        updateShapes(shapes.map((s) => s.id), (sh) => { sh.visible = false; });
        return '';
      }),
    );
    const g = document.createElement('div');
    g.className = 'btn-grid quick-grid';
    g.style.gridTemplateColumns = 'repeat(2, 1fr)';
    if (btns.length % 2) btns.at(-1).classList.add('span');
    g.append(...btns);
    host.appendChild(g);
  }

  function booleanFlyout() {
    host.appendChild(Object.assign(document.createElement('div'), { className: 'pop-title', textContent: 'Boolean' }));
    const btns = [];
    for (const [op, label] of [['union', 'Union'], ['subtract', 'Subtract'], ['intersect', 'Intersection'], ['weld', 'Weld']]) {
      const info = BOOLEAN_OPS[op];
      const reason = booleanReason(op);
      const b = cmdButton(label, `${info.label} (${info.keys}): ${info.title}${reason ? `\nNot available: ${reason}` : ''}`, () => { closeFlyout(); return runBoolean(op); });
      b.classList.toggle('unavailable', !!reason);
      btns.push(b);
    }
    buttonGrid(btns);
    const reason = booleanReason('assistant');
    const asst = cmdButton('Boolean Assistant…', `See every result side by side and pick one (Ctrl+B)${reason ? `\nNot available: ${reason}` : ''}`, () => { closeFlyout(); return runBoolean('assistant'); });
    asst.classList.toggle('unavailable', !!reason);
    buttonGrid([asst], 1);
    host.appendChild(keepToggle('boolean-keep panel-keep'));
  }

  function offsetFlyout() {
    host.appendChild(Object.assign(document.createElement('div'), { className: 'pop-title', textContent: 'Offset Path' }));
    const o = appState.offset;
    row(numField('Distance', o.distance, (v) => setState({ offset: { ...appState.offset, distance: v } }), {
      min: -100, max: 100, title: 'Positive grows the outline, negative shrinks it',
    }));
    row(selectField('Corners', [['round', 'Round'], ['sharp', 'Sharp']], o.corners, (v) => setState({ offset: { ...appState.offset, corners: v } }), 'Corner style where the outline grows'));
    const run = (mode) => () => { closeFlyout(); return offsetSelected(appState.offset.distance, appState.offset.corners, mode); };
    buttonGrid([
      cmdButton('Offset copy', 'Make a new grown or shrunk shape just below this one, for a border or backplate', run('copy'), 'primary'),
      cmdButton('Offset shape', 'Grow or shrink this shape itself', run('replace')),
    ]);
  }

  function simplifyFlyout(shapes) {
    host.appendChild(Object.assign(document.createElement('div'), { className: 'pop-title', textContent: 'Simplify' }));
    host.appendChild(Object.assign(document.createElement('p'), { className: 'hint small', textContent: 'Redraw with fewer nodes, staying within this distance of the outline. Open lines are left as they are.' }));
    buttonGrid(SIMPLIFY_LEVELS.map((lv) => cmdButton(`${lv.label[0].toUpperCase()}${lv.label.slice(1)}`, `Within ${lv.tol} mm`, () => {
      closeFlyout();
      const r = simplifyShapes(shapes, lv.tol);
      if (!r) return '';
      return r.after < r.before
        ? `Simplified ${r.count} shape(s): ${r.before} → ${r.after} nodes (Ctrl+Z to undo)`
        : `Already as simple as it gets at this level (${r.after} nodes): try a stronger level`;
    })), 3);
  }

  // Perfect circles from wobbly ones (traced pictures often have slightly-off circles).
  function renderCircles() {
    section('Circles');
    row(selectField('Accept', Object.entries(CIRCLE_LEVELS).filter(([id]) => id !== 'off').map(([id, l]) => [id, l.label]), appState.circleLevel,
      (v) => setState({ circleLevel: v }), 'How far from round an outline may be and still count as a circle'));
    buttonGrid([
      cmdButton('Make circle', 'Turn each selected shape into the circle that best fits its outline, whatever its shape', () => { closeFlyout(); return makeCircleSelected(); }),
      cmdButton('Round near-circles', 'Make every outline and hole in the selection that is nearly a circle perfectly round; leave the rest alone',
        () => { closeFlyout(); return roundCirclesSelected(CIRCLE_LEVELS[appState.circleLevel].tol); }),
    ]);
  }

  // One outline around everything selected, for a backing or a cut-out shape.
  function renderSilhouette() {
    section('Silhouette');
    const o = appState.silhouette;
    const put = (patch) => setState({ silhouette: { ...appState.silhouette, ...patch } });
    row(
      numField('Border', o.border, (v) => put({ border: v }), { min: -50, max: 100, title: 'How far the outline reaches past the shapes (0 = exactly their edge)' }),
      numField('Gaps', o.joinGaps, (v) => put({ joinGaps: v }), { min: 0, max: 100, title: 'Join gaps: separate parts closer than about this join into one piece (bigger values also round off deep notches)' }),
    );
    row(numField('Thickness', o.thickness, (v) => put({ thickness: v }), { min: 0.05, max: 500, title: 'Height of the silhouette in 3D' }));
    host.appendChild(checkbox('Keep holes that go all the way through', o.keepHoles, (v) => put({ keepHoles: v }),
      'Off fills in every hole (like a solid backing); on keeps openings such as the middle of a ring'));
    host.appendChild(checkbox('Put it under the selection as a backing', o.lift, (v) => put({ lift: v }),
      'The selected shapes are lifted to sit on top of it. Off places it at the same height, just below in the stack.'));
    buttonGrid([cmdButton('Make silhouette', 'One outline around everything selected, in the current filament color', () => { closeFlyout(); return silhouetteSelected(appState.silhouette); }, 'primary')], 1);
  }

  function renderHeight(shapes) {
    section('3D');
    const ids = shapes.map((s) => s.id);
    // Shelled shapes (set up in the 3D view's panel): what they are, and a way back to solid.
    const shelled = shapes.filter(shellOf);
    if (shelled.length) {
      const sh = shelled[0].shell;
      const same = shelled.every((s) => s.shell.wall === sh.wall && s.shell.open === sh.open);
      const what = same ? `${fmt(sh.wall)} mm walls, ${sh.open === 'none' ? 'closed (hollow inside)' : `open at the ${sh.open}`}` : 'different settings';
      host.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small',
        textContent: `${shelled.length === shapes.length ? (shapes.length === 1 ? 'Shelled' : 'All shelled') : `${shelled.length} of ${shapes.length} shelled`}: ${what}. Change it in the 3D view.`,
      }));
      buttonGrid([cmdButton('Remove shell', 'Make it solid again', () => {
        updateShapes(shelled.map((s) => s.id), (s) => { delete s.shell; });
        return 'Solid again';
      })], 1);
    }
    // Rounded or bevelled edges (also set up in the 3D view's panel).
    const edged = shapes.filter(edgeOf);
    if (edged.length) {
      const e = edged[0].edge;
      const same = edged.every((s) => s.edge.kind === e.kind && s.edge.size === e.size && s.edge.where === e.where);
      const what = same ? `${e.kind === 'chamfer' ? 'chamfer' : 'fillet'} ${fmt(e.size)} mm, ${EDGE_WHERE_TEXT[e.where]}` : 'different settings';
      host.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small',
        textContent: `${edged.length === shapes.length ? (shapes.length === 1 ? 'Edges' : 'All edged') : `${edged.length} of ${shapes.length} edged`}: ${what}. Change it in the 3D view.`,
      }));
      buttonGrid([cmdButton('Sharp edges', 'Take the fillet or chamfer off', () => {
        updateShapes(edged.map((s) => s.id), (s) => { delete s.edge; });
        return 'Sharp edges again';
      })], 1);
    }
    // 3D settings made in the 3D view or the Revolve / Sweep tab: what they are, and a way back.
    const extras = [
      { has: formOf, text: (s) => ({ taper: `tapers to ${Math.round((s.form.top ?? 0) * 100)} % at the top`, sphere: 'a sphere', dome: 'a dome' })[s.form.kind], off: 'Straight sides', drop: (s) => { delete s.form; }, where: '3D view' },
      { has: gripOf, text: (s) => `gripped: ${s.params.grip.count} ${s.params.grip.kind === 'dents' ? 'finger dents' : 'ridges'} around it`, off: 'Smooth outline', drop: (s) => { delete s.params.grip; }, where: '3D view' },
      { has: threadOf, text: (s) => `threaded, ${fmt(s.thread.pitch)} mm pitch`, off: 'Smooth again', drop: (s) => { delete s.thread; }, where: '3D view' },
      { has: faceTextOf, text: () => 'on a face (shown from above, in its place)', off: 'Lay it flat', drop: (s) => { delete s.onFace; delete s.tilt; delete s.cut; }, where: '3D view with the Text tool' },
      { has: (s) => tiltOf(s) && !faceTextOf(s), text: (s) => `tilted ${fmt(s.tilt.x || 0)}° around X and ${fmt(s.tilt.y || 0)}° around Y (shown from above, in its tilted place)`, off: 'Stand upright', drop: (s) => { delete s.tilt; }, where: '3D view' },
      { has: (s) => hostOf(s), text: (s) => `on ${hostOf(s).name}, and ${shapes.length > 1 ? 'go' : 'goes'} along with it`, off: 'Let go of it', drop: (s) => { delete s.on; }, where: '3D view' },
      { has: isCutter, text: () => 'a cutter (prints nothing, cuts what it overlaps)', off: 'Print it again', drop: (s) => { delete s.cut; }, where: '3D view' },
      { has: revolveOf, text: (s) => `revolved around its ${({ left: 'left edge', center: 'middle', right: 'right edge' })[s.revolve.axis]}`, off: 'Flat again', drop: (s) => { delete s.revolve; }, where: 'Revolve / Sweep tab' },
      { has: sweepOf, text: (s) => `swept: a ${s.sweep.profile === 'v' ? 'V' : s.sweep.profile === 'half' ? 'half-round' : s.sweep.profile} bar ${fmt(s.sweep.width)} mm wide`, off: 'Flat again', drop: (s) => { delete s.sweep; }, where: 'Revolve / Sweep tab' },
    ];
    for (const x of extras) {
      const with_ = shapes.filter(x.has);
      if (!with_.length) continue;
      const texts = [...new Set(with_.map(x.text))];
      host.appendChild(Object.assign(document.createElement('p'), {
        className: 'hint small',
        textContent: `${with_.length === shapes.length ? (shapes.length === 1 ? 'It is' : 'All are') : `${with_.length} of ${shapes.length} are`} ${texts.length === 1 ? texts[0] : 'set up in 3D'}. Change it in the ${x.where}.`,
      }));
      buttonGrid([cmdButton(x.off, `Take it off ${with_.length === 1 ? with_[0].name : `${with_.length} shapes`}`, () => {
        updateShapes(with_.map((s) => s.id), x.drop);
        return x.off;
      })], 1);
    }
    const layerIds = new Set(shapes.map((s) => s.layerId));
    const wrap = document.createElement('label');
    wrap.className = 'field wide';
    wrap.title = 'The layer decides where the shape sits in the print (you can also drag it onto a layer in the Objects list)';
    const span = document.createElement('span');
    span.textContent = 'Layer';
    const select = document.createElement('select');
    select.className = 'palette-select';
    if (layerIds.size > 1) select.add(new Option('(several layers)', ''));
    for (let i = appState.doc.layers.length - 1; i >= 0; i--) {
      const L = appState.doc.layers[i];
      select.add(new Option(`${L.name}${L.locked ? ' (locked)' : ''}`, L.id));
    }
    select.value = layerIds.size > 1 ? '' : shapes[0].layerId;
    select.addEventListener('change', () => { if (select.value) setStatus(moveShapesToLayer(ids, select.value)); });
    wrap.append(span, select);
    row(wrap);

    const own = shapes.filter((s) => s.ownThickness);
    const same = shapes.every((s) => s.thickness === shapes[0].thickness);
    const field = numField('Thickness', same ? shapes[0].thickness : 0, (v) => setOwnThickness(ids, v), {
      min: 0.05, max: 500, title: 'Typing a thickness gives the shape its own, instead of its layer\'s',
    });
    if (!same) { field.querySelector('input').placeholder = 'mixed'; field.querySelector('input').value = ''; }
    row(field);
    const sameLift = shapes.every((s) => (s.lift || 0) === (shapes[0].lift || 0));
    const liftField = numField('Lift', sameLift ? shapes[0].lift || 0 : 0, (v) => setLift(ids, v), {
      min: -500, max: 500, title: 'How far above its layer\'s base the shape starts (0 = resting on the layer). You can also drag it up or down in the 3D view',
    });
    if (!sameLift) { liftField.querySelector('input').placeholder = 'mixed'; liftField.querySelector('input').value = ''; }
    row(liftField);
    const info = document.createElement('p');
    info.className = 'hint small';
    if (shapes.length === 1) {
      const s = shapes[0];
      const L = layerById(s.layerId);
      info.textContent = `From ${fmt(s.z)} to ${fmt(s.z + s.thickness)} mm · ${s.ownThickness ? `own thickness (${L?.name || 'layer'}: ${fmt(L?.depth ?? 0)} mm)` : `thickness from ${L?.name || 'its layer'}`}`;
    } else {
      info.textContent = own.length ? `${own.length} of ${shapes.length} have their own thickness` : 'Thickness from their layers';
    }
    host.appendChild(info);
    if (own.length) row(cmdButton('Use the layer\'s thickness', 'Follow the layer\'s thickness again', () => { setOwnThickness(own.map((s) => s.id), null); }));
  }


  subscribe((state, patch) => {
    if ('selection' in patch || 'docVersion' in patch || 'colorsVersion' in patch
      || 'plate' in patch || 'snap' in patch || 'lockProportions' in patch || 'currentFilament' in patch
      || 'tool' in patch || 'nodeSelection' in patch || 'nodeOthers' in patch || 'fontsVersion' in patch || 'alignTo' in patch || 'keyId' in patch
      || 'dimOtherLayers' in patch) {
      if ('selection' in patch || 'lockProportions' in patch || 'fontsVersion' in patch) signature = ''; // force rebuild
      if ('selection' in patch) closeFlyout();
      render();
    }
  });
  render();
}
