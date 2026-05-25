import { describe, it, expect } from 'vitest';
import { specificForce, sequentDepth } from '../momentum';
import { criticalDepth } from '../critical-normal';
import { RectangularOpenGeometry } from '../../geometry/rectangular-open';

describe('specificForce', () => {
  it('matches closed-form rectangle: F = Q²/(g·b·D) + 0.5·b·D²', () => {
    const b = 10;
    const D = 3;
    const Q = 80;
    const g = 32.2;
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: b });
    const F = specificForce(geom, D, Q, 'English');
    const expected = (Q * Q) / (g * b * D) + 0.5 * b * D * D;
    expect(F).toBeCloseTo(expected, 8);
  });

  it('A = 0 → F = +Infinity', () => {
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: 10 });
    expect(specificForce(geom, 0, 100, 'English')).toBe(Infinity);
  });

  it('F achieves minimum at critical depth (rectangular)', () => {
    const b = 10;
    const Q = 100;
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: b });
    const Dc = criticalDepth(geom, Q, 'English');
    const Fc = specificForce(geom, Dc, Q, 'English');
    // Slightly above and below should both be greater
    expect(specificForce(geom, Dc * 0.9, Q, 'English')).toBeGreaterThan(Fc);
    expect(specificForce(geom, Dc * 1.1, Q, 'English')).toBeGreaterThan(Fc);
  });
});

describe('sequentDepth (hydraulic jump conjugate)', () => {
  it('rectangular: matches closed-form Belanger D2/D1 = 0.5·(√(1+8·Fr1²) - 1)', () => {
    const b = 10;
    const Q = 200;
    const D1 = 0.5; // very supercritical
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: b });
    const V1 = Q / (b * D1);
    const Fr1 = V1 / Math.sqrt(32.2 * D1);
    const D2_expected = 0.5 * D1 * (Math.sqrt(1 + 8 * Fr1 * Fr1) - 1);
    const D2 = sequentDepth(geom, D1, Q, 'English');
    expect(D2).toBeCloseTo(D2_expected, 4);
  });

  it('symmetry: sequent of D2 returns ≈ D1', () => {
    const b = 10;
    const Q = 200;
    const D1 = 0.5;
    const geom = new RectangularOpenGeometry({ id: 1, kind: 'rectangular-open', baseWidth: b });
    const D2 = sequentDepth(geom, D1, Q, 'English');
    const D1back = sequentDepth(geom, D2, Q, 'English');
    expect(D1back).toBeCloseTo(D1, 3);
  });
});
