// The folded ring's geometry, ported from docs/design-system/qedi-playful.html: a pleated paper ring in three
// colours, tilted towards the viewer and lit from the upper left. The sign-in and rules heroes draw it whole;
// quieter places draw pieces cut from it (a long arc, a short ribbon), so every shape in the product shares the
// same folds, curve and light. Pure geometry here; the canvases live in components/FoldedRing.tsx.

export type RGB = readonly [number, number, number];

/** The ring's three papers. */
export const PAPERS = {
  peach: [255, 154, 112],
  lime: [203, 250, 77],
  lilac: [177, 157, 255],
} as const satisfies Record<string, RGB>;

/** The ring is 152 folds round; a piece is a run of them. */
export const FOLDS = 152;

export interface RingLook {
  /** The run of folds to draw, `from` up to `to` (default: the whole ring). */
  from?: number;
  to?: number;
  /** One paper for the whole piece; by default each fold takes the paper of its place on the ring. */
  color?: RGB;
  /** Light on each fold: ambient + diffuse × how squarely it faces the light. Default: the hero's light. */
  ambient?: number;
  diffuse?: number;
  /** The ring's centre, as fractions of the canvas. */
  cx?: number;
  cy?: number;
  /** The ring's size as a fraction of the canvas's shorter side (outer radius ≈ 1.1 × size). Default: fits the hero. */
  size?: number;
  /** Turns the whole drawing in the screen plane (radians); the light stays where it is. */
  spin?: number;
  /** Fits the piece's own outline to the canvas instead (cx, cy and size are ignored), so CSS places the shape. */
  fit?: boolean;
}

type Point = [x: number, y: number, depth: number];
export interface Face {
  p: Point[];
  z: number;
  rgb: [number, number, number];
}

/** The paper of fold `i`: peach, then lime, then lilac round the ring. */
export function paperAt(i: number): RGB {
  const a = ((((i * Math.PI) / 76) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return a < 2.1 ? PAPERS.peach : a < 4.7 ? PAPERS.lime : PAPERS.lilac;
}

/** The faces that face the viewer, back to front, in ring units. `phase` turns the ring along itself. */
export function ringFaces(look: RingLook = {}, phase = 0): Face[] {
  const { from = 0, to = FOLDS, ambient = 0.69, diffuse = 0.32, spin = 0 } = look;
  const cos = Math.cos(spin);
  const sin = Math.sin(spin);
  const point = (i: number, j: number): Point => {
    const a = (i * Math.PI) / 76 + phase;
    const b = (j * Math.PI) / 9;
    const fold = ((i % 2) + 2) % 2 === 0 ? 0.36 : 0.253;
    const radius = 0.73 + fold * Math.cos(b);
    const x = radius * Math.cos(a);
    const y = radius * Math.sin(a);
    const z = fold * Math.sin(b);
    const ry = y * 0.59 - z * 0.808;
    const depth = y * 0.808 + z * 0.59;
    const sx = x * 0.91 - ry * 0.415;
    const sy = x * 0.415 + ry * 0.91;
    return [sx * cos - sy * sin, sx * sin + sy * cos, depth];
  };

  const faces: Face[] = [];
  for (let i = from; i < to; i++) {
    const paper = look.color ?? paperAt(i);
    for (let j = 0; j < 18; j++) {
      const p: Point[] = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)];
      const [ax, ay, az] = p[1]!.map((v, k) => v - p[0]![k]!) as Point;
      const [bx, by, bz] = p[3]!.map((v, k) => v - p[0]![k]!) as Point;
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      if (nz <= 0) continue;
      const light = ambient + diffuse * Math.max(0, (-nx * 0.32 + ny * 0.64 + nz * 0.69) / Math.hypot(nx, ny, nz));
      faces.push({
        p,
        z: p.reduce((sum, v) => sum + v[2], 0),
        rgb: [0, 1, 2].map((k) => Math.min(255, Math.round(paper[k]! * light))) as Face["rgb"],
      });
    }
  }
  return faces.sort((a, b) => a.z - b.z);
}

/** Draws the ring (or a piece of it) to fill the canvas's current size, sharp on high-density screens. */
export function drawRing(canvas: HTMLCanvasElement, look: RingLook = {}, phase = 0) {
  const ctx = canvas.getContext("2d");
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!ctx || !width || !height) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const faces = ringFaces(look, phase);
  let scale = look.size ? look.size * Math.min(width, height) : Math.min(width * 0.385, height * 0.97);
  let cx = width * (look.cx ?? 0.54);
  let cy = height * (look.cy ?? 0.52);
  if (look.fit && faces.length) {
    const xs = faces.flatMap((f) => f.p.map((v) => v[0]));
    const ys = faces.flatMap((f) => f.p.map((v) => v[1]));
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    scale = Math.min((width - 2) / (x1 - x0), (height - 2) / (y1 - y0));
    cx = width / 2 - ((x0 + x1) / 2) * scale;
    cy = height / 2 + ((y0 + y1) / 2) * scale;
  }
  ctx.lineWidth = 0.65;
  ctx.lineJoin = "round";
  for (const face of faces) {
    ctx.beginPath();
    face.p.forEach(([x, y], i) => (i ? ctx.lineTo(cx + x * scale, cy - y * scale) : ctx.moveTo(cx + x * scale, cy - y * scale)));
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle = `rgb(${face.rgb.join(",")})`;
    ctx.fill();
    ctx.stroke();
  }
}
