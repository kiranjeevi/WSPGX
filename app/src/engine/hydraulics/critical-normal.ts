/**
 * Critical-depth and normal-depth solvers for a generic channel cross section.
 *
 * Critical depth (the LA County WSPG manual, supplemented by Chow §4):
 *
 *     Q² · B(Dc) / (g · A(Dc)³) = 1
 *     ⇔ A(Dc)³ / B(Dc) = Q² / g
 *
 *   This is the Froude-1 condition. Solved by bisection on depth in
 *   (0, maxDepth] — the LHS is monotonically increasing in D for any
 *   single-cell convex section, so a unique root exists.
 *
 *   For closed sections at high discharge the critical depth may exceed the
 *   soffit (pressurised). In that case the section "chokes" before reaching
 *   critical and we return `maxDepth` as a conservative bound; the caller
 *   detects the saturation and switches to pressure-flow control.
 *
 * Normal depth (Manning solved for D given Q, So, n):
 *
 *     Q = (u / n) · A(Dn) · R(Dn)^(2/3) · √So
 *     ⇔ A · R^(2/3) = Q · n / (u · √So)
 *
 *   For So ≤ 0 normal depth is undefined (adverse / horizontal slope);
 *   we throw so callers can fall back to critical/HGL-based controls.
 *
 *   For closed conduits the conveyance K = A·R^(2/3) is non-monotonic with
 *   depth (it peaks near D ≈ 0.94·D2 for a circular pipe and *decreases*
 *   between there and full). When the required conveyance exceeds K_max the
 *   pipe runs pressurised — we detect that and return D2 (the soffit) as a
 *   sentinel; the caller switches to pressure-flow analysis.
 */

import type { ChannelGeometry } from '../geometry/types';
import type { UnitSystem } from '@/domain/units';
import { GRAVITY, MANNINGS_CONST } from '@/domain/units';
import { bisect } from '../geometry/iteration';

const DEPTH_TOL = 1e-9;

/**
 * Critical depth for a given discharge. Returns `maxDepth` for closed
 * sections that pressurise before reaching critical.
 */
export function criticalDepth(
  geom: ChannelGeometry,
  Q: number,
  system: UnitSystem,
): number {
  if (Q <= 0) return 0;
  const g = GRAVITY[system];
  const target = (Q * Q) / g; // A³/B at critical
  const dMax = isFinite(geom.maxDepth()) ? geom.maxDepth() : pickOpenCeiling(geom, Q, g);

  // For closed sections, top width vanishes at the cover. We test the
  // critical condition just below the cover to detect chokes.
  const testHi = isFinite(geom.maxDepth()) ? dMax * 0.999999 : dMax;
  const fHi = ratio(geom, testHi) - target;
  if (fHi < 0) {
    // A³/B at the cover is still less than Q²/g → would need to go above
    // the cover. Return dMax to signal pressurised control.
    return dMax;
  }
  // Lower bound: a depth just above zero (avoid B(0)=0 division).
  let lo = Math.max(DEPTH_TOL, dMax * 1e-6);
  let fLo = ratio(geom, lo) - target;
  // Walk lo down if it's not negative (small sections).
  let guard = 0;
  while (fLo > 0 && lo > 1e-12 && guard++ < 40) {
    lo *= 0.5;
    fLo = ratio(geom, lo) - target;
  }
  if (fLo > 0) return lo;
  return bisect((D) => ratio(geom, D) - target, lo, testHi, { tol: DEPTH_TOL });
}

/**
 * Normal depth for a given discharge, slope, and roughness. Returns the
 * geometry's `maxDepth` if the section pressurises before reaching normal
 * (the caller should then switch to pressure-flow analysis).
 */
export function normalDepth(
  geom: ChannelGeometry,
  Q: number,
  So: number,
  n: number,
  system: UnitSystem,
): number {
  if (Q <= 0) return 0;
  if (So <= 0) {
    throw new Error(`normalDepth: slope must be > 0 for normal depth, got So=${So}`);
  }
  if (n <= 0) {
    throw new Error(`normalDepth: roughness n must be > 0, got n=${n}`);
  }
  const u = MANNINGS_CONST[system];
  const target = (Q * n) / (u * Math.sqrt(So)); // = A·R^(2/3)
  const dMax = isFinite(geom.maxDepth()) ? geom.maxDepth() : pickOpenCeiling(geom, Q, GRAVITY[system]);
  const testHi = isFinite(geom.maxDepth()) ? dMax * 0.999999 : dMax;
  const fHi = arPower(geom, testHi) - target;
  if (fHi < 0) {
    // Required conveyance exceeds the section's maximum at any practical
    // depth → saturation. Return dMax as the sentinel.
    return dMax;
  }
  let lo = Math.max(DEPTH_TOL, dMax * 1e-6);
  let fLo = arPower(geom, lo) - target;
  let guard = 0;
  while (fLo > 0 && lo > 1e-12 && guard++ < 40) {
    lo *= 0.5;
    fLo = arPower(geom, lo) - target;
  }
  if (fLo > 0) return lo;
  return bisect((D) => arPower(geom, D) - target, lo, testHi, { tol: DEPTH_TOL });
}

/** Froude number = V / √(g · A / B). 1.0 at critical, <1 subcritical, >1 super. */
export function froudeNumber(
  geom: ChannelGeometry,
  D: number,
  Q: number,
  system: UnitSystem,
): number {
  const g = GRAVITY[system];
  const A = geom.area(D);
  const B = geom.topWidth(D);
  if (A <= 0 || B <= 0) return 0;
  const V = Q / A;
  return V / Math.sqrt((g * A) / B);
}

// ─── helpers ────────────────────────────────────────────────────────────────

function ratio(geom: ChannelGeometry, D: number): number {
  const A = geom.area(D);
  const B = geom.topWidth(D);
  if (A <= 0 || B <= 0) return 0;
  return (A * A * A) / B;
}

function arPower(geom: ChannelGeometry, D: number): number {
  const A = geom.area(D);
  const R = geom.hydraulicRadius(D);
  if (A <= 0 || R <= 0) return 0;
  return A * Math.pow(R, 2 / 3);
}

/**
 * For genuinely open sections (Type 1, 2, 5 — `maxDepth = ∞`), we still need
 * a finite ceiling to bracket the bisection. Use 100·D_critical_estimate as a
 * conservative cap; if the section is so wide that even this isn't enough,
 * the caller has bigger problems than depth bisection.
 */
function pickOpenCeiling(_geom: ChannelGeometry, Q: number, g: number): number {
  // Heuristic: a wide-rectangle critical depth ~ (Q²/g)^(1/3) at top width.
  // Multiply by a generous factor to ensure brackets straddle the root.
  return 100 * Math.pow((Q * Q) / g, 1 / 3) + 100;
}
