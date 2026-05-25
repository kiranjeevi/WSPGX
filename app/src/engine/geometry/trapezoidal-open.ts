/**
 * Channel Type 1 — trapezoidal open channel, optionally with piers.
 *
 * Equations: the LA County WSPG manual (Type 1).
 *
 *   bnet = b - NOP·bp                      (base width less pier widths)
 *   A    = D·[bnet + 0.5·D·(ZL+ZR)]
 *   WP   = D·[√(1+ZL²) + √(1+ZR²) + 2·NOP] + bnet
 *   B    = bnet + D·(ZL+ZR)                (top width — derived dA/dD)
 *   P    = 0.5·D²·[bnet + D·(ZL+ZR)/3]     (hydrostatic pressure-area integral)
 *
 * Depth-from-area inverse (the LA County WSPG manual Type 1) is the positive root of the area
 * quadratic:
 *
 *   A = bnet·D + 0.5·(ZL+ZR)·D²
 *   ⇒  0.5·(ZL+ZR)·D² + bnet·D - A = 0
 *   ⇒  D = (-bnet + √(bnet² + 2·(ZL+ZR)·A)) / (ZL+ZR)
 *
 * Degenerate case ZL+ZR = 0 (vertical walls) collapses to D = A / bnet.
 */

import type { TrapezoidalOpen } from '@/domain/channels';
import type { ChannelGeometry } from './types';

export class TrapezoidalOpenGeometry implements ChannelGeometry {
  readonly section: TrapezoidalOpen;
  private readonly bnet: number;
  private readonly nop: number;
  private readonly zSum: number; // ZL + ZR
  private readonly slantL: number; // √(1+ZL²)
  private readonly slantR: number; // √(1+ZR²)

  constructor(section: TrapezoidalOpen) {
    this.section = section;
    this.nop = section.piers?.count ?? 0;
    const bp = section.piers?.avgWidth ?? 0;
    this.bnet = section.baseWidth - this.nop * bp;
    if (this.bnet <= 0) {
      throw new Error(
        `TrapezoidalOpen #${section.id}: bnet = ${this.bnet} (b=${section.baseWidth} - ` +
          `NOP=${this.nop}·bp=${bp}) must be positive`,
      );
    }
    this.zSum = section.zL + section.zR;
    this.slantL = Math.sqrt(1 + section.zL * section.zL);
    this.slantR = Math.sqrt(1 + section.zR * section.zR);
  }

  area(D: number): number {
    if (D <= 0) return 0;
    return D * (this.bnet + 0.5 * D * this.zSum);
  }

  wettedPerimeter(D: number): number {
    if (D <= 0) return this.bnet;
    return D * (this.slantL + this.slantR + 2 * this.nop) + this.bnet;
  }

  topWidth(D: number): number {
    if (D <= 0) return this.bnet;
    return this.bnet + D * this.zSum;
  }

  hydraulicRadius(D: number): number {
    if (D <= 0) return 0;
    return this.area(D) / this.wettedPerimeter(D);
  }

  hydrostaticPressure(D: number): number {
    if (D <= 0) return 0;
    return 0.5 * D * D * (this.bnet + (D * this.zSum) / 3);
  }

  depthFromArea(A: number): number {
    if (A <= 0) return 0;
    if (this.zSum === 0) {
      // Pure rectangle.
      return A / this.bnet;
    }
    const disc = this.bnet * this.bnet + 2 * this.zSum * A;
    return (-this.bnet + Math.sqrt(disc)) / this.zSum;
  }

  fullArea(): number {
    return Number.POSITIVE_INFINITY;
  }

  maxDepth(): number {
    return Number.POSITIVE_INFINITY;
  }
}
