import { describe, it, expect } from 'vitest';
import { TrapezoidalOpenGeometry } from '../trapezoidal-open';
import type { TrapezoidalOpen } from '@/domain/channels';

const make = (overrides: Partial<TrapezoidalOpen> = {}): TrapezoidalOpen => ({
  id: 1,
  kind: 'trapezoidal-open',
  baseWidth: 10,
  zL: 0,
  zR: 0,
  ...overrides,
});

describe('TrapezoidalOpenGeometry', () => {
  describe('rectangular degenerate (Z=0)', () => {
    const g = new TrapezoidalOpenGeometry(make({ baseWidth: 10, zL: 0, zR: 0 }));

    it('A = D·b', () => {
      expect(g.area(4)).toBeCloseTo(40, 10);
    });

    it('WP = 2D + b (no piers)', () => {
      expect(g.wettedPerimeter(4)).toBeCloseTo(18, 10);
    });

    it('B = b', () => {
      expect(g.topWidth(4)).toBe(10);
    });

    it('R = A/WP', () => {
      expect(g.hydraulicRadius(4)).toBeCloseTo(40 / 18, 10);
    });

    it('P = 0.5·b·D²', () => {
      expect(g.hydrostaticPressure(4)).toBeCloseTo(0.5 * 10 * 16, 10);
    });

    it('depthFromArea round-trips', () => {
      expect(g.depthFromArea(40)).toBeCloseTo(4, 10);
    });
  });

  describe('symmetric trapezoid b=4, Z=1, D=2', () => {
    const g = new TrapezoidalOpenGeometry(make({ baseWidth: 4, zL: 1, zR: 1 }));

    it('A = D·(b + 0.5·D·(ZL+ZR))', () => {
      // 2·(4 + 0.5·2·2) = 2·6 = 12
      expect(g.area(2)).toBeCloseTo(12, 10);
    });

    it('WP = D·(slantL+slantR) + b', () => {
      // 2·(√2 + √2) + 4 = 4√2 + 4
      expect(g.wettedPerimeter(2)).toBeCloseTo(4 * Math.SQRT2 + 4, 10);
    });

    it('B = b + D·(ZL+ZR) = 4 + 4 = 8', () => {
      expect(g.topWidth(2)).toBe(8);
    });

    it('P = 0.5·D²·(b + D·(ZL+ZR)/3) = 32/3', () => {
      expect(g.hydrostaticPressure(2)).toBeCloseTo(32 / 3, 10);
    });

    it('depthFromArea(12) === 2', () => {
      expect(g.depthFromArea(12)).toBeCloseTo(2, 8);
    });
  });

  describe('with piers', () => {
    const g = new TrapezoidalOpenGeometry(
      make({ baseWidth: 10, zL: 0, zR: 0, piers: { count: 2, avgWidth: 1 } }),
    );

    it('bnet = b - NOP·bp; A = D·bnet', () => {
      // bnet = 10 - 2·1 = 8; A = 4·8 = 32
      expect(g.area(4)).toBeCloseTo(32, 10);
    });

    it('WP = D·(slants + 2·NOP) + bnet', () => {
      // slantL=slantR=1; D·(1+1+2·2) + 8 = 4·6 + 8 = 32
      expect(g.wettedPerimeter(4)).toBeCloseTo(32, 10);
    });
  });

  it('throws on bnet ≤ 0', () => {
    expect(() =>
      new TrapezoidalOpenGeometry(make({ baseWidth: 1, piers: { count: 2, avgWidth: 1 } })),
    ).toThrow(/bnet/);
  });

  it('zero depth gives zero area, baseline WP', () => {
    const g = new TrapezoidalOpenGeometry(make({ baseWidth: 5 }));
    expect(g.area(0)).toBe(0);
    expect(g.wettedPerimeter(0)).toBe(5);
    expect(g.hydraulicRadius(0)).toBe(0);
  });

  it('open section: fullArea/maxDepth → Infinity', () => {
    const g = new TrapezoidalOpenGeometry(make());
    expect(g.fullArea()).toBe(Infinity);
    expect(g.maxDepth()).toBe(Infinity);
  });
});
