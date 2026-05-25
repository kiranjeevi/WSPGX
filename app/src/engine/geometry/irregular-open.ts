/**
 * Channel Type 5 — irregular open cross section, optionally with piers.
 *
 * Geometry per the LA County WSPG manual (Type 5). Implementation uses polygon-clip
 * primitives in `./polygon.ts` and applies pier corrections on top.
 *
 * Vertex order: counter-clockwise viewed from upstream, starting at minimum-X
 * (with tie broken by max-Y per the LA County WSPG manual). This means P_1 is at the upper-left
 * and P_n is at the upper-right (for a typical bowl-shaped section); the
 * implicit P_n → P_1 segment is the OPEN top and is NOT a wall.
 *
 * The invert is at Y_min (the lowest vertex). Maximum admissible depth is
 * Y_max - Y_min where Y_max is the lower of Y_1, Y_n (whichever bank
 * overtops first). Above that the section is overtopped — the manual flags
 * this as an error; we clamp to that ceiling.
 *
 * Depth-from-area uses bisection on the partial-fill area function.
 */

import type { IrregularOpen } from '@/domain/channels';
import type { ChannelGeometry } from './types';
import { IrregularShape } from './irregular-shape';

export class IrregularOpenGeometry implements ChannelGeometry {
  readonly section: IrregularOpen;
  private readonly shape: IrregularShape;

  constructor(section: IrregularOpen) {
    this.section = section;
    // dMax for OPEN sections is the lower of the two end-bank elevations
    // above the invert (the channel overtops at the lower bank).
    const yLeft = section.points[0]?.y;
    const yRight = section.points[section.points.length - 1]?.y;
    if (yLeft === undefined || yRight === undefined) {
      throw new Error(`IrregularOpen #${section.id}: empty point list`);
    }
    const yMin = Math.min(...section.points.map((p) => p.y));
    const dMax = Math.min(yLeft, yRight) - yMin;
    this.shape = new IrregularShape({
      id: section.id,
      points: section.points,
      piers: section.piers,
      closed: false,
      dMax,
    });
  }

  area(D: number): number {
    return this.shape.area(D);
  }

  wettedPerimeter(D: number): number {
    return this.shape.wettedPerimeter(D);
  }

  topWidth(D: number): number {
    return this.shape.topWidth(D);
  }

  hydraulicRadius(D: number): number {
    return this.shape.hydraulicRadius(D);
  }

  hydrostaticPressure(D: number): number {
    return this.shape.hydrostaticPressure(D);
  }

  depthFromArea(A: number): number {
    return this.shape.depthFromArea(A);
  }

  fullArea(): number {
    // Open section overtops above dMax — flow area is unbounded in that sense.
    return Number.POSITIVE_INFINITY;
  }

  maxDepth(): number {
    return this.shape.dMax;
  }
}
