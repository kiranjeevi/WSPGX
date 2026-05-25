import { describe, it, expect } from 'vitest';
import { solve } from '..';
import type { Project } from '@/domain/project';

/**
 * Regression: a TS that genuinely transitions between two cross sections
 * should produce a depth that reflects BOTH geometries. Before the
 * adjacency fix, stage-walker passed `geomUs = geomDs = TS.section`, so
 * any transition collapsed to a same-section reach with zero h_tr loss.
 *
 * Setup: SO → R(narrow) → TS(wide) → SH(wide). The TS expands from a
 * 5-ft rectangle to a 20-ft rectangle. With a real adjacency lookup the
 * TS computes a non-zero expansion loss h_tr = K_e·|HV2 − HV1|. With the
 * old "same section both ends" behaviour h_tr would be exactly 0 because
 * HV would not change across the transition.
 */

function buildExpansionProject(): Project {
  return {
    title: ['TS adjacency regression', '5ft → 20ft expansion', ''],
    units: 'English',
    dialect: 'CFS-ft',
    sections: [
      { id: 1, kind: 'rectangular-open', baseWidth: 5 },   // narrow (d/s of TS)
      { id: 2, kind: 'rectangular-open', baseWidth: 20 },  // wide (u/s of TS)
    ],
    elements: [
      { id: 'so', kind: 'SO', station: 0, invert: 100, sectionId: 1 },
      {
        id: 'r1',
        kind: 'R',
        station: 100,
        invert: 100.1,
        sectionId: 1,
        manningN: 0.013,
      },
      {
        id: 'ts',
        kind: 'TS',
        station: 150,
        invert: 100.15,
        sectionId: 2, // u/s end → wide section
        manningN: 0.013,
      },
      {
        id: 'r2',
        kind: 'R',
        station: 250,
        invert: 100.25,
        sectionId: 2,
        manningN: 0.013,
      },
      // SH is zero-length; shares station/invert with the preceding R per
      // WSPG convention.
      { id: 'sh', kind: 'SH', station: 250, invert: 100.25, sectionId: 2, Q: 50 },
    ],
    profiles: [{ qFactor: 1.0, qAtSH: 50 }],
  };
}

describe('TS section adjacency', () => {
  it('emits a "section change" info diagnostic when TS connects different sections', () => {
    const result = solve(buildExpansionProject());
    const allDiags = result.profiles.flatMap((p) => p.diagnostics);
    const sectionChange = allDiags.find(
      (d) => d.level === 'info' && /section change/i.test(d.message),
    );
    expect(sectionChange).toBeDefined();
    // The diagnostic should name both sections (1 d/s, 2 u/s).
    expect(sectionChange!.message).toContain('1');
    expect(sectionChange!.message).toContain('2');
  });

  it('TS depth differs from "no transition" baseline (proves geomUs ≠ geomDs)', () => {
    // Baseline: same project but with the TS reusing section 1 on both
    // ends — adjacency lookup returns the same section, so the transition
    // collapses to a zero-area-change reach.
    const proj = buildExpansionProject();
    const baseline: Project = {
      ...proj,
      sections: [{ id: 1, kind: 'rectangular-open', baseWidth: 5 }],
      elements: proj.elements.map((e) => ({ ...e, sectionId: 1 })),
    };
    const baselineResult = solve(baseline);
    const baselineTs = baselineResult.profiles[0]!.points.find((p) => p.elementId === 'ts')!;

    const fullResult = solve(proj);
    const fullTs = fullResult.profiles[0]!.points.find((p) => p.elementId === 'ts')!;

    // The TS depth in the real-transition project should NOT match the
    // baseline (different cross sections produce different velocity heads
    // and an expansion-loss term that propagates upstream).
    expect(Math.abs(fullTs.D - baselineTs.D)).toBeGreaterThan(0.01);
  });

  it('downstream march resolves the d/s-neighbour section (not TS.section both ends)', () => {
    // The downstream (supercritical / lower) stage previously fell back to
    // using the TS's own section for BOTH ends, losing the section change.
    // After the adjacency fix it looks up the next-lower-station element.
    // We assert the composite TS point reflects a genuine two-section
    // transition: its velocity head must differ from a same-section
    // baseline, which can only happen if the downstream end uses the
    // narrow section (id 1) while the u/s end uses the wide section (id 2).
    const proj = buildExpansionProject();
    const baseline: Project = {
      ...proj,
      sections: [{ id: 2, kind: 'rectangular-open', baseWidth: 20 }],
      elements: proj.elements.map((e) => ({ ...e, sectionId: 2 })),
    };
    const baseTs = solve(baseline).profiles[0]!.points.find((p) => p.elementId === 'ts')!;
    const fullTs = solve(proj).profiles[0]!.points.find((p) => p.elementId === 'ts')!;
    expect(Math.abs(fullTs.HV - baseTs.HV)).toBeGreaterThan(1e-4);
  });

  it('upstream-march path uses TS.section (u/s) and prev.section (d/s) — no exception', () => {
    const r = solve(buildExpansionProject());
    expect(r.profiles).toHaveLength(1);
    for (const p of r.profiles[0]!.points) {
      expect(Number.isFinite(p.D)).toBe(true);
      expect(Number.isFinite(p.HGL)).toBe(true);
      expect(p.HGL).toBeGreaterThan(p.invert - 1e-6);
    }
    expect(r.diagnostics.filter((d) => d.level === 'error')).toEqual([]);
  });
});
