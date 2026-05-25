/**
 * Shared geometry kernel for irregular cross sections (Channel Types 5 and 6).
 * Knows nothing about which `ChannelSection` discriminator it serves — the
 * thin wrappers (`IrregularOpenGeometry`, `IrregularCoveredGeometry`) plug
 * the right parameters in and expose the `ChannelGeometry` interface.
 */

import type { Pt, IrregularPiers } from '@/domain/channels';
import {
  edges,
  clippedArea,
  clippedFirstMoment,
  clippedTopWidth,
  clippedWettedPerimeter,
} from './polygon';
import { bisect } from './iteration';

interface PierData {
  bp: number;
  baseHeights: number[];
}

export interface IrregularShapeOpts {
  id: number;
  points: Pt[];
  piers?: IrregularPiers;
  /** True for Type 6 (covered) — includes the closing edge as a wall. */
  closed: boolean;
  /** Maximum admissible depth above invert. */
  dMax: number;
}

export class IrregularShape {
  readonly dMax: number;
  private readonly yMin: number;
  private readonly edgeList: Array<[Pt, Pt]>;
  private readonly piers: PierData | null;

  constructor(opts: IrregularShapeOpts) {
    if (opts.points.length < 3) {
      throw new Error(`Irregular #${opts.id}: need ≥3 points, got ${opts.points.length}`);
    }
    if (opts.dMax <= 0) {
      throw new Error(
        `Irregular #${opts.id}: dMax ${opts.dMax} ≤ 0 — points may be degenerate`,
      );
    }
    this.dMax = opts.dMax;
    this.yMin = Math.min(...opts.points.map((p) => p.y));
    this.edgeList = edges(opts.points, opts.closed);
    if (opts.piers && opts.piers.count > 0) {
      if (opts.piers.baseHeights.length !== opts.piers.count) {
        throw new Error(
          `Irregular #${opts.id}: pier baseHeights count ` +
            `(${opts.piers.baseHeights.length}) must equal piers.count (${opts.piers.count})`,
        );
      }
      this.piers = { bp: opts.piers.avgWidth, baseHeights: opts.piers.baseHeights };
    } else {
      this.piers = null;
    }
  }

  /** Convert depth-above-invert to absolute Y elevation. */
  private yws(D: number): number {
    return this.yMin + D;
  }

  area(D: number): number {
    if (D <= 0) return 0;
    const Dc = Math.min(D, this.dMax);
    const yws = this.yws(Dc);
    let A = clippedArea(this.edgeList, yws);
    if (this.piers) {
      const { bp, baseHeights } = this.piers;
      for (const yp of baseHeights) {
        const h = Math.max(0, yws - yp);
        A -= bp * h;
      }
    }
    return A;
  }

  wettedPerimeter(D: number): number {
    if (D <= 0) return 0;
    const Dc = Math.min(D, this.dMax);
    const yws = this.yws(Dc);
    let WP = clippedWettedPerimeter(this.edgeList, yws);
    if (this.piers) {
      const { baseHeights } = this.piers;
      for (const yp of baseHeights) {
        const h = Math.max(0, yws - yp);
        WP += 2 * h;
      }
    }
    return WP;
  }

  topWidth(D: number): number {
    if (D <= 0 || D >= this.dMax) return 0;
    const yws = this.yws(D);
    let B = clippedTopWidth(this.edgeList, yws);
    if (this.piers) {
      const { bp, baseHeights } = this.piers;
      for (const yp of baseHeights) {
        if (yws > yp) B -= bp;
      }
    }
    return Math.max(0, B);
  }

  hydraulicRadius(D: number): number {
    if (D <= 0) return 0;
    const wp = this.wettedPerimeter(D);
    if (wp <= 0) return 0;
    return this.area(D) / wp;
  }

  hydrostaticPressure(D: number): number {
    if (D <= 0) return 0;
    const Dc = Math.min(D, this.dMax);
    const yws = this.yws(Dc);
    let P = clippedFirstMoment(this.edgeList, yws);
    if (this.piers) {
      const { bp, baseHeights } = this.piers;
      for (const yp of baseHeights) {
        const h = Math.max(0, yws - yp);
        P -= 0.5 * bp * h * h;
      }
    }
    return P;
  }

  depthFromArea(A: number): number {
    if (A <= 0) return 0;
    const Afull = this.area(this.dMax);
    if (A >= Afull) return this.dMax;
    return bisect((D) => this.area(D) - A, 0, this.dMax, { tol: 1e-8 });
  }
}
