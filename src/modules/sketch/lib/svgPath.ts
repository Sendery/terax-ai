/**
 * SVG path data as polylines, so GraphX's icons and shape outlines can be
 * drawn with Excalidraw lines. Curves and arcs are sampled; the result is in
 * the path's own coordinates.
 */

export type Point = readonly [number, number];
export type Polyline = { points: Point[]; closed: boolean };

const TOKEN = /[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
const CURVE_STEPS = 8;
const MAX_POINTS = 4000;

/** Arc flags may be written without separators ("011"), so they are read digit by digit. */
function tokenize(d: string): string[] {
  const out: string[] = [];
  for (const raw of d.match(TOKEN) ?? []) out.push(raw);
  return out;
}

function arcPoints(
  from: Point,
  rxIn: number,
  ryIn: number,
  rotation: number,
  large: boolean,
  sweep: boolean,
  to: Point,
): Point[] {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [to];
  const phi = (rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const factor =
    (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / (den || 1)));
  const cx1 = (factor * rx * y1) / ry;
  const cy1 = (-factor * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (from[0] + to[0]) / 2;
  const cy = sin * cx1 + cos * cy1 + (from[1] + to[1]) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const start = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angle(
    (x1 - cx1) / rx,
    (y1 - cy1) / ry,
    (-x1 - cx1) / rx,
    (-y1 - cy1) / ry,
  );
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const steps = Math.max(4, Math.ceil((Math.abs(delta) / Math.PI) * 12));
  const points: Point[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = start + (delta * i) / steps;
    const x = rx * Math.cos(t);
    const y = ry * Math.sin(t);
    points.push([cos * x - sin * y + cx, sin * x + cos * y + cy]);
  }
  points[points.length - 1] = to;
  return points;
}

function cubic(p0: Point, p1: Point, p2: Point, p3: Point): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= CURVE_STEPS; i++) {
    const t = i / CURVE_STEPS;
    const u = 1 - t;
    out.push([
      u * u * u * p0[0] +
        3 * u * u * t * p1[0] +
        3 * u * t * t * p2[0] +
        t * t * t * p3[0],
      u * u * u * p0[1] +
        3 * u * u * t * p1[1] +
        3 * u * t * t * p2[1] +
        t * t * t * p3[1],
    ]);
  }
  return out;
}

function quadratic(p0: Point, p1: Point, p2: Point): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= CURVE_STEPS; i++) {
    const t = i / CURVE_STEPS;
    const u = 1 - t;
    out.push([
      u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
      u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    ]);
  }
  return out;
}

/**
 * Every subpath of `d` as a polyline. Unknown or malformed input ends the
 * parse early rather than throwing: what was read so far is returned.
 */
export function pathToPolylines(d: string): Polyline[] {
  const tokens = tokenize(d);
  const lines: Polyline[] = [];
  let current: Polyline | null = null;
  let pos: Point = [0, 0];
  let start: Point = [0, 0];
  let lastControl: Point | null = null;
  let lastCommand = "";
  let i = 0;
  let total = 0;

  const isCommand = (token: string | undefined) =>
    token !== undefined && /^[A-Za-z]$/.test(token);
  const num = (): number | null => {
    const token = tokens[i];
    if (token === undefined || isCommand(token)) return null;
    i++;
    const value = Number(token);
    return Number.isFinite(value) ? value : null;
  };
  /** An arc flag: "0", "1", or the first digit of a packed run like "011". */
  const flag = (): boolean | null => {
    const token = tokens[i];
    if (token === undefined || isCommand(token)) return null;
    if (token === "0" || token === "1") {
      i++;
      return token === "1";
    }
    if (/^[01]/.test(token)) {
      tokens[i] = token.slice(1);
      return token[0] === "1";
    }
    return null;
  };
  const push = (point: Point) => {
    if (!current) {
      current = { points: [pos], closed: false };
      lines.push(current);
    }
    current.points.push(point);
    total++;
    pos = point;
  };

  while (i < tokens.length && total < MAX_POINTS) {
    let command = tokens[i];
    if (isCommand(command)) i++;
    else if (lastCommand && lastCommand.toUpperCase() !== "Z")
      command =
        lastCommand.toUpperCase() === "M"
          ? lastCommand === "M"
            ? "L"
            : "l"
          : lastCommand;
    else break;
    const relative = command === command.toLowerCase();
    const base: Point = relative ? pos : [0, 0];
    switch (command.toUpperCase()) {
      case "M": {
        const x = num();
        const y = num();
        if (x === null || y === null) return lines;
        pos = [base[0] + x, base[1] + y];
        start = pos;
        current = { points: [pos], closed: false };
        lines.push(current);
        lastControl = null;
        break;
      }
      case "L": {
        const x = num();
        const y = num();
        if (x === null || y === null) return lines;
        push([base[0] + x, base[1] + y]);
        lastControl = null;
        break;
      }
      case "H": {
        const x = num();
        if (x === null) return lines;
        push([relative ? pos[0] + x : x, pos[1]]);
        lastControl = null;
        break;
      }
      case "V": {
        const y = num();
        if (y === null) return lines;
        push([pos[0], relative ? pos[1] + y : y]);
        lastControl = null;
        break;
      }
      case "C": {
        const v = [num(), num(), num(), num(), num(), num()];
        if (v.some((n) => n === null)) return lines;
        const [x1, y1, x2, y2, x, y] = v as number[];
        const c1: Point = [base[0] + x1, base[1] + y1];
        const c2: Point = [base[0] + x2, base[1] + y2];
        const end: Point = [base[0] + x, base[1] + y];
        for (const p of cubic(pos, c1, c2, end)) push(p);
        lastControl = c2;
        break;
      }
      case "S": {
        const v = [num(), num(), num(), num()];
        if (v.some((n) => n === null)) return lines;
        const [x2, y2, x, y] = v as number[];
        const c1: Point =
          lastControl && /[CcSs]/.test(lastCommand)
            ? [2 * pos[0] - lastControl[0], 2 * pos[1] - lastControl[1]]
            : pos;
        const c2: Point = [base[0] + x2, base[1] + y2];
        const end: Point = [base[0] + x, base[1] + y];
        for (const p of cubic(pos, c1, c2, end)) push(p);
        lastControl = c2;
        break;
      }
      case "Q": {
        const v = [num(), num(), num(), num()];
        if (v.some((n) => n === null)) return lines;
        const [x1, y1, x, y] = v as number[];
        const c: Point = [base[0] + x1, base[1] + y1];
        const end: Point = [base[0] + x, base[1] + y];
        for (const p of quadratic(pos, c, end)) push(p);
        lastControl = c;
        break;
      }
      case "T": {
        const x = num();
        const y = num();
        if (x === null || y === null) return lines;
        const c: Point =
          lastControl && /[QqTt]/.test(lastCommand)
            ? [2 * pos[0] - lastControl[0], 2 * pos[1] - lastControl[1]]
            : pos;
        const end: Point = [base[0] + x, base[1] + y];
        for (const p of quadratic(pos, c, end)) push(p);
        lastControl = c;
        break;
      }
      case "A": {
        const rx = num();
        const ry = num();
        const rotation = num();
        const large = flag();
        const sweep = flag();
        const x = num();
        const y = num();
        if (
          rx === null ||
          ry === null ||
          rotation === null ||
          large === null ||
          sweep === null ||
          x === null ||
          y === null
        )
          return lines;
        const end: Point = [base[0] + x, base[1] + y];
        for (const p of arcPoints(pos, rx, ry, rotation, large, sweep, end))
          push(p);
        lastControl = null;
        break;
      }
      case "Z": {
        if (current) {
          const line: Polyline = current;
          const first = line.points[0];
          const last = line.points[line.points.length - 1];
          if (first[0] !== last[0] || first[1] !== last[1])
            line.points.push(first);
          line.closed = true;
        }
        pos = start;
        current = null;
        lastControl = null;
        break;
      }
      default:
        return lines;
    }
    lastCommand = command;
  }
  return lines.filter((line) => line.points.length > 1 || line.closed);
}

/** A full ellipse as path data, the way GraphX writes circles. */
export function ellipsePath(
  cx: number,
  cy: number,
  rx: number,
  ry = rx,
): string {
  return `M${cx - rx},${cy}A${rx},${ry} 0 1 0 ${cx + rx},${cy}A${rx},${ry} 0 1 0 ${cx - rx},${cy}Z`;
}

/** A polygon as closed path data. */
export function polygonPath(points: readonly Point[]): string {
  return `${points.map((p, index) => `${index ? "L" : "M"}${p[0]},${p[1]}`).join("")}Z`;
}

/** A rectangle with rounded corners as path data. */
export function roundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): string {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  if (k === 0)
    return polygonPath([
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ]);
  return `M${x + k},${y}H${x + w - k}A${k},${k} 0 0 1 ${x + w},${y + k}V${y + h - k}A${k},${k} 0 0 1 ${x + w - k},${y + h}H${x + k}A${k},${k} 0 0 1 ${x},${y + h - k}V${y + k}A${k},${k} 0 0 1 ${x + k},${y}Z`;
}
