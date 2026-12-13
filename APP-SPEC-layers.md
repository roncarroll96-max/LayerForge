# LayerForge Layers and Exploded View: Specification
_Interview date: 2026-12-13 · Status: Approved 2026-12-13_

This adds to [APP-SPEC.md](APP-SPEC.md); everything there still applies unless this file says otherwise.

## Purpose
LayerForge's main job, as of now: **turn picture files into SVG shapes, then shape and arrange those
shapes into a multi-color 3D print.** Today every shape carries its own height ("sits on", base height,
thickness), so it's hard to see and control how the print is built up. **Layers** make the build-up
explicit: a layer is one slab of the print (a backplate, a color layer, an inlay), and every shape
belongs to one. An **exploded 3D view** pulls the layers apart so you can see how they fit together.

**Success:** after importing a picture with a backplate, you can see at a glance which shapes make up
each slab of the print, change a slab's thickness in one place, flip the whole design for a face-down
print, and check the result in an exploded 3D view before exporting.

## Features
### Must have (this version)
1. **Layers are height bands.** Each layer has a name, a thickness and an order. Layers stack bottom to
   top automatically: a layer starts where the one below it ends. Every shape on a layer takes that
   layer's base height and thickness. A shape can still be given its own thickness (thinner or thicker
   than its layer); the list marks such shapes.
2. **Layers in the Objects list.** The Objects list becomes Layers > groups > shapes, top layer at the
   top (the same direction the print grows). Layers are reordered by dragging; shapes and groups move
   between layers by dragging or with "Move to layer" in the right-click menu.
3. **Groups can reach across layers.** A group can hold shapes on different layers, so an imported design
   (backplate plus colors) still selects, moves and scales as one. Each shape is listed under its own
   layer, with its group shown on the row.
4. **Any colors on a layer.** A layer can hold shapes in any mix of filament colors. Filament slots in the
   3MF still come from the colors, not the layers.
5. **Active layer.** One layer is active (click it in the list; it's highlighted). New drawn, pasted,
   duplicated or Boolean-result shapes go on it (a Boolean result goes on the first item's layer).
6. **Layer controls:** show/hide, lock, solo (show only this layer) and a "dim other layers" option for
   the 2D view. Add, rename, duplicate and delete layers.
7. **Inlay layers.** A layer can be set to *inlay*: its shapes are sunk into the layer below by the layer's
   thickness, so the two faces are flush and both colors show. The layer below gets matching cut-outs.
8. **Face-down printing.** One project switch, "Print face-down". You keep designing the way the finished
   piece is seen; the 3D view and the 3MF flip the layer order and mirror the design left to right, so
   text reads correctly when the print is turned over. The 2D view stays as designed and shows a
   "face-down" badge.
9. **Import makes layers.** A picture or SVG import puts its backplate (if you ask for one) on a
   "Backplate" layer and all its colors on one color layer above it, both new layers named after the file.
   Importing into a project that already has shapes **shares the existing layers** from the bottom up
   (its backplate on the bottom layer, its colors on the next), so the designs sit side by side on the
   plate. Its shapes then follow those layers' thicknesses, and the status line says when a thickness
   changed. Layers it needs beyond the existing ones (raised colors) are added on top.
10. **Exploded 3D view.** A switch next to X-ray. Each layer lifts apart from the one below by the gap on
    a slider (0–30 mm, starting at 10 mm). It works with X-ray at the same time. It's a preview only: it
    never changes the design or the export.
11. **Old projects.** Projects saved before layers open with layers built from their heights: shapes with
    the same base height are gathered onto one layer each, and every shape keeps its exact height (a
    different thickness becomes its own thickness), so the print looks the same. A message says how many
    layers were made. (Changed during the build: opening a file clears Undo, so there is nothing to undo;
    since nothing moves, nothing needs undoing.)

### Later
- Layers that follow a shape's outline in 3D (domes, slopes) or partial-height layers
- Per-layer print settings for slicers (modifier volumes)
- Exploding by color within a layer

### Out of scope
- Layers in the Revolve / Sweep mode (revolved and swept parts keep their own heights)
- Layers changing the filament color of shapes

## Data
- A project (`.lfp`) gains a list of layers (`id`, name, thickness, order, visible, locked, inlay) and
  the project's face-down setting and active layer. Each shape gains its layer id and an optional
  thickness of its own. Older `.lfp` files still open (feature 11); newer files can't be opened by older
  versions of LayerForge.
- The exploded view's on/off and gap are view settings, not saved in the project.

## Rules and edge cases
- **Heights:** a layer's base height is the total thickness of the visible-or-hidden layers below it
  (hiding a layer never moves the others, so what you see stays honest). An inlay layer's base is its
  lower neighbour's top minus its own thickness.
- **Overlaps on one layer:** the shape higher in the list wins where shapes overlap, as now.
- **Shape thickness override:** the shape keeps the layer's base and only its thickness changes. If it is
  thicker than the layer, it pokes into the layer above, and the higher layer wins where they overlap.
- **Hidden layers** are left out of the 3D preview and the 3MF, as hidden shapes are now; the export
  says which layers were left out.
- **Locked layers** can't be clicked, box-selected, moved or edited on the canvas; they can still be shown,
  hidden and unlocked in the list. A group that reaches onto a locked layer moves without its locked part,
  and the status line says so.
- **Deleting a layer** that has shapes asks whether to delete the shapes too or move them to the layer
  below (or above, for the bottom layer). There is always at least one layer.
- **Inlay** needs a layer below it; the bottom layer can't be an inlay. The cut-outs never go through
  the bottom of the layer below: an inlay deeper than that layer is clamped, with a warning in the
  printing checks.
- **"Sits on" goes away** for shapes on layers (the layer decides the height); a shape's base height field
  shows the layer's value, read-only.
- **Face-down + inlay:** the flush face is the one on the build plate, which is what face-down inlays are
  for.
- Every layer change is one undo step.

## Screens and look
- **Objects list:** layer rows (eye, lock, solo, name, thickness, an "inlay" marker) with their groups and
  shapes beneath, collapsible. The active layer is highlighted in the accent color. "+ Layer" button in
  the list toolbar.
- **Properties panel:** with a layer clicked, its name, thickness, inlay switch and the face-down switch;
  with shapes selected, a "Layer" drop-down to move them.
- **2D view:** optional dimming of other layers; a "face-down" badge when that switch is on.
- **3D view:** an "Exploded" switch and gap slider next to X-ray.

## Decisions
| Topic | Decision | Decided by |
|---|---|---|
| What a layer controls | Height band: shapes take the layer's base and thickness, with an optional per-shape thickness | You |
| Where layers appear | In the Objects list: Layers > groups > shapes, top layer at top | You |
| Face-down printing | One project switch that flips layer order and mirrors the design in 3D and the 3MF | You |
| Exploded view | By layer, with a gap slider, combinable with X-ray | You |
| Layers on import | Backplate layer + one color layer | You |
| Colors on a layer | Any mix of filament colors | You |
| Where new shapes go | The active layer | You |
| Old projects | Layers built from shapes' heights on opening, keeping every height exactly (not undoable: opening clears Undo) | You; undo part changed during the build |
| Groups and layers | Groups can reach across layers | You |
| Layer controls | Show/hide, lock, solo, dim others in 2D | You |
| Inlay | A layer can be sunk into the one below, with matching cut-outs | You |
| Default thicknesses | Bottom layer 2 mm, each new layer above 1 mm | You (accepted suggestion) |
| Exploded gap | Slider 0–30 mm, starts at 10 mm; preview only, never changes the export | You (accepted suggestion) |
| List order | Top layer at the top of the list | Assumed (Claude's default) |
| Hidden layers | Left out of 3D and export, but don't move the layers above | Assumed (Claude's default) |
| Shape thicker than its layer | Allowed; pokes into the layer above, where the higher layer wins | Assumed (Claude's default) |
| Deleting a layer with shapes | Ask: delete them too, or move them to the next layer | Assumed (Claude's default) |
| Mirror direction for face-down | Left to right | Assumed (Claude's default) |
| Boolean results | Go on the first item's layer | Assumed (Claude's default) |
| Version | Ships as 0.7.0, before the Milestone D 3D tools | Assumed (Claude's default) |
| Importing into a project that has shapes | Shares the existing layers bottom-up (backplate on the bottom layer, colors on the next), following their thicknesses; extra layers go on top. Into an empty project the import's layers replace the starting layer | You (thickness rule assumed) |
| Imported models alone (STL/3MF) | Go on the active layer, keeping the model's own height | Assumed (Claude's default) |
| Silhouette backing | "Put it under the selection" makes a new layer under the selection's lowest layer | Assumed (Claude's default) |
| + Layer | Clears the selection, so a color picked next isn't applied to the old selection | Found during the build |

## Open questions
- None right now.

## How we'll know it works
1. Import a picture with a backplate: the list shows a "Backplate" layer (2 mm) and a color layer (1 mm)
   above it, and the 3D view matches.
2. Change the color layer's thickness once: every color shape on it changes, and nothing else moves.
3. Turn on Exploded: the layers separate by the slider's gap; the exported 3MF is unchanged.
4. Set the color layer to inlay and turn on face-down: the 3D view shows a flat face on the plate with the
   design mirrored, and the 3MF prints that way in OrcaSlicer, ElegooSlicer and Bambu Studio.
5. Open a project saved with 0.6.0: it looks the same, with its shapes sorted into layers by height.
6. Lock the backplate layer: clicking and box-selecting on the canvas no longer pick it.
