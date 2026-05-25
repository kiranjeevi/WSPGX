import { describe, it, expect } from 'vitest';
import { parseOut } from '../out-parser';
import { writeOut } from '@/engine/report';
import { solve } from '@/engine/solver';
import { fullPropertiesTest } from '@/domain/fixtures/full-properties-test';

/**
 * Direct unit tests for the .OUT parser using a hand-crafted fixture that
 * mirrors WSPG's tabular output layout (per the LA County WSPG manual samples). Plus a
 * writer→parser round-trip — `writeOut` produces text that `parseOut`
 * reads back without losing the per-element profile points.
 *
 * When real goldens land in `goldens/<NAME>/`, only tolerance numbers
 * should need adjustment; the structural contract is locked in here.
 */

describe('parseOut — synthesized WSPG-style fixture', () => {
  // Hand-crafted fixture roughly following the LA County WSPG manual sample formatting.
  // Two columns of numbers per row, banner lines around it.
  const SAMPLE_OUT = `
WATER SURFACE PROFILE      Sample test problem
                           Trapezoidal channel
                           Subcritical reach

============================================================================
PROFILE 1   Q_FACTOR = 1.000   Q_AT_HEADWORKS = 100.00
----------------------------------------------------------------------------
STATION   INVERT  DEPTH  WS_ELEV    Q     V    HV    EGL    Dc    Sf  MODE  EL
----------------------------------------------------------------------------
0+00.00   100.00  4.000  104.00  100.0  2.50 0.097  104.10 1.46 1.0e-3 open  SO
1+00.00   100.50  4.050  104.55  100.0  2.47 0.095  104.65 1.46 9.5e-4 open  R
2+00.00   101.00  4.080  105.08  100.0  2.45 0.093  105.17 1.46 9.0e-4 open  R
3+00.00   101.50  4.100  105.60  100.0  2.44 0.092  105.69 1.46 8.7e-4 open  SH
============================================================================
`.trim();

  const result = parseOut(SAMPLE_OUT);

  it('captures the title block', () => {
    expect(result.title.length).toBeGreaterThanOrEqual(1);
    expect(result.title.join(' ')).toContain('Sample test problem');
  });

  it('discovers a single profile', () => {
    expect(result.profiles).toHaveLength(1);
    expect(result.profiles[0]!.qFactor).toBe(1.0);
    expect(result.profiles[0]!.qAtSH).toBe(100.0);
  });

  it('extracts one point per data row (4 in this fixture)', () => {
    expect(result.profiles[0]!.points).toHaveLength(4);
  });

  it('parses station, invert, depth, WS, Q, V, HV, EGL on each point', () => {
    const p = result.profiles[0]!.points[0]!;
    expect(p.station).toBe(0);
    expect(p.invert).toBeCloseTo(100, 2);
    expect(p.D).toBeCloseTo(4.0, 3);
    expect(p.WS).toBeCloseTo(104.0, 2);
    expect(p.Q).toBeCloseTo(100, 1);
    expect(p.V).toBeCloseTo(2.5, 2);
    expect(p.HV).toBeCloseTo(0.097, 3);
    expect(p.EGL).toBeCloseTo(104.1, 2);
  });

  it('rejects rows where WS - invert ≠ D (loss / metadata rows)', () => {
    // A "loss" row that has L_to_next, Sf_avg, … in place of a state row.
    // The first 8 numerics don't satisfy WS = invert + D, so it's rejected.
    const lossRow = '         100.00  0.00242  0.00372  0.42  0.0157  3.00\n';
    const r = parseOut(lossRow);
    expect(r.profiles).toEqual([]);
  });

  it('recovers gracefully from interspersed non-data text', () => {
    // Mix data rows with banner / header / footnote lines.
    const noisy = [
      '*** PAGE 2 ***',
      '----------',
      'STATION INVERT DEPTH WS_ELEV Q V HV EGL Dc Sf MODE EL',
      '0+00.00 100.00 4.000 104.00 100.0 2.50 0.097 104.10 1.46 1.0e-3 open SO',
      'BRIDGE ENTRANCE 3.00',
      '1+00.00 100.50 4.050 104.55 100.0 2.47 0.095 104.65 1.46 9.5e-4 open R',
      '*** end of page ***',
    ].join('\n');
    const r = parseOut(noisy);
    expect(r.profiles[0]?.points.length).toBe(2);
  });
});

describe('writeOut → parseOut round-trip', () => {
  // The WSPGX writer produces a fixed-width text report; the WSPGX parser
  // reads it back. Round-trip preserves station / invert / D / WS / V / HV
  // values within rounding tolerance (writer outputs 2-3 decimals).
  const project = fullPropertiesTest;
  const solveResult = solve(project);
  const text = writeOut(project, solveResult);
  const parsed = parseOut(text);

  it('round-trip recovers at least one profile', () => {
    expect(parsed.profiles.length).toBeGreaterThan(0);
  });

  it('round-trip keeps the same number of profile points', () => {
    const orig = solveResult.profiles[0]!.points.length;
    const got = parsed.profiles[0]!.points.length;
    expect(got).toBe(orig);
  });

  it('round-trip preserves station, WS, depth, V, HV (within writer rounding)', () => {
    const origPts = solveResult.profiles[0]!.points;
    const gotPts = parsed.profiles[0]!.points;
    for (let i = 0; i < origPts.length; i++) {
      const o = origPts[i]!;
      const g = gotPts[i]!;
      // Writer prints stations to 2 decimals → tolerance 0.01.
      expect(g.station).toBeCloseTo(o.station, 2);
      // Elevations / depths printed to 2-3 decimals → tolerance 0.01.
      expect(g.WS).toBeCloseTo(o.HGL, 2);
      expect(g.D).toBeCloseTo(o.D, 2);
      expect(g.V).toBeCloseTo(o.V, 2);
      expect(g.HV).toBeCloseTo(o.HV, 2);
    }
  });
});

describe('parseOut — empty / malformed inputs', () => {
  it('empty string → empty result', () => {
    const r = parseOut('');
    expect(r.profiles).toEqual([]);
    expect(r.title).toEqual([]);
  });

  it('non-OUT garbage → empty profiles', () => {
    const r = parseOut('hello world\nthis is not a wspgw output');
    expect(r.profiles).toEqual([]);
  });
});
