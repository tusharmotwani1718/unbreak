/**
 * Exponentially weighted moving average:
 *   smoothed = α × reading + (1 − α) × previous smoothed
 * High α follows the latest readings; low α describes the long-term normal.
 */
export class Ewma {
  private current: number | null = null;
  constructor(private readonly alpha: number) {}

  add(reading: number) {
    this.current = this.current === null ? reading : this.alpha * reading + (1 - this.alpha) * this.current;
  }

  get value(): number | null {
    return this.current;
  }

  reset() {
    this.current = null;
  }
}

export type Trend = {
  /** Change per unit of x (here: ms of RTT per second). */
  slope: number;
  /**
   * How well a straight line explains the points, 0..1 (R²). A clear upward
   * line is near 1; scattered noise is near 0.
   */
  r2: number;
};

/** Least-squares line through the points. Null for fewer than 2 points or no spread in x. */
export function fitLine(points: { x: number; y: number }[]): Trend | null {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0, sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  const mx = sx / n, my = sy / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of points) {
    const dx = p.x - mx, dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  // All y equal: a perfectly flat line explains everything.
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
  return { slope, r2 };
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
