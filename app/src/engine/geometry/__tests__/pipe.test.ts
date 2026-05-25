import { describe, it, expect } from 'vitest';
import { PipeGeometry } from '../pipe';
import type { PipeSection } from '@/domain/channels';

const make = (overrides: Partial<PipeSection> = {}): PipeSection => ({
  id: 1,
  kind: 'pipe',
  diameter: 4, // R = 2
  count: 1,
  ...overrides,
});

describe('PipeGeometry', () => {
  describe('single barrel, R = 2 (D2 = 4)', () => {
    const g = new PipeGeometry(make({ diameter: 4 }));
    const R = 2;

    it('full pipe: A = π·R²', () => {
      expect(g.area(4)).toBeCloseTo(Math.PI * R * R, 10);
      expect(g.fullArea()).toBeCloseTo(Math.PI * R * R, 10);
    });

    it('full pipe: WP = 2π·R', () => {
      expect(g.wettedPerimeter(4)).toBeCloseTo(2 * Math.PI * R, 10);
    });

    it('full pipe: B = 0', () => {
      expect(g.topWidth(4)).toBe(0);
    });

    it('full pipe: P = (D-R)·π·R² = 2·π·4 = 8π at D=2R', () => {
      expect(g.hydrostaticPressure(4)).toBeCloseTo(R * Math.PI * R * R, 10);
    });

    it('half full (D = R): A = π·R²/2', () => {
      expect(g.area(R)).toBeCloseTo((Math.PI * R * R) / 2, 10);
    });

    it('half full: WP = π·R', () => {
      expect(g.wettedPerimeter(R)).toBeCloseTo(Math.PI * R, 10);
    });

    it('half full: B = 2R', () => {
      expect(g.topWidth(R)).toBeCloseTo(2 * R, 10);
    });

    it('half full: P = 2·R³/3 (semicircle centroid 4R/3π below WS)', () => {
      // P = A · (yws - ycentroid) = (πR²/2) · (4R/(3π)) = 2R³/3
      expect(g.hydrostaticPressure(R)).toBeCloseTo((2 * R * R * R) / 3, 10);
    });

    it('depthFromArea round-trips at half full', () => {
      const a = g.area(R);
      expect(g.depthFromArea(a)).toBeCloseTo(R, 6);
    });

    it('depthFromArea round-trips at quarter depth', () => {
      const D = 1;
      const a = g.area(D);
      expect(g.depthFromArea(a)).toBeCloseTo(D, 6);
    });

    it('depthFromArea clamps to D2 when A >= full', () => {
      expect(g.depthFromArea(Math.PI * R * R)).toBe(4);
      expect(g.depthFromArea(100)).toBe(4);
    });

    it('zero / negative depth → zero quantities', () => {
      expect(g.area(0)).toBe(0);
      expect(g.wettedPerimeter(0)).toBe(0);
      expect(g.topWidth(0)).toBe(0);
      expect(g.hydraulicRadius(0)).toBe(0);
      expect(g.hydrostaticPressure(0)).toBe(0);
      expect(g.depthFromArea(0)).toBe(0);
    });

    it('topWidth at full = 0', () => {
      expect(g.topWidth(4)).toBe(0);
    });

    it('maxDepth = D2', () => {
      expect(g.maxDepth()).toBe(4);
    });
  });

  describe('multi-barrel (count=2)', () => {
    const g = new PipeGeometry(make({ diameter: 4, count: 2 }));
    const R = 2;

    it('A multiplied by count', () => {
      expect(g.area(4)).toBeCloseTo(2 * Math.PI * R * R, 10);
    });

    it('WP multiplied by count', () => {
      expect(g.wettedPerimeter(4)).toBeCloseTo(2 * 2 * Math.PI * R, 10);
    });

    it('B multiplied by count', () => {
      expect(g.topWidth(R)).toBeCloseTo(2 * 2 * R, 10);
    });

    it('depthFromArea divides by count before inversion', () => {
      const halfFullA = 2 * (Math.PI * R * R) / 2;
      expect(g.depthFromArea(halfFullA)).toBeCloseTo(R, 6);
    });
  });

  describe('validation', () => {
    it('throws on non-positive diameter', () => {
      expect(() => new PipeGeometry(make({ diameter: 0 }))).toThrow(/diameter/);
    });

    it('throws on count < 1', () => {
      expect(() => new PipeGeometry(make({ count: 0 }))).toThrow(/count/);
    });
  });
});
