import { CALLER_PTY_PARAM, OPEN_LAYOUT_PARAM } from "./openLayoutParams";
import type { OpenPlacementArgs } from "./registry";

/**
 * Commands that reach the rest of the app: the manual of the whole app, the
 * command palette and keyboard shortcuts, Excalidraw drawings, GraphX
 * conversion from Mermaid and PlantUML, themes, remote access, the Terax
 * AI chat and a look inside video and audio files. Declared as data like the workspace commands: one param table
 * drives the catalog, the MCP schema and the validator.
 */

export const GUIDE_TOPICS = [
  "overview",
  "commands",
  "palette",
  "shortcuts",
  "recipes",
  "limits",
] as const;
export type GuideTopic = (typeof GUIDE_TOPICS)[number];

export const GRAPH_TEXT_FORMATS = ["mermaid", "plantuml"] as const;
export const SKETCH_FORMATS = ["mermaid", "graphx"] as const;
export const SKETCH_FILE_TYPES = [
  "png",
  "svg",
  "excalidraw",
  "mermaid",
  "graphx",
] as const;
export const SKETCH_LIBRARY_CATEGORIES = ["kind", "shape", "edge"] as const;
/** JSON operations for sketch.edit. */
export const SKETCH_EDIT_MAX_CHARS = 64 * 1024;
export const THEME_APPEARANCES = ["system", "light", "dark"] as const;

/** Mermaid, PlantUML or GraphX text an agent hands to a converter. */
export const DIAGRAM_TEXT_MAX_CHARS = 48 * 1024;

export const APP_COMMAND_IDS = [
  "app.guide",
  "palette.list",
  "palette.run",
  "sketch.list",
  "sketch.read",
  "sketch.open",
  "sketch.import",
  "sketch.convert",
  "sketch.detach",
  "sketch.inspect",
  "sketch.export",
  "sketch.exportFile",
  "sketch.edit",
  "sketch.library",
  "sketch.copies",
  "sketch.restore",
  "sketch.recordings",
  "sketch.recording",
  "graphx.convert",
  "graphx.applyText",
  "graphx.patch",
  "theme.list",
  "theme.set",
  "remote.status",
  "remote.peers",
  "remote.focusPeer",
  "chat.state",
  "chat.send",
  "chat.new",
  "chat.switch",
  "chat.stop",
  "chat.configure",
  "media.inspect",
] as const;

export type AppCommandId = (typeof APP_COMMAND_IDS)[number];

type GraphTextFormat = (typeof GRAPH_TEXT_FORMATS)[number];
type SketchFormat = (typeof SKETCH_FORMATS)[number];
type SketchFileType = (typeof SKETCH_FILE_TYPES)[number];

export type SketchExportArgs = {
  sketchId: string;
  fileType: SketchFileType;
  scale?: number;
  maxSize?: number;
  background?: boolean;
  dark?: boolean;
  padding?: number;
  elementIds?: string;
  frameId?: string;
};

export type AppCommandPayloads = {
  "app.guide": { topic?: GuideTopic };
  "palette.list": undefined;
  "palette.run": { id: string };
  "sketch.list": undefined;
  "sketch.read": { sketchId: string; format?: SketchFormat };
  "sketch.open": { title?: string; source?: string } & OpenPlacementArgs;
  "sketch.import": { sketchId: string; source: string };
  "sketch.convert": { sketchId: string; to: SketchFormat };
  "sketch.detach": { sketchId: string; dock?: boolean };
  "sketch.inspect": {
    sketchId: string;
    offset?: number;
    limit?: number;
    elementIds?: string;
    skipParts?: boolean;
  };
  "sketch.export": SketchExportArgs & { inline?: boolean };
  "sketch.exportFile": SketchExportArgs & { path: string };
  "sketch.edit": { sketchId: string; ops: string };
  "sketch.library": {
    category?: (typeof SKETCH_LIBRARY_CATEGORIES)[number];
  };
  "sketch.copies": { sketchId: string };
  "sketch.restore": { sketchId: string; copyId?: string };
  "sketch.recordings": { limit?: number };
  "sketch.recording": { recordingId: string };
  "graphx.convert": {
    format: GraphTextFormat;
    text: string;
    title?: string;
    graphId?: string;
  } & OpenPlacementArgs;
  "graphx.applyText": {
    graphId: string;
    documentId: string;
    expectedRevision: number;
    format: GraphTextFormat;
    text: string;
  };
  "graphx.patch": {
    graphId: string;
    documentId: string;
    expectedRevision: number;
    patch: string;
  };
  "theme.list": undefined;
  "theme.set": {
    themeId?: string;
    appearance?: (typeof THEME_APPEARANCES)[number];
  };
  "remote.status": undefined;
  "remote.peers": undefined;
  "remote.focusPeer": { peerId?: string };
  "chat.state": undefined;
  "chat.send": { text: string; sessionId?: string };
  "chat.new": undefined;
  "chat.switch": { sessionId: string };
  "chat.stop": undefined;
  "chat.configure": { agentId?: string; modelId?: string };
  "media.inspect": { path: string; frames?: number; inline?: boolean };
};

export type AppCommandHandlers = {
  [Id in AppCommandId]: (payload: AppCommandPayloads[Id]) => unknown;
};

const SKETCH_ID = {
  name: "sketchId",
  type: "string",
  required: true,
  description:
    "Drawing id (a UUID), from sketch.list or the snapshot's sketch tabs.",
  maxLength: 36,
  nonEmpty: true,
  typed: true,
} as const;

const DIAGRAM_SOURCE = {
  name: "source",
  type: "string",
  required: true,
  description:
    "Mermaid source or GraphX JSON, 48 KiB max. It is drawn as editable shapes to the right of what the drawing holds.",
  maxLength: DIAGRAM_TEXT_MAX_CHARS,
  nonEmpty: true,
} as const;

const ELEMENT_IDS = {
  name: "elementIds",
  type: "string",
  required: false,
  description:
    "Element ids separated by commas or spaces, from sketch.inspect. A GraphX component's body id stands for the whole component.",
  maxLength: 8000,
  nonEmpty: true,
  typed: true,
} as const;

const SKETCH_EXPORT_PARAMS = [
  SKETCH_ID,
  {
    name: "fileType",
    type: "enum",
    required: true,
    description:
      "png (an image an agent can look at), svg (vector, fonts and images embedded), excalidraw (the scene as .excalidraw JSON), mermaid or graphx (the diagram as text).",
    values: SKETCH_FILE_TYPES,
  },
  {
    name: "scale",
    type: "integer",
    required: false,
    description:
      "png: pixels per drawing unit, 1 to 4 (default 2); svg: size multiplier, 1 to 4 (default 1). Large drawings are scaled down to stay within 8192 pixels a side.",
    min: 1,
    max: 4,
  },
  {
    name: "maxSize",
    type: "integer",
    required: false,
    description:
      "png: the longest side in pixels, 64 to 8192, scaling the image down to fit.",
    min: 64,
    max: 8192,
  },
  {
    name: "background",
    type: "boolean",
    required: false,
    description:
      "Paint the canvas background (default true); false gives a transparent png or svg.",
  },
  {
    name: "dark",
    type: "boolean",
    required: false,
    description: "Render in Excalidraw's dark mode (default false).",
  },
  {
    name: "padding",
    type: "integer",
    required: false,
    description:
      "Margin around the drawing in drawing units, 0 to 400 (default 20).",
    min: 0,
    max: 400,
  },
  {
    ...ELEMENT_IDS,
    description:
      "Export only these elements (with their labels): ids separated by commas or spaces, from sketch.inspect. Omit for the whole drawing.",
  },
  {
    name: "frameId",
    type: "string",
    required: false,
    description: "Export only this frame and what it holds.",
    maxLength: 80,
    nonEmpty: true,
    typed: true,
  },
] as const;

const GRAPH_TEXT = {
  name: "text",
  type: "string",
  required: true,
  description:
    "Mermaid or PlantUML source, 48 KiB max. It is kept with the document so the GraphX editor can edit it again as text.",
  maxLength: DIAGRAM_TEXT_MAX_CHARS,
  nonEmpty: true,
} as const;

const GRAPH_FORMAT = {
  name: "format",
  type: "enum",
  required: true,
  description: "Language of text.",
  values: GRAPH_TEXT_FORMATS,
} as const;

const GRAPH_OWNER_PARAMS = [
  {
    name: "graphId",
    type: "string",
    required: true,
    description: "Stable GraphX document key.",
    maxLength: 64,
    nonEmpty: true,
    typed: true,
  },
  {
    name: "documentId",
    type: "string",
    required: true,
    description:
      "Document incarnation returned by graphx.read or graphx.open.",
    maxLength: 64,
    nonEmpty: true,
    typed: true,
  },
  {
    name: "expectedRevision",
    type: "integer",
    required: true,
    description:
      "Current revision returned by graphx.read, graphx.open or the last successful update.",
    min: 1,
  },
] as const;

const SESSION_ID = {
  name: "sessionId",
  type: "string",
  required: true,
  description: "Chat session id, from chat.state.",
  maxLength: 128,
  nonEmpty: true,
  typed: true,
} as const;

export const APP_COMMAND_SPECS = {
  "app.guide": {
    description:
      "Read the manual of the whole app, generated from the registry, the command palette and the keyboard shortcuts: overview (features, tab kinds, panels), commands (every command by area with its MCP action and policy), palette (every palette entry and how an agent reaches it), shortcuts (every key binding), recipes (common tasks step by step) and limits (privacy, approvals and what stays out of agent reach). Read overview first.",
    params: [
      {
        name: "topic",
        type: "enum",
        required: false,
        description: "Section to read; defaults to overview.",
        values: GUIDE_TOPICS,
      },
    ],
  },
  "palette.list": {
    description:
      "List every command palette entry and keyboard shortcut action live: id, title, group, key binding, whether it is enabled right now and why not, what it acts on, and how an agent runs it (palette.run, a dedicated command, or excluded with the reason).",
    params: [],
  },
  "palette.run": {
    description:
      "Run a command palette entry or keyboard shortcut action by id, as if the user picked it. Only entries palette.list marks run are accepted; entries that need approval or arguments name the command to call instead. Entries acting on a selection are refused while a private terminal is in front.",
    params: [
      {
        name: "id",
        type: "string",
        required: true,
        description:
          "Entry id from palette.list, for example tab.newSketch, view.zoomIn or spaces.switch.<spaceId>.",
        maxLength: 160,
        nonEmpty: true,
        typed: true,
      },
    ],
  },
  "sketch.list": {
    description:
      "List the Excalidraw drawing tabs: tab id, drawing id, title, space, whether it is the tab in front and whether it is out in its own window.",
    params: [],
  },
  "sketch.read": {
    description:
      "Read a drawing as a diagram: its boxes, free text, frames and the arrows between them as Mermaid (default) or GraphX JSON, with element, node and edge counts. GraphX components keep their kind, shape and data in the GraphX output. Freehand strokes and images have no diagram form and are only counted; sketch.inspect reads every element, sketch.export renders it.",
    params: [
      SKETCH_ID,
      {
        name: "format",
        type: "enum",
        required: false,
        description: "mermaid (default) or graphx.",
        values: SKETCH_FORMATS,
      },
    ],
  },
  "sketch.open": {
    description:
      "Open a new Excalidraw drawing tab, optionally starting from a Mermaid diagram or a GraphX document drawn as editable shapes. GraphX nodes become GraphX library components that keep their data, placed where GraphX's own layout puts them, containers become frames and edges become bound arrows styled by kind. Returns the tab and drawing ids and, for GraphX, which layout placed it (graphx, or layered when GraphX could not answer).",
    params: [
      {
        name: "title",
        type: "string",
        required: false,
        description: "Tab title; defaults to Drawing.",
        maxLength: 80,
        nonEmpty: true,
        typed: true,
      },
      { ...DIAGRAM_SOURCE, required: false },
      OPEN_LAYOUT_PARAM,
      CALLER_PTY_PARAM,
    ],
  },
  "sketch.import": {
    description:
      "Add a Mermaid diagram or a GraphX document to an existing drawing as editable shapes, to the right of what is drawn, as the drawing's own Import menu does. A drawing out in its own window takes it there.",
    params: [SKETCH_ID, DIAGRAM_SOURCE],
  },
  "sketch.convert": {
    description:
      "Open a drawing's diagram in a new Mermaid or GraphX tab, as the drawing's Open as Mermaid tab and Open as GraphX tab menu items do.",
    params: [
      SKETCH_ID,
      {
        name: "to",
        type: "enum",
        required: true,
        description: "Kind of tab to open.",
        values: SKETCH_FORMATS,
      },
    ],
  },
  "sketch.detach": {
    description:
      "Move a drawing out to a window of its own (another screen, for instance), or with dock true bring it back to its tab. The drawing is saved before it moves.",
    params: [
      SKETCH_ID,
      {
        name: "dock",
        type: "boolean",
        required: false,
        description:
          "Bring the drawing back to its tab instead of detaching it.",
      },
    ],
  },
  "sketch.inspect": {
    description:
      "Read a drawing as structured data, whether or not it is on screen: every element with id, type, bounds, angle, text or label, stroke and background colour, fill, stroke width and style, roughness, opacity, roundness, font, frame, groups, bound arrows (from, to), arrowheads, link, lock and GraphX data (customData.graphx), plus the scene bounds, the canvas background and grid. Paged: up to 500 elements a call; follow nextOffset while truncated is true.",
    params: [
      SKETCH_ID,
      {
        name: "offset",
        type: "integer",
        required: false,
        description:
          "First element to return, from nextOffset of the previous page.",
        min: 0,
      },
      {
        name: "limit",
        type: "integer",
        required: false,
        description: "Elements to return, 1 to 500 (default 200).",
        min: 1,
        max: 500,
      },
      {
        ...ELEMENT_IDS,
        description: "Only these elements: ids separated by commas or spaces.",
      },
      {
        name: "skipParts",
        type: "boolean",
        required: false,
        description:
          "Leave out the decoration strokes of GraphX components (their icons and outlines), keeping each component's body.",
      },
    ],
  },
  "sketch.export": {
    description:
      "Render a whole drawing (or some elements, or one frame) to a file in the app cache and return its path, size in bytes and width and height in pixels. It is drawn from the drawing's data, never from the screen: what is scrolled away or not mounted is included. png is the way to see a drawing; with inline true an MCP client also gets a png up to 1 MiB as an image. To write somewhere else, use sketch.exportFile.",
    params: [
      ...SKETCH_EXPORT_PARAMS,
      {
        name: "inline",
        type: "boolean",
        required: false,
        description:
          "png only: also return the image itself to an MCP client when it is 1 MiB or less (use maxSize to keep it small).",
      },
    ],
  },
  "sketch.exportFile": {
    description:
      "Render a drawing like sketch.export and write it to a path the user chose. The folder must exist inside an authorized workspace, the extension must match fileType (.png, .svg, .excalidraw, .mmd, .graphx), protected paths are refused, and an existing file is replaced.",
    params: [
      ...SKETCH_EXPORT_PARAMS,
      {
        name: "path",
        type: "string",
        required: true,
        description: "Absolute path of the file to write.",
        maxLength: 4096,
        nonEmpty: true,
        typed: true,
      },
    ],
  },
  "sketch.edit": {
    description:
      "Change a drawing with a list of operations applied together: one undo step when it is on screen or out in its own window, one save otherwise. Off screen, an edit that deletes elements or rewrites most of the drawing first keeps a copy and tells the user, who can restore it (sketch.copies, sketch.restore). Operations (JSON objects with op): add (type rectangle, ellipse, diamond, text, arrow, line, frame, freedraw or image, with x, y, width, height, label or text, points as absolute [x, y] pairs, children for a frame, path for a local image), component (name from sketch.library such as kind:service or shape:kpi, with x, y, label, data for its GraphX fields, color, fill), update (id plus any of x, y, width, height, angle in degrees, text or label, strokeColor, backgroundColor, fillStyle, strokeWidth, strokeStyle, roughness, opacity, roundness, fontSize, fontFamily, textAlign, verticalAlign, startArrowhead, endArrowhead, locked, link, customData, name for a frame, points, data for GraphX fields), connect (from, to, label, style call, http, rpc, event, queue, async, data, dependency, render, other, hero or muted, and any arrow style field), delete (ids, children true to take a frame's contents too), group, ungroup (ids), frame (ids, frame id or null), order (ids, to front, back, forward or backward), move (ids, dx, dy) and canvas (background, grid). Colours are hex or palette names such as red, blue.1 or transparent. Any op may set ref and later ops use $ref for what it made. Returns the ids created (by ref), updated and deleted.",
    params: [
      SKETCH_ID,
      {
        name: "ops",
        type: "string",
        required: true,
        description:
          'JSON list of operations (64 KiB, 200 operations max), for example [{"op":"component","name":"kind:service","ref":"api","label":"API"},{"op":"connect","from":"$api","to":"<id>","style":"async","label":"events"},{"op":"update","id":"<id>","backgroundColor":"yellow"}].',
        maxLength: SKETCH_EDIT_MAX_CHARS,
        nonEmpty: true,
      },
    ],
  },
  "sketch.library": {
    description:
      "List the GraphX library every drawing has in its library panel: one component per GraphX node kind (a card with its icon) and shape, and one arrow per edge kind and emphasis, with name, label and what it stands for. Place a component with sketch.edit op component, and draw an edge style with op connect and style.",
    params: [
      {
        name: "category",
        type: "enum",
        required: false,
        description: "Only kinds, shapes or edges.",
        values: SKETCH_LIBRARY_CATEGORIES,
      },
    ],
  },
  "sketch.copies": {
    description:
      "List the copies of a drawing kept before agent edits Excalidraw cannot undo (an edit to a drawing that is not open that deleted elements or rewrote most of it): id, when, why, how many elements it deleted and which. The last 10 are kept for 3 days.",
    params: [SKETCH_ID],
  },
  "sketch.restore": {
    description:
      "Put a kept copy of a drawing back, the newest by default, as the user's Restore does. On screen or in its own window it is one undo step; a drawing that is not open keeps what it replaces as a copy of its own.",
    params: [
      SKETCH_ID,
      {
        name: "copyId",
        type: "string",
        required: false,
        description: "Copy id from sketch.copies; defaults to the newest.",
        maxLength: 64,
        nonEmpty: true,
        typed: true,
      },
    ],
  },
  "sketch.recordings": {
    description:
      "List the explanations the user recorded over drawings with the Record button, newest first: recording id, drawing id and title, when it started, duration, frames, whether it has sound and a transcript, and whether the drawing kept the changes. Read one with sketch.recording.",
    params: [
      {
        name: "limit",
        type: "integer",
        required: false,
        description: "Recordings to return, 1 to 100 (default 20).",
        min: 1,
        max: 100,
      },
    ],
  },
  "sketch.recording": {
    description:
      "Read one recording made over a drawing: the paths of its animated GIF, first and last frame PNGs, WAV audio, transcript and action log files, its duration and frame times, the transcript text (each line timed from the start) and the action log (what changed in the drawing and where the laser pointed, timed the same way), cut short past 24 KB each. Agents cannot start or stop a recording: it turns on the user's microphone.",
    params: [
      {
        name: "recordingId",
        type: "string",
        required: true,
        description: "Recording id from sketch.recordings, such as rec-1765280000-123456789-4242.",
        maxLength: 64,
        nonEmpty: true,
        typed: true,
      },
    ],
  },
  "graphx.convert": {
    description:
      "Convert Mermaid or PlantUML to GraphX with the engine's own converter and open it in a GraphX tab that remembers the text, so the GraphX editor offers it again. An existing graphId is focused without replacing it; use graphx.applyText for that. ER supports hex style and classDef with class, and groups tables via %% @gx USER {\"lane\":\"buyers\"}. Returns ids, revision, node and edge counts, warnings and what was left out.",
    params: [
      GRAPH_FORMAT,
      GRAPH_TEXT,
      {
        name: "title",
        type: "string",
        required: false,
        description: "Title of the converted document.",
        maxLength: 160,
        nonEmpty: true,
        typed: true,
      },
      {
        name: "graphId",
        type: "string",
        required: false,
        description:
          "Stable document key: starts with a letter, up to 64 letters/digits/_/-. Omit to allocate one.",
        maxLength: 64,
        nonEmpty: true,
        typed: true,
      },
      OPEN_LAYOUT_PARAM,
      CALLER_PTY_PARAM,
    ],
  },
  "graphx.applyText": {
    description:
      "Convert Mermaid or PlantUML and replace an existing GraphX document with the result, keeping the text with it, as the GraphX editor's Apply as GraphX does. Refused unless documentId and expectedRevision match the current document. Returns revision and renderedRevision.",
    params: [
      ...GRAPH_OWNER_PARAMS,
      GRAPH_FORMAT,
      GRAPH_TEXT,
    ],
  },
  "graphx.patch": {
    description:
      "Atomically edit selected nodes by id. Requires documentId and expectedRevision. Keeps other fields, switches the editor to JSON and clears the old text origin. Returns revision and renderedRevision (null until confirmed).",
    params: [
      ...GRAPH_OWNER_PARAMS,
      {
        name: "patch",
        type: "string",
        required: true,
        description:
          'JSON text up to 48 KiB, e.g. {"nodes":[{"id":"A","color":"#08c","lane":"sales"}],"lanes":[{"id":"sales","label":"Sales"}]}. Supply only changed node fields, such as label, rows, color, fill, textColor or lane. Use null to clear a color or lane. Only include lanes to add new ones.',
        maxLength: DIAGRAM_TEXT_MAX_CHARS,
        nonEmpty: true,
      },
    ],
  },
  "theme.list": {
    description:
      "List the built-in and custom themes with the light and dark variants each has, the theme in use and the appearance preference (system, light or dark).",
    params: [],
  },
  "theme.set": {
    description:
      "Switch the app theme, the appearance (system, light or dark), or both. The change is saved as the user's preference.",
    params: [
      {
        name: "themeId",
        type: "string",
        required: false,
        description: "Theme id from theme.list.",
        maxLength: 120,
        nonEmpty: true,
        typed: true,
      },
      {
        name: "appearance",
        type: "enum",
        required: false,
        description: "Follow the system, or force light or dark.",
        values: THEME_APPEARANCES,
      },
    ],
    anyOf: ["themeId", "appearance"],
  },
  "remote.status": {
    description:
      "Read remote access: whether it is supported, allowed and running, whether a pairing code is showing (never the code), and the paired phones and desktops with their kind, version, typing permission and last contact.",
    params: [],
  },
  "remote.peers": {
    description:
      "List the remote Terax desktops this app is paired with (shown as spaces in the Spaces menu): name, status, host version, whether this app may type there, and which one is on screen.",
    params: [],
  },
  "remote.focusPeer": {
    description:
      "Show a paired remote Terax in place of the local workspace, connecting to it if needed, or without peerId return to the local spaces.",
    params: [
      {
        name: "peerId",
        type: "string",
        required: false,
        description:
          "Peer id from remote.peers. Omit to return to the local workspace.",
        maxLength: 128,
        nonEmpty: true,
        typed: true,
      },
    ],
  },
  "chat.state": {
    description:
      "Read the Terax AI chat without its messages: sessions, the active one, its run status and error, the agents and models on offer and the ones selected.",
    params: [],
  },
  "chat.send": {
    description:
      "Send a message to the Terax AI chat, in the active session or another one, and open the chat on screen. The Terax AI agent then works with its own tools and asks the user before anything that needs approval. Refused while that chat is still answering.",
    params: [
      {
        name: "text",
        type: "string",
        required: true,
        description: "Message text, 20000 characters max.",
        maxLength: 20_000,
        nonEmpty: true,
      },
      {
        ...SESSION_ID,
        required: false,
        description:
          "Chat session id from chat.state; defaults to the active one.",
      },
    ],
  },
  "chat.new": {
    description:
      "Start a new Terax AI chat session and make it the active one.",
    params: [],
  },
  "chat.switch": {
    description: "Make another Terax AI chat session the active one.",
    params: [SESSION_ID],
  },
  "chat.stop": {
    description: "Stop the Terax AI chat's current answer.",
    params: [],
  },
  "chat.configure": {
    description:
      "Change the Terax AI chat's agent, its model, or both. An agent brings its default model; an explicit modelId wins after it.",
    params: [
      {
        name: "agentId",
        type: "string",
        required: false,
        description: "Agent id from chat.state.",
        maxLength: 128,
        nonEmpty: true,
        typed: true,
      },
      {
        name: "modelId",
        type: "string",
        required: false,
        description: "Model id from chat.state.",
        maxLength: 256,
        nonEmpty: true,
        typed: true,
      },
    ],
    anyOf: ["agentId", "modelId"],
  },
  "media.inspect": {
    description:
      "Look at a video or audio file on this machine that cannot be read as text: container, duration, codecs, size, frame rate and rotation (ffprobe), plus evenly spaced JPEG frames and one contact sheet of them, in time order left to right and top to bottom (ffmpeg). Frames are written to Terax's private cache and their paths returned; MCP clients also get the contact sheet as an image. Without ffmpeg installed the answer says how to install it. To show the file to the user instead, open it with tab.openFile: video, audio, images and PDF play in a viewer tab.",
    params: [
      {
        name: "path",
        type: "string",
        required: true,
        description:
          "Absolute path of a video (mp4, m4v, mov, webm, mkv, avi, ogv, mpg, wmv, flv, 3gp, mts, m2ts) or audio file (mp3, wav, m4a, aac, flac, ogg, opus, aiff, caf, wma).",
        maxLength: 4096,
        nonEmpty: true,
        typed: true,
      },
      {
        name: "frames",
        type: "integer",
        required: false,
        description: "Video frames to cut, evenly spaced, 1 to 16 (default 6).",
        min: 1,
        max: 16,
      },
      {
        name: "inline",
        type: "boolean",
        required: false,
        description:
          "Return the contact sheet itself to an MCP client when it is 1 MiB or less (default true).",
      },
    ],
  },
} as const;
