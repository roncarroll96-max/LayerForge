# LayerForge: license and credits

LayerForge is free software. You can share it and change it under the terms of the
**GNU General Public License, version 2 or (at your option) any later version**. The full text is
in [LICENSE](LICENSE). LayerForge comes with no warranty.

LayerForge uses GPL v2 because its picture tracing (PNG/JPG import) includes a JavaScript port of
Potrace, which is licensed under the GPL. In practice:

- Anything you **make** with LayerForge (designs, 3MF files, prints) is yours. The GPL doesn't cover it.
- Anyone who receives LayerForge may also receive its source code, and may share or change it
  under the same license.

## Libraries and fonts

| Part | Used for | License |
|---|---|---|
| Potrace, JavaScript port (inside `src/vectorize/potraceEngine.js`, from the Image Vectorizer project) | Fitting smooth curves when tracing pictures | GNU GPL v2 |
| [replicad](https://replicad.xyz) | Exact CAD modelling | MIT |
| [replicad-opencascadejs](https://github.com/sgenoud/replicad) (OpenCascade) | Exact CAD engine (loaded as a separate WebAssembly file) | LGPL 2.1 |
| [three.js](https://threejs.org) | 3D view, outline triangulation | MIT |
| [Clipper](https://sourceforge.net/projects/polyclipping/) (`clipper-lib`) | 2D shape booleans, offset, trimming overlaps | Boost Software License 1.0 |
| [fflate](https://github.com/101arrowz/fflate) | Reading and writing 3MF / .e3d zip files | MIT |
| [opentype.js](https://opentype.js.org) | Reading fonts for the Text tool | MIT |
| Roboto, Bebas Neue, Pacifico (via [Fontsource](https://fontsource.org)) | Built-in fonts | SIL Open Font License 1.1 |
| [Vite](https://vite.dev) | Building the app (not shipped) | MIT |

## File formats

LayerForge can import easyCAD3D project files (`.e3d`) so you can bring your own designs across.
It reads the file format only; LayerForge contains no easyCAD3D code, artwork or text.
