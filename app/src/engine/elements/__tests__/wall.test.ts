import { describe, it, expect } from 'vitest';
import { wallStep } from '../wall';
import { RectangularOpenGeometry } from '../../geometry/rectangular-open';

describe('wallStep — WE (sudden contraction)', () => {
  it('balanced same-section, same invert: D_us ≈ D_ds (loss = 0)', () => {
    // Identical sections + identical depths → HV1 = HV2 → loss = 0 → no change.
    const geom = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const r = wallStep({
      geomUs: geom,
      geomDs: geom,
      Q: 100,
      D_known: 4,
      knownEnd: 'ds',
      kind: 'WE',
      system: 'English',
    });
    expect(r.converged).toBe(true);
    expect(r.D_other).toBeCloseTo(4, 5);
    expect(r.hLoss).toBeCloseTo(0, 6);
  });

  it('contraction (wide → narrow): u/s WS satisfies energy balance', () => {
    // Wide approach, narrower conduit → HV2 > HV1 → loss > 0 → D_us > D_ds + ΔHV
    const wide = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 20,
    });
    const narrow = new RectangularOpenGeometry({
      id: 2,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const Q = 100;
    const D_ds = 3;
    const r = wallStep({
      geomUs: wide,
      geomDs: narrow,
      Q,
      D_known: D_ds,
      knownEnd: 'ds',
      kind: 'WE',
      system: 'English',
    });
    expect(r.converged).toBe(true);
    // Energy: D_us + HV_us = D_ds + HV_ds + Kc·|HV_ds - HV_us|
    const HV_us = ((Q / wide.area(r.D_other)) ** 2) / (2 * 32.2);
    const HV_ds = ((Q / narrow.area(D_ds)) ** 2) / (2 * 32.2);
    const lhs = r.D_other + HV_us;
    const rhs = D_ds + HV_ds + 0.5 * Math.abs(HV_ds - HV_us);
    expect(lhs).toBeCloseTo(rhs, 5);
  });

  it('respects custom K override', () => {
    const wide = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 20,
    });
    const narrow = new RectangularOpenGeometry({
      id: 2,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const Q = 100;
    const r1 = wallStep({
      geomUs: wide,
      geomDs: narrow,
      Q,
      D_known: 3,
      knownEnd: 'ds',
      kind: 'WE',
      K: 0.0, // no loss
      system: 'English',
    });
    const r2 = wallStep({
      geomUs: wide,
      geomDs: narrow,
      Q,
      D_known: 3,
      knownEnd: 'ds',
      kind: 'WE',
      K: 1.0, // huge loss
      system: 'English',
    });
    // More loss → more u/s head needed → larger D_us
    expect(r2.D_other).toBeGreaterThan(r1.D_other);
  });

  it('invert drop: a step DOWN d/s reduces D_us (water-surface conservation)', () => {
    // With identical sections and a 1-ft drop, the energy balance closes when
    //   WS_us + HV_us = WS_ds + HV_ds + h
    // i.e. (invert_ds + drop + D_us) + HV_us = (invert_ds + D_ds) + HV_ds + h
    // → D_us ≈ D_ds − drop + (HV_ds − HV_us) + h
    // Since HV_ds and HV_us differ slightly when D differs, D_us isn't
    // exactly D_ds − drop — verify by closing the energy equation directly.
    const geom = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const Q = 100;
    const drop = 1;
    const D_ds = 4;
    const r = wallStep({
      geomUs: geom,
      geomDs: geom,
      Q,
      D_known: D_ds,
      knownEnd: 'ds',
      kind: 'WE',
      drop,
      system: 'English',
    });
    expect(r.converged).toBe(true);
    // Drop reduces D_us materially (less than 1 ft because HV/loss eats some).
    expect(r.D_other).toBeLessThan(D_ds);
    expect(r.D_other).toBeGreaterThan(D_ds - drop - 0.1);
    // Verify energy closure: D_us + HV_us = D_ds + HV_ds + h − drop
    const lhs = r.D_other + r.HV_us;
    const rhs = D_ds + r.HV_ds + r.hLoss - drop;
    expect(lhs).toBeCloseTo(rhs, 5);
  });
});

describe('wallStep — WX (sudden expansion)', () => {
  it('default Ke = 1.0 → full ΔHV dissipated', () => {
    const narrow = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const wide = new RectangularOpenGeometry({
      id: 2,
      kind: 'rectangular-open',
      baseWidth: 20,
    });
    const Q = 100;
    const D_ds = 4;
    const r = wallStep({
      geomUs: narrow,
      geomDs: wide,
      Q,
      D_known: D_ds,
      knownEnd: 'ds',
      kind: 'WX',
      system: 'English',
    });
    expect(r.converged).toBe(true);
    const HV_us = ((Q / narrow.area(r.D_other)) ** 2) / (2 * 32.2);
    const HV_ds = ((Q / wide.area(D_ds)) ** 2) / (2 * 32.2);
    const lhs = r.D_other + HV_us;
    const rhs = D_ds + HV_ds + 1.0 * Math.abs(HV_ds - HV_us);
    expect(lhs).toBeCloseTo(rhs, 5);
  });
});

describe('wallStep — direction', () => {
  it('downstream solve from u/s control', () => {
    const geom = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const r = wallStep({
      geomUs: geom,
      geomDs: geom,
      Q: 100,
      D_known: 4,
      knownEnd: 'us',
      kind: 'WE',
      system: 'English',
    });
    expect(r.converged).toBe(true);
    expect(r.D_other).toBeCloseTo(4, 5); // identical sections, no drop, no loss
  });
});
