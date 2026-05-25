import { describe, it, expect } from 'vitest';
import { transitionStep } from '../transition';
import { RectangularOpenGeometry } from '../../geometry/rectangular-open';

describe('transitionStep', () => {
  it('identical sections + zero slope + small Q → near no-op', () => {
    const geom = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const r = transitionStep({
      geomUs: geom,
      geomDs: geom,
      Q: 10,
      n: 0.013,
      dL: 50,
      drop: 0,
      D_known: 3,
      knownEnd: 'ds',
      system: 'English',
    });
    expect(r.converged).toBe(true);
    // Friction loss is small with Q=10 → D_us slightly > D_ds.
    expect(r.D_other).toBeGreaterThan(3);
    expect(r.D_other).toBeLessThan(3.05);
    expect(r.hTransition).toBeCloseTo(0, 6);
  });

  it('contraction (wide → narrow): selects K = 0.3', () => {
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
    const r = transitionStep({
      geomUs: wide,
      geomDs: narrow,
      Q: 100,
      n: 0.013,
      dL: 50,
      drop: 0,
      D_known: 3,
      knownEnd: 'ds',
      system: 'English',
    });
    expect(r.converged).toBe(true);
    expect(r.Keff).toBe(0.3);
    expect(r.hTransition).toBeGreaterThan(0);
  });

  it('expansion (narrow → wide): selects K = 0.1', () => {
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
    const r = transitionStep({
      geomUs: narrow,
      geomDs: wide,
      Q: 100,
      n: 0.013,
      dL: 50,
      drop: 0,
      D_known: 3,
      knownEnd: 'ds',
      system: 'English',
    });
    expect(r.Keff).toBe(0.1);
  });

  it('Bernoulli closure: u/s + HV_us = d/s + HV_ds + ΔL·(Sf-So) + h_tr', () => {
    const wide = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 15,
    });
    const narrow = new RectangularOpenGeometry({
      id: 2,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const Q = 100;
    const dL = 50;
    const drop = 0.05;
    const D_ds = 3;
    const r = transitionStep({
      geomUs: wide,
      geomDs: narrow,
      Q,
      n: 0.013,
      dL,
      drop,
      D_known: D_ds,
      knownEnd: 'ds',
      system: 'English',
    });
    const So = drop / dL;
    const lhs = r.D_other + r.HV_us;
    const rhs = D_ds + r.HV_ds + dL * (r.Sf_avg - So) + r.hTransition;
    expect(lhs).toBeCloseTo(rhs, 5);
  });

  it('respects K override', () => {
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
    const r = transitionStep({
      geomUs: wide,
      geomDs: narrow,
      Q,
      n: 0.013,
      dL: 50,
      drop: 0,
      D_known: 3,
      knownEnd: 'ds',
      K: 0.0,
      system: 'English',
    });
    expect(r.Keff).toBe(0);
    expect(r.hTransition).toBeCloseTo(0, 6);
  });
});
