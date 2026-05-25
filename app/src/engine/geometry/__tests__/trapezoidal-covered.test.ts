import { describe, it, expect } from 'vitest';
import { TrapezoidalCoveredGeometry } from '../trapezoidal-covered';
import type { TrapezoidalCovered } from '@/domain/channels';

const make = (overrides: Partial<TrapezoidalCovered> = {}): TrapezoidalCovered => ({
  id: 1,
  kind: 'trapezoidal-covered',
  baseWidth: 4,
  height: 3,
  zL: 1,
  zR: 1,
  ...overrides,
});

describe('TrapezoidalCoveredGeometry', () => {
  const g = new TrapezoidalCoveredGeometry(make());

  describe('open mode (D < H)', () => {
    it('A matches Type 1 formula', () => {
      // D=2, b=4, ZL=ZR=1: A = 2·(4 + 0.5·2·2) = 12
      expect(g.area(2)).toBeCloseTo(12, 10);
    });

    it('WP matches Type 1 formula', () => {
      // 2·(√2 + √2) + 4
      expect(g.wettedPerimeter(2)).toBeCloseTo(4 * Math.SQRT2 + 4, 10);
    });

    it('B is open-water top width', () => {
      expect(g.topWidth(2)).toBe(8);
    });

    it('P matches Type 1 formula', () => {
      expect(g.hydrostaticPressure(2)).toBeCloseTo(32 / 3, 10);
    });
  });

  describe('at the cover (D = H = 3)', () => {
    it('A_full = H·(b + 0.5·H·(ZL+ZR)) = 3·(4+3) = 21', () => {
      expect(g.area(3)).toBeCloseTo(21, 10);
      expect(g.fullArea()).toBeCloseTo(21, 10);
    });

    it('WP_full = 2·b + H·(slants + ZL+ZR) = 8 + 3·(2√2 + 2)', () => {
      expect(g.wettedPerimeter(3)).toBeCloseTo(8 + 3 * (2 * Math.SQRT2 + 2), 10);
    });

    it('B = 0 once capped', () => {
      expect(g.topWidth(3)).toBe(0);
    });

    it('open and pressurised P agree at the boundary', () => {
      // Compute open formula at D=H=3 directly
      const popen = 0.5 * 9 * (4 + (3 * 2) / 3);
      expect(g.hydrostaticPressure(3)).toBeCloseTo(popen, 10);
    });
  });

  describe('pressurised (D > H)', () => {
    it('A clamped at A_full', () => {
      expect(g.area(5)).toBeCloseTo(21, 10);
    });

    it('WP clamped at WP_full', () => {
      expect(g.wettedPerimeter(5)).toBeCloseTo(8 + 3 * (2 * Math.SQRT2 + 2), 10);
    });

    it('B = 0', () => {
      expect(g.topWidth(5)).toBe(0);
    });

    it('depthFromArea clamps to H when A ≥ A_full', () => {
      expect(g.depthFromArea(21)).toBeCloseTo(3, 10);
      expect(g.depthFromArea(50)).toBeCloseTo(3, 10);
    });

    it('pressure increases monotonically above the cover', () => {
      const p3 = g.hydrostaticPressure(3);
      const p4 = g.hydrostaticPressure(4);
      const p5 = g.hydrostaticPressure(5);
      expect(p4).toBeGreaterThan(p3);
      expect(p5).toBeGreaterThan(p4);
    });
  });

  describe('rectangular cover (Z=0)', () => {
    const r = new TrapezoidalCoveredGeometry(
      make({ baseWidth: 10, zL: 0, zR: 0, height: 5 }),
    );

    it('A_full = b·H = 50', () => {
      expect(r.fullArea()).toBeCloseTo(50, 10);
    });

    it('WP_full = 2·(b + H) (rectangular box, no piers)', () => {
      // 2·b + H·(1+1+0+0+0) = 2·10 + 5·2 = 30
      expect(r.wettedPerimeter(5)).toBeCloseTo(30, 10);
    });

    it('open mode P = 0.5·b·D²', () => {
      expect(r.hydrostaticPressure(3)).toBeCloseTo(0.5 * 10 * 9, 10);
    });
  });

  it('throws on bnet ≤ 0', () => {
    expect(() =>
      new TrapezoidalCoveredGeometry(make({ baseWidth: 1, piers: { count: 2, avgWidth: 1 } })),
    ).toThrow(/bnet/);
  });

  it('throws on non-positive height', () => {
    expect(() => new TrapezoidalCoveredGeometry(make({ height: 0 }))).toThrow(/height/);
  });
});
