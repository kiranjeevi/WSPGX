/**
 * Channel Type 3 — covered trapezoidal (a.k.a. RC-box trapezoidal culvert),
 * optionally with piers and an invert cross-fall. Has a ceiling at height H,
 * so the section can run open OR pressurised.
 *
 * Two regimes:
 *
 *   Open (D < H): identical to Type 1 (open trapezoid).
 *
 *   Pressurised (D ≥ H): cross-section is capped at the cover.
 *     A     = H·[bnet + 0.5·H·(ZL+ZR)]                      (constant)
 *     WP    = 2·bnet + H·(slantL + slantR + ZL + ZR + 2·NOP)
 *             (bottom + cover + slanted sides + both faces of each pier)
 *     B     = 0
 *     P     = P_open(D) - P_ghost(D)
 *           where P_ghost = 0.5·(D-H)²·[bnet + (ZL+ZR)·(2H+D)/3]
 *
 * The "ghost" subtraction is the first moment about the water surface of the
 * trapezoidal slug that *would* exist between elevation H and D if the cover
 * weren't there. Subtracting it accounts for water pressure being transmitted
 * to the cover at full intensity rather than diminishing above it. Verified
 * against the open-flow value at the boundary D=H (both terms agree).
 *
 * Depth-from-area inverse:
 *   - If A ≥ A_full → pressurised; depth is ill-defined here, clamp to H.
 *     (Caller should use HGL-derived depth instead.)
 *   - Else → solve the same quadratic as Type 1.
 */

import type { TrapezoidalCovered } from '@/domain/channels';
import type { ChannelGeometry } from './types';

export class TrapezoidalCoveredGeometry implements ChannelGeometry {
  readonly section: TrapezoidalCovered;
  private readonly bnet: number;
  private readonly nop: number;
  private readonly H: number; // channel/cover height
  private readonly zSum: number;
  private readonly slantL: number;
  private readonly slantR: number;
  private readonly cfAreaOffset: number;
  private readonly Afull: number;
  private readonly WPfull: number;

  constructor(section: TrapezoidalCovered) {
    this.section = section;
    this.nop = section.piers?.count ?? 0;
    const bp = section.piers?.avgWidth ?? 0;
    this.bnet = section.baseWidth - this.nop * bp;
    if (this.bnet <= 0) {
      throw new Error(
        `TrapezoidalCovered #${section.id}: bnet = ${this.bnet} (b=${section.baseWidth} - ` +
          `NOP=${this.nop}·bp=${bp}) must be positive`,
      );
    }
    if (section.height <= 0) {
      throw new Error(`TrapezoidalCovered #${section.id}: height must be positive`);
    }
    this.H = section.height;
    this.zSum = section.zL + section.zR;
    this.slantL = Math.sqrt(1 + section.zL * section.zL);
    this.slantR = Math.sqrt(1 + section.zR * section.zR);
    const icf = section.icf ?? 0;
    this.cfAreaOffset = (Math.abs(icf) * this.bnet) / 2;
    this.Afull = this.H * (this.bnet + 0.5 * this.H * this.zSum) - this.cfAreaOffset;
    this.WPfull =
      2 * this.bnet + this.H * (this.slantL + this.slantR + this.zSum + 2 * this.nop);
  }

  area(D: number): number {
    if (D <= 0) return 0;
    if (D >= this.H) return this.Afull;
    return D * (this.bnet + 0.5 * D * this.zSum) - this.cfAreaOffset;
  }

  wettedPerimeter(D: number): number {
    if (D <= 0) return this.bnet;
    if (D >= this.H) return this.WPfull;
    return D * (this.slantL + this.slantR + 2 * this.nop) + this.bnet;
  }

  topWidth(D: number): number {
    if (D <= 0) return this.bnet;
    if (D >= this.H) return 0; // capped — no free surface
    return this.bnet + D * this.zSum;
  }

  hydraulicRadius(D: number): number {
    if (D <= 0) return 0;
    return this.area(D) / this.wettedPerimeter(D);
  }

  hydrostaticPressure(D: number): number {
    if (D <= 0) return 0;
    const popen = 0.5 * D * D * (this.bnet + (D * this.zSum) / 3);
    if (D <= this.H) return popen;
    // Pressurised: subtract the "ghost slug" moment between H and D that doesn't
    // physically exist (cover blocks it).
    const dh = D - this.H;
    const pGhost = 0.5 * dh * dh * (this.bnet + (this.zSum * (2 * this.H + D)) / 3);
    return popen - pGhost;
  }

  depthFromArea(A: number): number {
    if (A <= 0) return 0;
    if (A >= this.Afull) {
      // Pressurised — depth-from-area is ill-defined; clamp to soffit.
      return this.H;
    }
    const Aadj = A + this.cfAreaOffset;
    if (this.zSum === 0) {
      return Aadj / this.bnet;
    }
    const disc = this.bnet * this.bnet + 2 * this.zSum * Aadj;
    return (-this.bnet + Math.sqrt(disc)) / this.zSum;
  }

  fullArea(): number {
    return this.Afull;
  }

  maxDepth(): number {
    return this.H;
  }
}
