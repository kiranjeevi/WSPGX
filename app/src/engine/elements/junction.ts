/**
 * Junction (JX) analyzer — WSPG element type JX.
 *
 * A junction is a length-bearing reach (just like R) that ALSO accepts up to
 * two lateral inflows or outflows at its u/s end. The main-barrel hydraulics
 * downstream of the junction carry the COMBINED discharge Q_main; upstream
 * of the junction the main barrel carries Q_main − Σ Q_lat.
 *
 * Two physical effects:
 *
 *   1. CONTINUITY — Q changes across the junction by the lateral total.
 *
 *   2. MOMENTUM BALANCE at the confluence point. In flow direction (u/s →
 *      d/s), main inflow plus axial component of lateral inflows equals
 *      main outflow:
 *
 *          F_us(D_us, Q_us) + Σ M_lat / g = F_ds(D_ds, Q_ds)
 *
 *      where  F = Q²/(g·A) + P  (the momentum function — Q²/(gA) is the
 *      momentum-flux term and P the hydrostatic pressure-area integral),
 *      and the per-lateral axial momentum contribution is
 *
 *          M_lat = ρ · Q_lat · V_lat · cos(θ_lat)
 *
 *      with θ measured between the lateral centreline and the main flow
 *      axis (0° = head-on co-flow, ±90° = perpendicular = no axial
 *      momentum). Dividing by ρ·g cancels the density and lands the term
 *      in length³ units, matching F.
 *
 *      Sign convention: positive Q_lat = inflow (joins the main stream).
 *      Outflows (Q_lat < 0) per the LA County WSPG manual take momentum away with the
 *      main flow's existing velocity — they contribute zero net axial term
 *      because their kinetic energy is supplied by the main stream itself.
 *
 *      Solving for D_us (the typical case when knownEnd='ds' / lower stage):
 *
 *          F_us(D_us, Q_us) = F_ds(D_ds, Q_ds) − Σ M_lat / g
 *
 *      The momentum-from-laterals term reduces the u/s F because the
 *      laterals supply momentum that boosts the d/s side; the u/s side
 *      "owes" less.
 *
 * Lateral velocity V_lat:
 *   Computing V_lat requires the lateral's cross-section A_lat at its
 *   discharge depth. We approximate by evaluating A_lat at the lateral's
 *   CRITICAL DEPTH for Q_lat — a defensible engineering proxy for laterals
 *   discharging into a mainline (Chow §4.2). The lookup uses
 *   `Lateral.sectionId` when present; otherwise it falls back to the main
 *   barrel's geometry, which assumes the lateral has the same shape as the
 *   main (a reasonable default for storm-drain branches).
 */

import type { ChannelGeometry } from '../geometry/types';
import type { ChannelSection } from '@/domain/channels';
import type { UnitSystem } from '@/domain/units';
import type { Lateral } from '@/domain/elements';
import { GRAVITY } from '@/domain/units';
import { reachStep, type ReachStepResult, type Branch } from '../reach/reach';
import { specificForce } from '../hydraulics/momentum';
import { criticalDepth } from '../hydraulics/critical-normal';
import { bisect } from '../geometry/iteration';
import { geometryFor } from '../geometry';

export interface JunctionStepInputs {
  geom: ChannelGeometry;
  /** Discharge in the main barrel d/s of the confluence. */
  Q_ds: number;
  laterals: Lateral[];
  n: number;
  dL: number;
  drop: number;
  D_known: number;
  knownEnd: 'us' | 'ds';
  hMinor?: number;
  system: UnitSystem;
  /**
   * Open-mode branch for the main-barrel reach solve. 'subcritical' for the
   * lower stage / d/s-controlled profiles, 'supercritical' for the upper
   * stage / u/s-controlled profiles. Defaults to 'subcritical'. Without this
   * the junction always picked the deep subcritical root, producing spurious
   * deep junction depths in the supercritical stage.
   */
  branch?: Branch;
  /**
   * Optional resolver from a lateral's `sectionId` to its ChannelGeometry.
   * Without it, junction falls back to using the main barrel's geometry as a
   * proxy for the lateral cross-section — fine for storm-drain branches but
   * inaccurate for genuinely different lateral shapes. The orchestrator
   * (stage-walker) wires this from the project's section list.
   */
  sectionLookup?: (sectionId: number) => ChannelSection | undefined;
}

export interface JunctionStepResult extends ReachStepResult {
  /** Discharge in the main barrel u/s of the confluence (Q_ds − Σ Q_lat). */
  Q_us: number;
  /**
   * Net axial momentum flux from inflowing laterals in units of Q²/A
   * (length⁴/time²). Already weighted by cos(θ); positive when laterals
   * push axially in the main flow direction.
   */
  lateralMomentum: number;
  /**
   * Depth at the unknown end AFTER applying the confluence momentum
   * correction. When `knownEnd === 'ds'` and there is non-zero axial
   * lateral momentum, this differs from `D_other`; otherwise equals it.
   */
  D_other_with_confluence: number;
}

const ITER_TOL = 1e-7;

export function junctionStep(args: JunctionStepInputs): JunctionStepResult {
  const { geom, Q_ds, laterals, n, dL, drop, D_known, knownEnd, system } = args;
  const Q_us = Q_ds - sumInflows(laterals);

  // Step 1 — main-barrel reach with the COMBINED discharge Q_ds for friction.
  // We use Q_ds rather than averaging Q_us/Q_ds because the d/s tail of the
  // reach (where most of the friction happens before the confluence) carries
  // Q_ds. This is conservative for typical storm-drain configurations.
  const baseStep = reachStep({
    geom,
    Q: Q_ds,
    n,
    dL,
    drop,
    D_known,
    knownEnd,
    hMinor: args.hMinor,
    branch: args.branch ?? 'subcritical',
    system,
  });

  // Step 2 — confluence momentum balance. Compute the axial momentum flux
  // delivered by all inflowing laterals, then re-solve the u/s depth so that
  // F(D_us, Q_us) = F(D_ds, Q_ds) − Σ M_lat / g.
  const lateralFx = lateralMomentumFlux(laterals, geom, system, args.sectionLookup);

  // The momentum correction only applies when we have a d/s control (knownEnd
  // === 'ds') because that's the case where we're solving u/s of the
  // confluence. When marching downstream from a u/s control the confluence
  // hasn't happened yet at D_known, so the reach-step result already gives
  // the right depth at the d/s end (the lateral inflow shows up entirely on
  // the d/s side via Q_ds, which the reach step already used).
  if (lateralFx === 0 || knownEnd !== 'ds') {
    return {
      ...baseStep,
      Q_us,
      lateralMomentum: lateralFx,
      D_other_with_confluence: baseStep.D_other,
    };
  }

  const D_ds = D_known;
  const F_ds = specificForce(geom, D_ds, Q_ds, system);
  const F_target = F_ds - lateralFx / GRAVITY[system];

  // Bracket and bisect on D_us. Because F(D, Q_us) is convex in D with
  // minimum at critical depth, it can have two roots; we take the
  // SUBcritical (deeper) root by default — matching the lower-stage reach
  // branch.
  const dMax = isFinite(geom.maxDepth())
    ? geom.maxDepth() * 0.999999
    : Math.max(50, baseStep.D_other * 5 + 10);
  const fMom = (D: number): number => specificForce(geom, D, Q_us, system) - F_target;

  // Walk a coarse sample first to locate any sign change.
  let lo = Math.max(ITER_TOL, baseStep.D_other * 0.1);
  let hi = dMax;
  let fLo = fMom(lo);
  let fHi = fMom(hi);
  let walks = 0;
  while (fLo * fHi > 0 && walks++ < 30) {
    if (fHi < 0 && !isFinite(geom.maxDepth())) {
      hi = hi * 1.5 + 1;
      fHi = fMom(hi);
    } else {
      lo *= 0.5;
      if (lo < 1e-12) break;
      fLo = fMom(lo);
    }
  }

  let D_other_with_confluence: number;
  if (fLo * fHi > 0) {
    // Couldn't bracket — fall back to the friction-only reach value so the
    // orchestrator still produces a profile point. Diagnostics elsewhere
    // surface the non-convergence.
    D_other_with_confluence = baseStep.D_other;
  } else {
    D_other_with_confluence = bisect(fMom, lo, hi, { tol: ITER_TOL });
  }

  return {
    ...baseStep,
    Q_us,
    lateralMomentum: lateralFx,
    D_other_with_confluence,
  };
}

/* ─── helpers ─────────────────────────────────────────────────────── */

function sumInflows(laterals: Lateral[]): number {
  let s = 0;
  for (const lat of laterals) s += lat.Q;
  return s;
}

/**
 * Net axial momentum flux from inflowing laterals: Σ Q_lat · V_lat · cos(θ).
 * Outflows contribute zero per the LA County WSPG manual. Returns a value in units of
 * Q²/A (length⁴/time²); divide by g to land in F-units (length³).
 */
function lateralMomentumFlux(
  laterals: Lateral[],
  mainGeom: ChannelGeometry,
  system: UnitSystem,
  sectionLookup: ((id: number) => ChannelSection | undefined) | undefined,
): number {
  let sum = 0;
  for (const lat of laterals) {
    if (lat.Q <= 0) continue; // outflow → no momentum into main stream
    const cosTheta = Math.cos((lat.angleDeg * Math.PI) / 180);
    // Math.cos(±π/2) returns ~6e-17 in IEEE 754, not exact zero. Treat
    // anything below sin/cos noise floor as truly perpendicular so we don't
    // produce 1e-14 momentum artefacts on textbook 90° inputs.
    if (Math.abs(cosTheta) < 1e-12) continue;

    const latGeom = lookupLateralGeom(lat, mainGeom, sectionLookup);
    if (!latGeom) continue;

    // Approximate V_lat at the lateral's critical depth for Q_lat. This is
    // the canonical "lateral discharges as a free outfall" assumption used
    // in confluence design — it bounds V_lat conservatively (V at critical
    // is the maximum velocity for sub-critical inflow).
    const Dc_lat = criticalDepth(latGeom, lat.Q, system);
    const A_lat = latGeom.area(Dc_lat);
    if (A_lat <= 0) continue;
    const V_lat = lat.Q / A_lat;

    sum += lat.Q * V_lat * cosTheta;
  }
  return sum;
}

function lookupLateralGeom(
  lat: Lateral,
  mainGeom: ChannelGeometry,
  sectionLookup: ((id: number) => ChannelSection | undefined) | undefined,
): ChannelGeometry | null {
  if (lat.sectionId !== undefined && sectionLookup) {
    const s = sectionLookup(lat.sectionId);
    if (s) {
      try {
        return geometryFor(s);
      } catch {
        return mainGeom;
      }
    }
  }
  return mainGeom;
}
