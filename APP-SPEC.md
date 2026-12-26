# LayerForge: Specification
_Interview date: 2026-12-11 · Status: Approved 2026-12-11_

## Purpose
LayerForge is a free app for designing **multi-color 3D prints**. You draw or import 2D shapes,
give each one a filament color and a thickness, see the stacked result in 3D, and export a
multi-color 3MF that opens correctly in your slicer.

It covers the same kind of work as easyCAD3D, but it is written from scratch with its own name,
code and look. It aims to be **more consistent and easier to learn**: one clear action per button,
one organized guide, and working 3D fillets.

**Success:** you can make a multi-color logo coin, sign or keychain from a picture or your own
drawing, export it, and print it from OrcaSlicer, ElegooSlicer/Elegoo Cura or Bambu Studio with the
colors on the right filaments, without fixing anything in the slicer.

## People and access
- **You** are the main user and decide what gets built.
- **Friends and family** use it free through a web link. Assume they're comfortable with 3D
  printing but new to CAD.
- There is no sign-in, accounts or license key. Everyone gets the same app.
- Each person's designs stay on their own PC. Nothing is uploaded.

## Versions
- It starts at **0.1.0**. Each milestone raises the minor number (0.2, 0.3, …).
- **1.0** is reached only when every "Must have" item below is done and tested.

## Features
### Must have (version 1)
Built in milestones, with the core loop first, so there's a usable app early.

**Milestone A: core loop (0.1–0.3)**
1. **New / Open / Save / Save As** project files (`.lfp`) anywhere you choose, such as OneDrive.
2. **2D design view** in mm with rulers, a build-plate grid, snapping, zoom and pan, and select / move /
   rotate / scale with typed width and height and a proportion lock.
3. **Basic shapes:** rectangle, rounded rectangle, ellipse, polygon, star, line and pen (straight and curved).
4. **Filament colors:** built-in brand palettes (Inland PLA and PETG to start) plus your own named
   colors. Each color used becomes one filament slot in the 3MF.
5. **Thickness per shape:** each shape has a base height and a thickness in mm and stacks on what's
   below it. There's a quick "sit on top of" option.
6. **3D preview** of the stacked result: orbit, zoom, view cube, X-ray.
7. **Export 3MF** with one object per color, named filament slots and correct placement, tested in
   Orca, Elegoo and Bambu.
8. **Undo / redo**, 100 steps per session.
9. **Objects list:** show/hide, rename, group/ungroup, reorder.

**Milestone B: 2D tools (0.4–0.5)**
10. **Shape booleans:** union, difference, intersection, break apart and combine.
11. **Text:** editable text in your installed fonts, with size, spacing and justification, and a
    convert-to-shape option.
12. **Offset / outline:** grow or shrink a shape by a set number of mm, for borders and backplates.
13. **Node editing:** move points and curve handles; add, delete and join nodes; corner and smooth types.
14. **Align and distribute:** left, right, top, bottom, centers, equal spacing.

**Milestone C: imports (0.6)**
15. **SVG import,** keeping colors and real mm size.
16. **PNG / JPG import** through a built-in vectorizer adapted from your Image Vectorizer project
    (colors, curve tolerance, speck removal, background removal, snap to color edges).
17. **STL / 3MF model import,** to combine existing models with your design.
18. **easyCAD3D `.e3d` import,** only if the format turns out to be readable (see Open questions).

**Milestone D: 3D tools (0.7–0.9)**
19. **Move / rotate / scale in 3D** with handles, drop to plate and lay on face.
20. **Negative parts:** mark a shape as a hole or cutter, such as a keychain hole.
21. **3D primitives:** box, cylinder, cone, pyramid, sphere, dome, tube, ring (torus), wedge.
22. **Revolve / sweep:** spin a 2D profile around an axis, or sweep it along a path, for vases and rings.
23. **Fillet / chamfer** on exact CAD edges (disabled in easyCAD3D).

**Throughout**
24. **Printing checks:** a list of problems (open shapes, floating parts, zero thickness) with
    "show me" buttons. Export is still allowed.
25. **Help for CAD beginners:** a tooltip on every button, one organized and searchable guide arranged
    by task, starter templates (coin, keychain, sign) and a short first-launch tour.
26. **Recovery copy:** saved automatically about once a minute. After a crash, it offers to restore it.

**Layers (0.7)**: see [APP-SPEC-layers.md](APP-SPEC-layers.md): layers as height bands, inlays,
face-down printing and an exploded 3D view.

**3D handles (0.71)**: editing in the 3D view, one tool at a time:
- **Select (Q):** click an object (its group comes along, as in 2D); Shift adds. Drag a selected
  object to slide it across the plate; let go over another object and it rests on top of it
  (joining the layer that starts at that height, or the object's own layer, lifted). Inlay shapes
  only slide. Drag empty space to orbit.
- **Move (W):** arrows and plane squares. Up and down sets a **lift**: how far above its layer's base
  a shape starts (0 = resting on the layer; never below the plate). Lift is also a field in the
  Properties panel and the 3D side panel, with "Rest on its layer".
- **Rotate (E):** the vertical ring spins any shape. Only imported models (STL/3MF) also show the
  tilt rings; a tilt is baked into the model, and it keeps its lowest point at the same height.
- **Scale (R):** width, depth and thickness handles (thickness gives the shapes their own); one
  shape scales along its own sides; thickness grows up from the layer.
- **Drop on (D):** click an object to rest the selection on it, keeping its place across the plate.
- **Push/Pull (P):** drag a face in or out, or click it and type; the opposite side stays put. Flat tops,
  undersides and sides, round sides, tube walls and the insides of holes. Not slopes. Imported models: flat faces;
  straight sides stretch, rounded or beveled edges go along (core/meshPull.js), and the model changes on letting go.
- **Lay on face (F):** click a flat face and the object (its group, or everything selected with it)
  turns to lie on the build plate, as one solid thing, holes included.
- **Hole (H):** ready-made holes (plain, screw, sunk socket head, countersunk, nut pocket, magnet,
  heat-set insert) with sizes from M2 to M8 and some extra room for printing. Click any face
  to cut one straight into it (sides, slopes and round sides too); it is a group of cutters. Cutters cut imported models too.
- **Text (T):** text on any face: raised, cut in, or level with it in its own color. It bends around round
  sides, cones and the insides of tubes, stays editable, and takes its place out of other colors. Not on balls or ovals.
- **Grip:** ridges or finger dents around any circle or oval (3D panel: how many, how deep); the width stays the
  outside. **Ready-made…** can put one on a jar's lid, and makes a knob for a bolt. No side text on a grip.
- **Ready-made…** also makes wall hooks and shelf brackets (countersunk screw holes, printed on their side for
  strength) and boxes with rooms if wanted and a lid that clicks shut (ridges, grooves and a tab) or
  just pushes on. They are groups of ordinary shapes.
- **Going along:** a hole or text made with these tools stays on the object it was put on: moving, turning,
  tilting, mirroring, copying, hiding, deleting or resizing the object takes it along, in 2D too. **Let go of…**
  in the 3D panel ends that, **Keep on…** starts it for a loose cutter. Resized cones and balls only keep what
  is on their flat faces in place.
- **Threads:** any plain circle can carry a screw thread (3D panel; metric or a coarse jar thread, with its own
  pitch); on a cutter it makes a threaded hole, with extra room so printed parts turn. **Ready-made…** in the
  Add bar makes bolts, nuts, rods (M5 to M24) and a jar with a screw lid. Hole (H) has a printed-thread kind.
  Threads aren't trimmed against other colors.
- **Measure (M):** point at an edge for its length (a circle: its diameter), or click two points for the
  distance. Corners and edges catch; two circles measure center to center, two parallel edges straight
  across. Esc clears, then leaves the tool.
- **Line up** (3D panel): left/center/right, front/middle/back and bottom/mid-height/top, to each other,
  to the one clicked last or to the build plate, by the objects as they stand (tilted too).
- **Mirror** (3D panel): left-right, front-back or upside down, in place, to the other side of the plate
  or as a copy there. Everything but text (convert it first).
- **Section:** cuts the model open on screen, front to back, side to side or top to bottom, with a
  slider. Cut faces are filled in and Measure works on them. The export isn't changed.
- **Split:** cuts the selection (or everything the cut goes through) in two where the section view cuts.
  The parts become models, set down apart, joined by loose pegs, fixed pegs or none; the original is
  kept hidden. The holes keep 1 mm of material around them, or it says what fits.
- **Repeat…** (3D panel, 2D Properties and right-click menu): evenly spaced copies in a row, a grid or a
  circle, with a preview. One undo step.
- While a handle is dragged only an orange outline moves; the model rebuilds when you let go. Each
  drag is one undo step. Shift snaps (1 mm, 15°, 5%). Esc clears the selection, Delete deletes.
- Versions stay in the 0.7x range until most features work; 1.0 comes later.

### Later (not in version 1)
- Multiple build plates per project
- Painted surfaces (coloring individual faces in 3D)
- Modifier volumes (slicer setting regions)
- Push/pull, loft, hollow, "cruise" (wrap or place on faces), thread tester
- Add-on generators: Lithophane Maker (reuse your Lithophane Lamp Creator), Puzzle Maker,
  Box/Lid, Trinket Trays, Vase, Surface Texture
- Envelope text, text on a path, bitmap clipping and silhouettes
- Windows .exe package
- Optional custom web address

### Out of scope
- Copying any easyCAD3D code, name, icons, artwork or documentation text
- Accounts, licensing, payments or cloud storage of designs
- Phone or tablet use. It's built for desktop browsers.

## Data
- **Project files (`.lfp`)** hold shapes, colors, thicknesses, settings and embedded images. They are saved
  wherever you choose. Backing them up is up to you; OneDrive already backs up your Documents.
- **Recovery copy:** kept in the browser, one per open project, replaced each minute and removed after a
  successful save.
- **Your own filament colors and settings:** remembered in the browser and also exportable as a file.
- **Nothing is sent online.** Designs never leave the PC.

## Rules and edge cases
- Units are millimetres; Z is up; the build plate defaults to 256 × 256 mm and can be changed.
- **Stacking:** a shape's thickness grows upward from its base. "Sit on top of" sets its base to the top
  of the shape beneath it. Changing a lower shape's thickness moves the shapes sitting on it.
- **Colors:** two shapes with the same filament color go in the same 3MF slot. Unused colors are not
  exported.
- **Imported meshes (STL/3MF)** aren't exact CAD shapes. Booleans between them and CAD shapes
  use a mesh fallback, and fillet/chamfer don't work on them.
- **Clicks:** each button has one clear main action. Optional shortcuts with modifier keys are allowed,
  but each one must be listed in that button's tooltip and in the guide.
- **Printing problems** are warned about, never silently "fixed".
- Closing with unsaved changes asks first.

## Screens and look
- **Dark, modern look.** Your design's colors stand out.
- **Separate modes,** like easyCAD3D: **2D Design**, **Revolve / Sweep** and **3D**. Shared top bar
  (file, undo, mode tabs), objects list on the left, tool options on the right, and the color palette at
  the bottom.
- Panels can be shown or hidden, and the layout is remembered.
- Desktop browser only (Edge, Chrome).

## Environment and deployment
- **Browser app,** hosted free on GitHub Pages and shared by link.
- **Works offline** after the first visit (installable web app) and updates itself when online.
- **Free and open-source only:** OpenCascade.js (exact CAD engine), Three.js (3D view), plus free 2D
  geometry libraries. The CAD engine makes the first load larger (tens of MB), and after that it's cached.
- Developed and tested on your PC. Testing never touches your real easyCAD3D projects; only copies are used.

## Decisions
| Topic | Decision | Decided by |
|---|---|---|
| Audience | You, plus friends and family, free | You |
| Name | "LayerForge" (working name) | Assumed (Claude's default) |
| Version numbering | Start at 0.1.0; 1.0 when v1 is complete | You |
| Platform | Browser app; .exe later | You |
| Sharing | Web link (GitHub Pages) | You |
| Offline | Works offline after first visit | You |
| Slicers | OrcaSlicer, ElegooSlicer/Elegoo Cura, Bambu Studio | You |
| Priority | Working core loop first | You |
| v1 2D tools | Booleans, text, node editing, offset | You |
| v1 3D tools | Move/rotate/scale, negative parts, primitives, revolve/sweep | You |
| Images | Built-in vectorizer from Image Vectorizer | You |
| Imports | SVG, PNG/JPG, STL/3MF, .e3d (if readable) | You |
| Build plates | One plate in v1 | You |
| Saving | Project files you choose (.lfp) | You |
| Recovery | Automatic recovery copy | You |
| Colors | Brand palettes plus your own colors; one slot per color | You |
| Thickness | Per shape, stacking | You |
| Undo | 100 steps per session | You |
| Clicks | One main action per button; documented shortcuts allowed | You |
| Printing problems | Warn but allow export | You |
| Help | Tooltips, organized guide, templates, first-launch tour | You |
| Layout | Separate modes (2D / Revolve / 3D) | You |
| Look | Dark, modern | You |
| 3D engine | Exact CAD engine (OpenCascade.js) | You |
| Cost | Free and open-source only | Assumed (Claude's advice) |
| What users make | Logo coins, signs, keychains | Assumed (Claude's default) |
| Biggest pains to fix | Hard-to-find tools, overloaded clicks, messy docs | Assumed (Claude's default) |
| Must keep | Filament palettes, vectorizing, Z stacking | Assumed (Claude's default) |
| Friends' skill level | Know printing, new to CAD | Assumed (Claude's default) |
| Default build plate | 256 × 256 mm | Assumed (Claude's default) |
| License | GPL v2 or later, so the vectorizer's Potrace curve fitting can be used; what you make stays yours | You (0.6) |
| Overlapping colors in 3D | Trimmed in 2D, height band by height band (same "higher in the stack wins" rule, much faster); shapes that overlap nothing stay exact CAD solids | Assumed (Claude's default, 0.6) |
| Imported colors | Reuse a filament that looks the same (ΔE < 6), otherwise carry the color in the project under the file's filament name | Assumed (Claude's default, 0.6) |
| Import one shape per piece | SVG and PNG/JPG imports can make every separate island of color its own shape, grouped by color inside a group named after the file | You (0.6) |
| Nested groups | Groups can hold groups; Group puts selected groups inside the new group, Ungroup opens one level; canvas clicks pick the outermost group, the Objects list any level | You (0.6) |
| Silhouette | One outline around the selection (models too), with border, join-gaps and keep-holes options; by default a backing the selection is lifted onto; also an option in SVG import | You (0.6); placement and options assumed |
| Picture trace modes | Color, Black and white (threshold worked out from the picture, keep dark or light, uses the palette's darkest/lightest filament) and Grayscale | You (0.6) |
| Perfect circles | Near-circles become true circles on picture import (default: slightly-off ones too) and optionally on SVG import; Make circle and Round near-circles in shape tools | You (0.6); tolerances assumed |
| Node editing of imported shapes | Any filled shape (traced, imported, combined) converts to a path with one node outline per piece and hole; traced outlines are fitted with a few smooth curves (within 0.01–0.05 mm). Clicking a shape with the node tool converts it (one undo step). The node tool edits one outline at a time: the one clicked or pointed at | You (0.6); fit accuracy assumed |
| Picking one shape in a group | On the canvas, the first click selects the whole group; a second click (without dragging) selects just the shape under the pointer, which then moves on its own | You asked; click-again gesture assumed |
| Right-click menus | Right-clicking a shape on the canvas (select or node tool) or a row in the Objects list opens a menu: Edit nodes, Simplify (a little 0.1 mm / more 0.25 mm / a lot 0.5 mm), Convert to path, Rename (list), Duplicate, Delete, Raise, Lower, Group, Ungroup, Hide | You (0.7); simplify levels assumed |
| Undo keeps the view | Undo and redo leave the zoom and pan as they are, unless the build plate size itself changes | You |
| Curve fitting | A fitted curve must stay within the tolerance along its whole length, not just at the traced points; where no curve fits, the original straight edges are kept | Fix after a bug report (0.7) |
| Aligning objects | Two or more items (a group counts as one item) align by left / center / right, top / middle / bottom or by centers, to the selection box, a key object or the build plate (a single item aligns to the plate). The key object is the item clicked last; while aligning to it, a plain click on a selected item makes it the key without changing the selection, and the canvas marks it KEY. Shortcuts: Alt+arrows, Alt+Home (by centers), Alt+Page Down / Page Up (center lines). **Center on plate** (Shift+Home, also in the 3D panel) moves the whole selection to the middle of the plate, keeping the spacing between items. Also in the right-click menu | You asked (0.7); key-object rules and shortcuts assumed |
| Boolean tools and Weld | Boolean Union, Subtract and Intersection work on two or more items (a shape or a whole group each); Intersection keeps only what all of them share; Weld merges any number of shapes. Every shape must be closed and flat (no open lines, no imported models), otherwise the tools are grayed out and say why. A group counts as one shape filled with the even-odd rule (a circle grouped with a smaller circle inside it is a donut); Weld ignores groups. Subtract cuts every other item out of the one selected first and deletes them; an item that doesn't overlap it is left as it is. The result takes its color and height from the first item (for Subtract, the one kept). One stacked button on the tool strip: a click runs its active tool (Boolean Assistant at first); the corner arrow, click-and-hold or right-click opens the menu, and the tool picked there becomes the active one. The Boolean Assistant shows every result (Union, Subtract from the first or from the last item, Intersection, Weld) as a picture; hovering previews it on the design, a click chooses, OK applies. Shortcuts: Ctrl+B Assistant, Alt++ Union, Alt+− Subtract, Alt+* Intersection, Alt+W Weld (not Ctrl+W, which closes the browser tab). Also in the right-click menu and the properties panel | You asked (0.7), modeled on LightBurn; result color, Weld shortcut and Assistant layout assumed |
| 3D handles (0.71) | One tool at a time: Select Q, Move W, Rotate E, Scale R, plus Drop on D | You |
| 3D up and down | Free lift above the shape's layer (layers still set the base) | You |
| 3D rotation | Every shape spins; only imported models tilt, baked into the model, keeping its lowest point | You (keeping the lowest point found during the build) |
| 3D scale | Width, depth and thickness; thickness gives the shapes their own | You |
| Dropping onto objects | Drag a selected object and let go over another to rest on it, or Drop on (D) and click the target; it joins the layer that starts at that height, otherwise the target's layer, lifted | You asked; layer rule assumed |
| Version numbers | Stay in 0.7x (0.71.0, 0.72.0, …) until most features work; no 1.0 yet | You |

## Open questions
- ~~**easyCAD3D `.e3d` import**~~ **Resolved in 0.6:** an `.e3d` file is a zip with each part's 2D outline,
  height, color, filament name and group, so flat parts come in as normal editable shapes (others as models).
- **Final name:** keep "LayerForge" or choose another before sharing with friends.
- ~~**Exact CAD engine size and speed**~~ **Resolved in 0.1.0:** the engine loads in 0.15–0.6 s on your
  PC and builds a filleted two-color test part in about 0.25 s. Download is 7.3 MB compressed on the
  first visit, then cached.

## How we'll know it works
1. Draw a 3-color coin (circle base, ring, text), export the 3MF, and open it in OrcaSlicer, ElegooSlicer
   and Bambu Studio. Each shows 3 parts on the right filament slots with correct heights.
2. Import a PNG logo. It becomes colored shapes, and you can export and print it as a multi-color piece
   with no see-through seams between colors.
3. Make a keychain with a negative-part hole and a filleted edge, then print it.
4. Revolve a profile into a small vase and slice it without errors.
5. Close the browser mid-design. On reopening, the recovery copy restores your work.
6. A friend opens the link, follows the first-launch tour, and makes a simple design without help.
