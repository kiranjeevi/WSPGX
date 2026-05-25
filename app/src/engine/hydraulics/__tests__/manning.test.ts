import { describe, it, expect } from 'vitest';
import {
  manningVelocity,
  manningConveyance,
  frictionSlope,
  averageFrictionSlope,
} from '../manning';

describe('Manning friction', () => {
  describe('manningVelocity', () => {
    it('English: V = (1.486/n)·R^(2/3)·√Sf', () => {
      // n=0.013, R=2 ft, Sf=0.001
      const V = manningVelocity(2, 0.001, 0.013, 'English');
      const expected = (1.486 / 0.013) * Math.pow(2, 2 / 3) * Math.sqrt(0.001);
      expect(V).toBeCloseTo(expected, 8);
    });

    it('SI: V = (1.0/n)·R^(2/3)·√Sf', () => {
      const V = manningVelocity(0.6, 0.001, 0.013, 'SI');
      const expected = (1.0 / 0.013) * Math.pow(0.6, 2 / 3) * Math.sqrt(0.001);
      expect(V).toBeCloseTo(expected, 8);
    });

    it('throws on negative slope', () => {
      expect(() => manningVelocity(2, -0.001, 0.013, 'English')).toThrow(/Sf/);
    });

    it('Sf = 0 → V = 0', () => {
      expect(manningVelocity(2, 0, 0.013, 'English')).toBe(0);
    });
  });

  describe('manningConveyance', () => {
    it('K = (u/n)·A·R^(2/3)', () => {
      const K = manningConveyance(20, 2, 0.013, 'English');
      const expected = (1.486 / 0.013) * 20 * Math.pow(2, 2 / 3);
      expect(K).toBeCloseTo(expected, 8);
    });

    it('throws on n ≤ 0', () => {
      expect(() => manningConveyance(20, 2, 0, 'English')).toThrow(/n/);
    });
  });

  describe('frictionSlope', () => {
    it('Sf = (Q·n / (u·A·R^(2/3)))²', () => {
      const A = 20;
      const R = 2;
      const n = 0.013;
      const Q = 100;
      const Sf = frictionSlope({ Q, A, R, n, system: 'English' });
      const u = 1.486;
      const expected = Math.pow((Q * n) / (u * A * Math.pow(R, 2 / 3)), 2);
      expect(Sf).toBeCloseTo(expected, 10);
    });

    it('Q = 0 → Sf = 0', () => {
      expect(frictionSlope({ Q: 0, A: 20, R: 2, n: 0.013, system: 'English' })).toBe(0);
    });

    it('A = 0 → Sf = +Infinity', () => {
      expect(
        frictionSlope({ Q: 100, A: 0, R: 2, n: 0.013, system: 'English' }),
      ).toBe(Infinity);
    });

    it('round trips with manningVelocity: Sf(Q=V·A) → V', () => {
      const A = 20;
      const R = 2;
      const n = 0.013;
      const Sf = 0.001;
      const V = manningVelocity(R, Sf, n, 'English');
      const Q = V * A;
      const Sf2 = frictionSlope({ Q, A, R, n, system: 'English' });
      expect(Sf2).toBeCloseTo(Sf, 10);
    });
  });

  it('averageFrictionSlope is the arithmetic mean', () => {
    expect(averageFrictionSlope(0.001, 0.003)).toBe(0.002);
  });
});
