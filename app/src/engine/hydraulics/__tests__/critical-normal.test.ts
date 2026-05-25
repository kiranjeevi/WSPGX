import { describe, it, expect } from 'vitest';
import { criticalDepth, normalDepth, froudeNumber } from '../critical-normal';
import { RectangularOpenGeometry } from '../../geometry/rectangular-open';
import { PipeGeometry } from '../../geometry/pipe';

describe('criticalDepth', () => {
  it('rectangular: Dc = (q²/g)^(1/3) where q = Q/b', () => {
    const b = 10;
    const Q = 100; // cfs
    const g = 32.2;
    const q = Q / b;
    const Dc = Math.pow((q * q) / g, 1 / 3);
    const geom = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: b,
    });
    expect(criticalDepth(geom, Q, 'English')).toBeCloseTo(Dc, 6);
  });

  it('Q = 0 → Dc = 0', () => {
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: 10 });
    expect(criticalDepth(geom, 0, 'English')).toBe(0);
  });

  it('pipe: chokes at soffit when Q exceeds critical capacity', () => {
    const geom = new PipeGeometry({ id: 1, kind: 'pipe', diameter: 2, count: 1 });
    // Huge Q forces critical above soffit; clamp to D2.
    const Dc = criticalDepth(geom, 1000, 'English');
    expect(Dc).toBeCloseTo(2, 4);
  });

  it('pipe: small Q yields a finite partial-fill critical depth', () => {
    const geom = new PipeGeometry({ id: 1, kind: 'pipe', diameter: 4, count: 1 });
    const Dc = criticalDepth(geom, 5, 'English');
    expect(Dc).toBeGreaterThan(0);
    expect(Dc).toBeLessThan(4);
  });
});

describe('normalDepth', () => {
  it('round-trips with Manning: Dn that gives back Q via the formula', () => {
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: 10 });
    const Q = 100;
    const So = 0.001;
    const n = 0.013;
    const Dn = normalDepth(geom, Q, So, n, 'English');
    // Verify: Q ≈ (1.486/n)·A·R^(2/3)·√So
    const A = geom.area(Dn);
    const R = geom.hydraulicRadius(Dn);
    const Q2 = (1.486 / n) * A * Math.pow(R, 2 / 3) * Math.sqrt(So);
    expect(Q2).toBeCloseTo(Q, 5);
  });

  it('throws on So ≤ 0', () => {
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: 10 });
    expect(() => normalDepth(geom, 100, 0, 0.013, 'English')).toThrow(/slope/);
    expect(() => normalDepth(geom, 100, -0.001, 0.013, 'English')).toThrow(/slope/);
  });

  it('throws on n ≤ 0', () => {
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: 10 });
    expect(() => normalDepth(geom, 100, 0.001, 0, 'English')).toThrow(/n/);
  });

  it('Q = 0 → Dn = 0', () => {
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: 10 });
    expect(normalDepth(geom, 0, 0.001, 0.013, 'English')).toBe(0);
  });

  it('pipe: returns soffit when required conveyance exceeds K_max', () => {
    const geom = new PipeGeometry({ id: 1, kind: 'pipe', diameter: 1, count: 1 });
    const Dn = normalDepth(geom, 1000, 0.0001, 0.013, 'English');
    expect(Dn).toBeCloseTo(1, 4);
  });
});

describe('froudeNumber', () => {
  it('= 1 at critical depth (rectangular)', () => {
    const b = 10;
    const Q = 100;
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: b });
    const Dc = criticalDepth(geom, Q, 'English');
    expect(froudeNumber(geom, Dc, Q, 'English')).toBeCloseTo(1, 4);
  });

  it('< 1 above critical (subcritical)', () => {
    const b = 10;
    const Q = 100;
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: b });
    const Dc = criticalDepth(geom, Q, 'English');
    expect(froudeNumber(geom, Dc * 1.5, Q, 'English')).toBeLessThan(1);
  });

  it('> 1 below critical (supercritical)', () => {
    const b = 10;
    const Q = 100;
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: b });
    const Dc = criticalDepth(geom, Q, 'English');
    expect(froudeNumber(geom, Dc * 0.5, Q, 'English')).toBeGreaterThan(1);
  });
});
