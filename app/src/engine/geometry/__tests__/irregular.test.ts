import { describe, it, expect } from 'vitest';
import { IrregularOpenGeometry } from '../irregular-open';
import { IrregularCoveredGeometry } from '../irregular-covered';
import type { IrregularOpen, IrregularCovered, Pt } from '@/domain/channels';

// V-shaped open section, CCW from upper-left:
//   (0, 4) → (5, 0) → (10, 4)
// Forms a triangle of half-width 5 and depth 4, top open.
const VEE: Pt[] = [
  { x: 0, y: 4 },
  { x: 5, y: 0 },
  { x: 10, y: 4 },
];

describe('IrregularOpenGeometry — V-section', () => {
  const sec: IrregularOpen = { id: 1, kind: 'irregular-open', points: VEE };
  const g = new IrregularOpenGeometry(sec);

  it('A at half depth (D=2)', () => {
    // Triangle at D=2 has top width 5, area = 0.5·5·2 = 5
    expect(g.area(2)).toBeCloseTo(5, 8);
  });

  it('WP at half depth = 2·hypot(2.5, 2)', () => {
    expect(g.wettedPerimeter(2)).toBeCloseTo(2 * Math.hypot(2.5, 2), 8);
  });

  it('B at half depth = 5', () => {
    expect(g.topWidth(2)).toBeCloseTo(5, 8);
  });

  it('P at half depth = 10/3 (centroid 2/3 below WS, A=5)', () => {
    expect(g.hydrostaticPressure(2)).toBeCloseTo(10 / 3, 8);
  });

  it('A at full (D=4) = 20 (full triangle)', () => {
    expect(g.area(4)).toBeCloseTo(20, 8);
  });

  it('depthFromArea round-trips at D=2', () => {
    const a = g.area(2);
    expect(g.depthFromArea(a)).toBeCloseTo(2, 6);
  });

  it('maxDepth = lower-bank height = 4', () => {
    expect(g.maxDepth()).toBe(4);
  });

  it('fullArea = Infinity (open)', () => {
    expect(g.fullArea()).toBe(Infinity);
  });

  it('zero depth → zero quantities', () => {
    expect(g.area(0)).toBe(0);
    expect(g.wettedPerimeter(0)).toBe(0);
    expect(g.topWidth(0)).toBe(0);
    expect(g.hydrostaticPressure(0)).toBe(0);
  });
});

describe('IrregularOpenGeometry — asymmetric overtopping bank', () => {
  // Right bank at y=3 (lower), left bank at y=5: dMax = 3
  const sec: IrregularOpen = {
    id: 2,
    kind: 'irregular-open',
    points: [
      { x: 0, y: 5 },
      { x: 5, y: 0 },
      { x: 10, y: 3 },
    ],
  };
  const g = new IrregularOpenGeometry(sec);

  it('maxDepth = min(left-bank, right-bank) - invert', () => {
    expect(g.maxDepth()).toBe(3);
  });

  it('clamps depth at maxDepth in area', () => {
    expect(g.area(10)).toBeCloseTo(g.area(3), 8);
  });
});

describe('IrregularOpenGeometry — with piers', () => {
  const sec: IrregularOpen = {
    id: 3,
    kind: 'irregular-open',
    points: [
      { x: 0, y: 4 },
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 4 },
    ],
    piers: { count: 1, avgWidth: 1, baseHeights: [1] },
  };
  const g = new IrregularOpenGeometry(sec);

  // Rectangle 10 wide, 4 tall. At D=3: A_no_pier = 30. Pier base at y=1, water
  // surface at y=3, pier-displaced height = 2 → ΔA = -2.
  it('subtracts bp·(yws-yp) for area at D=3', () => {
    expect(g.area(3)).toBeCloseTo(30 - 1 * 2, 8);
  });

  it('adds 2·(yws-yp) for wetted perimeter', () => {
    // Open box edges only (no top): left wall (4) + bottom (10) + right wall (4) = 18 wetted at full.
    // At D=3: left wall clip = 3, bottom = 10, right wall clip = 3 → WP_polygon = 16.
    // Pier WP correction: +2·(3-1) = 4 → total 20.
    expect(g.wettedPerimeter(3)).toBeCloseTo(16 + 4, 8);
  });

  it('subtracts pier width from top width when water above pier base', () => {
    expect(g.topWidth(3)).toBeCloseTo(10 - 1, 8);
  });

  it('subtracts 0.5·bp·(yws-yp)² from pressure', () => {
    // P_polygon at D=3 (rect, height 3, base 10) = 0.5·10·9 = 45
    // Pier P correction: -0.5·1·4 = -2
    expect(g.hydrostaticPressure(3)).toBeCloseTo(45 - 2, 8);
  });
});

describe('IrregularOpenGeometry — validation', () => {
  it('throws if fewer than 3 points', () => {
    expect(() =>
      new IrregularOpenGeometry({
        id: 9,
        kind: 'irregular-open',
        points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      }),
    ).toThrow(/≥3 points/);
  });

  it('throws if pier baseHeights count mismatches', () => {
    expect(() =>
      new IrregularOpenGeometry({
        id: 9,
        kind: 'irregular-open',
        points: VEE,
        piers: { count: 2, avgWidth: 0.5, baseHeights: [1] },
      }),
    ).toThrow(/baseHeights/);
  });
});

describe('IrregularCoveredGeometry — V-section with cover', () => {
  const sec: IrregularCovered = { id: 5, kind: 'irregular-covered', points: VEE };
  const g = new IrregularCoveredGeometry(sec);

  it('A at half depth same as open', () => {
    expect(g.area(2)).toBeCloseTo(5, 8);
  });

  it('A at full = 20 and clamped above', () => {
    expect(g.area(4)).toBeCloseTo(20, 8);
    expect(g.area(10)).toBeCloseTo(20, 8);
    expect(g.fullArea()).toBeCloseTo(20, 8);
  });

  it('WP at full includes the cover (top edge)', () => {
    // Two slants of length √(5²+4²) = √41 each, plus the cover (length 10)
    expect(g.wettedPerimeter(4)).toBeCloseTo(2 * Math.sqrt(41) + 10, 8);
  });

  it('B = 0 once the cover is reached', () => {
    expect(g.topWidth(4)).toBe(0);
    expect(g.topWidth(10)).toBe(0);
  });

  it('pressurised P extends linearly above the cover', () => {
    // Centroid of full triangle at y = (0+4+4)/3 = 8/3
    // At D=4 (yws=4): P_full = 20·(4 - 8/3) = 80/3
    // At D=5: P = 80/3 + 1·20 = 140/3
    expect(g.hydrostaticPressure(4)).toBeCloseTo(80 / 3, 6);
    expect(g.hydrostaticPressure(5)).toBeCloseTo(140 / 3, 6);
  });

  it('depthFromArea clamps at dMax when pressurised', () => {
    expect(g.depthFromArea(20)).toBeCloseTo(4, 6);
    expect(g.depthFromArea(100)).toBeCloseTo(4, 6);
  });

  it('maxDepth = ymax - ymin = 4', () => {
    expect(g.maxDepth()).toBe(4);
  });
});
