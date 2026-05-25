import { describe, it, expect } from 'vitest';
import { composite } from '../composite';
import type { ProfilePoint, ProfileResult } from '../types';

/**
 * Build a synthetic ProfilePoint with the fields the composite stitcher
 * actually inspects. Defaults are sane "no signal" placeholders.
 */
function pt(opts: {
  station: number;
  D: number;
  F: number;
  elementId?: string;
  HV?: number;
  invert?: number;
}): ProfilePoint {
  const D = opts.D;
  const inv = opts.invert ?? 100;
  return {
    elementId: opts.elementId ?? `el-${opts.station}`,
    kind: 'R',
    station: opts.station,
    invert: inv,
    D,
    HGL: inv + D,
    HV: opts.HV ?? 0,
    EGL: inv + D + (opts.HV ?? 0),
    V: 0,
    Q: 100,
    flowMode: 'open',
    stage: 'upper',
    F: opts.F,
  };
}

function profile(stage: 'upper' | 'lower', points: ProfilePoint[]): ProfileResult {
  return {
    profileIndex: 0,
    points: points.map((p) => ({ ...p, stage })),
    converged: true,
    diagnostics: [],
  };
}

describe('composite — momentum-criterion stitch', () => {
  it('all-subcritical case: upper dominates everywhere, no jump notes', () => {
    // F_upper > F_lower at every station → upper-stage depths used throughout.
    const upper = profile('upper', [
      pt({ station: 0, D: 4, F: 100, elementId: 'a' }),
      pt({ station: 100, D: 4.1, F: 105, elementId: 'b' }),
      pt({ station: 200, D: 4.2, F: 110, elementId: 'c' }),
    ]);
    const lower = profile('lower', [
      pt({ station: 0, D: 0.5, F: 50, elementId: 'a' }),
      pt({ station: 100, D: 0.6, F: 55, elementId: 'b' }),
      pt({ station: 200, D: 0.7, F: 60, elementId: 'c' }),
    ]);
    const r = composite(upper, lower);
    expect(r.points.map((p) => p.D)).toEqual([4, 4.1, 4.2]);
    expect(r.diagnostics.filter((d) => /JUMP|Regime change/.test(d.message))).toHaveLength(0);
  });

  it('all-supercritical case: lower dominates everywhere', () => {
    const upper = profile('upper', [
      pt({ station: 0, D: 5, F: 50, elementId: 'a' }),
      pt({ station: 100, D: 5, F: 55, elementId: 'b' }),
    ]);
    const lower = profile('lower', [
      pt({ station: 0, D: 0.5, F: 100, elementId: 'a' }),
      pt({ station: 100, D: 0.6, F: 110, elementId: 'b' }),
    ]);
    const r = composite(upper, lower);
    expect(r.points.map((p) => p.D)).toEqual([0.5, 0.6]);
    expect(r.diagnostics.filter((d) => /JUMP|Regime change/.test(d.message))).toHaveLength(0);
  });

  it('emits an info JUMP when d/s is sub and u/s is super (canonical jump)', () => {
    // Physical setup: jump in the middle of a reach.
    //   - Upstream (idx 1) is supercritical (low D, lower-stage dominates)
    //   - Downstream (idx 0) is subcritical (high D, upper-stage dominates)
    // In FLOW direction (u/s → d/s) this is super → sub = textbook hydraulic
    // jump. In iteration order (d/s → u/s) we see prevDominant='upper' then
    // dominant='lower' → the impl tags this as JUMP at info level.
    const upper = profile('upper', [
      pt({ station: 0, D: 4, F: 200, elementId: 'a' }),  // sub wins (F=200 > 100)
      pt({ station: 100, D: 4, F: 80, elementId: 'b' }), // super wins (F=80 < 150)
    ]);
    const lower = profile('lower', [
      pt({ station: 0, D: 0.5, F: 100, elementId: 'a' }),
      pt({ station: 100, D: 0.5, F: 150, elementId: 'b' }),
    ]);
    const r = composite(upper, lower);
    expect(r.points[0]!.D).toBe(4);   // d/s = sub (post-jump tailwater)
    expect(r.points[1]!.D).toBe(0.5); // u/s = super (pre-jump reach)
    const jump = r.diagnostics.find((d) => d.level === 'info' && /Hydraulic JUMP/.test(d.message));
    expect(jump).toBeDefined();
  });

  it('warns on sub-above-super (unusual: needs a chute / drop / sluice control)', () => {
    // d/s is super, u/s is sub. This requires a structure to convert sub → super
    // going downstream, which the composite stitcher flags as a warning.
    const upper = profile('upper', [
      pt({ station: 0, D: 4, F: 80, elementId: 'a' }),
      pt({ station: 100, D: 4, F: 200, elementId: 'b' }),
    ]);
    const lower = profile('lower', [
      pt({ station: 0, D: 0.5, F: 150, elementId: 'a' }),
      pt({ station: 100, D: 0.5, F: 100, elementId: 'b' }),
    ]);
    const r = composite(upper, lower);
    expect(r.points[0]!.D).toBe(0.5);
    expect(r.points[1]!.D).toBe(4);
    const warn = r.diagnostics.find((d) => d.level === 'warn' && /sub → super/.test(d.message));
    expect(warn).toBeDefined();
  });

  it('falls back to deeper-D when F is missing on either side', () => {
    const upper = profile('upper', [
      { ...pt({ station: 0, D: 4, F: 0 }), F: undefined },
    ]);
    const lower = profile('lower', [
      { ...pt({ station: 0, D: 1, F: 0 }), F: undefined },
    ]);
    const r = composite(upper, lower);
    expect(r.points[0]!.D).toBe(4); // deeper wins
  });
});
