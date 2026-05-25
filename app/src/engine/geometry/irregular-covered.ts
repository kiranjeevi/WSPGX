/**
 * Channel Type 6 — irregular covered cross section, optionally with piers.
 *
 * Identical to Type 5 (irregular open) for D ≤ Y_max - Y_min, but with the
 * P_n → P_1 closing edge present (the cover/lid). Above the cover the section
 * is pressurised: A and WP are clamped at the full-polygon values, top width
 * is zero, and pressure extends linearly per the manual:
 *
 *   P(D > D_max) = P_open(D_max) + (D - D_max) · A_full
 *
 * Pier corrections in the pressurised regime: piers extend full height, so
 * each pier's full-height (Y_max - Y_P) contribution is captured by the
 * P_open(D_max) call — the linear extension above the cover just adds the
 * "slug" (D - D_max) · A_full.
 *
 * Depth-from-area:
 *   - A ≥ A_full → pressurised; depth is ill-defined here, clamp to D_max.
 *   - Else → bisection on the partial-fill area function.
 */

import type { IrregularCovered } from '@/domain/channels';
import type { ChannelGeometry } from './types';
import { IrregularShape } from './irregular-shape';

export class IrregularCoveredGeometry implements ChannelGeometry {
  readonly section: IrregularCovered;
  private readonly shape: IrregularShape;
  private readonly Afull: number;
  private readonly WPfull: number;
  private readonly Pfull: number;
  private readonly dMax: number;

  constructor(section: IrregularCovered) {
    this.section = section;
    if (section.points.length === 0) {
      throw new Error(`IrregularCovered #${section.id}: empty point list`);
    }
    const yMin = Math.min(...section.points.map((p) => p.y));
    const yMax = Math.max(...section.points.map((p) => p.y));
    const dMax = yMax - yMin;
    this.shape = new IrregularShape({
      id: section.id,
      points: section.points,
      piers: section.piers,
      closed: true,
      dMax,
    });
    this.dMax = dMax;
    this.Afull = this.shape.area(dMax);
    this.WPfull = this.shape.wettedPerimeter(dMax);
    this.Pfull = this.shape.hydrostaticPressure(dMax);
  }

  area(D: number): number {
    if (D <= 0) return 0;
    if (D >= this.dMax) return this.Afull;
    return this.shape.area(D);
  }

  wettedPerimeter(D: number): number {
    if (D <= 0) return 0;
    if (D >= this.dMax) return this.WPfull;
    return this.shape.wettedPerimeter(D);
  }

  topWidth(D: number): number {
    if (D <= 0 || D >= this.dMax) return 0;
    return this.shape.topWidth(D);
  }

  hydraulicRadius(D: number): number {
    if (D <= 0) return 0;
    const wp = this.wettedPerimeter(D);
    if (wp <= 0) return 0;
    return this.area(D) / wp;
  }

  hydrostaticPressure(D: number): number {
    if (D <= 0) return 0;
    if (D <= this.dMax) return this.shape.hydrostaticPressure(D);
    return this.Pfull + (D - this.dMax) * this.Afull;
  }

  depthFromArea(A: number): number {
    if (A <= 0) return 0;
    if (A >= this.Afull) return this.dMax;
    return this.shape.depthFromArea(A);
  }

  fullArea(): number {
    return this.Afull;
  }

  maxDepth(): number {
    return this.dMax;
  }
}
