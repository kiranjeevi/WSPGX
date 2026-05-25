/**
 * Channel Type 2 — rectangular open channel (or RC box section), optionally
 * with piers and an invert cross-fall.
 *
 * Equations: the LA County WSPG manual (Type 2).
 *
 *   bnet = b - NOP·bp
 *   A    = D·bnet - e·bnet/24             where e is invert cross-fall in inches
 *   WP   = 2D·(1 + NOP) + bnet
 *   B    = bnet                           (top width — vertical walls)
 *   P    = 0.5·bnet·D²                    (cross-fall negligible at engineering tolerance)
 *
 * Cross-fall handling: `icf` is the V-shaped depression at the channel bottom,
 * specified in inches (or cm in metric dialect). The spec presents `e` as
 * inches and divides by 24 to convert "half" of the cross-fall to feet
 * (e/24 = e/(2·12), the average elevation difference between channel center
 * and side). Per the LA County WSPG manual of the manual, this is optional and only
 * applies to Type 2.
 *
 * Depth-from-area inverse (the LA County WSPG manual Type 2):
 *
 *   D = (A + e·bnet/24) / bnet            (algebraic inverse of A formula)
 *
 * (The manual prints `D = (1/bnet)·A + (e·bnet/24)`; that's equivalent to the
 * inverse only when e is interpreted to absorb the bnet factor. We use the
 * algebraic inverse, which round-trips with `area(depth)`.)
 */

import type { RectangularOpen } from '@/domain/channels';
import type { ChannelGeometry } from './types';

export class RectangularOpenGeometry implements ChannelGeometry {
  readonly section: RectangularOpen;
  private readonly bnet: number;
  private readonly nop: number;
  /** Cross-fall area adjustment, expressed in canonical-unit² (ft² or m²). */
  private readonly cfAreaOffset: number;

  constructor(section: RectangularOpen) {
    this.section = section;
    this.nop = section.piers?.count ?? 0;
    const bp = section.piers?.avgWidth ?? 0;
    this.bnet = section.baseWidth - this.nop * bp;
    if (this.bnet <= 0) {
      throw new Error(
        `RectangularOpen #${section.id}: bnet = ${this.bnet} (b=${section.baseWidth} - ` +
          `NOP=${this.nop}·bp=${bp}) must be positive`,
      );
    }
    // icf is in inches (English) or cm (SI), per the manual. The "/24" in the
    // spec is the inches-to-feet half-conversion: e[in]/24 = e/(2·12) [ft].
    // For SI we divide by 200 instead (cm → m, half).
    // We don't know the dialect here; engine layer normalises icf into ft/m
    // before constructing the geometry. So treat icf as already in canonical
    // length units (ft or m) representing HALF the cross-fall depth.
    const icf = section.icf ?? 0; // ≤ 0 by domain convention
    // Area offset = |icf| · bnet / 2 — the V-shaped triangle at channel bottom
    // displaces this much area from the rectangle.
    this.cfAreaOffset = (Math.abs(icf) * this.bnet) / 2;
  }

  area(D: number): number {
    if (D <= 0) return 0;
    return D * this.bnet - this.cfAreaOffset;
  }

  wettedPerimeter(D: number): number {
    if (D <= 0) return this.bnet;
    return 2 * D * (1 + this.nop) + this.bnet;
  }

  topWidth(_D: number): number {
    return this.bnet;
  }

  hydraulicRadius(D: number): number {
    if (D <= 0) return 0;
    return this.area(D) / this.wettedPerimeter(D);
  }

  hydrostaticPressure(D: number): number {
    if (D <= 0) return 0;
    return 0.5 * this.bnet * D * D;
  }

  depthFromArea(A: number): number {
    if (A <= 0) return 0;
    return (A + this.cfAreaOffset) / this.bnet;
  }

  fullArea(): number {
    return Number.POSITIVE_INFINITY;
  }

  maxDepth(): number {
    return Number.POSITIVE_INFINITY;
  }
}
