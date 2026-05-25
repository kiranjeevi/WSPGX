import { describe, it, expect } from 'vitest';
import { RectangularOpenGeometry } from '../rectangular-open';
import type { RectangularOpen } from '@/domain/channels';

const make = (overrides: Partial<RectangularOpen> = {}): RectangularOpen => ({
  id: 1,
  kind: 'rectangular-open',
  baseWidth: 10,
  ...overrides,
});

describe('RectangularOpenGeometry', () => {
  it('A = D·b (no cross-fall, no piers)', () => {
    const g = new RectangularOpenGeometry(make({ baseWidth: 10 }));
    expect(g.area(4)).toBeCloseTo(40, 10);
    expect(g.wettedPerimeter(4)).toBeCloseTo(18, 10);
    expect(g.topWidth(4)).toBe(10);
    expect(g.hydrostaticPressure(4)).toBeCloseTo(80, 10);
    expect(g.depthFromArea(40)).toBeCloseTo(4, 10);
  });

  it('cross-fall (icf=-0.5) reduces area by |icf|·bnet/2', () => {
    const g = new RectangularOpenGeometry(make({ baseWidth: 10, icf: -0.5 }));
    // A(4) = 40 - 0.5·10/2 = 40 - 2.5 = 37.5
    expect(g.area(4)).toBeCloseTo(37.5, 10);
    // depthFromArea round-trips through the inverse
    expect(g.depthFromArea(37.5)).toBeCloseTo(4, 10);
  });

  it('piers reduce bnet (and thus A and B)', () => {
    const g = new RectangularOpenGeometry(
      make({ baseWidth: 10, piers: { count: 2, avgWidth: 1 } }),
    );
    // bnet = 8; A = 32; WP = 2D·(1+NOP) + bnet = 8·3 + 8 = 32
    expect(g.area(4)).toBeCloseTo(32, 10);
    expect(g.wettedPerimeter(4)).toBeCloseTo(32, 10);
    expect(g.topWidth(4)).toBe(8);
  });

  it('throws on bnet ≤ 0', () => {
    expect(() =>
      new RectangularOpenGeometry(make({ baseWidth: 1, piers: { count: 2, avgWidth: 1 } })),
    ).toThrow(/bnet/);
  });

  it('open: fullArea/maxDepth = Infinity', () => {
    const g = new RectangularOpenGeometry(make());
    expect(g.fullArea()).toBe(Infinity);
    expect(g.maxDepth()).toBe(Infinity);
  });
});
