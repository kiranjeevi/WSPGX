/**
 * Minor (local) energy losses in WSPG channels (the LA County WSPG manual
 * and the LA County WSPG manual). All losses are expressed in head units (ft / m) so they slot
 * directly into the Bernoulli right-hand side as `Σ h_minor`.
 *
 *   Angle-point loss (covered conduits with abrupt direction change ≤15°):
 *       h_ap = 0.0033 · |Θ_deg| · HV
 *
 *   Bend loss (length-bearing element with curve angle Δ over length L):
 *       h_bend = 0.2 · HV · |Δ_deg| / 90
 *
 *   Manhole loss (pressure flow only, N manholes in the reach):
 *       h_mh = 0.05 · HV · N
 *     Open flow: returns 0 (manholes don't disturb a free surface enough
 *     to warrant a head loss in the LA County WSPG manual model).
 *
 *   Transition loss (gradual contraction or expansion, TS element):
 *       h_tr = K · |HV2 - HV1|
 *     where K = 0.1 (expansion, HV2 < HV1) or K = 0.3 (contraction).
 *     The asymmetry reflects the larger separation losses on contraction.
 *
 *   Wall / bridge entrance loss (sudden contraction, WE / BE elements):
 *       h_we = K_c · HV_d/s   (typical K_c = 0.5 for sharp-edged inlet)
 *     The d/s velocity head is used because that's where the streamlines
 *     have re-established. Ke is provided per element (defaults to 0.5).
 *
 *   Wall / bridge exit loss (sudden expansion, WX / BX elements):
 *       h_wx = K_e · |HV_u/s - HV_d/s|   (typical K_e = 1.0 — full velocity
 *                                          head dissipated)
 *
 * All formulas take the velocity head from the side of the loss where the
 * dissipation occurs and an angular or count parameter from the geometry.
 * Returning 0 for non-applicable cases keeps call sites simple (always sum,
 * no special-casing).
 */

export interface AnglePointLoss {
  /** Abrupt angle change in degrees, ≤15° per the LA County WSPG manual (we don't enforce — the
   *  validator does). */
  thetaDeg: number;
  /** Velocity head at the angle point (typically the d/s side). */
  HV: number;
}

export function anglePointLoss(args: AnglePointLoss): number {
  return 0.0033 * Math.abs(args.thetaDeg) * args.HV;
}

export interface BendLoss {
  /** Total curve angle across the reach, degrees (signed; we use absolute). */
  deltaDeg: number;
  HV: number;
}

export function bendLoss(args: BendLoss): number {
  return (0.2 * args.HV * Math.abs(args.deltaDeg)) / 90;
}

export interface ManholeLoss {
  N: number;
  HV: number;
  /**
   * True if the reach is running full (pressurised). The 0.05·HV·N factor
   * applies only to pressure flow per the manual; open flow returns 0.
   */
  pressureFlow: boolean;
}

export function manholeLoss(args: ManholeLoss): number {
  if (!args.pressureFlow) return 0;
  return 0.05 * args.HV * args.N;
}

export interface TransitionLoss {
  HV1: number; // u/s velocity head
  HV2: number; // d/s velocity head
  /**
   * Override the contraction / expansion coefficient. Default behaviour:
   *   HV2 > HV1 (accelerating, contraction) → K = 0.3
   *   HV2 < HV1 (decelerating, expansion)   → K = 0.1
   * Equal velocity heads → 0 loss regardless.
   */
  Kc?: number;
  Ke?: number;
}

export function transitionLoss(args: TransitionLoss): number {
  const dh = args.HV2 - args.HV1;
  if (dh === 0) return 0;
  const contracting = dh > 0;
  const K = contracting ? args.Kc ?? 0.3 : args.Ke ?? 0.1;
  return K * Math.abs(dh);
}

export interface WallEntranceLoss {
  /** u/s velocity head (typically the approach pool / larger section). */
  HV1: number;
  /** d/s velocity head (typically the smaller conduit). */
  HV2: number;
  /**
   * Contraction coefficient. Default 0.5 (sharp-edged inlet) per WSPG
   * the LA County WSPG manual.
   */
  Kc?: number;
}

/**
 * Sudden-contraction (wall entrance) head loss, energy-equation form per
 * the LA County WSPG manual:
 *
 *   h_we = K_c · |HV2 - HV1|
 *
 * The equivalent momentum-balance form (used for the lower-stage profile
 * when D < conduit height) is implemented in the wall-entrance analyzer
 * (Slice D), not here.
 */
export function wallEntranceLoss(args: WallEntranceLoss): number {
  return (args.Kc ?? 0.5) * Math.abs(args.HV2 - args.HV1);
}

export interface WallExitLoss {
  /** u/s velocity head (smaller section). */
  HV1: number;
  /** d/s velocity head (larger section / pool). */
  HV2: number;
  /**
   * Expansion coefficient. Default 1.0 (full ΔHV dissipated) per WSPG
   * the LA County WSPG manual.
   */
  Ke?: number;
}

/**
 * Sudden-expansion (wall exit) head loss per the LA County WSPG manual:
 *
 *   h_wx = K_e · |HV1 - HV2|
 */
export function wallExitLoss(args: WallExitLoss): number {
  return (args.Ke ?? 1.0) * Math.abs(args.HV1 - args.HV2);
}
