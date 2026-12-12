# easyCAD3D feature inventory (v0.9.284)

Collected 2026-12-11 from the running app's menus, toolbars, panels and tooltips.
This is a reference for **what** to build, not how. Our app uses its own code, name and look.

Mark each line: **M** = must-have (v1), **L** = later, **S** = skip.

## What it is

A web app (local server + browser window) for designing **multi-color 3D prints**:
draw or import 2D vector shapes, color them by filament, turn them into 3D parts
(extrude / revolve / sweep), edit in 3D, and export a 3MF for the slicer.
Units are millimetres. Projects are saved as an editable `.e3d` file.

## App shell

- [ ] Multiple project tabs; New / Close project
- [ ] Three modes: **SVG Edit**, **Sketch (Revolve / Sweep)**, **3D Edit**
- [ ] Undo / redo (40 steps)
- [ ] Dockable, movable panels and toolbars; Reset Panel Layout; Workspaces; Customize Toolbars
- [ ] Shortcuts panel; built-in documentation
- [ ] License / trial system *(likely skip for a personal tool)*

## File menu

- [ ] New, Open, Recent Projects, Save, Save As (`.e3d` project)
- [ ] Import SVG, 3MF, PNG, JPG; Import Reduced Model
- [ ] Export 3MF (all / selected); "Bambu 3MF project" export with settings
- [ ] Export SVG (all / selected; each assembly becomes a layer)
- [ ] Multiple build plates: Add Build Plate, Buildplate Size, Reset Build Plate Layout
- [ ] Resize Design, Document Settings, Refresh 3MF Thumbnails

## Shared tools (all modes)

- [ ] Move, Rotate, Scale panel; Width / Height in mm with proportion lock; Nudge distance
- [ ] Measure tool
- [ ] Snapping with options (Alt to bypass)
- [ ] Align: center to plate, centers X/Y, left/right/top/bottom; distribute H/V (3D adds Z align)
- [ ] Rulers and guides
- [ ] Objects & Parts tree: plates > assemblies > parts; show/hide, rename, duplicate, group/ungroup, color swatch per part

## SVG Edit mode (2D)

- [ ] Primitives library: rectangle, rounded rectangle, ellipse, capsule, polygon, cone, wedge,
      half sphere, paraboloid, loft, vase, tube/ring, bent tube, counterbore, countersink,
      teardrop hole, double teardrop (each with a default mm size)
- [ ] My Parts: save selection as reusable part; import folder / library; custom library tabs
- [ ] Drawing: line (angle lock), pen (straight lines), rectangle, ellipse, node tool, text (live, fonts)
- [ ] Path booleans: union, difference, interior difference, division, combine / break apart, clip
- [ ] Offset (interactive), offset line, object to path, flip, simplify path, fit smooth Bézier, corners & chamfer
- [ ] Z-order: raise / lower, to top / bottom
- [ ] Fill / stroke with stroke width; eye dropper; paint bucket (fill enclosed areas)
- [ ] Filament color palettes by brand and material (e.g. PLA, PETG)
- [ ] Bitmap tools: import image, opacity, bitmap silhouette, **vectorizer** (image to colored shapes)
- [ ] Generate backplate; convert model to SVG
- [ ] Envelope text, shape parameters, resize design, automation panel

## Sketch mode (Revolve / Sweep)

- [ ] Revolve SVG profiles into 3D (angle in degrees)
- [ ] Sweep profiles along a path
- [ ] Sources: selected shapes or all visible plate shapes
- [ ] Open-profile thickness, join gaps, profile position, mesh quality (draft to best)
- [ ] Live preview; Create Model; validation messages (e.g. "one closed shape per part")

## 3D Edit mode

- [ ] 3D viewport with view cube, X-Ray, Section View, focus on selection
- [ ] Filament Colors panel: numbered filament slots, add / remove, remove unused, merge similar
- [ ] Per-part filament assignment; painted surfaces (color faces)
- [ ] Add primitives, 3D text, parts library, paste
- [ ] Lay on face, drop to build plate, push / pull, cut, loft, hollow
- [ ] Boolean (union, etc.), fillet, chamfer, highlight top edges
- [ ] Assemblies: merge into assembly, split to parts / objects
- [ ] Part types: normal, **negative** (subtract), **modifier** (slicer modifier volume)
- [ ] "Cruise" tools *(purpose unclear, needs a closer look)*
- [ ] Thread tester, floating-cantilever check (printability helpers)
- [ ] Save snapshot, convert to regular part

## Add-on tool libraries ("Automation", key A)

Installable `.easycadlib` plug-ins that generate whole projects:

- [ ] Lithophane Maker (lampshade presets, hardware, supports)
- [ ] Puzzle Maker (jigsaw from artwork, frame, piece count, batch)
- [ ] Box / Lid, Trinket Trays, Vase generators
- [ ] Clicker (fidget clicker generator)
- [ ] Surface Texture (relief patterns or image height map on a solid)
- [ ] Texture and vase libraries

## Extra details from Documentation.docx

- **2D to 3D:** each part has a **Z thickness**. Positive keeps the bottom fixed, negative keeps the top
  fixed. Changing one part's thickness carries the layers stacked on it, but only within its assembly.
- **Cruise:** centers parts on a flat face, or wraps them around a cylinder.
  **Special Cruise:** pick a contact face, then a target face; the part auto-rotates to sit on it.
- **Booleans in 3D:** try exact CAD solids first, fall back to mesh booleans.
- **Fillet / Chamfer in 3D:** currently *temporarily disabled*.
- **Vectorizer:** colors, detail, curve tolerance, corner turn, overlapping vs separate color
  layers, background removal, speck / thin-underlay cleanup, batch a folder.
- **Snapshots:** save the viewport (or a rectangle) as an image.
- Built-in searchable docs and an illustrated "Tools and Icons" reference (229 commands).

## Problems in the original to do better

- Documentation is one long file mixing version history, how-tos, shortcuts and a command table;
  several sections appear 2–3 times (Lithophane Maker, Reduced Models, Build Plate Membership).
- Many tools do different things on left-click, right-click, Shift-click and Alt-click, which is hard to discover.
- 3D fillet and chamfer are disabled.
- Open issues listed: Windows ARM installer, repeated macOS Keychain prompts, no browser/cloud version.
- Runs as a local server plus an Edge window, so its window can be hard to find (we hit this).

## Open questions

- Which slicers the 3MF should target besides Bambu (Orca, Elegoo?)
