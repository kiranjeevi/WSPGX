/**
 * Channel geometry primitives — area, wetted perimeter, hydraulic radius,
 * top width, hydrostatic pressure, depth-from-area inversion.
 *
 * All inputs and outputs are in canonical units (ft for English / m for SI).
 * Per the LA County WSPG manual, depth `D` is measured from the channel invert
 * (lowest point) up to the water surface.
 */

import type { ChannelSection } from '@/domain/channels';

/**
 * Closed-form (or iterative) channel-geometry functions for one section type.
 * One implementation per `ChannelSection['kind']`; dispatched by the factory
 * `geometryFor(section)` in ./index.ts.
 *
 * The instance is bound to a specific section, so all methods only take depth.
 */
export interface ChannelGeometry {
  readonly section: ChannelSection;

  /** the LA County WSPG manual — wetted cross-sectional area at depth D. */
  area(D: number): number;

  /** the LA County WSPG manual — wetted perimeter at depth D. */
  wettedPerimeter(D: number): number;

  /** Top width of water surface at depth D. Used for critical depth (B = dA/dD). */
  topWidth(D: number): number;

  /** Hydraulic radius A / WP. Convenience; null guard at D ≈ 0. */
  hydraulicRadius(D: number): number;

  /**
   * the LA County WSPG manual — first moment of submerged area about the water surface,
   * i.e. the hydrostatic pressure-area integral used in the momentum function
   * P + Q²/(g·A). Sometimes called the "centroidal moment" of the wetted area.
   */
  hydrostaticPressure(D: number): number;

  /**
   * the LA County WSPG manual — invert depth-from-area inverse. Closed-form where possible
   * (Types 1, 2, full Types 3/4/6), bisection otherwise (partial Type 4, all
   * of Types 5/6 below cover).
   *
   * Returns the open-channel depth corresponding to the given wetted area.
   * For pressurized closed sections (A ≥ Afull), depth is undefined here —
   * callers should use HGL-derived depth (D = HGL - invert) instead.
   */
  depthFromArea(A: number): number;

  /**
   * Total internal cross-section area when running full / under pressure.
   * Returns Infinity for open-top sections. Used by callers to detect when
   * a pressurized depth-from-area is ill-defined.
   */
  fullArea(): number;

  /**
   * Maximum admissible flow depth — height of the closed section, or the
   * y-range of an irregular open section, etc. For genuinely open sections
   * (no cover), returns Infinity.
   */
  maxDepth(): number;
}
