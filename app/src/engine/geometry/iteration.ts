/**
 * Robust 1-D root finders used by depth-from-area inversion in non-trivial
 * channel geometries (partially-full pipes, irregular sections).
 *
 * Bisection is preferred over Newton for two reasons specific to WSPG:
 *  1. It cannot diverge near edges of validity (e.g. a pipe near soffit
 *     where dA/dD → 0 makes Newton blow up).
 *  2. Channel-geometry derivatives (top width) sometimes have discontinuities
 *     at irregular-section vertices.
 *
 * Convergence tolerance is in ABSOLUTE units of the independent variable
 * (depth in ft / m). A typical channel depth of 1–20 ft means 1e-6 is plenty.
 */

export interface BisectionOptions {
  /** Absolute tolerance on the independent variable (e.g. depth). */
  tol?: number;
  /** Maximum iterations before giving up. */
  maxIter?: number;
}

export class IterationFailure extends Error {
  readonly lo: number;
  readonly hi: number;
  readonly fLo: number;
  readonly fHi: number;
  readonly iter: number;

  constructor(message: string, lo: number, hi: number, fLo: number, fHi: number, iter: number) {
    super(message);
    this.name = 'IterationFailure';
    this.lo = lo;
    this.hi = hi;
    this.fLo = fLo;
    this.fHi = fHi;
    this.iter = iter;
  }
}

/**
 * Find x in [lo, hi] such that f(x) = 0 by bisection. f(lo) and f(hi) must
 * straddle zero. Returns the midpoint of the final bracketing interval.
 */
export function bisect(
  f: (x: number) => number,
  lo: number,
  hi: number,
  opts: BisectionOptions = {},
): number {
  const tol = opts.tol ?? 1e-6;
  const maxIter = opts.maxIter ?? 80;

  let fLo = f(lo);
  let fHi = f(hi);
  if (Math.abs(fLo) < tol) return lo;
  if (Math.abs(fHi) < tol) return hi;
  if (fLo * fHi > 0) {
    throw new IterationFailure(
      `bisect: f(lo) and f(hi) have same sign (no bracketed root). ` +
        `f(${lo})=${fLo}, f(${hi})=${fHi}`,
      lo,
      hi,
      fLo,
      fHi,
      0,
    );
  }

  for (let i = 0; i < maxIter; i++) {
    const mid = 0.5 * (lo + hi);
    const fMid = f(mid);
    if (Math.abs(fMid) < tol || hi - lo < tol) return mid;
    if (fLo * fMid < 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }

  // We exhausted iterations but still bracketed — return midpoint as best guess.
  return 0.5 * (lo + hi);
}
