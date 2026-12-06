// The folded ring: the design system's overview-hero illustration, ported from
// docs/design-system/qedi-playful.html. A pleated ring in three sections of coloured paper,
// drawn on a canvas. It turns once with a damped spring when it appears and when the balance
// changes, then rests. Decoration never loops, and with reduced motion it stays still.

import { useEffect, useRef } from "react";

type Point = [x: number, y: number, depth: number];

const PEACH = [255, 154, 112];
const LIME = [203, 250, 77];
const LILAC = [177, 157, 255];

function draw(canvas: HTMLCanvasElement, phase: number) {
  const ctx = canvas.getContext("2d");
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!ctx || !width || !height) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const scale = Math.min(width * 0.385, height * 0.97);

  const point = (i: number, j: number): Point => {
    const a = (i * Math.PI) / 76 + phase;
    const b = (j * Math.PI) / 9;
    const fold = i % 2 === 0 ? 0.36 : 0.253;
    const radius = 0.73 + fold * Math.cos(b);
    const x = radius * Math.cos(a);
    const y = radius * Math.sin(a);
    const z = fold * Math.sin(b);
    const ry = y * 0.59 - z * 0.808;
    const depth = y * 0.808 + z * 0.59;
    return [x * 0.91 - ry * 0.415, x * 0.415 + ry * 0.91, depth];
  };

  const faces: { p: Point[]; z: number; fill: string }[] = [];
  for (let i = 0; i < 152; i++) {
    const a = (i * Math.PI) / 76;
    const color = a < 2.1 ? PEACH : a < 4.7 ? LIME : LILAC;
    for (let j = 0; j < 18; j++) {
      const p = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)] as const;
      const [ax, ay, az] = p[1].map((v, k) => v - p[0][k]!) as Point;
      const [bx, by, bz] = p[3].map((v, k) => v - p[0][k]!) as Point;
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      if (nz <= 0) continue;
      const lighting = 0.69 + 0.32 * Math.max(0, (-nx * 0.32 + ny * 0.64 + nz * 0.69) / Math.hypot(nx, ny, nz));
      faces.push({
        p: [...p],
        z: p.reduce((sum, v) => sum + v[2], 0),
        fill: `rgb(${color.map((c) => Math.round(c * lighting)).join(",")})`,
      });
    }
  }

  faces.sort((a, b) => a.z - b.z);
  ctx.lineWidth = 0.65;
  ctx.lineJoin = "round";
  for (const face of faces) {
    ctx.beginPath();
    face.p.forEach(([x, y], i) => {
      const px = width * 0.54 + x * scale;
      const py = height * 0.52 - y * scale;
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle = face.fill;
    ctx.fill();
    ctx.stroke();
  }
}

/** `turn` changes when the balance changes; each change gives the ring one damped turn. `still` never turns it. */
export function FoldedRing({ turn, still }: { turn: unknown; still?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const phase = useRef(0);
  const first = useRef(true);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => draw(canvas, phase.current));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const from = first.current ? -1.1 : -0.8;
    first.current = false;
    if (still || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      draw(canvas, 0);
      return;
    }
    // Damped spring (damping 0.5) over 1.1 s, as in the design kit.
    const z = 0.5;
    const w = Math.sqrt(1 - z * z);
    const end = Math.log(1 / (0.004 * w)) / z;
    const t0 = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, (now - t0) / 1100));
      const x = t * end;
      phase.current = t < 1 ? from * Math.exp(-z * x) * (Math.cos(w * x) + (z / w) * Math.sin(w * x)) : 0;
      draw(canvas, phase.current);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [turn]);

  return <canvas ref={ref} aria-hidden="true" />;
}
