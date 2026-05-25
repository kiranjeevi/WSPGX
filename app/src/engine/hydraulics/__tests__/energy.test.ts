import { describe, it, expect } from 'vitest';
import {
  velocityHead,
  velocityHeadFromQA,
  specificEnergy,
  bernoulliResidual,
} from '../energy';

describe('Energy primitives', () => {
  describe('velocityHead', () => {
    it('English: HV = V²/(2·32.2)', () => {
      const V = 10;
      expect(velocityHead(V, 'English')).toBeCloseTo(100 / 64.4, 10);
    });

    it('SI: HV = V²/(2·9.81)', () => {
      const V = 5;
      expect(velocityHead(V, 'SI')).toBeCloseTo(25 / 19.62, 10);
    });

    it('V = 0 → HV = 0', () => {
      expect(velocityHead(0, 'English')).toBe(0);
    });
  });

  it('velocityHeadFromQA matches HV(V)', () => {
    const Q = 100;
    const A = 20;
    const V = Q / A;
    expect(velocityHeadFromQA(Q, A, 'English')).toBeCloseTo(velocityHead(V, 'English'), 10);
  });

  it('velocityHeadFromQA returns 0 for A ≤ 0', () => {
    expect(velocityHeadFromQA(100, 0, 'English')).toBe(0);
  });

  describe('specificEnergy', () => {
    it('E = D + HV', () => {
      const E = specificEnergy(2, 6, 'English');
      expect(E).toBeCloseTo(2 + 36 / 64.4, 10);
    });
  });

  describe('bernoulliResidual', () => {
    it('balanced case → 0', () => {
      // D1 + HV1 = D2 + HV2 + ΔL·(Sf - So)
      // Pick: D1=2, HV1=1, D2=1.9, HV2=1.05, dL=100, So=0.001, Sf=0.001
      // u/s head = 2 + 1 + 100·(0.001 - 0.001) = 3
      // d/s head = 1.9 + 1.05 = 2.95
      // residual = 2.95 - 3 = -0.05 (NOT zero — this case doesn't balance)
      // To balance: D1+HV1 + dL·(So-Sf) = D2+HV2 + h_minor
      // Set So = Sf and h_minor = 0 → D1+HV1 = D2+HV2
      const r = bernoulliResidual({
        D1: 3,
        HV1: 0.5,
        D2: 2.5,
        HV2: 1.0,
        dL: 100,
        sfAvg: 0.001,
        So: 0.001,
        hMinor: 0,
      });
      expect(r).toBeCloseTo(0, 10);
    });

    it('positive when d/s head exceeds available', () => {
      const r = bernoulliResidual({
        D1: 2,
        HV1: 0.5,
        D2: 5,
        HV2: 0.5,
        dL: 100,
        sfAvg: 0.001,
        So: 0.001,
      });
      expect(r).toBeGreaterThan(0);
    });

    it('minor losses subtract from u/s head budget', () => {
      const noLoss = bernoulliResidual({
        D1: 3,
        HV1: 0.5,
        D2: 2.5,
        HV2: 1.0,
        dL: 100,
        sfAvg: 0.001,
        So: 0.001,
      });
      const withLoss = bernoulliResidual({
        D1: 3,
        HV1: 0.5,
        D2: 2.5,
        HV2: 1.0,
        dL: 100,
        sfAvg: 0.001,
        So: 0.001,
        hMinor: 0.1,
      });
      expect(withLoss - noLoss).toBeCloseTo(0.1, 10);
    });

    it('pressure mode (So omitted defaults to 0)', () => {
      const r = bernoulliResidual({
        D1: 100, // HGL elevation
        HV1: 0.5,
        D2: 100.4,
        HV2: 0.1,
        dL: 100,
        sfAvg: 0,
      });
      expect(r).toBeCloseTo(0, 10);
    });
  });
});
