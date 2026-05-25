/**
 * Manning's friction-slope and conveyance formulas (the LA County WSPG manual).
 *
 *     V = (u / n) · R^(2/3) · √Sf            (mean velocity, open or pressure)
 *     Sf = (Q · n / (u · A · R^(2/3)))²       (friction slope from discharge)
 *     K  = (u / n) · A · R^(2/3)              (Manning conveyance; Q = K·√Sf)
 *
 * Where:
 *     u  = Manning constant (1.486 in English ft·s units, 1.0 in SI)
 *     n  = Manning roughness (s/m^(1/3) or equivalent — same value either way
 *          since the constant absorbs the dimensional difference)
 *     A  = wetted cross-sectional area
 *     R  = hydraulic radius A / WP
 *     Sf = friction slope (energy loss per unit length, dimensionless)
 *     Q  = volumetric discharge (cfs or m³/s)
 *
 * For three-decimal-place reach Sf used in the standard-step (the LA County WSPG manual), WSPG
 * computes Sf at each end and uses the arithmetic average. We expose the raw
 * point function plus a small `averageFrictionSlope` helper so call sites
 * stay literate.
 */

import type { UnitSystem } from '@/domain/units';
import { MANNINGS_CONST } from '@/domain/units';

export interface FrictionInputs {
  Q: number; // discharge
  A: number; // wetted area
  R: number; // hydraulic radius
  n: number; // Manning roughness
  system: UnitSystem;
}

/** Mean velocity from Manning's formula. */
export function manningVelocity(R: number, Sf: number, n: number, system: UnitSystem): number {
  const u = MANNINGS_CONST[system];
  if (Sf < 0) {
    throw new Error(`manningVelocity: Sf must be ≥ 0, got ${Sf}`);
  }
  return (u / n) * Math.pow(R, 2 / 3) * Math.sqrt(Sf);
}

/** Manning conveyance K such that Q = K·√Sf. */
export function manningConveyance(A: number, R: number, n: number, system: UnitSystem): number {
  if (n <= 0) throw new Error(`manningConveyance: n must be > 0, got ${n}`);
  const u = MANNINGS_CONST[system];
  return (u / n) * A * Math.pow(R, 2 / 3);
}

/**
 * Friction slope at a single section. Returns 0 when discharge is zero;
 * returns +∞ if A·R is zero (degenerate cross section) so callers can detect
 * the failure rather than silently dividing.
 */
export function frictionSlope(args: FrictionInputs): number {
  const { Q, A, R, n, system } = args;
  if (Q === 0) return 0;
  if (A <= 0 || R <= 0) return Number.POSITIVE_INFINITY;
  const K = manningConveyance(A, R, n, system);
  if (K === 0) return Number.POSITIVE_INFINITY;
  const v = Q / K;
  return v * v;
}

/**
 * Reach-average friction slope used by the standard-step method. Per the LA County WSPG manual
 * WSPG averages Sf at the two ends arithmetically (other engines use
 * geometric / harmonic means; the manual specifies arithmetic).
 */
export function averageFrictionSlope(sfUpstream: number, sfDownstream: number): number {
  return 0.5 * (sfUpstream + sfDownstream);
}
