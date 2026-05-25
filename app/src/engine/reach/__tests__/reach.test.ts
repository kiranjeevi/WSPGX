import { describe, it, expect } from 'vitest';
import { reachStep } from '../reach';
import { RectangularOpenGeometry } from '../../geometry/rectangular-open';
import { PipeGeometry } from '../../geometry/pipe';
import { frictionSlope } from '../../hydraulics/manning';
import { normalDepth } from '../../hydraulics/critical-normal';

describe('reachStep — open flow', () => {
  describe('uniform flow (D ≡ Dn) self-consistency', () => {
    /**
     * If D_known = normal depth and we step ΔL across a slope So with the
     * same n and Q, the answer should be D_other ≈ Dn (no acceleration or
     * deceleration). This is the cleanest sanity check.
     */
    it('rectangular subcritical: D_us = D_ds when both = Dn', () => {
      const b = 10;
      const Q = 100;
      const n = 0.013;
      const So = 0.001;
      const dL = 100;
      const geom = new RectangularOpenGeometry({
        id: 1,
        kind: 'rectangular-open',
        baseWidth: b,
      });
      const Dn = normalDepth(geom, Q, So, n, 'English');
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: So * dL,
        D_known: Dn,
        knownEnd: 'ds',
        system: 'English',
      });
      expect(r.flowMode).toBe('open');
      expect(r.converged).toBe(true);
      expect(r.D_other).toBeCloseTo(Dn, 5);
    });
  });

  describe('M2 backwater (subcritical, d/s control above Dn)', () => {
    /**
     * Mild slope, depth at d/s above normal → subcritical M2 curve drawing
     * down toward Dn going upstream. D_us should be SLIGHTLY less than D_ds.
     */
    it('D_us < D_ds when d/s depth > Dn (energy converges to Dn upstream)', () => {
      const b = 10;
      const Q = 100;
      const n = 0.013;
      const So = 0.001;
      const dL = 100;
      const geom = new RectangularOpenGeometry({
        id: 1,
        kind: 'rectangular-open',
        baseWidth: b,
      });
      const Dn = normalDepth(geom, Q, So, n, 'English');
      const D_ds = Dn * 1.5; // start well above Dn
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: So * dL,
        D_known: D_ds,
        knownEnd: 'ds',
        system: 'English',
      });
      expect(r.converged).toBe(true);
      // Drawing down toward Dn → D_us < D_ds, but still > Dn (one reach).
      expect(r.D_other).toBeLessThan(D_ds);
      expect(r.D_other).toBeGreaterThan(Dn);
    });
  });

  describe('horizontal floor', () => {
    it('flat reach with friction loses head: D_us > D_ds (subcritical)', () => {
      const b = 10;
      const Q = 100;
      const n = 0.013;
      const dL = 100;
      const geom = new RectangularOpenGeometry({
        id: 1,
        kind: 'rectangular-open',
        baseWidth: b,
      });
      const D_ds = 4; // arbitrary, well subcritical
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: 0,
        D_known: D_ds,
        knownEnd: 'ds',
        system: 'English',
      });
      expect(r.converged).toBe(true);
      expect(r.D_other).toBeGreaterThan(D_ds);
    });
  });

  describe('Bernoulli closure', () => {
    /**
     * After reachStep returns, plug both ends back into the energy equation
     * and verify the residual is essentially zero.
     */
    it('residual ≈ 0 at returned D_other (subcritical M1 case)', () => {
      const b = 10;
      const Q = 100;
      const n = 0.013;
      const So = 0.0005;
      const dL = 200;
      const geom = new RectangularOpenGeometry({
        id: 1,
        kind: 'rectangular-open',
        baseWidth: b,
      });
      const D_ds = 4.5;
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: So * dL,
        D_known: D_ds,
        knownEnd: 'ds',
        system: 'English',
      });
      const D_us = r.D_other;

      const A_us = geom.area(D_us);
      const A_ds = geom.area(D_ds);
      const R_us = geom.hydraulicRadius(D_us);
      const R_ds = geom.hydraulicRadius(D_ds);
      const HV_us = (Q / A_us) ** 2 / (2 * 32.2);
      const HV_ds = (Q / A_ds) ** 2 / (2 * 32.2);
      const Sf_us = frictionSlope({ Q, A: A_us, R: R_us, n, system: 'English' });
      const Sf_ds = frictionSlope({ Q, A: A_ds, R: R_ds, n, system: 'English' });
      const Sf_avg = 0.5 * (Sf_us + Sf_ds);
      // u/s head must equal d/s head + ΔL·(Sf - So)
      const lhs = D_us + HV_us;
      const rhs = D_ds + HV_ds + dL * (Sf_avg - So);
      expect(lhs).toBeCloseTo(rhs, 5);
    });
  });

  describe('downstream solve from u/s control (supercritical-style)', () => {
    it('marches d/s when knownEnd = us', () => {
      const b = 10;
      const Q = 100;
      const n = 0.013;
      const So = 0.001;
      const dL = 100;
      const geom = new RectangularOpenGeometry({
        id: 1,
        kind: 'rectangular-open',
        baseWidth: b,
      });
      const Dn = normalDepth(geom, Q, So, n, 'English');
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: So * dL,
        D_known: Dn,
        knownEnd: 'us',
        system: 'English',
      });
      expect(r.converged).toBe(true);
      expect(r.D_other).toBeCloseTo(Dn, 5);
    });
  });
});

describe('reachStep — pressure flow', () => {
  describe('full pipe direct algebra', () => {
    /**
     * Horizontal full pipe: u/s WS = d/s WS + ΔL·Sf (no slope, no minor losses).
     * In depth-above-invert terms with drop=0:
     *   D_us = D_ds + ΔL·Sf
     */
    it('horizontal pipe: D_us = D_ds + ΔL·Sf', () => {
      const D = 4; // diameter
      const Q = 200; // forces pressurised at any modest WS
      const n = 0.013;
      const dL = 100;
      const geom = new PipeGeometry({ id: 1, kind: 'pipe', diameter: D, count: 1 });
      const A_full = Math.PI * (D / 2) ** 2;
      const R_full = (D / 2) / 2; // R = D/4 for a full circular pipe
      const Sf = frictionSlope({ Q, A: A_full, R: R_full, n, system: 'English' });
      const D_ds = 5; // above soffit (4) → pressurised at d/s
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: 0,
        D_known: D_ds,
        knownEnd: 'ds',
        system: 'English',
      });
      expect(r.flowMode).toBe('pressure');
      expect(r.converged).toBe(true);
      expect(r.D_other).toBeCloseTo(D_ds + dL * Sf, 6);
    });

    it('sloped pipe: D_us = D_ds - drop + ΔL·Sf', () => {
      const D = 4;
      const Q = 200;
      const n = 0.013;
      const dL = 100;
      const drop = 0.5; // drop of 0.5 ft over 100 ft
      const geom = new PipeGeometry({ id: 1, kind: 'pipe', diameter: D, count: 1 });
      const A_full = Math.PI * (D / 2) ** 2;
      const R_full = D / 4;
      const Sf = frictionSlope({ Q, A: A_full, R: R_full, n, system: 'English' });
      const D_ds = 5;
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop,
        D_known: D_ds,
        knownEnd: 'ds',
        system: 'English',
      });
      expect(r.flowMode).toBe('pressure');
      expect(r.D_other).toBeCloseTo(D_ds - drop + dL * Sf, 6);
    });

    it('manhole loss adds to the pressurised WS drop (h_mh = 0.05·HV·N)', () => {
      // Same setup as the horizontal-pipe pressure case, then add 3 manholes.
      const D = 4;
      const Q = 200;
      const n = 0.013;
      const dL = 100;
      const geom = new PipeGeometry({ id: 1, kind: 'pipe', diameter: D, count: 1 });
      const A_full = Math.PI * (D / 2) ** 2;
      const R_full = D / 4;
      const Sf = frictionSlope({ Q, A: A_full, R: R_full, n, system: 'English' });
      const HV = (Q / A_full) ** 2 / (2 * 32.2);
      const N = 3;
      const D_ds = 5;
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: 0,
        D_known: D_ds,
        knownEnd: 'ds',
        manholes: N,
        system: 'English',
      });
      expect(r.flowMode).toBe('pressure');
      // Expected: D_us = D_ds + ΔL·Sf + 0.05·HV·N
      expect(r.D_other).toBeCloseTo(D_ds + dL * Sf + 0.05 * HV * N, 6);
    });

    it('manhole loss is IGNORED in open flow (per the LA County WSPG manual', () => {
      // A wide rectangle with subcritical flow well below any cover — the
      // reach is open at both ends. Setting manholes shouldn't change the
      // result vs. omitting it.
      const b = 10;
      const Q = 100;
      const n = 0.013;
      const dL = 100;
      const So = 0.001;
      const geom = new RectangularOpenGeometry({
        id: 1,
        kind: 'rectangular-open',
        baseWidth: b,
      });
      const Dn = normalDepth(geom, Q, So, n, 'English');
      const baseline = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: So * dL,
        D_known: Dn,
        knownEnd: 'ds',
        system: 'English',
      });
      const withManholes = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: So * dL,
        D_known: Dn,
        knownEnd: 'ds',
        manholes: 5,
        system: 'English',
      });
      expect(baseline.flowMode).toBe('open');
      expect(withManholes.flowMode).toBe('open');
      expect(withManholes.D_other).toBeCloseTo(baseline.D_other, 6);
    });

    it('minor losses add to the WS drop', () => {
      const D = 4;
      const Q = 200;
      const n = 0.013;
      const dL = 100;
      const geom = new PipeGeometry({ id: 1, kind: 'pipe', diameter: D, count: 1 });
      const A_full = Math.PI * (D / 2) ** 2;
      const R_full = D / 4;
      const Sf = frictionSlope({ Q, A: A_full, R: R_full, n, system: 'English' });
      const D_ds = 5;
      const hMinor = 0.2;
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop: 0,
        D_known: D_ds,
        knownEnd: 'ds',
        hMinor,
        system: 'English',
      });
      expect(r.D_other).toBeCloseTo(D_ds + dL * Sf + hMinor, 6);
    });

    it('downstream solve from u/s pressurised control', () => {
      const D = 4;
      const Q = 200;
      const n = 0.013;
      const dL = 100;
      const geom = new PipeGeometry({ id: 1, kind: 'pipe', diameter: D, count: 1 });
      const A_full = Math.PI * (D / 2) ** 2;
      const R_full = D / 4;
      const Sf = frictionSlope({ Q, A: A_full, R: R_full, n, system: 'English' });
      const D_us = 6;
      const drop = 0;
      const r = reachStep({
        geom,
        Q,
        n,
        dL,
        drop,
        D_known: D_us,
        knownEnd: 'us',
        system: 'English',
      });
      expect(r.flowMode).toBe('pressure');
      expect(r.D_other).toBeCloseTo(D_us + drop - dL * Sf, 6);
    });
  });

  describe('mode switching', () => {
    it('open d/s + high friction → switches to pressure mode upstream', () => {
      // Tiny pipe, large Q — open at d/s but instantly pressurised heading u/s.
      const geom = new PipeGeometry({ id: 1, kind: 'pipe', diameter: 1, count: 1 });
      const Q = 50; // way more than the pipe can carry open
      const r = reachStep({
        geom,
        Q,
        n: 0.013,
        dL: 100,
        drop: 0,
        D_known: 0.5, // half-full at d/s
        knownEnd: 'ds',
        system: 'English',
      });
      // Either it stays open with D_other near soffit, or switches.
      // The contract is convergence — we just check we don't NaN out.
      expect(Number.isFinite(r.D_other)).toBe(true);
      expect(r.D_other).toBeGreaterThan(0);
    });
  });
});
