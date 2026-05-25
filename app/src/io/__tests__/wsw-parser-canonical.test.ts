import { describe, expect, it } from 'vitest';
import type {
  Junction,
  Reach,
  SystemHeadworks,
  SystemOutlet,
  Transition,
} from '../../domain/elements';
import type {
  IrregularOpen,
  PipeSection,
  TrapezoidalCovered,
} from '../../domain/channels';
import { parseCanonical } from '../wsw-parser-canonical';
import { detectDialect, parseWsw } from '../wsw-parser';

// EX1 — trapezoidal-covered reaches + a transition. English units, no T1 flag
// in col 80 (the trailing "0" at the end of T1 line is the CFS-ft flag).
const EX1 = `T1 EXAMPLE #1 REACH & TRANSITION ANALYSIS                                      0
T2 DESIGNED AND DEVELOPED BY S J SHAHIN, G J PEDERSON & R A SCHAEFFER
T3 LOS ANGELES COUNTY FLOOD CONTROL DISTRICT
SO       .000    .000  1                            12.000
R    4000.000  20.000  1      .014                                  .000
TS   4100.000  20.160  2      .014                                  .000
R    5100.000  21.760  2      .014                                  .000
SH   5100.000  21.760  2                            21.760
CD   1  3   0    .000   8.000   10.000  .000  .000  .000
CD   2  3   0    .000   6.000   10.000  .000  .000  .000
Q           575.400   .0
`;

describe('detectDialect', () => {
  it('identifies canonical layout from "T1 " with a trailing space', () => {
    expect(detectDialect(EX1)).toBe('canonical');
  });

  it('identifies node/link layout from "T1Title" with no space', () => {
    expect(detectDialect('T1Full Properties Test\n')).toBe('node-link');
  });

  it('falls back to node/link when no T1 line is present', () => {
    expect(detectDialect('\n\n  SO 1 0+00.00 100.00 - -\n')).toBe('node-link');
  });
});

describe('parseCanonical — EX1 (reaches + transition)', () => {
  const { project, errors } = parseCanonical(EX1);

  it('captures the titles', () => {
    expect(project.title[0].trim()).toMatch(/EXAMPLE #1/);
    expect(project.title[1].trim()).toMatch(/SHAHIN/);
    expect(project.title[2].trim()).toMatch(/LOS ANGELES/);
  });

  it('picks up dialect CFS-ft from T1 col-80 flag', () => {
    expect(project.dialect).toBe('CFS-ft');
    expect(project.units).toBe('English');
  });

  it('parses the 5 elements in order (SO, R, TS, R, SH)', () => {
    expect(project.elements.map((e) => e.kind)).toEqual(['SO', 'R', 'TS', 'R', 'SH']);
  });

  it('assigns stations from the fixed-column values', () => {
    expect(project.elements.map((e) => e.station)).toEqual([
      0,
      4000,
      4100,
      5100,
      5100, // SH inherits from the reach above it
    ]);
  });

  it('assigns inverts from the fixed-column values', () => {
    const inverts = project.elements.map((e) => e.invert);
    expect(inverts[0]).toBeCloseTo(0);
    expect(inverts[1]).toBeCloseTo(20.0);
    expect(inverts[2]).toBeCloseTo(20.16);
    expect(inverts[3]).toBeCloseTo(21.76);
    expect(inverts[4]).toBeCloseTo(21.76); // SH inherits
  });

  it("carries Manning's n on every length-bearing element", () => {
    const r1 = project.elements[1] as Reach;
    const ts = project.elements[2] as Transition;
    const r2 = project.elements[3] as Reach;
    expect(r1.manningN).toBeCloseTo(0.014);
    expect(ts.manningN).toBeCloseTo(0.014);
    expect(r2.manningN).toBeCloseTo(0.014);
  });

  it('builds two trapezoidal-covered CD sections', () => {
    expect(project.sections).toHaveLength(2);
    const cd1 = project.sections[0] as TrapezoidalCovered;
    const cd2 = project.sections[1] as TrapezoidalCovered;
    expect(cd1.kind).toBe('trapezoidal-covered');
    expect(cd1.id).toBe(1);
    expect(cd1.baseWidth).toBeCloseTo(10.0);
    expect(cd1.height).toBeCloseTo(8.0);
    expect(cd2.kind).toBe('trapezoidal-covered');
    expect(cd2.baseWidth).toBeCloseTo(10.0);
    expect(cd2.height).toBeCloseTo(6.0);
  });

  it('writes the Q line into profile[0].qAtSH and onto SH.Q', () => {
    expect(project.profiles).toHaveLength(1);
    expect(project.profiles[0].qAtSH).toBeCloseTo(575.4);
    const sh = project.elements[4] as SystemHeadworks;
    expect(sh.Q).toBeCloseTo(575.4);
  });

  it('records the SO wsElev (control)', () => {
    const so = project.elements[0] as SystemOutlet;
    expect(so.wsElev).toBeCloseTo(12.0);
  });

  it('reports no hard errors for a valid input', () => {
    expect(errors.filter((e) => e.severity === 'error')).toEqual([]);
  });
});

describe('parseCanonical — .000 inheritance for zero-length elements', () => {
  const INHERIT = `T1 Inheritance test                                                             0
SO       .000    .000  1
R    1000.000  10.000  1      .014
BX       .000    .000  2
R    1050.000  10.300  2      .014
BE       .000    .000  1       .50
R    1500.000  11.000  1      .014
SH       .000    .000  1                            11.000
Q           100.000   .0
CD   1  4   0    .000   4.000     .000  .000  .000  .000
CD   2  4   0    .000   4.000     .000  .000  .000  .000
`;

  const { project } = parseCanonical(INHERIT);

  it('inherits station/invert for BX from the preceding length-bearing reach', () => {
    const bx = project.elements.find((e) => e.kind === 'BX')!;
    expect(bx.station).toBe(1000);
    expect(bx.invert).toBeCloseTo(10.0);
  });

  it('inherits station/invert for BE', () => {
    const be = project.elements.find((e) => e.kind === 'BE')!;
    expect(be.station).toBe(1050);
    expect(be.invert).toBeCloseTo(10.3);
  });

  it('inherits station/invert for SH', () => {
    const sh = project.elements[project.elements.length - 1] as SystemHeadworks;
    expect(sh.station).toBe(1500);
    expect(sh.invert).toBeCloseTo(11.0);
  });
});

describe('parseCanonical — PTS across multiple lines (irregular channel)', () => {
  // Minimal irregular example: one CD type 5 with a PTS header on one line
  // and a continuation on the next.
  const IRREG = `T1 Irregular test                                                               0
SO  10000.000   5.000  1
R   11000.000   6.000  1      .020
SH       .000    .000  1                             6.000
CD   1  5   0    .000            .000  .000  .000  .000  .000  .000  .000  .000  .000  .000
PTS  110  2.000 25.870 52.000  9.470 72.000  4.470 86.000  2.670 92.000   .000
PTS     132.000   .000150.000  5.470160.000  6.270172.000  9.470221.000 25.870
Q          1000.000   .0
`;

  const { project, errors } = parseCanonical(IRREG);

  it('concatenates continuation PTS rows under the same IDNO', () => {
    const sec = project.sections[0] as IrregularOpen;
    expect(sec.kind).toBe('irregular-open');
    expect(sec.points).toHaveLength(10);
    // First and last pair per the EX4 data:
    expect(sec.points[0].x).toBeCloseTo(2.0);
    expect(sec.points[0].y).toBeCloseTo(25.87);
    expect(sec.points[9].x).toBeCloseTo(221.0);
    expect(sec.points[9].y).toBeCloseTo(25.87);
  });

  it('reports no hard errors', () => {
    expect(errors.filter((e) => e.severity === 'error')).toEqual([]);
  });
});

describe('parseWsw — dispatches to the right dialect', () => {
  it('uses canonical for EX1', () => {
    const { project, errors } = parseWsw(EX1);
    expect(errors.filter((e) => e.severity === 'error')).toEqual([]);
    expect(project.elements.map((e) => e.kind)).toEqual(['SO', 'R', 'TS', 'R', 'SH']);
  });

  it('still accepts the node/link fixture unchanged', () => {
    const NODE_LINK = `T1Full Properties Test
T2Test created by automated test
T3Node-Link Architecture

  SO     1 0+00.00         100.00          -         -
  JX     2 1+00.00         103.00          -         -
  SH     3 2+00.00         110.00     1.0000         -
  1+00.00         0+00.00          Pipe         100.00       0.0130 3.0000 ft dia
  2+00.00         1+00.00          Pipe         100.00       0.0130 3.0000 ft dia
`;
    const { project, errors } = parseWsw(NODE_LINK);
    expect(errors).toEqual([]);
    expect(project.elements[0].kind).toBe('SO');
    const sh = project.elements[project.elements.length - 1] as SystemHeadworks;
    expect(sh.Q).toBeCloseTo(1.0);
    const sec = project.sections[0] as PipeSection;
    expect(sec.kind).toBe('pipe');
    expect(sec.diameter).toBeCloseTo(3.0);
    // A Junction is present as one of the JX elements
    const jx = project.elements.find((e) => e.kind === 'JX') as Junction;
    expect(jx.laterals).toEqual([]);
  });
});
