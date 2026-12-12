// Right-hand properties panel for the 2D view. Typed values apply on Enter or when the field
// loses focus. Positions are shape centres, in mm, with Y pointing up like the printer bed.
import { appState, setState, subscribe } from '../core/appState.js';
import {
  selectedShapes, updateShapes, selectionBBox, changeDoc, resolveHeights, dependentsOf, sitOnShapeBelow,
} from '../core/document.js';
import { findColor } from '../core/colors.js';
import { isClosed } from '../core/geometry.js';
import {
  unionSelected, differenceSelected, intersectionSelected, combineSelected, breakApartSelected,
  canBreakApart, offsetSelected, alignSelected, distributeSelected,
} from '../core/shapeCommands.js';
import { setStatus } from './shell.js';
import { normalizeAngle } from '../view2d/tools2d.js';

const fmt = (n) => (Math.round(n * 100) / 100).toString();

export function initPropertiesPanel(body, title) {
  let signature = '';

  function render() {
    const shapes = selectedShapes();
    const sig = shapes.map((s) => s.id + s.type + (s.params.closed ? 'c' : '')).join('|') || 'none';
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
    section('New shapes use');
    colorRow(appState.currentFilament);
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'Pick a drawing tool on the left, or press its key: V select, R rectangle, U rounded, E ellipse, N polygon, S star, L line, P pen.';
    body.appendChild(p);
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
    } else if (s.type === 'path' && !isClosed(s)) {
      section('Line');
      row(numField('Line width', s.params.strokeWidth || 1, (v) => updateShapes([s.id], (sh) => { sh.params.strokeWidth = v; }), { min: 0.1, max: 50 }));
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

  function renderShapeTools(shapes) {
    if (shapes.length >= 2 || canBreakApart(shapes)) {
      section('Combine shapes');
      const btns = [];
      if (shapes.length >= 2) {
        btns.push(
          cmdButton('Union', 'Merge into one outline. Color and height come from the lowest shape in the stack.', unionSelected),
          cmdButton('Difference', 'Cut the upper shapes out of the lowest one', differenceSelected),
          cmdButton('Intersection', 'Keep only the area all shapes share', intersectionSelected),
          cmdButton('Combine', 'Make one shape that keeps each outline (Ctrl+K). Break apart separates them again.', combineSelected),
        );
      }
      if (canBreakApart(shapes)) btns.push(cmdButton('Break apart', 'Make each separate piece its own shape (Ctrl+Shift+K)', breakApartSelected));
      buttonGrid(btns);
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

    const units = new Set(shapes.map((s) => s.groupId || s.id)).size;
    section(units === 1 ? 'Align to build plate' : 'Align');
    const a = (label, edge, title) => cmdButton(label, title, () => alignSelected(edge));
    buttonGrid([
      a('Left', 'left', 'Line up left edges'), a('Center', 'hcenter', 'Line up centers left to right'), a('Right', 'right', 'Line up right edges'),
      a('Top', 'top', 'Line up top edges'), a('Middle', 'vcenter', 'Line up centers top to bottom'), a('Bottom', 'bottom', 'Line up bottom edges'),
    ], 3);
    if (units >= 3) {
      buttonGrid([
        cmdButton('Space across', 'Equal gaps left to right; the outer two stay put', () => distributeSelected('x')),
        cmdButton('Space up/down', 'Equal gaps top to bottom; the outer two stay put', () => distributeSelected('y')),
      ]);
    }
  }

  // Height in 3D: what the shape sits on, its base height and its thickness.
  function renderHeight(shapes) {
    section('Height (3D)');
    const heights = resolveHeights();
    const ids = shapes.map((s) => s.id);
    if (shapes.length === 1) {
      const s = shapes[0];
      const sitsWrap = document.createElement('label');
      sitsWrap.className = 'field wide';
      sitsWrap.title = 'A shape sitting on another starts at its top and moves up and down with it';
      const span = document.createElement('span');
      span.textContent = 'Sits on';
      const select = document.createElement('select');
      select.className = 'palette-select';
      select.add(new Option('Build plate', ''));
      const blocked = dependentsOf(s.id);
      for (let i = appState.doc.shapes.length - 1; i >= 0; i--) {
        const o = appState.doc.shapes[i];
        if (o.id === s.id || blocked.has(o.id)) continue;
        select.add(new Option(o.name, o.id));
      }
      select.value = s.restsOn || '';
      select.addEventListener('change', () => updateShapes([s.id], (sh) => {
        sh.restsOn = select.value || null;
        if (!sh.restsOn) sh.z = 0;
      }));
      sitsWrap.append(span, select);
      row(sitsWrap);
      const base = heights.get(s.id) ?? 0;
      const baseField = numField('Base', base, (v) => updateShapes([s.id], (sh) => { sh.z = v; }), {
        min: 0, title: s.restsOn ? 'Set by the shape it sits on' : 'Height above the build plate',
      });
      if (s.restsOn) baseField.querySelector('input').disabled = true;
      row(baseField, numField('Thickness', s.thickness, (v) => updateShapes([s.id], (sh) => { sh.thickness = v; }), { min: 0.1, max: 500 }));
      const top = document.createElement('p');
      top.className = 'hint small';
      top.textContent = `Top at ${fmt(base + s.thickness)} mm`;
      body.appendChild(top);
    } else {
      const same = shapes.every((s) => s.thickness === shapes[0].thickness);
      const field = numField('Thickness', same ? shapes[0].thickness : 0, (v) => updateShapes(ids, (sh) => { sh.thickness = v; }), { min: 0.1, max: 500 });
      if (!same) field.querySelector('input').placeholder = 'mixed';
      if (!same) field.querySelector('input').value = '';
      row(field);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mini-btn';
    btn.textContent = 'Sit on shape below';
    btn.title = 'Rest on the topmost shape under the centre (or the plate if there is none)';
    btn.addEventListener('click', sitOnShapeBelow);
    row(btn);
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
      || 'plate' in patch || 'snap' in patch || 'lockProportions' in patch || 'currentFilament' in patch) {
      if ('selection' in patch || 'lockProportions' in patch) signature = ''; // force rebuild
      render();
    }
  });
  render();
}
