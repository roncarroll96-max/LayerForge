// Right-hand properties panel for the 2D view. Typed values apply on Enter or when the field
// loses focus. Positions are shape centres, in mm, with Y pointing up like the printer bed.
import { appState, setState, subscribe } from '../core/appState.js';
import {
  selectedShapes, updateShapes, selectionBBox, changeDoc, resolveHeights, topGroupId,
} from '../core/document.js';
import {
  activeLayer, layerById, layerIndex, updateLayer, addLayer, duplicateLayer, moveLayer, selectLayerShapes,
  moveShapesToLayer, setOwnThickness, setFaceDown,
} from '../core/layers.js';
import { askDeleteLayer } from './layerDialogs.js';
import { findColor } from '../core/colors.js';
import { isClosed } from '../core/geometry.js';
import {
  combineSelected, breakApartSelected,
  canBreakApart, offsetSelected, alignSelected, centerOnPlate, distributeSelected, ALIGN_EDGES, silhouetteSelected, makeCircleSelected, roundCirclesSelected,
} from '../core/shapeCommands.js';
import { CIRCLE_LEVELS } from '../core/circles.js';
import { setStatus } from './shell.js';
import { runBoolean, keepToggle } from './booleanTools.js';
import { setLift } from '../core/transform3d.js';
import { BOOLEAN_OPS, booleanReason } from '../core/booleanCommands.js';
import { updateText, effectiveSize, setEffectiveSize, convertSelectedTextToShape } from '../text/textCommands.js';
import {
  listFamilies, fontAvailable, fontRefFor, localFontsSupported, localFontsLoaded, loadInstalledFonts, loadFontFile,
} from '../text/fonts.js';
import {
  canConvertToPath, convertSelectedToPath, joinSelectedLines, smoothSelectedNodes, cornerSelectedNodes,
  deleteSelectedNodes, addNodesBetweenSelected, joinEnds, breakAtSelected, activeContour, deleteActiveContour,
} from '../core/nodeCommands.js';
import { contourCount } from '../core/pathNodes.js';
import { normalizeAngle } from '../view2d/tools2d.js';

const fmt = (n) => (Math.round(n * 100) / 100).toString();

export function initPropertiesPanel(body, title) {
  let signature = '';

  function render() {
    const shapes = selectedShapes();
    const sig = (shapes.map((s) => s.id + s.type + (s.params.closed ? 'c' : '') + s.layerId + (s.ownThickness ?? '') + ':' + (s.lift || 0)).join('|') || 'none')
      + `|${appState.tool === 'node' ? `node${appState.nodeSelection.length}c${appState.nodeContour}` : ''}`
      + `|${shapes.length === 1 && shapes[0].type === 'path' ? contourCount(shapes[0]) : ''}`
      + `|snap${appState.snap.enabled}|${appState.alignTo}|${appState.keyId}`
      + `|${JSON.stringify(shapes.length ? '' : activeLayer())}|${appState.doc.layers.length}|${appState.doc.faceDown}|${appState.dimOtherLayers}`;
    if (sig !== signature || !body.contains(document.activeElement)) {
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
    body.appendChild(h);
  }

  function row(...children) {
    const r = document.createElement('div');
    r.className = 'props-row';
    r.append(...children);
    body.appendChild(r);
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
    const commit = () => {
      const v = parseFloat(input.value);
      if (!Number.isFinite(v)) { input.value = fmt(value); return; }
      const clamped = Math.min(max, Math.max(min, v));
      if (clamped !== value) onCommit(clamped);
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
    row(checkbox('Snap to grid', appState.snap.enabled, (v) => setState({ snap: { ...appState.snap, enabled: v } }), 'Shortcut: # · hold Alt while dragging to ignore'));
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
    body.appendChild(p);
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
    body.appendChild(info);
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

  function renderSingle(s) {
    title.textContent = 'Shape';
    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'name-input';
    name.value = s.name;
    name.addEventListener('change', () => { const v = name.value.trim(); if (v) updateShapes([s.id], (sh) => { sh.name = v; }); });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
    row(name);

    section('Position (center)');
    row(
      numField('X', s.x, (v) => updateShapes([s.id], (sh) => { sh.x = v; })),
      numField('Y', s.y, (v) => updateShapes([s.id], (sh) => { sh.y = v; })),
    );

    section('Size');
    const lock = appState.lockProportions;
    row(
      numField('Width', s.width, (v) => updateShapes([s.id], (sh) => {
        if (lock && sh.width && sh.height) sh.height *= v / sh.width;
        sh.width = v;
      }), { min: 0.1 }),
      numField('Height', s.height, (v) => updateShapes([s.id], (sh) => {
        if (lock && sh.width && sh.height) sh.width *= v / sh.height;
        sh.height = v;
      }), { min: s.height ? 0.1 : 0 }),
    );
    row(checkbox('Lock proportions', lock, (v) => setState({ lockProportions: v }), 'Typed width and height keep their ratio. Corner handles always keep it; side handles never do.'));
    row(numField('Rotation', s.rotation, (v) => updateShapes([s.id], (sh) => { sh.rotation = normalizeAngle(v); }), { unit: '°', step: 1 }));

    if (s.type === 'rect') {
      section('Corners');
      row(numField('Radius', s.params.cornerRadius || 0, (v) => updateShapes([s.id], (sh) => { sh.params.cornerRadius = v; }), { min: 0, max: Math.min(s.width, s.height) / 2 }));
    } else if (s.type === 'polygon') {
      section('Polygon');
      row(numField('Sides', s.params.sides, (v) => updateShapes([s.id], (sh) => { sh.params.sides = Math.round(v); }), { unit: '', min: 3, max: 64, step: 1 }));
    } else if (s.type === 'star') {
      section('Star');
      row(
        numField('Points', s.params.points, (v) => updateShapes([s.id], (sh) => { sh.params.points = Math.round(v); }), { unit: '', min: 3, max: 64, step: 1 }),
        numField('Inner', s.params.innerRatio * 100, (v) => updateShapes([s.id], (sh) => { sh.params.innerRatio = v / 100; }), { unit: '%', min: 5, max: 95, step: 5, title: 'Inner points as a percentage of the outer size' }),
      );
    } else if (s.type === 'region') {
      const pieces = s.params.pieces.length;
      const holes = s.params.pieces.reduce((n, pc) => n + pc.holes.length, 0);
      const info = document.createElement('p');
      info.className = 'hint small';
      info.textContent = `${pieces} piece${pieces > 1 ? 's' : ''}${holes ? `, ${holes} hole${holes > 1 ? 's' : ''}` : ''}`;
      section('Shape');
      body.appendChild(info);
    } else if (s.type === 'mesh') {
      const n = s.params.natural;
      const info = document.createElement('p');
      info.className = 'hint small';
      info.textContent = `Imported model · ${Number(s.params.triangles || 0).toLocaleString()} triangles · original size ${n.w.toFixed(1)} × ${n.h.toFixed(1)} × ${n.d.toFixed(1)} mm. Thickness below sets its height.`;
      section('Model');
      body.appendChild(info);
    } else if (s.type === 'path' && !isClosed(s)) {
      section('Line');
      // Setting a width on a broken-open shape ends its hairline look: it shows at that width.
      row(numField('Line width', s.params.strokeWidth || 1, (v) => updateShapes([s.id], (sh) => { sh.params.strokeWidth = v; delete sh.params.hairline; }), { min: 0.1, max: 50 }));
      if (s.params.hairline) {
        body.appendChild(Object.assign(document.createElement('p'), {
          className: 'hint small',
          textContent: 'Broken open: shown as a thin line while you edit. Close it again (drag one end onto the other, or Join ends) to fill it, or set a line width. In 3D and the 3MF it is still this line width.',
        }));
      }
    }

    if (s.type === 'text') renderText(s);
    if (s.type === 'path') renderNodes(s);
    else if (canConvertToPath(s)) {
      buttonGrid([cmdButton('Convert to path', 'Turn this shape into a path whose nodes you can edit with the node tool (A). Outlines and holes each get their own nodes. Clicking the shape with the node tool does the same.', convertSelectedToPath)], 1);
    }
    renderShapeTools([s]);
    renderHeight([s]);

    section('Filament');
    colorRow(s.colorId);
    row(checkbox('Visible', s.visible, (v) => updateShapes([s.id], (sh) => { sh.visible = v; })));
  }

  // ---------- shape tools: booleans, offset, align ----------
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
    body.appendChild(g);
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
    body.appendChild(ta);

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
      body.appendChild(warn);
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
    buttonGrid([cmdButton('Convert to shape', 'Turn the text into a plain shape, so booleans, offset and Break apart work on the letters. The text is no longer editable.', convertSelectedTextToShape)], 1);
  }

  window.addEventListener('layerforge:edit-text', () => {
    const ta = body.querySelector('#textInput');
    if (ta) { ta.focus(); ta.select(); }
  });

  function renderNodes(s) {
    section('Nodes');
    const n = appState.nodeSelection.length;
    if (appState.tool !== 'node') {
      buttonGrid([cmdButton('Edit nodes', 'Switch to the node tool (A) to move points and curve handles', () => { setState({ tool: 'node' }); return ''; })], 1);
      return;
    }
    const info = document.createElement('p');
    info.className = 'hint small';
    info.textContent = n ? `${n} node${n > 1 ? 's' : ''} selected` : 'Click a node to select it; Shift+click or drag a box for more';
    body.appendChild(info);
    const outlines = contourCount(s);
    if (outlines > 1) {
      const where = document.createElement('p');
      where.className = 'hint small';
      where.textContent = `Editing outline ${activeContour(s) + 1} of ${outlines} (pieces and holes): click another outline to edit it`;
      body.appendChild(where);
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
      `Dragged nodes land on the ${appState.snap.step} mm grid · shortcut: # · hold Alt while dragging to ignore`));
    const tip = document.createElement('p');
    tip.className = 'hint small';
    tip.textContent = 'Drag a line between two nodes to bend it into a curve.';
    body.appendChild(tip);
  }

  function renderShapeTools(shapes) {
    if (shapes.some((s) => s.type === 'mesh')) {
      section('Shape tools');
      const info = document.createElement('p');
      info.className = 'hint small';
      info.textContent = 'Imported models (STL/3MF) can be moved, sized, turned, raised and recolored. Combining and offset come later.';
      body.appendChild(info);
      renderSilhouette();
      renderAlign(shapes);
      return;
    }
    if (shapes.length >= 2 || canBreakApart(shapes)) {
      section('Boolean and combine');
      const btns = [];
      if (shapes.length >= 2) {
        // Boolean tools: same rules as the stacked button on the tool strip.
        for (const [op, label] of [['assistant', 'Assistant…'], ['union', 'Union'], ['subtract', 'Subtract'], ['intersect', 'Intersection'], ['weld', 'Weld']]) {
          const info = BOOLEAN_OPS[op];
          const reason = booleanReason(op);
          const b = cmdButton(label, `${info.label} (${info.keys}): ${info.title}${reason ? `\nNot available: ${reason}` : ''}`, () => runBoolean(op));
          b.classList.toggle('unavailable', !!reason);
          btns.push(b);
        }
        btns.push(
          cmdButton('Combine', 'Make one shape that keeps each outline (Ctrl+K). Break apart separates them again.', combineSelected),
        );
      }
      if (canBreakApart(shapes)) btns.push(cmdButton('Break apart', 'Make each separate piece its own shape (Ctrl+Shift+K)', breakApartSelected));
      buttonGrid(btns);
      if (shapes.length >= 2) body.appendChild(keepToggle('boolean-keep panel-keep'));
    }

    section('Offset');
    const o = appState.offset;
    const corners = document.createElement('label');
    corners.className = 'field';
    corners.title = 'Corner style where the outline grows';
    const cSpan = document.createElement('span');
    cSpan.textContent = 'Corners';
    const cSel = document.createElement('select');
    cSel.className = 'palette-select';
    cSel.add(new Option('Round', 'round'));
    cSel.add(new Option('Sharp', 'sharp'));
    cSel.value = o.corners;
    cSel.addEventListener('change', () => setState({ offset: { ...appState.offset, corners: cSel.value } }));
    corners.append(cSpan, cSel);
    row(numField('Distance', o.distance, (v) => setState({ offset: { ...appState.offset, distance: v } }), {
      min: -100, max: 100, title: 'Positive grows the outline, negative shrinks it',
    }), corners);
    const run = (mode) => () => offsetSelected(appState.offset.distance, appState.offset.corners, mode);
    buttonGrid([
      cmdButton('Offset copy', 'Make a new grown or shrunk shape just below this one, for a border or backplate', run('copy')),
      cmdButton('Offset shape', 'Grow or shrink this shape itself', run('replace')),
    ]);
    renderCircles();
    renderSilhouette();
    renderAlign(shapes);
  }

  // Perfect circles from wobbly ones (traced pictures often have slightly-off circles).
  function renderCircles() {
    section('Circles');
    const wrap = document.createElement('label');
    wrap.className = 'field';
    wrap.title = 'How far from round an outline may be and still count as a circle';
    const span = document.createElement('span');
    span.textContent = 'Accept';
    const sel = document.createElement('select');
    sel.className = 'palette-select';
    for (const [id, l] of Object.entries(CIRCLE_LEVELS)) if (id !== 'off') sel.add(new Option(l.label, id));
    sel.value = appState.circleLevel;
    sel.addEventListener('change', () => setState({ circleLevel: sel.value }));
    wrap.append(span, sel);
    row(wrap);
    buttonGrid([
      cmdButton('Make circle', 'Turn each selected shape into the circle that best fits its outline, whatever its shape', makeCircleSelected),
      cmdButton('Round near-circles', 'Make every outline and hole in the selection that is nearly a circle perfectly round; leave the rest alone',
        () => roundCirclesSelected(CIRCLE_LEVELS[appState.circleLevel].tol)),
    ]);
  }

  // One outline around everything selected, for a backing or a cut-out shape.
  function renderSilhouette() {
    section('Silhouette');
    const o = appState.silhouette;
    const put = (patch) => setState({ silhouette: { ...appState.silhouette, ...patch } });
    row(
      numField('Border', o.border, (v) => put({ border: v }), { min: -50, max: 100, title: 'How far the outline reaches past the shapes (0 = exactly their edge)' }),
      numField('Join gaps', o.joinGaps, (v) => put({ joinGaps: v }), { min: 0, max: 100, title: 'Separate parts closer than about this join into one piece (bigger values also round off deep notches)' }),
    );
    row(numField('Thickness', o.thickness, (v) => put({ thickness: v }), { min: 0.05, max: 500, title: 'Height of the silhouette in 3D' }));
    body.appendChild(checkbox('Keep holes that go all the way through', o.keepHoles, (v) => put({ keepHoles: v }),
      'Off fills in every hole (like a solid backing); on keeps openings such as the middle of a ring'));
    body.appendChild(checkbox('Put it under the selection as a backing', o.lift, (v) => put({ lift: v }),
      'The selected shapes are lifted to sit on top of it. Off places it at the same height, just below in the stack.'));
    buttonGrid([cmdButton('Make silhouette', 'One outline around everything selected, in the current filament color', () => silhouetteSelected(appState.silhouette))], 1);
  }

  function renderAlign(shapes) {
    const units = new Set(shapes.map((s) => topGroupId(s) || s.id)).size;
    section(units === 1 ? 'Align to build plate' : 'Align');
    if (units > 1) {
      const sel = document.createElement('select');
      for (const [v, t] of [['selection', 'Selection (box around all)'], ['key', 'Key object (stays put)'], ['plate', 'Build plate']]) {
        sel.appendChild(Object.assign(document.createElement('option'), { value: v, textContent: t }));
      }
      sel.className = 'palette-select';
      sel.value = appState.alignTo;
      sel.title = 'What the items line up to. Key object: the item you clicked last stays where it is and the others line up to it.';
      sel.addEventListener('change', () => setState({ alignTo: sel.value }));
      const lab = document.createElement('label');
      lab.className = 'field';
      lab.append(Object.assign(document.createElement('span'), { textContent: 'Align to' }), sel);
      row(lab);
      if (appState.alignTo === 'key') {
        const key = shapes.find((s) => s.id === appState.keyId);
        const g = key && topGroupId(key);
        const name = key ? (g && shapes.filter((s) => topGroupId(s) === g).length > 1 ? appState.doc.groups[g]?.name || key.name : key.name) : null;
        const p = document.createElement('p');
        p.className = 'hint small';
        p.textContent = name ? `Key object: ${name} (marked KEY). Click another selected item to change it.` : 'Click one of the selected items to make it the key object.';
        body.appendChild(p);
      }
    }
    const a = (label, edge, keys) => cmdButton(label, `${ALIGN_EDGES[edge]} (${keys})`, () => alignSelected(edge));
    buttonGrid([
      a('Left', 'left', 'Alt+Left'), a('Center', 'hcenter', 'Alt+Page Down'), a('Right', 'right', 'Alt+Right'),
      a('Top', 'top', 'Alt+Up'), a('Middle', 'vcenter', 'Alt+Page Up'), a('Bottom', 'bottom', 'Alt+Down'),
    ], 3);
    buttonGrid([a('By centers', 'centers', 'Alt+Home')], 1);
    buttonGrid([cmdButton('Center on plate', 'Move the whole selection to the middle of the build plate; the items keep their spacing (Shift+Home)', centerOnPlate)], 1);
    if (units >= 3) {
      buttonGrid([
        cmdButton('Space across', 'Equal gaps left to right; the outer two stay put', () => distributeSelected('x')),
        cmdButton('Space up/down', 'Equal gaps top to bottom; the outer two stay put', () => distributeSelected('y')),
      ]);
    }
  }

  // Height in 3D: the layer sets the base and thickness; a shape can have its own thickness.
  function renderHeight(shapes) {
    section('Layer and height (3D)');
    const ids = shapes.map((s) => s.id);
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
    body.appendChild(info);
    if (own.length) row(cmdButton('Use the layer\'s thickness', 'Follow the layer\'s thickness again', () => { setOwnThickness(own.map((s) => s.id), null); }));
  }

  function renderMulti(shapes) {
    title.textContent = `${shapes.length} shapes`;
    const b = selectionBBox();
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    const w = b.maxX - b.minX, h = b.maxY - b.minY;
    const ids = shapes.map((s) => s.id);

    section('Position (center of selection)');
    row(
      numField('X', cx, (v) => updateShapes(ids, (s) => { s.x += v - cx; })),
      numField('Y', cy, (v) => updateShapes(ids, (s) => { s.y += v - cy; })),
    );
    section('Size of selection');
    const scaleAll = (fx, fy) => updateShapes(ids, (s) => {
      s.x = cx + (s.x - cx) * fx; s.y = cy + (s.y - cy) * fy;
      s.width *= fx; s.height *= fy;
    });
    const lock = appState.lockProportions;
    row(
      numField('Width', w, (v) => { const f = v / w; scaleAll(f, lock ? f : 1); }, { min: 0.1 }),
      numField('Height', h, (v) => { const f = v / h; scaleAll(lock ? f : 1, f); }, { min: 0.1 }),
    );
    row(checkbox('Lock proportions', lock, (v) => setState({ lockProportions: v })));

    const extra = [];
    if (shapes.length === 2 && shapes.every((x) => x.type === 'path' && !x.params.closed)) {
      extra.push(cmdButton('Join lines', 'Join the two lines into one at their nearest ends', joinSelectedLines));
    }
    if (shapes.some(canConvertToPath)) extra.push(cmdButton('Convert to path', 'Turn the basic shapes into editable paths', convertSelectedToPath));
    if (extra.length) buttonGrid(extra, extra.length);
    renderShapeTools(shapes);
    renderHeight(shapes);

    section('Filament');
    const colors = new Set(shapes.map((s) => s.colorId));
    if (colors.size === 1) colorRow([...colors][0]);
    else row(Object.assign(document.createElement('span'), { textContent: `${colors.size} different colors`, className: 'hint' }));
    row(checkbox('Visible', shapes.every((s) => s.visible), (v) => changeDoc((doc) => {
      for (const s of doc.shapes) if (ids.includes(s.id)) s.visible = v;
    })));
  }

  subscribe((state, patch) => {
    if ('selection' in patch || 'docVersion' in patch || 'colorsVersion' in patch
      || 'plate' in patch || 'snap' in patch || 'lockProportions' in patch || 'currentFilament' in patch
      || 'tool' in patch || 'nodeSelection' in patch || 'fontsVersion' in patch || 'alignTo' in patch || 'keyId' in patch
      || 'dimOtherLayers' in patch) {
      if ('selection' in patch || 'lockProportions' in patch || 'fontsVersion' in patch) signature = ''; // force rebuild
      render();
    }
  });
  render();
}
