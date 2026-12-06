// The folded ring, the product's one graphic motif (geometry in ../ring.ts). The whole ring is the focal point
// of the sign-in and rules heroes: it turns once with a damped spring when it appears and when the balance
// changes, then rests. Pieces cut from it (a long arc, a short ribbon) are quiet background shapes elsewhere.
// Decoration never loops, never takes a pointer, is hidden from assistive tech, and with reduced motion stays still.

import { useEffect, useRef } from "react";
import { drawRing, PAPERS, type RingLook } from "../ring";
import { useTheme, type Theme } from "../theme";

/** Light per theme. On the dark page the cobalt sits deeper, so the folds get less fill light and a stronger key. */
export const RING_LIGHT: Record<Theme, Pick<RingLook, "ambient" | "diffuse">> = {
  light: { ambient: 0.69, diffuse: 0.32 },
  dark: { ambient: 0.58, diffuse: 0.46 },
};

/** The pieces cut from the ring, by place. Each is a run of folds, lit for the theme it sits in. */
export const PIECES = {
  /** Sign-in, behind the cobalt block: a long arc, larger and softer than the ring, the farthest layer. */
  signinArc: (theme: Theme): RingLook =>
    theme === "dark"
      ? { from: 4, to: 70, color: [74, 80, 200], ambient: 0.46, diffuse: 0.42, spin: 0.35, fit: true }
      : { from: 4, to: 70, color: PAPERS.lilac, ambient: 0.84, diffuse: 0.2, spin: 0.35, fit: true },
  /** Sign-in, crossing the block's top edge: a short pleated ribbon of lime, the nearest layer. */
  signinRibbon: (theme: Theme): RingLook => ({ from: 10, to: 40, color: PAPERS.lime, ...RING_LIGHT[theme], spin: 0.15, fit: true }),
  /** Above the offers, in the active limit's free corner: a long arc in the band's own colour (blended). */
  offersArc: (): RingLook => ({ from: 4, to: 70, color: [150, 150, 190], ambient: 0.5, diffuse: 0.5, spin: 2.6, fit: true }),
  /** The receipt banner: a long thin arc pressed into the paper (multiplied over the state's colour). */
  bannerArc: (): RingLook => ({ from: 0, to: 76, color: [236, 236, 242], ambient: 0.64, diffuse: 0.36, spin: 2.3, fit: true }),
  /** The profile's foot, beside sign-out: a small ribbon where lime turns to peach. */
  profileRibbon: (theme: Theme): RingLook => ({ from: 30, to: 62, ...RING_LIGHT[theme], spin: -0.6, fit: true }),
} satisfies Record<string, (theme: Theme) => RingLook>;

/** Redraws on resize and when the look changes (a new theme), keeping whatever turn the ring is at. */
function useRingCanvas(look: RingLook, phase: { current: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const lookRef = useRef(look);
  lookRef.current = look;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => drawRing(canvas, lookRef.current, phase.current));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [phase]);
  const key = JSON.stringify(look);
  useEffect(() => {
    if (ref.current) drawRing(ref.current, lookRef.current, phase.current);
  }, [key, phase]);
  return ref;
}

/** The whole ring. `turn` changes when the balance changes; each change gives it one damped turn. `still` never turns it. */
export function FoldedRing({ turn, still }: { turn: unknown; still?: boolean }) {
  const theme = useTheme();
  const phase = useRef(0);
  const first = useRef(true);
  const look = RING_LIGHT[theme];
  const ref = useRingCanvas(look, phase);
  const lookRef = useRef(look);
  lookRef.current = look;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const from = first.current ? -1.1 : -0.8;
    first.current = false;
    if (still || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      phase.current = 0;
      drawRing(canvas, lookRef.current, 0);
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
      drawRing(canvas, lookRef.current, phase.current);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [turn]);

  return <canvas ref={ref} aria-hidden="true" />;
}

const REST = { current: 0 };

/** A still piece of the ring for a background layer. CSS places and sizes it (pointer-events: none). */
export function RingPiece({ piece, className }: { piece: keyof typeof PIECES; className: string }) {
  const theme = useTheme();
  const ref = useRingCanvas(PIECES[piece](theme), REST);
  return <canvas ref={ref} className={`ring-piece ${className}`} aria-hidden="true" />;
}
