/**
 * Energy primitives — velocity head, specific energy, and the Bernoulli
 * residual used by the standard-step solver (the LA County WSPG manual-d).
 *
 *   HV  = V² / (2g)                                (velocity head)
 *       = Q² / (2g · A²)                           (in terms of discharge)
 *
 *   Bernoulli (open flow):
 *       D2 + HV2 + ΔL·Sf_avg = D1 + HV1 + ΔL·So + Σ minor losses
 *     where 1=u/s, 2=d/s, So = bed slope (positive d/s drop), ΔL = horiz length.
 *
 *   Bernoulli (pressure flow): same equation, but D is replaced by HGL elevation:
 *       HGL2 + HV2 + ΔL·Sf_avg = HGL1 + HV1 + Σ minor losses
 *     The bed slope drops out because HGL is already an absolute elevation.
 *
 * The standard step rearranges to a residual whose root in D2 (or HGL2) is the
 * computed water surface at section 2, given the known surface at section 1.
 * The reach analyzer (Slice C) wraps `bernoulliResidual` in a 1-D root finder.
 */

import type { UnitSystem } from '@/domain/units';
import { GRAVITY } from '@/domain/units';

/** Velocity head from velocity. */
export function velocityHead(V: number, system: UnitSystem): number {
  const g = GRAVITY[system];
  return (V * V) / (2 * g);
}

/** Velocity head directly from discharge and wetted area. */
export function velocityHeadFromQA(Q: number, A: number, system: UnitSystem): number {
  if (A <= 0) return 0;
  const V = Q / A;
  return velocityHead(V, system);
}

/** Specific energy = depth + velocity head. Used for critical-depth analysis. */
export function specificEnergy(D: number, V: number, system: UnitSystem): number {
  return D + velocityHead(V, system);
}

export interface BernoulliInputs {
  /** u/s end (known) */
  D1: number; // depth (open) or HGL (pressure)
  HV1: number;
  /** d/s end (the unknown we're solving for) */
  D2: number;
  HV2: number;
  /** Horizontal reach length. */
  dL: number;
  /** Average friction slope between the two sections. */
  sfAvg: number;
  /**
   * Bed slope, positive d/s drop. For pressure flow pass 0 — slope is already
   * baked into HGL elevations. Defaults to 0 to make pressure-mode call sites
   * literate.
   */
  So?: number;
  /** Sum of minor losses across the reach (e.g. bend, manhole, transition). */
  hMinor?: number;
}

/**
 * Residual of the open-channel Bernoulli equation, evaluated for a candidate
 * d/s depth D2 + HV2 (= total head at the d/s end). At the true solution
 * this returns 0; positive means d/s head is too high, negative too low.
 *
 *   residual = (D2 + HV2) - (D1 + HV1 + ΔL·(So - Sf_avg) - h_minor)
 *
 * The reach analyzer treats `D2`, `HV2`, and `sfAvg` as functions of the trial
 * depth and re-evaluates them inside its iteration; this helper just packages
 * the algebra so the residual sign and term ordering are uniform across call
 * sites.
 */
export function bernoulliResidual(args: BernoulliInputs): number {
  const { D1, HV1, D2, HV2, dL, sfAvg } = args;
  const So = args.So ?? 0;
  const hMinor = args.hMinor ?? 0;
  const usHead = D1 + HV1 + dL * (So - sfAvg) - hMinor;
  const dsHead = D2 + HV2;
  return dsHead - usHead;
}
