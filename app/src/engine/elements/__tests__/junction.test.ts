import { describe, it, expect } from 'vitest';
import { junctionStep } from '../junction';
import { RectangularOpenGeometry } from '../../geometry/rectangular-open';
import type { ChannelSection } from '@/domain/channels';

describe('junctionStep — continuity', () => {
  it('no laterals: degenerates to a plain reach step', () => {
    const geom = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const r = junctionStep({
      geom,
      Q_ds: 100,
      laterals: [],
      n: 0.013,
      dL: 100,
      drop: 0.001 * 100,
      D_known: 4,
      knownEnd: 'ds',
      system: 'English',
    });
    expect(r.converged).toBe(true);
    expect(r.Q_us).toBe(100);
    expect(r.lateralMomentum).toBe(0);
    expect(r.D_other_with_confluence).toBe(r.D_other);
  });

  it('lateral inflow: Q_us = Q_ds − Σ Q_lat', () => {
    const geom = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const r = junctionStep({
      geom,
      Q_ds: 100,
      laterals: [
        { Q: 30, invert: 100, angleDeg: 90 },
        { Q: 20, invert: 100, angleDeg: 90 },
      ],
      n: 0.013,
      dL: 100,
      drop: 0.001 * 100,
      D_known: 4,
      knownEnd: 'ds',
      system: 'English',
    });
    expect(r.Q_us).toBe(50);
  });

  it('lateral outflow: Q_us > Q_ds', () => {
    const geom = new RectangularOpenGeometry({
      id: 1,
      kind: 'rectangular-open',
      baseWidth: 10,
    });
    const r = junctionStep({
      geom,
      Q_ds: 80,
      laterals: [{ Q: -20, invert: 100, angleDeg: 90 }],
      n: 0.013,
      dL: 100,
      drop: 0.001 * 100,
      D_known: 4,
      knownEnd: 'ds',
      system: 'English',
    });
    expect(r.Q_us).toBe(100);
    // Outflow contributes no axial momentum to the main barrel.
    expect(r.lateralMomentum).toBe(0);
  });
});

describe('junctionStep — confluence momentum balance', () => {
  // Build a section table the way the stage-walker does, so junctionStep can
  // resolve a lateral's `sectionId` through its `sectionLookup` callback.
  const mainSection: ChannelSection = {
    id: 1,
    kind: 'rectangular-open',
    baseWidth: 10,
  };
  const lateralSection: ChannelSection = {
    id: 2,
    kind: 'rectangular-open',
    baseWidth: 5,
  };
  const sectionLookup = (id: number) =>
    id === 1 ? mainSection : id === 2 ? lateralSection : undefined;
  const geom = new RectangularOpenGeometry(
    mainSection as Extract<ChannelSection, { kind: 'rectangular-open' }>,
  );

  it('perpendicular laterals: lateralMomentum = 0', () => {
    const r = junctionStep({
      geom,
      Q_ds: 100,
      laterals: [{ Q: 30, invert: 100, angleDeg: 90, sectionId: 2 }],
      n: 0.013,
      dL: 100,
      drop: 0.1,
      D_known: 4,
      knownEnd: 'ds',
      sectionLookup,
      system: 'English',
    });
    expect(r.lateralMomentum).toBe(0);
    expect(r.D_other_with_confluence).toBe(r.D_other);
  });

  it('head-on lateral (θ=0°): lateralMomentum > 0', () => {
    const r = junctionStep({
      geom,
      Q_ds: 100,
      laterals: [{ Q: 30, invert: 100, angleDeg: 0, sectionId: 2 }],
      n: 0.013,
      dL: 100,
      drop: 0.1,
      D_known: 4,
      knownEnd: 'ds',
      sectionLookup,
      system: 'English',
    });
    expect(r.lateralMomentum).toBeGreaterThan(0);
    // Confluence-corrected u/s depth differs from the friction-only reach
    // value once axial momentum is non-zero.
    expect(r.D_other_with_confluence).not.toBe(r.D_other);
  });

  it('45° lateral momentum is between perpendicular and head-on', () => {
    const ds = (angle: number) =>
      junctionStep({
        geom,
        Q_ds: 100,
        laterals: [{ Q: 30, invert: 100, angleDeg: angle, sectionId: 2 }],
        n: 0.013,
        dL: 100,
        drop: 0.1,
        D_known: 4,
        knownEnd: 'ds',
        sectionLookup,
        system: 'English',
      }).lateralMomentum;
    const m_perp = ds(90);
    const m_45 = ds(45);
    const m_head = ds(0);
    expect(m_perp).toBe(0);
    expect(m_45).toBeGreaterThan(0);
    expect(m_45).toBeLessThan(m_head);
    // For uniform Q and same lateral section: M(θ) = Q·V·cos(θ), so
    // M(45°) ≈ M(0°)·cos(45°) ≈ M(0°)·0.7071
    expect(m_45 / m_head).toBeCloseTo(Math.cos(Math.PI / 4), 4);
  });

  it('falls back to main geometry when sectionLookup is omitted', () => {
    // No sectionLookup → lateral velocity is computed using the main barrel
    // section as the proxy. Should still produce a non-zero momentum for an
    // axial inflow.
    const r = junctionStep({
      geom,
      Q_ds: 100,
      laterals: [{ Q: 30, invert: 100, angleDeg: 0 }],
      n: 0.013,
      dL: 100,
      drop: 0.1,
      D_known: 4,
      knownEnd: 'ds',
      system: 'English',
    });
    expect(r.lateralMomentum).toBeGreaterThan(0);
  });

  it('downstream march: confluence correction is skipped (stays at reach result)', () => {
    const r = junctionStep({
      geom,
      Q_ds: 100,
      laterals: [{ Q: 30, invert: 100, angleDeg: 0, sectionId: 2 }],
      n: 0.013,
      dL: 100,
      drop: 0.1,
      D_known: 4,
      knownEnd: 'us',
      sectionLookup,
      system: 'English',
    });
    expect(r.D_other_with_confluence).toBe(r.D_other);
  });
});
