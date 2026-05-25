/**
 * Transition Structure (TS) analyzer — WSPG element type TS.
 *
 * Length-bearing element that transitions between two cross sections over a
 * finite reach length L. Per the manual (the LA County WSPG manual / the LA County WSPG manual):
 *
 *   - Friction is computed using the AVERAGE area / hydraulic radius of the
 *     two end sections (treating the transition as a prismatic reach with
 *     mean geometry).
 *   - A single transition minor-loss term is added to the energy balance:
 *
 *         h_tr = K · |HV2 - HV1|
 *
 *     with K = 0.3 for contraction (HV2 > HV1, accelerating flow) and
 *     K = 0.1 for expansion (HV2 < HV1, decelerating flow). These are the
 *     gradual-transition coefficients; sudden-change losses go through the
 *     wall analyzer.
 *
 *   - Bernoulli with averaged friction:
 *
 *         D2 + HV2 + ΔL·Sf_avg + h_tr = D1 + HV1 + ΔL·So
 *
 *     Solved by bisection on the unknown depth.
 *
 * For pressure flow:
 *   The two ends have different cross sections so V (and HV) differ end-to-end
 *   even when both run full. The energy equation:
 *       HGL_us + HV_us = HGL_ds + HV_ds + ΔL·Sf_avg + h_tr
 *   Direct algebra (no iteration) for the unknown HGL.
 *
 * For now we only implement the open-flow iteration; pressure-flow transitions
 * land alongside the orchestrator in Slice E.
 */

import type { ChannelGeometry } from '../geometry/types';
import type { UnitSystem } from '@/domain/units';
import { bisect } from '../geometry/iteration';
import { findBracket, type Branch as BracketBranch } from '../geometry/bracket';
import { frictionSlope, averageFrictionSlope } from '../hydraulics/manning';
import { velocityHeadFromQA } from '../hydraulics/energy';

export interface TransitionStepInputs {
  geomUs: ChannelGeometry;
  geomDs: ChannelGeometry;
  Q: number;
  n: number;
  /** Horizontal length. */
  dL: number;
  /** invert_us - invert_ds (positive = d/s lower). */
  drop: number;
  D_known: number;
  knownEnd: 'us' | 'ds';
  /**
   * Override the transition coefficient. If absent, use 0.3 for contraction
   * and 0.1 for expansion (decided at convergence based on which end has the
   * larger velocity head).
   */
  K?: number;
  /** Branch selector for the energy-equation root. Default 'last' (subcritical). */
  branch?: BracketBranch;
  system: UnitSystem;
}

export interface TransitionStepResult {
  D_other: number;
  HV_us: number;
  HV_ds: number;
  Sf_us: number;
  Sf_ds: number;
  Sf_avg: number;
  /** The minor loss h_tr = K·|ΔHV| computed at convergence. */
  hTransition: number;
  /** Effective K used (auto-selected if not overridden). */
  Keff: number;
  iterations: number;
  converged: boolean;
}

const ITER_TOL = 1e-7;
const MAX_ITER = 80;

export function transitionStep(args: TransitionStepInputs): TransitionStepResult {
  const { geomUs, geomDs, Q, n, dL, drop, D_known, knownEnd, system } = args;
  const So = drop / dL;

  const A_known =
    knownEnd === 'us' ? geomUs.area(D_known) : geomDs.area(D_known);
  const R_known =
    knownEnd === 'us' ? geomUs.hydraulicRadius(D_known) : geomDs.hydraulicRadius(D_known);
  const HV_known = velocityHeadFromQA(Q, A_known, system);
  const Sf_known = frictionSlope({ Q, A: A_known, R: R_known, n, system });

  const f = (D_unknown: number): number => {
    const geomU = knownEnd === 'us' ? geomDs : geomUs;
    const A = geomU.area(D_unknown);
    if (A <= 0) return Number.POSITIVE_INFINITY;
    const R = geomU.hydraulicRadius(D_unknown);
    const HV_unknown = velocityHeadFromQA(Q, A, system);
    const Sf_unknown = frictionSlope({ Q, A, R, n, system });
    const sfAvg = averageFrictionSlope(Sf_known, Sf_unknown);
    const HV_us = knownEnd === 'us' ? HV_known : HV_unknown;
    const HV_ds = knownEnd === 'ds' ? HV_known : HV_unknown;
    const D_us = knownEnd === 'us' ? D_known : D_unknown;
    const D_ds = knownEnd === 'ds' ? D_known : D_unknown;
    // Auto-select K: contraction (HV_ds > HV_us) → 0.3; expansion → 0.1.
    const K = args.K ?? (HV_ds > HV_us ? 0.3 : 0.1);
    const hTr = K * Math.abs(HV_ds - HV_us);
    // u/s total head = d/s total head + ΔL·Sf - ΔL·So + h_tr
    const lhs = D_us + HV_us;
    const rhs = D_ds + HV_ds + dL * (sfAvg - So) + hTr;
    return rhs - lhs;
  };

  const geomUnknown = knownEnd === 'us' ? geomDs : geomUs;
  const dMaxUnknown = isFinite(geomUnknown.maxDepth())
    ? geomUnknown.maxDepth() * 0.999999
    : Math.max(50, D_known * 5 + 10);
  const branch: BracketBranch = args.branch ?? 'last';
  const bracket = findBracket(f, ITER_TOL, dMaxUnknown, 64, branch);

  let iterations = 0;
  let D_other: number;
  let converged = true;
  if (!bracket) {
    const fLoEnd = f(ITER_TOL);
    const fHiEnd = f(dMaxUnknown);
    D_other = Math.abs(fLoEnd) < Math.abs(fHiEnd) ? ITER_TOL : dMaxUnknown;
    converged = false;
  } else {
    D_other = bisect(
      (D) => {
        iterations++;
        return f(D);
      },
      bracket[0],
      bracket[1],
      { tol: ITER_TOL, maxIter: MAX_ITER },
    );
  }

  const D_us = knownEnd === 'us' ? D_known : D_other;
  const D_ds = knownEnd === 'ds' ? D_known : D_other;
  const A_us = geomUs.area(D_us);
  const A_ds = geomDs.area(D_ds);
  const R_us = geomUs.hydraulicRadius(D_us);
  const R_ds = geomDs.hydraulicRadius(D_ds);
  const HV_us = velocityHeadFromQA(Q, A_us, system);
  const HV_ds = velocityHeadFromQA(Q, A_ds, system);
  const Sf_us = frictionSlope({ Q, A: A_us, R: R_us, n, system });
  const Sf_ds = frictionSlope({ Q, A: A_ds, R: R_ds, n, system });
  const Keff = args.K ?? (HV_ds > HV_us ? 0.3 : 0.1);

  return {
    D_other,
    HV_us,
    HV_ds,
    Sf_us,
    Sf_ds,
    Sf_avg: averageFrictionSlope(Sf_us, Sf_ds),
    hTransition: Keff * Math.abs(HV_ds - HV_us),
    Keff,
    iterations,
    converged,
  };
}
