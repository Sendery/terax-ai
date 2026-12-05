# Drawings

A drawing tab is an [Excalidraw](https://excalidraw.com) canvas inside Terax:
freehand sketches, boxes and arrows, frames and images. Open one from the
**+** menu of the tab bar (**Drawing**) or the command palette (**New drawing
(Excalidraw)**).

## Saving

Each drawing saves itself while you draw, a moment after the last change, to
its own store file in the app data folder: `sketches/<id>.json`. The tab keeps
only the id, so a drawing full of images does not slow down the saving of
spaces. Only the shapes still on the canvas, the images they use and the view
(background, grid, scroll, zoom, current style) are kept.

Closing the tab deletes the drawing, as closing a GraphX or Mermaid tab drops
its source. To keep a copy, use **Save to...** or **Export image** in the menu,
or open it as Mermaid or GraphX.

## Mermaid and GraphX

The menu (top left) adds:

- **Import Mermaid or GraphX...** draws a Mermaid flowchart or a GraphX
  document next to what is already on the canvas, as shapes you can edit. The
  dialog also lists the Mermaid and GraphX tabs that are open. GraphX goes
  through Mermaid: parents become subgraphs; flows and tours have no drawing.
  Excalidraw's own **Mermaid to Excalidraw** (under the extra tools of the
  toolbar) and pasting Mermaid text onto the canvas work too.
- **Copy as Mermaid** and **Open as Mermaid tab** write the drawing as a
  Mermaid flowchart.
- **Open as GraphX tab** opens it as a GraphX document.

The export reads boxes (rectangles, rounded rectangles, ellipses, diamonds),
free text, frames, and the arrows and lines bound at both ends to boxes. A
box's text is its label; an arrow's text is the edge label. Frames become
subgraphs in Mermaid and parent nodes in GraphX. Freehand strokes, images and
arrows that do not connect two boxes are left out. Dashed arrows stay dashed in
Mermaid and come out muted in GraphX; a line with no arrowhead keeps no head.

## Its own window

**Detach** (top right, or in the menu) moves the drawing into a window of its
own that can go to another screen. The tab shows a placeholder with **Bring it
back** while the window is open. Only one side edits the drawing at a time, and
each side saves before it hands the drawing over, so no stroke is lost:
**Dock** in the window, closing the window, or **Bring it back** in the tab all
return it. Quitting Terax closes drawing windows too. Opening the drawing as
Mermaid or GraphX from the window opens the tab in the main window.

The window is `sketch.html?id=<id>` with the label `sketch-<id>`; its
capability (`src-tauri/capabilities/sketch.json`) only lets it read and save
store files, set its title, close itself and talk to the main window.

## Size

Measured with `vite build` against the commit before drawings:

- **Startup:** the assets the main window loads at start grow by 9.6 KB (the
  tab, its menu entry and chunk reshuffling). Excalidraw's older Radix copies
  and jotai stay in its own chunks instead of the shared startup ones
  (`onlyExcalidraw` in `vite.config.ts`).
- **Opening the first drawing** loads about 1.25 MB of script and CSS (375 KB
  gzipped). It also loads the CodeMirror chunk (226 KB) when no editor was
  open yet, because the existing chunk rules put Babel's shared `extends`
  helper there.
- **Only when used:** the font subsetter Excalidraw uses to embed fonts in
  exports (1.8 MB, WebAssembly inside a worker), the Mermaid import (52 KB plus
  the Mermaid copy the Mermaid tab already uses).
- **Left out:** Excalidraw's 54 interface translations (about 1.7 MB) resolve
  to an empty module (`excalidrawEnglishOnly` in
  `scripts/excalidraw-fonts.mjs`); Terax is in English and the drawing has no
  language menu.

In all, the built frontend grows by 3.7 MB.

Fonts are served from the app (`scripts/excalidraw-fonts.mjs`), never from a
CDN: the hand-drawn (Excalifont), normal (Nunito) and code (Comic Shanns)
fonts of the picker, Lilita, and the three older drawings use (Virgil,
Helvetica as Liberation Sans, Cascadia), about 400 KB. Excalidraw's 12 MB
Chinese, Japanese and Korean set is left out; those characters use the system
font. Excalidraw's menus use Terax's interface font.

## Remote and the companion

Remote Teraxes and the phone list only terminal tabs, so a drawing tab does
not show there. The app snapshot (`terax_inspect`) lists it as `kind:
"sketch"` with its title and id.

## Agents

Every agent surface reaches drawings through the `sketch.*` commands
(`docs/pi-terax.md`): `sketch.list`, `sketch.read` (the diagram as Mermaid or
GraphX), `sketch.open` (optionally drawn from Mermaid or GraphX),
`sketch.import`, `sketch.convert` (open as a Mermaid or GraphX tab) and
`sketch.detach` (its own window, or back). The drawing on screen is edited
through its canvas (`lib/live.ts`); one that is not goes through its store
file with the same import code (`lib/importDiagram.ts`). A drawing out in its
window keeps its single writer: agents read its last save and must dock it
before importing into it.
