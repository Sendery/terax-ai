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
or open it as Mermaid or GraphX. **Export image** exports the whole drawing,
or the selection, whatever part of it is on screen.

## The GraphX library

Every drawing's library panel (the book icon in the toolbar) holds a **GraphX**
library: one card per GraphX node kind (service, datastore, queue, user... 34
in all, each with GraphX's own icon), one figure per GraphX shape (kpi, gauge,
donut, table, decision, actor, the UML and C4 shapes... all 77 the engine
draws) and one arrow per edge style (call, http, rpc, event, queue, async,
data, dependency, render, other, hero, muted). Drag one onto the canvas and
edit it like any shape; it stays grouped, and its body keeps what it stands for
in `customData.graphx` (kind or shape and its GraphX fields), so converting the
drawing back to GraphX keeps it.

The items come from one table (`src/modules/sketch/lib/graphxCatalog.ts`),
which the converters and the agent guide read too, and a test reads the
bundled engine and fails when it knows a kind or shape the table does not.
They are generated each time a drawing loads and never saved, so they always
match the engine. Items you add to the library yourself are kept for every
drawing in `sketches/library.json`; two windows adding and removing items do
not undo each other.

## Mermaid and GraphX

The menu (top left) adds:

- **Import Mermaid or GraphX...** draws a Mermaid flowchart or a GraphX
  document next to what is already on the canvas, as shapes you can edit. The
  dialog also lists the Mermaid and GraphX tabs that are open. Excalidraw's own
  **Mermaid to Excalidraw** (under the extra tools of the toolbar) and pasting
  Mermaid text onto the canvas work too.
- **Copy as Mermaid** and **Open as Mermaid tab** write the drawing as a
  Mermaid flowchart.
- **Open as GraphX tab** opens it as a GraphX document.

### GraphX to drawing

GraphX is drawn directly, not through Mermaid:

| GraphX | Drawing |
| --- | --- |
| node | the library component for its shape (or its kind, for a plain box), labelled, with every GraphX field in `customData.graphx` |
| node that is a parent | a frame around its children, named with its label |
| edge | an arrow bound to both ends, labelled; dashed for event, queue, async and dependency, dotted for data, thick blue for `emphasis: hero`, faded for `muted`; `color`, `line`, `head` and `tail` respected |
| edge to a container | an arrow to the frame's edge (frames cannot hold bindings), with its ends kept in its data |
| `color`, `fill` | stroke and fill of the component |
| title and root data (owners, statuses, tour, flows, fx...) | a title text that keeps them |

Nodes go where GraphX's own layout (ELK, as in a GraphX tab) puts them. The
sandboxed GraphX frame lays the document out off screen, with every container
expanded and links and markup removed, and answers only node and group boxes
(`terax:graphx:layout`); each component is centred on its node's box, with the
layout spread as much as the library components are larger than GraphX's
cards, and frames drawn around what they hold. When the frame does not load
or answer within 10 seconds, a layered layout of Terax's own is used instead:
left to right or top to bottom as `direction` says, each top-level container
in a band of its own. `sketch.open` says which one placed the drawing.

### Drawing to GraphX and Mermaid

The export reads boxes (rectangles, rounded rectangles, ellipses, diamonds),
free text, frames, and the arrows and lines bound at both ends to boxes. A
box's text is its label; an arrow's text is the edge label. Frames become
subgraphs in Mermaid and parent nodes in GraphX. Freehand strokes, images and
arrows that do not connect two boxes are left out.

Components from the GraphX library come back with their GraphX id, kind, shape
and data, so GraphX to drawing to GraphX keeps nodes, kinds, shapes, labels,
data, groups, edges with their labels and kinds, and the root data. When that
data goes beyond Terax's strict GraphX schema the document is written in the
engine's own schema (`"schema": "graphx/1"`); links and markup are always left
out. What you change wins over what was kept: a recoloured component exports
its new colour, a dashed arrow made solid loses its async kind. A hand-drawn
arrow maps by its look: dashed to `async`, dotted to `data`, stroke width 4 or
more to `hero`, opacity 70 or less to `muted`. In Mermaid, dashed arrows stay
dashed and hero arrows become `==>`.

Still lost on the way back: the drawing's own positions (GraphX lays out
again), freehand strokes and images, frames inside frames beyond the GraphX
parent each frame records, and GraphX features with no drawing (lanes, levels,
flows and tours are kept as root data but not drawn).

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

## Kept copies

Excalidraw can only undo what happens on its canvas. When an agent edits a
drawing that is not open (its tab is not in front and it is not out in a
window), and the edit deletes elements or changes most of the drawing, Terax
first keeps a copy of the drawing as it was, then shows a notification naming
what was deleted, such as *An agent deleted 3 elements from "Checkout"*, with
**Restore**. Restore puts the copy back. The drawing's menu has **Restore copy
from before an agent edit** for when the notification is gone; on screen that
is one undo step, so Undo returns to the version it replaced.

Copies are kept next to the drawing in `sketches/<id>.copies.json`: the last
10, for 3 days, up to 24 MB in all, and are deleted with the drawing. A drawing
too large to copy is not edited off screen; the agent is told to open it first.
Restoring a drawing that is not open keeps what it replaces as a copy too.
Agents list copies with `sketch.copies` and restore one with `sketch.restore`.

## Agents

Every agent surface reaches drawings through the `sketch.*` commands
(`docs/pi-terax.md`):

- **See**: `sketch.export` renders the whole drawing, some elements or one
  frame to `png`, `svg`, `excalidraw`, `mermaid` or `graphx` and returns the
  file's path, size and pixels. It draws from the drawing's data with
  Excalidraw's exporters, so where the view is scrolled, how far it is zoomed
  and whether the tab is mounted make no difference; fonts and images are
  embedded. PNGs default to 2 pixels per unit and are scaled down to 8192
  pixels a side. With `inline` an MCP client also gets a PNG of 1 MiB or less
  as an image. `sketch.inspect` lists every element with id, bounds, rotation,
  text or label, colours, fill, stroke, roughness, opacity, roundness, font,
  frame, groups, bound arrows, arrowheads, link, lock and GraphX data, with the
  scene bounds and canvas, 200 elements a page by default.
- **Edit**: `sketch.edit` takes a JSON list of operations: `add` (rectangle,
  ellipse, diamond, text, arrow, line, frame, freedraw, image from a local
  file), `component` (a library item by name, such as `kind:service`),
  `update` (any style or geometry field, a label, GraphX `data`), `connect`
  (a bound arrow with label and style), `delete`, `group`, `ungroup`, `frame`,
  `order`, `move` and `canvas` (background, grid). Colours are hex or palette
  names (`red`, `blue.1`). The operations apply together or not at all. On
  screen they are one undo step; the canvas recomputes them if you drew in the
  meantime. A drawing out in its own window takes them there, also as one undo
  step; one that is not open takes them in its store file (see Kept copies).
- **Components**: `sketch.library` lists the GraphX items by name.
- **Kept copies**: `sketch.copies` lists them and `sketch.restore` puts one
  back (see below).
- **Files**: `sketch.exportFile` writes an export to a path inside an
  authorized workspace, with the extension its type calls for, and asks first.
- **Diagrams**: `sketch.read` (Mermaid or GraphX text), `sketch.open`,
  `sketch.import`, `sketch.convert` and `sketch.detach` as before. Importing
  into a drawing out in its window now works.

Exports are kept in a private folder of the app cache (`sketch-exports/`,
pruned after an hour or past 512 MB) and copied from there when written to a
path. Text an edit adds is measured with Excalidraw; a drawing that is not on
screen is measured with the fonts the main window has, and Excalidraw measures
it again when it opens.
