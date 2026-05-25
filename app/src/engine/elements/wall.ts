/**
 * Wall / Bridge entrance & exit analyzers — WSPG element types WE, WX, BE, BX.
 *
 * All four are ZERO-LENGTH elements: stations on either side of the element
 * are the same, but the channel section can change abruptly. The analyzer
 * solves the energy equation across the element with a sudden-change minor
 * loss coefficient applied to the velocity-head difference (WSPG manual
 * the LA County WSPG manual for WE, the LA County WSPG manual for WX).
 *
 *   Wall Entrance (WE / BE) — sudden contraction:
 *
 *       D2 + HV2 + K_c·|HV2 - HV1| = D1 + HV1 + drop
 *       (drop = invert_us - invert_ds, positive when invert steps down d/s)
 *       Default K_c = 0.5
 *
 *   Wall Exit (WX / BX) — sudden expansion:
 *
 *       D2 + HV2 + K_e·|HV1 - HV2| = D1 + HV1 + drop
 *       Default K_e = 1.0 (full velocity-head difference dissipated)
 *
 * BE / BX behave identically to WE / WX from the equation's perspective —
 * the difference is that the d/s (BE) or u/s (BX) section may carry pier
 * obstruction. Pier handling is already baked into ChannelGeometry, so the
 * analyzer is unchanged; the orchestrator picks the right K and the right
 * geom on each side and dispatches here.
 *
 * Note on momentum-balance form:
 *   The manual gives an alternate "lower-stage" formulation for WE that uses
 *   momentum balance with an A_wall obstruction term. That form applies when
 *   the d/s control depth is below the conduit height and the u/s section
 *   has piers/walls displacing flow. It's used for the supercritical lower-
 *   stage profile. We implement only the energy form here (covers the upper-
 *   stage subcritical case); the lower-stage variant lands in Slice E with
 *   the orchestrator that knows which stage is being computed.
 */

import type { ChannelGeometry } from '../geometry/types';
import type { UnitSystem } from '@/domain/units';
import { bisect } from '../geometry/iteration';
import { findBracket, type Branch as BracketBranch } from '../geometry/bracket';
import { velocityHeadFromQA } from '../hydraulics/energy';

export type WallKind = 'WE' | 'WX' | 'BE' | 'BX';

export interface WallStepInputs {
  /** Section geometry on the u/s side. */
  geomUs: ChannelGeometry;
  /** Section geometry on the d/s side. */
  geomDs: ChannelGeometry;
  Q: number;
  /** Depth above invert at the known end. */
  D_known: number;
  knownEnd: 'us' | 'ds';
  /**
   * Invert-elevation step across the element, computed as
   * `invert_us - invert_ds`. Positive when the d/s invert is LOWER than
   * the u/s invert (the typical "step down" case). Often zero.
   */
  drop?: number;
  /** Element type — selects default K and which loss formula applies. */
  kind: WallKind;
  /**
   * Override the loss coefficient. If absent, defaults are:
   *   WE / BE → 0.5  (Kc, contraction)
   *   WX / BX → 1.0  (Ke, expansion)
   */
  K?: number;
  /**
   * Which energy-equation root to return when two exist (sub vs supercritical).
   * 'last' = largest sign-change pair = subcritical root (default — matches
   * the upper-stage / d/s-control case).
   */
  branch?: BracketBranch;
  system: UnitSystem;
}

export interface WallStepResult {
  D_other: number;
  HV_us: number;
  HV_ds: number;
  /** The minor loss h = K·|ΔHV| computed at convergence. */
  hLoss: number;
  /** Number of bisection iterations. */
  iterations: number;
  converged: boolean;
}

const ITER_TOL = 1e-7;
const MAX_ITER = 80;

/**
 * Default loss coefficient per element kind.
 *   WE / BE: 0.5 (sharp-edged contraction)
 *   WX / BX: 1.0 (sudden expansion, full ΔHV dissipated)
 */
function defaultK(kind: WallKind): number {
  return kind === 'WE' || kind === 'BE' ? 0.5 : 1.0;
}

export function wallStep(args: WallStepInputs): WallStepResult {
  const { geomUs, geomDs, Q, D_known, knownEnd, kind, system } = args;
  const drop = args.drop ?? 0;
  const K = args.K ?? defaultK(kind);

  const HV = (geom: ChannelGeometry, D: number): number => {
    const A = geom.area(D);
    return velocityHeadFromQA(Q, A, system);
  };

  // The Bernoulli-with-loss residual, written so f(D_unknown) = 0 at the
  // solution. By convention we keep us / ds labels on quantities and let
  // `knownEnd` route which one is iterated.
  const HV_known = knownEnd === 'us' ? HV(geomUs, D_known) : HV(geomDs, D_known);

  const f = (D_unknown: number): number => {
    const HV_unknown =
      knownEnd === 'us' ? HV(geomDs, D_unknown) : HV(geomUs, D_unknown);
    const HV_us = knownEnd === 'us' ? HV_known : HV_unknown;
    const HV_ds = knownEnd === 'ds' ? HV_known : HV_unknown;
    const D_us = knownEnd === 'us' ? D_known : D_unknown;
    const D_ds = knownEnd === 'ds' ? D_known : D_unknown;
    // Loss is K·|ΔHV| for both contraction and expansion.
    const hLoss = K * Math.abs(HV_ds - HV_us);
    // u/s total energy = d/s total energy + loss
    //   (invert_us + D_us) + HV_us = (invert_ds + D_ds) + HV_ds + h
    //   substitute  invert_us = invert_ds + drop  (drop = inv_us − inv_ds, +ve when d/s lower)
    //   ⇒  D_us + HV_us + drop = D_ds + HV_ds + h
    //   ⇒  D_us + HV_us       = D_ds + HV_ds + h − drop
    const lhs = D_us + HV_us;
    const rhs = D_ds + HV_ds + hLoss - drop;
    return rhs - lhs;
  };

  // Bracket: the energy equation has TWO roots (sub & super critical) on
  // either side of a minimum at critical depth. Use multi-point sampling
  // to find any sign change in the depth window.
  const geomUnknown = knownEnd === 'us' ? geomDs : geomUs;
  const dMaxUnknown = isFinite(geomUnknown.maxDepth())
    ? geomUnknown.maxDepth() * 0.999999
    : Math.max(50, D_known * 5 + 10);
  const branch: BracketBranch = args.branch ?? 'last';
  const bracket = findBracket(f, ITER_TOL, dMaxUnknown, 64, branch);

  if (!bracket) {
    // No sign change found at the requested resolution — return the
    // boundary that minimises |f| as a degraded fallback.
    const fLo = f(ITER_TOL);
    const fHi = f(dMaxUnknown);
    const D_other = Math.abs(fLo) < Math.abs(fHi) ? ITER_TOL : dMaxUnknown;
    return assemble(args, D_other, K, 0, false);
  }

  let iterations = 0;
  const D_other = bisect(
    (D) => {
      iterations++;
      return f(D);
    },
    bracket[0],
    bracket[1],
    { tol: ITER_TOL, maxIter: MAX_ITER },
  );

  return assemble(args, D_other, K, iterations, true);
}

function assemble(
  args: WallStepInputs,
  D_other: number,
  K: number,
  iterations: number,
  converged: boolean,
): WallStepResult {
  const { geomUs, geomDs, Q, D_known, knownEnd, system } = args;
  const D_us = knownEnd === 'us' ? D_known : D_other;
  const D_ds = knownEnd === 'ds' ? D_known : D_other;
  const HV_us = velocityHeadFromQA(Q, geomUs.area(D_us), system);
  const HV_ds = velocityHeadFromQA(Q, geomDs.area(D_ds), system);
  return {
    D_other,
    HV_us,
    HV_ds,
    hLoss: K * Math.abs(HV_ds - HV_us),
    iterations,
    converged,
  };
}
