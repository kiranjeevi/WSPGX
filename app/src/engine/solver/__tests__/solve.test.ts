import { describe, it, expect } from 'vitest';
import { solve } from '..';
import type { Project } from '@/domain/project';
import { fullPropertiesTest } from '@/domain/fixtures/full-properties-test';

describe('solve — happy path with fullPropertiesTest fixture', () => {
  it('returns one profile with one point per element', () => {
    const result = solve(fullPropertiesTest);
    expect(result.profiles).toHaveLength(1);
    const profile = result.profiles[0]!;
    expect(profile.points).toHaveLength(fullPropertiesTest.elements.length);
  });

  it('points are ordered by station (d/s → u/s)', () => {
    const result = solve(fullPropertiesTest);
    const stations = result.profiles[0]!.points.map((p) => p.station);
    for (let i = 1; i < stations.length; i++) {
      expect(stations[i]).toBeGreaterThanOrEqual(stations[i - 1]!);
    }
  });

  it('every point has finite numeric values', () => {
    const result = solve(fullPropertiesTest);
    for (const p of result.profiles[0]!.points) {
      expect(Number.isFinite(p.D)).toBe(true);
      expect(Number.isFinite(p.HGL)).toBe(true);
      expect(Number.isFinite(p.HV)).toBe(true);
      expect(Number.isFinite(p.EGL)).toBe(true);
      expect(Number.isFinite(p.V)).toBe(true);
      expect(p.D).toBeGreaterThanOrEqual(0);
      expect(p.HGL).toBeGreaterThan(p.invert - 1e-6);
      expect(p.EGL).toBeGreaterThanOrEqual(p.HGL);
    }
  });

  it('boundary points carry the SO/SH seed flags', () => {
    const result = solve(fullPropertiesTest);
    const points = result.profiles[0]!.points;
    const so = points.find((p) => p.kind === 'SO');
    const sh = points.find((p) => p.kind === 'SH');
    expect(so).toBeDefined();
    expect(sh).toBeDefined();
  });

  it('discharge propagates: Q at SO ≤ Q at SH (continuity, no laterals)', () => {
    const result = solve(fullPropertiesTest);
    const points = result.profiles[0]!.points;
    const so = points.find((p) => p.kind === 'SO')!;
    const sh = points.find((p) => p.kind === 'SH')!;
    expect(so.Q).toBeCloseTo(sh.Q, 6);
  });
});

describe('solve — error handling', () => {
  it('rejects empty element list', () => {
    const empty: Project = {
      ...fullPropertiesTest,
      elements: [],
    };
    const r = solve(empty);
    expect(r.diagnostics.some((d) => d.level === 'error')).toBe(true);
  });

  it('flags missing SO / SH boundaries', () => {
    const bad: Project = {
      ...fullPropertiesTest,
      elements: fullPropertiesTest.elements.slice(1), // strip SO
    };
    const r = solve(bad);
    expect(r.diagnostics.some((d) => /SO/.test(d.message))).toBe(true);
  });
});

describe('solve — multi-profile', () => {
  it('runs each ProfileSpec', () => {
    const project: Project = {
      ...fullPropertiesTest,
      profiles: [{ qFactor: 1.0 }, { qFactor: 0.5 }, { qFactor: 1.5 }],
    };
    const r = solve(project);
    expect(r.profiles).toHaveLength(3);
  });

  it('opts.profileIndex restricts to one profile', () => {
    const project: Project = {
      ...fullPropertiesTest,
      profiles: [{ qFactor: 1.0 }, { qFactor: 0.5 }],
    };
    const r = solve(project, { profileIndex: 1 });
    expect(r.profiles).toHaveLength(1);
    expect(r.profiles[0]!.profileIndex).toBe(1);
  });
});
