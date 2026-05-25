/**
 * Momentum / specific-force primitives (the LA County WSPG manual momentum theory).
 *
 *   F(D) = Q² / (g · A(D)) + P(D)
 *
 * Where P(D) is the hydrostatic pressure-area integral (first moment of the
 * wetted area about the water surface) — exposed as
 * `ChannelGeometry.hydrostaticPressure`. The momentum function is conserved
 * across hydraulic jumps and across confluence junctions; it's also the basis
 * for sequent-depth analysis (the conjugate depth that pairs with a given
 * depth via F(D1) = F(D2)).
 *
 *   F minimum occurs at critical depth (same as specific energy minimum) — a
 *   useful sanity check.
 *
 * Units: F has dimensions of length³ (volume). Compatible across English and
 * SI as long as A and P are in canonical units and g is the matching gravity.
 */

import type { ChannelGeometry } from '../geometry/types';
import type { UnitSystem } from '@/domain/units';
import { GRAVITY } from '@/domain/units';
import { bisect } from '../geometry/iteration';

/** Specific force (a.k.a. momentum function) at depth D. */
export function specificForce(
  geom: ChannelGeometry,
  D: number,
  Q: number,
  system: UnitSystem,
): number {
  const g = GRAVITY[system];
  const A = geom.area(D);
  const P = geom.hydrostaticPressure(D);
  if (A <= 0) return Number.POSITIVE_INFINITY;
  return (Q * Q) / (g * A) + P;
}

/**
 * Sequent (conjugate) depth across a hydraulic jump. Given upstream depth D1
 * (subcritical or supercritical), find the depth D2 on the other side of
 * the jump that satisfies F(D2) = F(D1).
 *
 * Uses bisection between the geometry's depth bounds. For closed sections
 * the search is bounded by maxDepth; for open sections we bracket by
 * walking outward until a sign change is found.
 */
export function sequentDepth(
  geom: ChannelGeometry,
  D1: number,
  Q: number,
  system: UnitSystem,
): number {
  const F1 = specificForce(geom, D1, Q, system);
  const f = (D: number): number => specificForce(geom, D, Q, system) - F1;

  // Search the OPPOSITE side of critical from D1. F(D) is convex with one
  // minimum (at critical depth), so the conjugate sits on the other branch.
  // f(D1) = 0 by construction, so we step OFF D1 by a small epsilon to find
  // the sign on each branch, then bracket outward to find the conjugate.
  const dMax = isFinite(geom.maxDepth()) ? geom.maxDepth() : 1000 * D1 + 100;
  const eps = Math.max(D1 * 1e-3, 1e-6);
  const tries = 80;

  // F(D) is convex with one minimum at critical depth Dc. Two depths share
  // any given F value: one supercritical (D < Dc), one subcritical (D > Dc).
  // To find the conjugate of D1, identify which branch D1 sits on, then
  // bracket past the minimum into the OPPOSITE branch.
  //
  //  - fPlus < 0 → F(D1+eps) < F(D1): D1 is on the SUPERcritical branch
  //    (low D, F decreasing toward critical). Conjugate is ABOVE Dc, so we
  //    walk hi up from D1+eps until f(hi) > 0.
  //  - fMinus < 0 → F(D1-eps) < F(D1): D1 is on the SUBcritical branch
  //    (high D, F decreasing toward critical from above). Conjugate is BELOW
  //    Dc, so we walk lo down from D1-eps until f(lo) > 0.
  //  - Both ≥ 0: D1 sits at (or numerically very near) the F minimum, i.e.
  //    critical depth itself — its own conjugate.
  const fPlus = f(D1 + eps);
  const fMinus = D1 > eps ? f(D1 - eps) : Number.POSITIVE_INFINITY;

  if (fPlus < 0) {
    // Supercritical D1 — conjugate is above critical.
    const lo = D1 + eps;
    let hi = Math.min(dMax * 0.999999, D1 * 4 + 1);
    let fHi = f(hi);
    for (let i = 0; i < tries && fHi < 0; i++) {
      hi = Math.min(dMax * 0.999999, hi * 1.5 + 1);
      fHi = f(hi);
      if (hi >= dMax * 0.999999) break;
    }
    if (f(lo) * fHi < 0) return bisect(f, lo, hi, { tol: 1e-8 });
  } else if (fMinus < 0) {
    // Subcritical D1 — conjugate is below critical.
    let lo = Math.max(eps * 0.1, D1 * 1e-6);
    const hi = D1 - eps;
    let fLo = f(lo);
    for (let i = 0; i < tries && fLo < 0; i++) {
      lo *= 0.5;
      if (lo < 1e-12) break;
      fLo = f(lo);
    }
    if (fLo * f(hi) < 0) return bisect(f, lo, hi, { tol: 1e-8 });
  }
  // D1 sits at (or near) critical — conjugate equals D1.
  return D1;
}
