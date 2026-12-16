/**
 * What GraphX can draw, as data: node kinds (the icon on a card), node shapes
 * and edge styles. It is the one source for the drawing library, the
 * GraphX <-> Excalidraw converters and the agent guide. The lists follow the
 * bundled engine (`public/graphx/engine.js`); `graphxCatalog.test.ts` reads
 * the engine and fails when it knows a kind or shape this file does not.
 */
import icons from "@/modules/sketch/lib/graphxIcons.json";
import {
  ellipsePath as E,
  polygonPath as P,
  type Point,
  roundedRectPath as R,
} from "@/modules/sketch/lib/svgPath";

export type GraphxKind = {
  id: string;
  label: string;
  description: string;
};

/** Node kinds: GraphX draws a card with the kind's icon. */
export const GRAPHX_KINDS: readonly GraphxKind[] = [
  { id: "service", label: "Service", description: "A running service or API." },
  { id: "app", label: "App", description: "An application or web app." },
  {
    id: "module",
    label: "Module",
    description: "A module or package of code.",
  },
  { id: "function", label: "Function", description: "A function or lambda." },
  { id: "method", label: "Method", description: "A method of a class." },
  { id: "class", label: "Class", description: "A class or type." },
  { id: "file", label: "File", description: "A source or data file." },
  { id: "route", label: "Route", description: "An HTTP route or endpoint." },
  { id: "job", label: "Job", description: "A scheduled or background job." },
  { id: "queue", label: "Queue", description: "A message queue or topic." },
  { id: "datastore", label: "Datastore", description: "A database or store." },
  { id: "cache", label: "Cache", description: "A cache such as Redis." },
  { id: "external", label: "External", description: "A third-party system." },
  { id: "ui", label: "UI", description: "A screen or user interface." },
  { id: "config", label: "Config", description: "Configuration or settings." },
  { id: "test", label: "Test", description: "A test or test suite." },
  { id: "package", label: "Package", description: "A library or package." },
  { id: "user", label: "User", description: "A person or role." },
  { id: "mobile", label: "Mobile", description: "A mobile app or device." },
  { id: "cloud", label: "Cloud", description: "A cloud provider or region." },
  { id: "lock", label: "Lock", description: "A lock or protected resource." },
  { id: "key", label: "Key", description: "A key, secret or credential." },
  {
    id: "shield",
    label: "Shield",
    description: "Security, auth or a firewall.",
  },
  { id: "card", label: "Card", description: "A card or payment method." },
  { id: "cart", label: "Cart", description: "A shopping cart or checkout." },
  { id: "search", label: "Search", description: "Search or an index." },
  { id: "mail", label: "Mail", description: "Email or messaging." },
  { id: "bell", label: "Bell", description: "Notifications or alerts." },
  { id: "cpu", label: "CPU", description: "Compute, a host or a worker." },
  { id: "bug", label: "Bug", description: "A bug or incident." },
  {
    id: "branch",
    label: "Branch",
    description: "A Git branch or fork in a flow.",
  },
  { id: "chart", label: "Chart", description: "Metrics or a dashboard." },
  { id: "gauge", label: "Gauge", description: "A health or capacity gauge." },
  { id: "other", label: "Other", description: "Anything else." },
];

/**
 * Engine icons that are not node kinds: UML shapes have a shape item of their
 * own, and link icons belong to links, which GraphX in Terax never carries.
 */
export const ICONS_NOT_KINDS: Readonly<Record<string, string>> = {
  lane: "lane header icon",
  component: "UML shape (shape item)",
  interface: "UML shape (shape item)",
  state: "UML shape (shape item)",
  usecase: "UML shape (shape item)",
  artifact: "UML shape (shape item)",
  node: "UML shape (shape item)",
  enum: "class row marker",
  actor: "UML shape (shape item)",
  folder: "tree view folder (shape item)",
  link: "link icon",
  jira: "link icon",
  pr: "link icon",
  notion: "link icon",
  doc: "link icon",
  url: "link icon",
  linknode: "link icon",
  claude: "link icon",
};

export type ShapeBody = "rectangle" | "ellipse" | "diamond";

/** How a shape is drawn with Excalidraw elements. */
export type ShapeGeometry = {
  w: number;
  h: number;
  /** The element that holds the label and the GraphX data, and that arrows bind to. */
  body: ShapeBody;
  /** False: the body is invisible and `outline` draws the shape. */
  bodyVisible: boolean;
  rounded?: boolean;
  /** Closed outline in local coordinates, filled like the body would be. */
  outline?: (w: number, h: number) => string;
  /** Detail strokes over the shape. */
  details?: (w: number, h: number) => string;
  /** Details filled with the stroke colour (dots, discs, bars). */
  solid?: (w: number, h: number) => string;
  /** Where the label sits in the body. */
  label?: "middle" | "top" | "bottom";
  /** A fill other than the card's. */
  fill?: string;
};

export type GraphxShape = {
  id: string;
  label: string;
  description: string;
  group: "basic" | "flow" | "uml" | "c4" | "data" | "git" | "layout";
  geometry: ShapeGeometry;
};

const box = (
  w: number,
  h: number,
  extra: Partial<ShapeGeometry> = {},
): ShapeGeometry => ({
  w,
  h,
  body: "rectangle",
  bodyVisible: true,
  ...extra,
});

const drawn = (
  w: number,
  h: number,
  outline: (w: number, h: number) => string,
  extra: Partial<ShapeGeometry> = {},
): ShapeGeometry => ({
  w,
  h,
  body: "rectangle",
  bodyVisible: false,
  outline,
  ...extra,
});

/** A small figure at the top of an invisible body, with the label under it. */
const figure = (
  w: number,
  h: number,
  extra: Partial<ShapeGeometry>,
): ShapeGeometry => ({
  w,
  h,
  body: "rectangle",
  bodyVisible: false,
  label: "bottom",
  ...extra,
});

const poly =
  (points: (w: number, h: number) => Point[]) => (w: number, h: number) =>
    P(points(w, h));

const cloud = (w: number, h: number) => {
  const r = Math.min(w, h) * 0.3;
  return `M${w * 0.22},${h * 0.9}A${r},${r} 0 0 1 ${w * 0.08},${h * 0.5}A${r},${r} 0 0 1 ${w * 0.3},${h * 0.18}A${r},${r} 0 0 1 ${w * 0.62},${h * 0.1}A${r},${r} 0 0 1 ${w * 0.9},${h * 0.38}A${r},${r} 0 0 1 ${w * 0.8},${h * 0.9}Z`;
};

const star = (w: number, h: number) => {
  const points: Point[] = [];
  for (let i = 0; i < 24; i++) {
    const angle = (Math.PI * 2 * i) / 24 - Math.PI / 2;
    const k = i % 2 === 0 ? 0.5 : 0.36;
    points.push([
      w / 2 + Math.cos(angle) * w * k,
      h / 2 + Math.sin(angle) * h * k,
    ]);
  }
  return P(points);
};

/** Node shapes, keyed like GraphX's `shape` field. */
export const GRAPHX_SHAPES: readonly GraphxShape[] = [
  {
    id: "rect",
    label: "Rectangle",
    description: "Plain box.",
    group: "basic",
    geometry: box(180, 64),
  },
  {
    id: "rounded",
    label: "Rounded",
    description: "Box with rounded corners.",
    group: "basic",
    geometry: box(180, 64, { rounded: true }),
  },
  {
    id: "terminal",
    label: "Terminal",
    description: "Stadium: a start or end of a flow.",
    group: "flow",
    geometry: drawn(180, 60, (w, h) => R(0, 0, w, h, h / 2)),
  },
  {
    id: "subroutine",
    label: "Subroutine",
    description: "Box with double sides: a predefined process.",
    group: "flow",
    geometry: box(180, 64, {
      details: (w, h) => `M10,0V${h}M${w - 10},0V${h}`,
    }),
  },
  {
    id: "datastore",
    label: "Datastore",
    description: "Cylinder: a database.",
    group: "data",
    geometry: drawn(
      160,
      90,
      (w, h) =>
        `M0,8A${w / 2},8 0 0 1 ${w},8V${h - 8}A${w / 2},8 0 0 1 0,${h - 8}Z`,
      { details: (w) => `M0,8A${w / 2},8 0 0 0 ${w},8` },
    ),
  },
  {
    id: "cylinder-h",
    label: "Horizontal cylinder",
    description: "Lying cylinder: a queue or stream.",
    group: "data",
    geometry: drawn(
      190,
      60,
      (w, h) =>
        `M10,0H${w - 10}A10,${h / 2} 0 0 1 ${w - 10},${h}H10A10,${h / 2} 0 0 1 10,0Z`,
      { details: (w, h) => `M${w - 10},0A10,${h / 2} 0 0 0 ${w - 10},${h}` },
    ),
  },
  {
    id: "circle",
    label: "Circle",
    description: "Circle.",
    group: "basic",
    geometry: { w: 110, h: 110, body: "ellipse", bodyVisible: true },
  },
  {
    id: "dcircle",
    label: "Double circle",
    description: "Circle inside a circle: an end state.",
    group: "flow",
    geometry: {
      w: 120,
      h: 120,
      body: "ellipse",
      bodyVisible: true,
      details: (w) => E(w / 2, w / 2, w / 2 - 6),
    },
  },
  {
    id: "hexagon",
    label: "Hexagon",
    description: "Hexagon: a preparation step.",
    group: "flow",
    geometry: drawn(
      190,
      64,
      poly((w, h) => {
        const s = h * 0.28;
        return [
          [s, 0],
          [w - s, 0],
          [w, h / 2],
          [w - s, h],
          [s, h],
          [0, h / 2],
        ];
      }),
    ),
  },
  {
    id: "decision",
    label: "Decision",
    description: "Diamond: a question with branches.",
    group: "flow",
    geometry: { w: 180, h: 110, body: "diamond", bodyVisible: true },
  },
  {
    id: "io",
    label: "Input/output",
    description: "Parallelogram leaning right.",
    group: "flow",
    geometry: drawn(
      190,
      64,
      poly((w, h) => [
        [16, 0],
        [w, 0],
        [w - 16, h],
        [0, h],
      ]),
    ),
  },
  {
    id: "io-l",
    label: "Input/output (left)",
    description: "Parallelogram leaning left.",
    group: "flow",
    geometry: drawn(
      190,
      64,
      poly((w, h) => [
        [0, 0],
        [w - 16, 0],
        [w, h],
        [16, h],
      ]),
    ),
  },
  {
    id: "trapezoid",
    label: "Trapezoid",
    description: "Wider at the bottom: a manual operation.",
    group: "flow",
    geometry: drawn(
      190,
      64,
      poly((w, h) => [
        [16, 0],
        [w - 16, 0],
        [w, h],
        [0, h],
      ]),
    ),
  },
  {
    id: "trapezoid-t",
    label: "Inverted trapezoid",
    description: "Wider at the top.",
    group: "flow",
    geometry: drawn(
      190,
      64,
      poly((w, h) => [
        [0, 0],
        [w, 0],
        [w - 16, h],
        [16, h],
      ]),
    ),
  },
  {
    id: "flag",
    label: "Flag",
    description: "Box with a notch on the left: an asymmetric step.",
    group: "flow",
    geometry: drawn(
      180,
      64,
      poly((w, h) => [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
        [17, h / 2],
      ]),
      { label: "middle" },
    ),
  },
  {
    id: "document",
    label: "Document",
    description: "Box with a wavy bottom: a document.",
    group: "flow",
    geometry: drawn(
      180,
      76,
      (w, h) =>
        `M0,0H${w}V${h - 10}C${w * 0.75},${h - 23} ${w * 0.25},${h + 3} 0,${h - 10}Z`,
    ),
  },
  {
    id: "cloud",
    label: "Cloud",
    description: "Cloud.",
    group: "basic",
    geometry: drawn(190, 110, cloud),
  },
  {
    id: "bang",
    label: "Bang",
    description: "Burst: something that happens.",
    group: "basic",
    geometry: drawn(150, 120, star),
  },
  {
    id: "triangle",
    label: "Triangle",
    description: "Triangle pointing up.",
    group: "basic",
    geometry: drawn(
      140,
      110,
      poly((w, h) => [
        [w / 2, 0],
        [w, h],
        [0, h],
      ]),
      { label: "bottom" },
    ),
  },
  {
    id: "triangle-down",
    label: "Triangle down",
    description: "Triangle pointing down.",
    group: "basic",
    geometry: drawn(
      140,
      110,
      poly((w, h) => [
        [0, 0],
        [w, 0],
        [w / 2, h],
      ]),
      { label: "top" },
    ),
  },
  {
    id: "hourglass",
    label: "Hourglass",
    description: "Hourglass: a collate step.",
    group: "flow",
    geometry: drawn(
      90,
      110,
      poly((w, h) => [
        [0, 0],
        [w, 0],
        [0, h],
        [w, h],
      ]),
      { label: "bottom" },
    ),
  },
  {
    id: "delay",
    label: "Delay",
    description: "Box with a round right end: a delay.",
    group: "flow",
    geometry: drawn(
      180,
      64,
      (w, h) =>
        `M0,0H${w - h / 2}A${h / 2},${h / 2} 0 0 1 ${w - h / 2},${h}H0Z`,
    ),
  },
  {
    id: "card",
    label: "Card",
    description: "Box with a cut corner: a card.",
    group: "flow",
    geometry: drawn(
      180,
      64,
      poly((w, h) => [
        [15, 0],
        [w, 0],
        [w, h],
        [0, h],
        [0, 15],
      ]),
    ),
  },
  {
    id: "text",
    label: "Text",
    description: "Text without a box.",
    group: "basic",
    geometry: { w: 160, h: 40, body: "rectangle", bodyVisible: false },
  },
  {
    id: "arrow-right",
    label: "Arrow right",
    description: "Block arrow pointing right.",
    group: "basic",
    geometry: drawn(
      180,
      70,
      poly((w, h) => [
        [0, h * 0.2],
        [w - h * 0.5, h * 0.2],
        [w - h * 0.5, 0],
        [w, h / 2],
        [w - h * 0.5, h],
        [w - h * 0.5, h * 0.8],
        [0, h * 0.8],
      ]),
    ),
  },
  {
    id: "arrow-left",
    label: "Arrow left",
    description: "Block arrow pointing left.",
    group: "basic",
    geometry: drawn(
      180,
      70,
      poly((w, h) => [
        [w, h * 0.2],
        [h * 0.5, h * 0.2],
        [h * 0.5, 0],
        [0, h / 2],
        [h * 0.5, h],
        [h * 0.5, h * 0.8],
        [w, h * 0.8],
      ]),
    ),
  },
  {
    id: "arrow-up",
    label: "Arrow up",
    description: "Block arrow pointing up.",
    group: "basic",
    geometry: drawn(
      90,
      150,
      poly((w, h) => [
        [w * 0.2, h],
        [w * 0.2, w * 0.5],
        [0, w * 0.5],
        [w / 2, 0],
        [w, w * 0.5],
        [w * 0.8, w * 0.5],
        [w * 0.8, h],
      ]),
      { label: "bottom" },
    ),
  },
  {
    id: "arrow-down",
    label: "Arrow down",
    description: "Block arrow pointing down.",
    group: "basic",
    geometry: drawn(
      90,
      150,
      poly((w, h) => [
        [w * 0.2, 0],
        [w * 0.2, h - w * 0.5],
        [0, h - w * 0.5],
        [w / 2, h],
        [w, h - w * 0.5],
        [w * 0.8, h - w * 0.5],
        [w * 0.8, 0],
      ]),
      { label: "top" },
    ),
  },
  {
    id: "note",
    label: "Note",
    description: "Sticky note with a folded corner.",
    group: "basic",
    geometry: drawn(
      180,
      80,
      poly((w, h) => [
        [0, 0],
        [w - 14, 0],
        [w, 14],
        [w, h],
        [0, h],
      ]),
      { details: (w) => `M${w - 14},0V14H${w}`, fill: "#fff8c5", label: "top" },
    ),
  },
  {
    id: "start",
    label: "Start",
    description: "Filled dot: where a flow starts.",
    group: "flow",
    geometry: figure(80, 64, { solid: (w) => E(w / 2, 14, 10) }),
  },
  {
    id: "end",
    label: "End",
    description: "Ring with a dot: where a flow ends.",
    group: "flow",
    geometry: figure(80, 64, {
      details: (w) => E(w / 2, 14, 13),
      solid: (w) => E(w / 2, 14, 8),
    }),
  },
  {
    id: "junction",
    label: "Junction",
    description: "Small dot where paths meet.",
    group: "flow",
    geometry: figure(70, 50, { solid: (w) => E(w / 2, 8, 6) }),
  },
  {
    id: "choice",
    label: "Choice",
    description: "Small diamond: a UML choice.",
    group: "uml",
    geometry: { w: 120, h: 80, body: "diamond", bodyVisible: true },
  },
  {
    id: "fork",
    label: "Fork",
    description: "Bar: a UML fork or join.",
    group: "uml",
    geometry: figure(160, 50, { solid: (w) => R(0, 4, w, 10, 2) }),
  },
  {
    id: "commit",
    label: "Commit",
    description: "Git commit.",
    group: "git",
    geometry: figure(90, 60, { details: (w) => E(w / 2, 12, 10) }),
  },
  {
    id: "commit-merge",
    label: "Merge commit",
    description: "Git merge commit.",
    group: "git",
    geometry: figure(90, 64, {
      details: (w) => E(w / 2, 14, 12),
      solid: (w) => E(w / 2, 14, 5),
    }),
  },
  {
    id: "commit-highlight",
    label: "Highlighted commit",
    description: "Git commit drawn as a square.",
    group: "git",
    geometry: figure(90, 60, { details: (w) => R(w / 2 - 10, 2, 20, 20, 0) }),
  },
  {
    id: "commit-reverse",
    label: "Reverse commit",
    description: "Git revert: a crossed commit.",
    group: "git",
    geometry: figure(90, 60, {
      details: (w) =>
        `${E(w / 2, 12, 10)}M${w / 2 - 6},6L${w / 2 + 6},18M${w / 2 + 6},6L${w / 2 - 6},18`,
    }),
  },
  {
    id: "table",
    label: "Table",
    description: "Table with a header row.",
    group: "data",
    geometry: box(200, 110, {
      label: "top",
      details: (w, h) =>
        `M0,30H${w}M0,${30 + (h - 30) / 3}H${w}M0,${30 + ((h - 30) * 2) / 3}H${w}`,
    }),
  },
  {
    id: "class",
    label: "Class",
    description: "UML class: name, attributes, methods.",
    group: "uml",
    geometry: box(200, 120, {
      label: "top",
      details: (w) => `M0,32H${w}M0,76H${w}`,
    }),
  },
  {
    id: "requirement",
    label: "Requirement",
    description: "Requirement with its text.",
    group: "uml",
    geometry: box(200, 100, { label: "top", details: (w) => `M0,36H${w}` }),
  },
  {
    id: "tile",
    label: "Tile",
    description: "Square tile.",
    group: "layout",
    geometry: box(80, 80, { rounded: true }),
  },
  {
    id: "actor",
    label: "Actor",
    description: "UML actor: a stick figure.",
    group: "uml",
    geometry: figure(90, 120, {
      details: (w) =>
        `${E(w / 2, 12, 10)}M${w / 2},22V58M${w / 2 - 20},34H${w / 2 + 20}M${w / 2},58L${w / 2 - 16},84M${w / 2},58L${w / 2 + 16},84`,
    }),
  },
  {
    id: "person",
    label: "Person",
    description: "C4 person.",
    group: "c4",
    geometry: drawn(170, 140, (w, h) => R(0, 44, w, h - 44, 24), {
      solid: (w) => E(w / 2, 22, 22),
      label: "bottom",
      fill: "#dbeafe",
    }),
  },
  {
    id: "c4",
    label: "C4 element",
    description: "C4 container or system box.",
    group: "c4",
    geometry: box(200, 90, { rounded: true, fill: "#dbeafe" }),
  },
  {
    id: "c4-db",
    label: "C4 database",
    description: "C4 database.",
    group: "c4",
    geometry: drawn(
      170,
      100,
      (w, h) =>
        `M0,8A${w / 2},8 0 0 1 ${w},8V${h - 8}A${w / 2},8 0 0 1 0,${h - 8}Z`,
      { details: (w) => `M0,8A${w / 2},8 0 0 0 ${w},8`, fill: "#dbeafe" },
    ),
  },
  {
    id: "c4-queue",
    label: "C4 queue",
    description: "C4 queue.",
    group: "c4",
    geometry: drawn(
      200,
      64,
      (w, h) =>
        `M10,0H${w - 10}A10,${h / 2} 0 0 1 ${w - 10},${h}H10A10,${h / 2} 0 0 1 10,0Z`,
      {
        details: (w, h) => `M${w - 10},0A10,${h / 2} 0 0 0 ${w - 10},${h}`,
        fill: "#dbeafe",
      },
    ),
  },
  {
    id: "component",
    label: "Component",
    description: "UML component.",
    group: "uml",
    geometry: box(200, 80, {
      details: (w) =>
        `M${w - 30},8H${w - 10}V24H${w - 30}ZM${w - 34},11H${w - 26}V14H${w - 34}ZM${w - 34},18H${w - 26}V21H${w - 34}Z`,
    }),
  },
  {
    id: "package",
    label: "Package",
    description: "UML package: a folder with a tab.",
    group: "uml",
    geometry: drawn(
      200,
      100,
      poly((w, h) => [
        [0, 0],
        [w * 0.4, 0],
        [w * 0.4, 16],
        [w, 16],
        [w, h],
        [0, h],
      ]),
      { details: (w) => `M0,16H${w * 0.4}` },
    ),
  },
  {
    id: "uml-node",
    label: "Node",
    description: "UML deployment node: a 3D box.",
    group: "uml",
    geometry: drawn(
      200,
      100,
      poly((w, h) => [
        [0, 10],
        [10, 0],
        [w, 0],
        [w, h - 10],
        [w - 10, h],
        [0, h],
      ]),
      { details: (w, h) => `M0,10H${w - 10}L${w},0M${w - 10},10V${h}` },
    ),
  },
  {
    id: "artifact",
    label: "Artifact",
    description: "UML artifact: a document icon.",
    group: "uml",
    geometry: box(200, 80, {
      details: (w) =>
        `M${w - 26},8H${w - 16}L${w - 10},14V28H${w - 26}ZM${w - 16},8V14H${w - 10}`,
    }),
  },
  {
    id: "state",
    label: "State",
    description: "UML state.",
    group: "uml",
    geometry: box(180, 70, { rounded: true }),
  },
  {
    id: "object",
    label: "Object",
    description: "UML object: name and values.",
    group: "uml",
    geometry: box(200, 100, { label: "top", details: (w) => `M0,32H${w}` }),
  },
  {
    id: "usecase",
    label: "Use case",
    description: "UML use case: an ellipse.",
    group: "uml",
    geometry: { w: 200, h: 90, body: "ellipse", bodyVisible: true },
  },
  {
    id: "collections",
    label: "Collections",
    description: "Stacked boxes: several of a thing.",
    group: "uml",
    geometry: drawn(
      190,
      76,
      poly((w, h) => [
        [0, 6],
        [6, 6],
        [6, 0],
        [w, 0],
        [w, h - 6],
        [w - 6, h - 6],
        [w - 6, h],
        [0, h],
      ]),
      { details: (w, h) => `M0,6H${w - 6}V${h}` },
    ),
  },
  {
    id: "signal-send",
    label: "Send signal",
    description: "UML send signal: a box pointing right.",
    group: "uml",
    geometry: drawn(
      190,
      64,
      poly((w, h) => [
        [0, 0],
        [w - 17, 0],
        [w, h / 2],
        [w - 17, h],
        [0, h],
      ]),
    ),
  },
  {
    id: "signal-receive",
    label: "Receive signal",
    description: "UML receive signal: a box with a notch.",
    group: "uml",
    geometry: drawn(
      190,
      64,
      poly((w, h) => [
        [0, 0],
        [w, 0],
        [w, h],
        [0, h],
        [17, h / 2],
      ]),
    ),
  },
  {
    id: "interface",
    label: "Interface",
    description: "UML interface: a lollipop.",
    group: "uml",
    geometry: figure(100, 70, {
      details: (w) => `${E(w / 2, 12, 10)}M${w / 2},22V30`,
    }),
  },
  {
    id: "boundary",
    label: "Boundary",
    description: "UML boundary (robustness diagram).",
    group: "uml",
    geometry: figure(100, 74, {
      details: (w) =>
        `${E(w / 2 + 6, 17, 13)}M${w / 2 - 20},4V30M${w / 2 - 20},17H${w / 2 - 7}`,
    }),
  },
  {
    id: "control",
    label: "Control",
    description: "UML control (robustness diagram).",
    group: "uml",
    geometry: figure(100, 74, {
      details: (w) =>
        `${E(w / 2, 17, 13)}M${w / 2 + 4},-1L${w / 2 - 3},4L${w / 2 + 4},9`,
    }),
  },
  {
    id: "entity",
    label: "Entity",
    description: "UML entity (robustness diagram).",
    group: "uml",
    geometry: figure(100, 74, {
      details: (w) => `${E(w / 2, 17, 13)}M${w / 2 - 13},33H${w / 2 + 13}`,
    }),
  },
  {
    id: "flow-final",
    label: "Flow final",
    description: "UML flow final: a crossed circle.",
    group: "uml",
    geometry: figure(90, 64, {
      details: (w) =>
        `${E(w / 2, 14, 12)}M${w / 2 - 8},6L${w / 2 + 8},22M${w / 2 + 8},6L${w / 2 - 8},22`,
    }),
  },
  {
    id: "history",
    label: "History",
    description: "UML shallow history: H in a circle.",
    group: "uml",
    geometry: figure(90, 64, {
      details: (w) =>
        `${E(w / 2, 14, 13)}M${w / 2 - 5},8V20M${w / 2 + 5},8V20M${w / 2 - 5},14H${w / 2 + 5}`,
    }),
  },
  {
    id: "history-deep",
    label: "Deep history",
    description: "UML deep history: H* in a circle.",
    group: "uml",
    geometry: figure(90, 64, {
      details: (w) =>
        `${E(w / 2, 14, 13)}M${w / 2 - 6},8V20M${w / 2 + 3},8V20M${w / 2 - 6},14H${w / 2 + 3}M${w / 2 + 6},6L${w / 2 + 10},10M${w / 2 + 10},6L${w / 2 + 6},10`,
    }),
  },
  {
    id: "bar",
    label: "Bar",
    description: "Card with a progress bar.",
    group: "data",
    geometry: box(200, 70, {
      label: "top",
      details: (w, h) => R(12, h - 20, w - 24, 8, 4),
      solid: (w, h) => R(12, h - 20, (w - 24) * 0.6, 8, 4),
    }),
  },
  {
    id: "score",
    label: "Score",
    description: "Card with a score.",
    group: "data",
    geometry: box(200, 70, { details: (w, h) => E(w - 28, h / 2, 16) }),
  },
  {
    id: "ticket",
    label: "Ticket",
    description: "Ticket with notches on both sides.",
    group: "data",
    geometry: drawn(
      190,
      70,
      (w, h) =>
        `M0,0H${w}V${h / 2 - 8}A8,8 0 0 0 ${w},${h / 2 + 8}V${h}H0V${h / 2 + 8}A8,8 0 0 0 0,${h / 2 - 8}Z`,
    ),
  },
  {
    id: "flowbar",
    label: "Flow bar",
    description: "Chevron: a step in a sequence.",
    group: "layout",
    geometry: drawn(
      190,
      60,
      poly((w, h) => [
        [0, 0],
        [w - 16, 0],
        [w, h / 2],
        [w - 16, h],
        [0, h],
        [16, h / 2],
      ]),
    ),
  },
  {
    id: "block",
    label: "Block",
    description: "Block of a block diagram.",
    group: "layout",
    geometry: box(180, 64, { fill: "#f6f8fa" }),
  },
  {
    id: "gbar",
    label: "Gantt bar",
    description: "Bar of a Gantt chart.",
    group: "layout",
    geometry: box(220, 34, { rounded: true, fill: "#ddf4ff" }),
  },
  {
    id: "sbar",
    label: "Sankey bar",
    description: "Node of a Sankey diagram.",
    group: "layout",
    geometry: figure(110, 150, { solid: (w) => R(w / 2 - 10, 0, 20, 116, 2) }),
  },
  {
    id: "file",
    label: "File",
    description: "File with a folded corner.",
    group: "data",
    geometry: drawn(
      170,
      76,
      poly((w, h) => [
        [0, 0],
        [w - 16, 0],
        [w, 16],
        [w, h],
        [0, h],
      ]),
      { details: (w) => `M${w - 16},0V16H${w}` },
    ),
  },
  {
    id: "folder",
    label: "Folder",
    description: "Closed folder.",
    group: "data",
    geometry: drawn(
      180,
      80,
      (w, h) =>
        `M0,4Q0,0 4,0H${w * 0.35}L${w * 0.42},10H${w - 4}Q${w},10 ${w},14V${h - 4}Q${w},${h} ${w - 4},${h}H4Q0,${h} 0,${h - 4}Z`,
    ),
  },
  {
    id: "folder-open",
    label: "Open folder",
    description: "Open folder.",
    group: "data",
    geometry: drawn(
      180,
      80,
      (w, h) =>
        `M0,4Q0,0 4,0H${w * 0.35}L${w * 0.42},10H${w - 4}Q${w},10 ${w},14V${h - 4}Q${w},${h} ${w - 4},${h}H4Q0,${h} 0,${h - 4}Z`,
      { details: (w, h) => `M0,${h}L${w * 0.12},22H${w}L${w - w * 0.1},${h}` },
    ),
  },
  {
    id: "chevron",
    label: "Chevron",
    description: "A step in a process.",
    group: "flow",
    geometry: drawn(180, 64, (w, h) =>
      `M0,0H${w - 16}L${w},${h / 2}L${w - 16},${h}H0L16,${h / 2}Z`),
  },
  {
    id: "envelope",
    label: "Envelope",
    description: "A message or notification.",
    group: "flow",
    geometry: box(160, 80, {
      label: "bottom",
      details: (w, h) => `M0,0L${w / 2},${h / 2}L${w},0`,
    }),
  },
  {
    id: "callout",
    label: "Callout",
    description: "An annotation with a highlighted edge.",
    group: "basic",
    geometry: box(200, 80, { solid: (_, h) => R(0, 0, 5, h, 2) }),
  },
  {
    id: "quote",
    label: "Quote",
    description: "A quotation with attribution.",
    group: "basic",
    geometry: box(200, 80, {
      rounded: true,
      details: () => "M18,10L12,18V24H18V18H12M30,10L24,18V24H30V18H24",
    }),
  },
  {
    id: "emblem",
    label: "Emblem",
    description: "An icon above a caption.",
    group: "basic",
    geometry: figure(120, 100, {
      details: (w) => E(w / 2, 36, 32),
      solid: (w) => E(w / 2, 36, 16),
    }),
  },
  {
    id: "dial",
    label: "Dial",
    description: "A reading on a circular scale.",
    group: "data",
    geometry: box(160, 120, {
      rounded: true,
      label: "top",
      details: (w, h) =>
        `M${w / 2 - 40},${h - 24}a40,40 0 1 1 80,0M${w / 2},${h - 24}l24,-24`,
    }),
  },
  {
    id: "bullet",
    label: "Bullet chart",
    description: "A measurement against a target.",
    group: "data",
    geometry: box(220, 80, {
      rounded: true,
      label: "top",
      solid: (w, h) => R(16, h - 30, w * 0.6, 12, 2),
      details: (w, h) => `M${w * 0.8},${h - 36}v24`,
    }),
  },
  {
    id: "diverging",
    label: "Diverging bars",
    description: "Positive and negative values around zero.",
    group: "data",
    geometry: box(240, 120, {
      rounded: true,
      label: "top",
      details: (w, h) => `M${w / 2},36V${h - 10}`,
      solid: (w) =>
        R(w / 2, 44, 60, 12, 2) + R(w / 2 - 40, 64, 40, 12, 2) + R(w / 2, 84, 36, 12, 2),
    }),
  },
  {
    id: "kpi",
    label: "KPI",
    description: "Key figure card: value, change and trend.",
    group: "data",
    geometry: box(200, 90, {
      rounded: true,
      label: "top",
      details: (w, h) =>
        `M${w - 74},${h - 14}L${w - 60},${h - 26}L${w - 48},${h - 20}L${w - 32},${h - 36}L${w - 18},${h - 42}`,
    }),
  },
  {
    id: "gauge",
    label: "Gauge",
    description: "Gauge card: a value against thresholds.",
    group: "data",
    geometry: box(200, 110, {
      rounded: true,
      label: "bottom",
      details: (w) => `M${w / 2 - 34},56A34,34 0 0 1 ${w / 2 + 34},56`,
      solid: (w) => `M${w / 2},56L${w / 2 + 20},34L${w / 2 + 3},58Z`,
    }),
  },
  {
    id: "donut",
    label: "Donut",
    description: "Donut chart card.",
    group: "data",
    geometry: box(200, 120, {
      rounded: true,
      label: "bottom",
      details: (w) => `${E(w / 2, 44, 30)}${E(w / 2, 44, 16)}`,
      solid: (w) =>
        `M${w / 2},14A30,30 0 0 1 ${w / 2 + 30},44H${w / 2 + 16}A16,16 0 0 0 ${w / 2},28Z`,
    }),
  },
];

export type EdgeLine = "solid" | "dashed" | "dotted";

export type GraphxEdgeStyle = {
  id: string;
  label: string;
  description: string;
  /** GraphX edge `kind`, or emphasis for hero and muted. */
  kind?: string;
  emphasis?: "hero" | "muted";
  line: EdgeLine;
  width: number;
  color?: string;
  opacity?: number;
};

/** GraphX edge kinds and emphases, as the Excalidraw arrows that stand for them. */
export const GRAPHX_EDGE_STYLES: readonly GraphxEdgeStyle[] = [
  {
    id: "call",
    kind: "call",
    label: "Call",
    description: "A synchronous call: solid arrow.",
    line: "solid",
    width: 2,
  },
  {
    id: "http",
    kind: "http",
    label: "HTTP",
    description: "An HTTP request: solid arrow.",
    line: "solid",
    width: 2,
  },
  {
    id: "rpc",
    kind: "rpc",
    label: "RPC",
    description: "A remote procedure call: solid arrow.",
    line: "solid",
    width: 2,
  },
  {
    id: "event",
    kind: "event",
    label: "Event",
    description: "An event: dashed arrow.",
    line: "dashed",
    width: 2,
  },
  {
    id: "queue",
    kind: "queue",
    label: "Queue",
    description: "A message through a queue: dashed arrow.",
    line: "dashed",
    width: 2,
  },
  {
    id: "async",
    kind: "async",
    label: "Async",
    description: "Asynchronous: dashed arrow.",
    line: "dashed",
    width: 2,
  },
  {
    id: "data",
    kind: "data",
    label: "Data",
    description: "Data flow: dotted arrow.",
    line: "dotted",
    width: 2,
  },
  {
    id: "dependency",
    kind: "dependency",
    label: "Dependency",
    description: "Depends on: thin dashed arrow.",
    line: "dashed",
    width: 1,
  },
  {
    id: "render",
    kind: "render",
    label: "Render",
    description: "Renders: thin solid arrow.",
    line: "solid",
    width: 1,
  },
  {
    id: "other",
    kind: "other",
    label: "Other",
    description: "Any other link: solid arrow.",
    line: "solid",
    width: 2,
  },
  {
    id: "hero",
    emphasis: "hero",
    label: "Hero",
    description: "The main path: thick blue arrow. One or two per diagram.",
    line: "solid",
    width: 4,
    color: "#1971c2",
  },
  {
    id: "muted",
    emphasis: "muted",
    label: "Muted",
    description: "A secondary link: thin faded arrow.",
    line: "solid",
    width: 1,
    color: "#868e96",
    opacity: 60,
  },
];

export const GRAPHX_ICONS: Readonly<Record<string, string>> = icons;

/** Card look, close to GraphX's light theme. */
export const CARD_STYLE = {
  stroke: "#57606a",
  fill: "#ffffff",
  glyphFill: "#f6f8fa",
  glyph: "#1971c2",
  ink: "#1f2328",
} as const;

/** Size of a kind card. */
export const KIND_CARD = { w: 220, h: 64 } as const;

const KIND_BY_ID = new Map(GRAPHX_KINDS.map((kind) => [kind.id, kind]));
const SHAPE_BY_ID = new Map(GRAPHX_SHAPES.map((shape) => [shape.id, shape]));
const EDGE_BY_ID = new Map(
  GRAPHX_EDGE_STYLES.map((style) => [style.id, style]),
);

export function graphxKind(id: string | undefined): GraphxKind | undefined {
  return id ? KIND_BY_ID.get(id) : undefined;
}

export function graphxShape(id: string | undefined): GraphxShape | undefined {
  return id ? SHAPE_BY_ID.get(id) : undefined;
}

export function graphxEdgeStyle(
  id: string | undefined,
): GraphxEdgeStyle | undefined {
  return id ? EDGE_BY_ID.get(id) : undefined;
}

/** The arrow style for an edge's kind and emphasis: emphasis wins, then kind. */
export function edgeStyleFor(
  kind?: string,
  emphasis?: string,
): GraphxEdgeStyle {
  if (emphasis === "hero" || emphasis === "muted")
    return EDGE_BY_ID.get(emphasis) as GraphxEdgeStyle;
  return (
    EDGE_BY_ID.get(kind ?? "") ?? (EDGE_BY_ID.get("call") as GraphxEdgeStyle)
  );
}

/** Library item names: `kind:<id>`, `shape:<id>` or `edge:<id>`. */
export type LibraryItemRef =
  | { category: "kind"; id: string; kind: GraphxKind }
  | { category: "shape"; id: string; shape: GraphxShape }
  | { category: "edge"; id: string; edge: GraphxEdgeStyle };

/**
 * Resolves a library item by its full name (`kind:service`) or, when it is
 * not ambiguous, by the bare id (`kpi`). Kinds win a bare id they share with
 * a shape, since that is what a node's `kind` names.
 */
export function resolveLibraryItem(name: string): LibraryItemRef | undefined {
  const [prefix, rest] = name.includes(":") ? name.split(":", 2) : ["", name];
  const id = rest.trim();
  if (prefix === "kind" || !prefix) {
    const kind = KIND_BY_ID.get(id);
    if (kind) return { category: "kind", id, kind };
  }
  if (prefix === "shape" || !prefix) {
    const shape = SHAPE_BY_ID.get(id);
    if (shape) return { category: "shape", id, shape };
  }
  if (prefix === "edge") {
    const edge = EDGE_BY_ID.get(id);
    if (edge) return { category: "edge", id, edge };
  }
  return undefined;
}

export type LibraryEntry = {
  name: string;
  category: "kind" | "shape" | "edge";
  label: string;
  description: string;
  group?: string;
};

/** Every library item, in the order the library panel shows them. */
export function libraryEntries(): LibraryEntry[] {
  return [
    ...GRAPHX_KINDS.map((kind) => ({
      name: `kind:${kind.id}`,
      category: "kind" as const,
      label: kind.label,
      description: kind.description,
    })),
    ...GRAPHX_SHAPES.map((shape) => ({
      name: `shape:${shape.id}`,
      category: "shape" as const,
      label: shape.label,
      description: shape.description,
      group: shape.group,
    })),
    ...GRAPHX_EDGE_STYLES.map((edge) => ({
      name: `edge:${edge.id}`,
      category: "edge" as const,
      label: edge.label,
      description: edge.description,
    })),
  ];
}
