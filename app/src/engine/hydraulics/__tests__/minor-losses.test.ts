import { describe, it, expect } from 'vitest';
import {
  anglePointLoss,
  bendLoss,
  manholeLoss,
  transitionLoss,
  wallEntranceLoss,
  wallExitLoss,
} from '../minor-losses';

describe('Minor losses', () => {
  describe('anglePointLoss', () => {
    it('h = 0.0033·|Θ|·HV', () => {
      expect(anglePointLoss({ thetaDeg: 10, HV: 2 })).toBeCloseTo(0.066, 10);
    });

    it('uses absolute value of angle', () => {
      expect(anglePointLoss({ thetaDeg: -10, HV: 2 })).toBeCloseTo(0.066, 10);
    });

    it('Θ=0 → 0', () => {
      expect(anglePointLoss({ thetaDeg: 0, HV: 5 })).toBe(0);
    });
  });

  describe('bendLoss', () => {
    it('h = 0.2·HV·|Δ|/90', () => {
      expect(bendLoss({ deltaDeg: 90, HV: 2 })).toBeCloseTo(0.4, 10);
      expect(bendLoss({ deltaDeg: 45, HV: 2 })).toBeCloseTo(0.2, 10);
    });

    it('absolute value of Δ', () => {
      expect(bendLoss({ deltaDeg: -90, HV: 2 })).toBeCloseTo(0.4, 10);
    });
  });

  describe('manholeLoss', () => {
    it('pressure flow: h = 0.05·HV·N', () => {
      expect(manholeLoss({ N: 3, HV: 2, pressureFlow: true })).toBeCloseTo(0.3, 10);
    });

    it('open flow: 0 regardless of N or HV', () => {
      expect(manholeLoss({ N: 5, HV: 10, pressureFlow: false })).toBe(0);
    });

    it('N = 0 → 0', () => {
      expect(manholeLoss({ N: 0, HV: 5, pressureFlow: true })).toBe(0);
    });
  });

  describe('transitionLoss', () => {
    it('contraction (HV2 > HV1): K = 0.3', () => {
      expect(transitionLoss({ HV1: 1, HV2: 2 })).toBeCloseTo(0.3, 10);
    });

    it('expansion (HV2 < HV1): K = 0.1', () => {
      expect(transitionLoss({ HV1: 2, HV2: 1 })).toBeCloseTo(0.1, 10);
    });

    it('equal velocity heads → 0', () => {
      expect(transitionLoss({ HV1: 1, HV2: 1 })).toBe(0);
    });

    it('respects override coefficients', () => {
      expect(transitionLoss({ HV1: 1, HV2: 2, Kc: 0.5 })).toBeCloseTo(0.5, 10);
      expect(transitionLoss({ HV1: 2, HV2: 1, Ke: 0.2 })).toBeCloseTo(0.2, 10);
    });
  });

  describe('wallEntranceLoss', () => {
    it('default Kc = 0.5; loss = 0.5·|HV2-HV1|', () => {
      // u/s pool (HV1=0.1) → d/s conduit (HV2=2): loss = 0.5·1.9 = 0.95
      expect(wallEntranceLoss({ HV1: 0.1, HV2: 2 })).toBeCloseTo(0.95, 10);
    });

    it('respects custom Kc', () => {
      expect(wallEntranceLoss({ HV1: 0.1, HV2: 2, Kc: 0.25 })).toBeCloseTo(0.475, 10);
    });

    it('uses absolute value of ΔHV', () => {
      // Order shouldn't matter
      const a = wallEntranceLoss({ HV1: 2, HV2: 0.1 });
      const b = wallEntranceLoss({ HV1: 0.1, HV2: 2 });
      expect(a).toBeCloseTo(b, 10);
    });
  });

  describe('wallExitLoss', () => {
    it('default Ke = 1.0; full ΔHV dissipated', () => {
      expect(wallExitLoss({ HV1: 3, HV2: 1 })).toBeCloseTo(2, 10);
    });

    it('respects custom Ke', () => {
      expect(wallExitLoss({ HV1: 3, HV2: 1, Ke: 0.5 })).toBeCloseTo(1, 10);
    });
  });
});
