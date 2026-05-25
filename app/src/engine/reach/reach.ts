/**
 * Reach analysis — the standard-step method for length-bearing elements
 * (R, JX, TS in the WSPG element vocabulary). Per the LA County WSPG manual.
 *
 * Given the water-surface state at one end of a reach (depth above invert,
 * station, invert elevation) plus channel geometry, discharge, roughness,
 * length, slope, and any minor losses, this module computes the WS state at
 * the OPPOSITE end by solving the Bernoulli equation iteratively.
 *
 * Two flow regimes:
 *
 *   OPEN flow:
 *      D_us + HV_us + ΔL·So = D_ds + HV_ds + ΔL·Sf_avg + Σh_minor
 *      (positive So = invert drops d/s, the usual case)
 *      Solved by bisection on D_unknown — Sf depends on depth so this is a
 *      true root-finding problem. Sf is averaged arithmetically per the
 *      the LA County WSPG manual specification.
 *
 *   PRESSURE flow (closed section running full):
 *      A is fixed at A_full, V is constant, HV is constant, Sf is constant.
 *      The equation collapses to a one-shot algebraic update:
 *          ΔWS = ΔL·Sf + Σh_minor       (water-surface drop u/s → d/s)
 *          D_unknown = D_known ± ΔWS ∓ drop   (sign depends on direction)
 *
 * Mode detection:
 *   - If the geometry is genuinely open (maxDepth = ∞), only OPEN mode is
 *     considered.
 *   - For closed sections we first attempt OPEN. If the iteration would
 *     drive the unknown depth above maxDepth (saturation), we retry in
 *     PRESSURE mode. If the known end is itself above maxDepth, we go
 *     straight to PRESSURE mode.
 *
 * Iteration direction:
 *   The function takes `knownEnd: 'us' | 'ds'` and solves for the other end.
 *   For subcritical control (the common WSPG "lower stage"), pass the d/s
 *   end. For supercritical control (the "upper stage"), pass the u/s end.
 *   The orchestrator (Slice E) drives this choice based on regime.
 *
 * Branch selection (open mode):
 *   At a given total head there are typically TWO depths satisfying
 *   Bernoulli — one subcritical (D > Dc) and one supercritical (D < Dc).
 *   `branch` selects which root to return; defaults to 'subcritical'.
 */

import type { ChannelGeometry } from '../geometry/types';
import type { UnitSystem } from '@/domain/units';
import { bisect } from '../geometry/iteration';
import { findBracket } from '../geometry/bracket';
import { frictionSlope, averageFrictionSlope } from '../hydraulics/manning';
import { velocityHeadFromQA, bernoulliResidual } from '../hydraulics/energy';
import { criticalDepth, normalDepth } from '../hydraulics/critical-normal';

export type FlowMode = 'open' | 'pressure';
export type Branch = 'subcritical' | 'supercritical';

export interface ReachStepInputs {
  geom: ChannelGeometry;
  Q: number;
  n: number;
  /** Horizontal length of the reach (ft or m). */
  dL: number;
  /**
   * Invert elevation drop across the reach, computed as
   * `invert_us - invert_ds`. Positive when the d/s end is lower than u/s
   * (the usual case). So = drop / dL.
   */
  drop: number;
  /** Depth above invert at the known end (or HGL−invert in pressure mode). */
  D_known: number;
  knownEnd: 'us' | 'ds';
  /**
   * Sum of MODE-INDEPENDENT minor losses across the reach (bend, angle-point,
   * etc.) in head units. Default 0. Manhole loss is mode-DEPENDENT (only
   * applies in pressure flow per the LA County WSPG manual and is passed
   * separately as `manholes` so the solver can apply it only when the
   * reach is actually pressurised.
   */
  hMinor?: number;
  /**
   * Number of manholes within the reach. The pressure-flow solver adds
   *   h_mh = 0.05·HV·N
   * to the total head loss. Open flow ignores this; the manual specifies
   * that manholes don't disturb a free surface enough to warrant a head
   * loss in the LA County WSPG manual model.
   */
  manholes?: number;
  /** Branch selector for open mode. Default 'subcritical'. */
  branch?: Branch;
  system: UnitSystem;
}

export interface ReachStepResult {
  /** Depth above invert at the OPPOSITE end. */
  D_other: number;
  /** Friction slope at the unknown end (Sf). */
  Sf_other: number;
  /** Reach-average friction slope used in the energy balance. */
  Sf_avg: number;
  /** Velocity head at the unknown end. */
  HV_other: number;
  flowMode: FlowMode;
  /** Number of bisection iterations (0 for pressure-flow direct solve). */
  iterations: number;
  /**
   * True if the iteration converged (or we used the direct algebraic path
   * for pressure flow). False if we hit the maxIter ceiling without
   * bracketing a root.
   */
  converged: boolean;
}

const ITER_TOL = 1e-7;
const MAX_ITER = 80;

export function reachStep(args: ReachStepInputs): ReachStepResult {
  const { geom, Q, n, dL, drop, D_known, knownEnd, system } = args;
  const hMinor = args.hMinor ?? 0;
  const branch: Branch = args.branch ?? 'subcritical';
  const So = drop / dL;

  // Geometry / hydraulics at the KNOWN end.
  const dMaxKnown = geom.maxDepth();
  const knownPressurised = isFinite(dMaxKnown) && D_known >= dMaxKnown;

  // Initial mode guess: pressure if known end is already above the soffit.
  if (knownPressurised) {
    return pressureStep(args, So, hMinor);
  }

  // Try OPEN-mode iteration. If we discover the unknown end would saturate,
  // retry in PRESSURE mode.
  const A1 = geom.area(D_known);
  const R1 = geom.hydraulicRadius(D_known);
  const HV1 = velocityHeadFromQA(Q, A1, system);
  const Sf1 = frictionSlope({ Q, A: A1, R: R1, n, system });

  // The Bernoulli energy equation, written as a residual in the unknown depth.
  // Convention: 1 = upstream end, 2 = downstream end. We always pass D1, HV1
  // for the u/s side and D2, HV2 for the d/s side, regardless of which end is
  // known — the residual is symmetric in that sense.
  const f = (D_unknown: number): number => {
    const A2 = geom.area(D_unknown);
    if (A2 <= 0) return Number.POSITIVE_INFINITY;
    const R2 = geom.hydraulicRadius(D_unknown);
    const HV2 = velocityHeadFromQA(Q, A2, system);
    const Sf2 = frictionSlope({ Q, A: A2, R: R2, n, system });
    const sfAvg = averageFrictionSlope(Sf1, Sf2);
    if (knownEnd === 'ds') {
      // u/s is unknown.
      return bernoulliResidual({
        D1: D_unknown,
        HV1: HV2,
        D2: D_known,
        HV2: HV1,
        dL,
        sfAvg,
        So,
        hMinor,
      });
    }
    // u/s known, d/s unknown.
    return bernoulliResidual({
      D1: D_known,
      HV1,
      D2: D_unknown,
      HV2,
      dL,
      sfAvg,
      So,
      hMinor,
    });
  };

  // Establish a depth window for bisection. The energy equation has two
  // roots (subcritical / supercritical) on either side of critical depth;
  // multi-sample to find any sign change, then pick the requested branch.
  const dMaxOpen = isFinite(dMaxKnown) ? dMaxKnown * 0.999999 : Math.max(50, D_known * 5 + 10);
  const branchSel = branch === 'subcritical' ? 'last' : 'first';
  const bracket = findBracket(f, ITER_TOL, dMaxOpen, 64, branchSel);

  if (!bracket) {
    // No sign-change in the OPEN window. Two distinct physical situations:
    //   (a) genuine PRESSURE flow — the section runs full and the WS wants to
    //       rise above the soffit; or
    //   (b) a steep SUPERcritical reach where Dc > Dn, so the standard-step
    //       energy balance has no open root at all (the profile simply rides
    //       toward normal depth).
    // The old code assumed (a) for every closed section, which produced
    // negative or sub-soffit "pressure" depths on steep reaches. Disambiguate
    // by trying the pressure solve and only trusting it when the result is
    // physically full; otherwise fall back to the equilibrium (normal/critical)
    // depth so the profile stays physical and the composite can treat it as
    // supercritical.
    return noOpenRootFallback(args, So, hMinor, Sf1, branch);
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

  // If the converged depth is within numerical hair of the soffit, treat as
  // a saturation and switch to pressure mode for accuracy — but only if the
  // pressure solve is physically consistent (runs full). Otherwise keep the
  // open result rather than fabricating an unphysical pressure depth.
  if (isFinite(dMaxKnown) && D_other > dMaxKnown - ITER_TOL * 10) {
    const pres = pressureStep(args, So, hMinor);
    if (pres.converged) return pres;
  }

  // Branch validation. The energy equation has roots on BOTH sides of critical
  // depth. findBracket('last'/'first') returns an extreme sign-change pair, but
  // on a steep (or mild) reach the only open root can sit on the WRONG side of
  // critical for the requested branch — e.g. a subcritical-stage solve on a
  // steep reach yields a shallow supercritical root whose tiny area produces a
  // wildly inflated velocity head and specific force. Such a root is not a
  // legitimate member of the requested branch; fall back to the limiting
  // equilibrium depth so the stage carries a physical value and the composite's
  // specific-force test resolves the regime correctly.
  const Dc = criticalDepth(geom, Q, system);
  const wrongSide =
    (branch === 'subcritical' && D_other < Dc - ITER_TOL) ||
    (branch === 'supercritical' && D_other > Dc + ITER_TOL);
  if (wrongSide) {
    return noOpenRootFallback(args, So, hMinor, Sf1, branch);
  }

  return assembleOpenResult(geom, Q, n, system, D_other, Sf1, iterations, true);
}

function assembleOpenResult(
  geom: ChannelGeometry,
  Q: number,
  n: number,
  system: UnitSystem,
  D_other: number,
  Sf_known: number,
  iterations: number,
  converged: boolean,
): ReachStepResult {
  const A2 = geom.area(D_other);
  const R2 = geom.hydraulicRadius(D_other);
  const HV2 = velocityHeadFromQA(Q, A2, system);
  const Sf2 = frictionSlope({ Q, A: A2, R: R2, n, system });
  return {
    D_other,
    Sf_other: Sf2,
    Sf_avg: averageFrictionSlope(Sf_known, Sf2),
    HV_other: HV2,
    flowMode: 'open',
    iterations,
    converged,
  };
}

/**
 * Fallback when the OPEN-flow standard step finds no root in (0, soffit).
 *
 * Disambiguates genuine pressure flow from a rootless steep supercritical
 * reach:
 *   1. Try the pressure-flow solve. If it is physically consistent (the
 *      section actually runs full, D_other ≥ soffit) the reach IS pressurised
 *      — return that.
 *   2. Otherwise the energy balance simply has no open root (steep reach,
 *      Dc > Dn). Carry the equilibrium depth — NORMAL depth for a positive
 *      slope, CRITICAL depth for an adverse/zero slope (a control section) —
 *      clamped just below the soffit and reported as OPEN flow. This keeps the
 *      profile physical instead of emitting a negative or sub-soffit "pressure"
 *      depth, and lets the composite recognise the reach as supercritical.
 */
function noOpenRootFallback(
  args: ReachStepInputs,
  So: number,
  hMinor: number,
  Sf_known: number,
  branch: Branch,
): ReachStepResult {
  const { geom, Q, n, system, D_known } = args;
  const dMax = geom.maxDepth();

  // A reach is uniformly pressurised only if the KNOWN end is itself at/above
  // the soffit. pressureStep's own "D_other >= soffit" check is NOT sufficient:
  // on a steep reach the large invert drop alone pushes D_other above the
  // soffit, falsely confirming pressure flow when the reach is really
  // supercritical and open at ~normal depth. Gate on the known end so we only
  // accept pressure flow when it is physically possible.
  const knownSubmerged = isFinite(dMax) && D_known >= dMax - ITER_TOL * 10;
  if (knownSubmerged) {
    const pres = pressureStep(args, So, hMinor);
    if (pres.converged) return pres;
  }

  // No valid open root on the requested branch. Carry the limiting depth:
  //   - SUBcritical stage -> CRITICAL depth (the F-minimum control depth, the
  //     shallowest a subcritical profile can legitimately reach). Keeping its
  //     specific force at the minimum lets the composite defer to the
  //     supercritical stage on steep reaches instead of being hijacked by a
  //     spurious shallow root with a huge velocity head.
  //   - SUPERcritical stage -> NORMAL depth on a positive slope (the
  //     supercritical equilibrium), but never deeper than critical; on a mild
  //     slope no supercritical profile persists, so critical depth is the cap.
  const Dc = criticalDepth(geom, Q, system);
  let D_eq: number;
  if (branch === 'subcritical') {
    D_eq = Dc;
  } else if (So > 0 && n > 0) {
    D_eq = Math.min(normalDepth(geom, Q, So, n, system), Dc);
  } else {
    D_eq = Dc;
  }
  // criticalDepth/normalDepth return the soffit as a saturation sentinel for
  // closed sections; clamp strictly below it so the result reads as open flow.
  if (isFinite(dMax)) D_eq = Math.min(D_eq, dMax * 0.999999);

  return assembleOpenResult(geom, Q, n, system, D_eq, Sf_known, 0, true);
}

/**
 * Pressure-flow direct algebra. Section runs full so V, HV, Sf are constants
 * computed from A_full and the saturated R.
 *
 *   Energy: WS_us + HV = WS_ds + HV + ΔL·Sf + Σh_minor
 *           (HV cancels, full-section velocity is the same at both ends)
 *   ΔWS_us→ds = -(ΔL·Sf + Σh_minor)        (u/s WS is HIGHER by this amount)
 *
 * Convert to depth-above-invert:
 *   WS = invert + D, so
 *   D_us = D_ds + (invert_ds - invert_us) + ΔL·Sf + h_minor
 *        = D_ds - drop + ΔL·Sf + h_minor    (drop = invert_us - invert_ds)
 *   D_ds = D_us + drop - ΔL·Sf - h_minor
 *
 * If the resulting D_other is BELOW maxDepth (i.e. unsaturated) the answer
 * isn't physical — the section can't run pressurised at that end. We still
 * return it with `converged=false` so the caller can inspect.
 */
function pressureStep(
  args: ReachStepInputs,
  _So: number,
  hMinor: number,
): ReachStepResult {
  const { geom, Q, n, dL, drop, D_known, knownEnd, system } = args;
  const dMax = geom.maxDepth();
  const A_full = geom.fullArea();
  // Hydraulic radius at full: A_full / WP_full. Use the geometry at maxDepth
  // (clamped just below to avoid edge cases for sections that report B=0
  // exactly at the cover).
  const R_full = geom.hydraulicRadius(dMax);
  const Sf = frictionSlope({ Q, A: A_full, R: R_full, n, system });
  const HV = velocityHeadFromQA(Q, A_full, system);
  // Manhole loss applies only in pressure flow per the LA County WSPG manual.
  // HV is constant in a pressurised prismatic reach (V is fixed by A_full),
  // so the loss is a clean algebraic add-on.
  const manholes = args.manholes ?? 0;
  const hManholes = manholes > 0 ? 0.05 * HV * manholes : 0;
  const dWS = dL * Sf + hMinor + hManholes; // u/s WS exceeds d/s WS by this much

  let D_other: number;
  if (knownEnd === 'ds') {
    D_other = D_known - drop + dWS;
  } else {
    D_other = D_known + drop - dWS;
  }

  // A pressurised reach with `D_other < maxDepth` means the SOLVE-end is
  // physically open — we'd need an open-flow re-solve there. For now flag
  // converged=false so the orchestrator can decide what to do.
  const physicallyConsistent = D_other >= dMax - ITER_TOL * 10;

  return {
    D_other,
    Sf_other: Sf,
    Sf_avg: Sf,
    HV_other: HV,
    flowMode: 'pressure',
    iterations: 0,
    converged: physicallyConsistent,
  };
}
