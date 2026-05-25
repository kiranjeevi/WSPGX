/**
 * Channel Type 4 — circular pipe(s). One or more parallel pipes of the same
 * diameter. The hydraulic primitives are computed for ONE barrel, then the
 * result is multiplied by the barrel count for the section as a whole.
 *
 * Equations (one barrel of radius R, depth D measured from invert):
 *
 *   Full (D ≥ 2R):
 *     A   = π·R²
 *     WP  = 2π·R
 *     B   = 0
 *     P   = (D - R)·π·R²
 *
 *   Partial (0 < D < 2R):
 *     Let h = D - R                       (vertical distance of WS above center)
 *     A   = h·√(R² - h²) + R²·arcsin(h/R) + π·R²/2
 *           [equivalent to manual's:
 *            (D-R)·√(2RD - D²) + (πR²/180)·arcsin((D-R)/R)_deg + πR²/2]
 *     WP  = (πR/90)·arccos((R-D)/R)_deg
 *           [equivalent to: 2R·arccos((R-D)/R)_rad]
 *     B   = 2·√(R² - h²)
 *     P   = (R³/3)·{[C² - 2C + 3]·√(2C - C²) + (π/2)·(C-1)·[90 + arcsin(C-1)_deg]}
 *           where C = D/R
 *
 * Multi-barrel: A_total = count·A_per, WP_total = count·WP_per, etc.
 *
 * Depth-from-area inversion uses bisection on a single barrel; the caller
 * divides total A by `count` before inversion.
 */

import type { PipeSection } from '@/domain/channels';
import type { ChannelGeometry } from './types';
import { bisect } from './iteration';

export class PipeGeometry implements ChannelGeometry {
  readonly section: PipeSection;
  private readonly R: number;
  private readonly D2: number; // diameter
  private readonly count: number;
  private readonly Afull1: number; // full area of ONE barrel
  private readonly WPfull1: number;

  constructor(section: PipeSection) {
    this.section = section;
    if (section.diameter <= 0) {
      throw new Error(`Pipe #${section.id}: diameter must be positive`);
    }
    if (section.count < 1) {
      throw new Error(`Pipe #${section.id}: count must be ≥ 1`);
    }
    this.R = section.diameter / 2;
    this.D2 = section.diameter;
    this.count = section.count;
    this.Afull1 = Math.PI * this.R * this.R;
    this.WPfull1 = 2 * Math.PI * this.R;
  }

  area(D: number): number {
    if (D <= 0) return 0;
    if (D >= this.D2) return this.count * this.Afull1;
    const h = D - this.R;
    const root = Math.sqrt(Math.max(0, this.R * this.R - h * h));
    const a1 = h * root + this.R * this.R * Math.asin(h / this.R) + 0.5 * this.Afull1;
    return this.count * a1;
  }

  wettedPerimeter(D: number): number {
    if (D <= 0) return 0;
    if (D >= this.D2) return this.count * this.WPfull1;
    // Subtended angle (radians) of the wetted arc, measured from circle center.
    // For D from invert: cos(θ/2) = (R-D)/R, so θ = 2·arccos((R-D)/R).
    const theta = 2 * Math.acos((this.R - D) / this.R);
    return this.count * this.R * theta;
  }

  topWidth(D: number): number {
    if (D <= 0 || D >= this.D2) return 0;
    const h = D - this.R;
    const halfChord = Math.sqrt(Math.max(0, this.R * this.R - h * h));
    // Combined top width across all barrels (parallel barrels add).
    return this.count * 2 * halfChord;
  }

  hydraulicRadius(D: number): number {
    if (D <= 0) return 0;
    const wp = this.wettedPerimeter(D);
    if (wp <= 0) return 0;
    return this.area(D) / wp;
  }

  hydrostaticPressure(D: number): number {
    if (D <= 0) return 0;
    if (D >= this.D2) {
      return this.count * (D - this.R) * this.Afull1;
    }
    const C = D / this.R;
    // Manual's expression (radian-clean form):
    //   P = (R³/3) · { (C² - 2C + 3) · √(2C - C²)
    //                + (π/2)·(C-1)·[π/2 + arcsin(C-1)] }
    // The "[90 + ARCSIN(C-1)]" with degree-arcsin is, after multiplying by
    // (π/2), the same as adding π/2 to arcsin(C-1) in radians.
    const root = Math.sqrt(Math.max(0, 2 * C - C * C));
    const term1 = (C * C - 2 * C + 3) * root;
    const term2 = (Math.PI / 2) * (C - 1) * (Math.PI / 2 + Math.asin(C - 1));
    const p1 = (this.R * this.R * this.R / 3) * (term1 + term2);
    return this.count * p1;
  }

  depthFromArea(A: number): number {
    if (A <= 0) return 0;
    const Atotal = A;
    if (Atotal >= this.count * this.Afull1) {
      // Pressurised — depth-from-area is ill-defined; clamp to soffit.
      return this.D2;
    }
    const Aper = Atotal / this.count;
    return bisect((D) => this.areaSingle(D) - Aper, 0, this.D2, { tol: 1e-8 });
  }

  fullArea(): number {
    return this.count * this.Afull1;
  }

  maxDepth(): number {
    return this.D2;
  }

  /** Wetted area of a single barrel — needed by depthFromArea bisection. */
  private areaSingle(D: number): number {
    if (D <= 0) return 0;
    if (D >= this.D2) return this.Afull1;
    const h = D - this.R;
    const root = Math.sqrt(Math.max(0, this.R * this.R - h * h));
    return h * root + this.R * this.R * Math.asin(h / this.R) + 0.5 * this.Afull1;
  }
}
