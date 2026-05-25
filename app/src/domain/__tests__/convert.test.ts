import { describe, it, expect } from 'vitest';
import {
  convertProject,
  factorsBetweenSystems,
  ENGLISH_TO_SI,
  SI_TO_ENGLISH,
} from '../convert';
import type { Project } from '../project';

const fixture: Project = {
  title: ['Test', '', ''],
  units: 'English',
  dialect: 'CFS-ft',
  sections: [
    { id: 1, kind: 'pipe', diameter: 3.0, count: 1 },
    {
      id: 2,
      kind: 'trapezoidal-open',
      baseWidth: 10,
      zL: 1.5,
      zR: 1.5,
      icf: -0.25,
      piers: { count: 1, avgWidth: 0.5 },
    },
    {
      id: 3,
      kind: 'irregular-open',
      points: [{ x: 0, y: 5 }, { x: 5, y: 0 }, { x: 10, y: 5 }],
      piers: { count: 2, avgWidth: 0.5, baseHeights: [2, 3] },
    },
  ],
  elements: [
    { id: 'so', kind: 'SO', station: 0, invert: 100, sectionId: 1 },
    {
      id: 'r1',
      kind: 'R',
      station: 100,
      invert: 100.5,
      sectionId: 1,
      manningN: 0.013,
      curveAngleDeg: 30,
    },
    {
      id: 'jx',
      kind: 'JX',
      station: 200,
      invert: 101,
      sectionId: 1,
      manningN: 0.013,
      laterals: [{ Q: 10, invert: 101, angleDeg: 90, sectionId: 2 }],
    },
    { id: 'sh', kind: 'SH', station: 300, invert: 110, sectionId: 1, Q: 50 },
  ],
  profiles: [{ qFactor: 1.0, qAtSH: 50 }],
};

describe('factorsBetweenSystems', () => {
  it('null when from===to', () => {
    expect(factorsBetweenSystems('English', 'English')).toBeNull();
    expect(factorsBetweenSystems('SI', 'SI')).toBeNull();
  });
  it('English → SI uses ENGLISH_TO_SI', () => {
    expect(factorsBetweenSystems('English', 'SI')).toEqual(ENGLISH_TO_SI);
  });
  it('SI → English uses SI_TO_ENGLISH', () => {
    expect(factorsBetweenSystems('SI', 'English')).toEqual(SI_TO_ENGLISH);
  });
});

describe('convertProject — English → SI', () => {
  const converted = convertProject(fixture, ENGLISH_TO_SI);

  it('all element stations are multiplied by 0.3048', () => {
    for (let i = 0; i < fixture.elements.length; i++) {
      expect(converted.elements[i]!.station).toBeCloseTo(
        fixture.elements[i]!.station * 0.3048,
        6,
      );
    }
  });

  it('all element inverts are multiplied by 0.3048', () => {
    for (let i = 0; i < fixture.elements.length; i++) {
      expect(converted.elements[i]!.invert).toBeCloseTo(
        fixture.elements[i]!.invert * 0.3048,
        6,
      );
    }
  });

  it('SH.Q is multiplied by 0.0283168465592', () => {
    const sh = converted.elements.find((e) => e.kind === 'SH')!;
    if (sh.kind === 'SH') expect(sh.Q).toBeCloseTo(50 * 0.0283168465592, 8);
  });

  it('JX lateral Q and invert convert', () => {
    const jx = converted.elements.find((e) => e.kind === 'JX')!;
    if (jx.kind === 'JX') {
      expect(jx.laterals[0]!.Q).toBeCloseTo(10 * 0.0283168465592, 8);
      expect(jx.laterals[0]!.invert).toBeCloseTo(101 * 0.3048, 6);
      expect(jx.laterals[0]!.angleDeg).toBe(90); // angle unchanged
    }
  });

  it("Manning's n is unchanged (dialect-independent in the engine)", () => {
    const r = converted.elements.find((e) => e.kind === 'R')!;
    if (r.kind === 'R') expect(r.manningN).toBe(0.013);
  });

  it('pipe diameter converts', () => {
    const pipe = converted.sections.find((s) => s.kind === 'pipe')!;
    if (pipe.kind === 'pipe') expect(pipe.diameter).toBeCloseTo(3.0 * 0.3048, 6);
  });

  it('trapezoidal baseWidth + icf convert; side slopes unchanged', () => {
    const trap = converted.sections.find((s) => s.kind === 'trapezoidal-open')!;
    if (trap.kind === 'trapezoidal-open') {
      expect(trap.baseWidth).toBeCloseTo(10 * 0.3048, 6);
      expect(trap.icf).toBeCloseTo(-0.25 * 0.3048, 6);
      expect(trap.zL).toBe(1.5);
      expect(trap.zR).toBe(1.5);
      expect(trap.piers?.avgWidth).toBeCloseTo(0.5 * 0.3048, 6);
    }
  });

  it('irregular points + pier baseHeights convert', () => {
    const ir = converted.sections.find((s) => s.kind === 'irregular-open')!;
    if (ir.kind === 'irregular-open') {
      expect(ir.points[0]).toEqual({ x: 0, y: 5 * 0.3048 });
      expect(ir.points[2]!.x).toBeCloseTo(10 * 0.3048, 6);
      expect(ir.piers?.baseHeights).toEqual([2 * 0.3048, 3 * 0.3048]);
    }
  });

  it('profile qAtSH converts', () => {
    expect(converted.profiles[0]!.qAtSH).toBeCloseTo(50 * 0.0283168465592, 8);
  });

  it('curve angles and other dimensionless fields are unchanged', () => {
    const r = converted.elements.find((e) => e.kind === 'R')!;
    if (r.kind === 'R') expect(r.curveAngleDeg).toBe(30);
  });
});

describe('convertProject — round trip', () => {
  it('English → SI → English recovers original values within float tolerance', () => {
    const there = convertProject(fixture, ENGLISH_TO_SI);
    const back = convertProject(there, SI_TO_ENGLISH);
    for (let i = 0; i < fixture.elements.length; i++) {
      expect(back.elements[i]!.station).toBeCloseTo(fixture.elements[i]!.station, 6);
      expect(back.elements[i]!.invert).toBeCloseTo(fixture.elements[i]!.invert, 6);
    }
    const sh0 = fixture.elements.find((e) => e.kind === 'SH')!;
    const shBack = back.elements.find((e) => e.kind === 'SH')!;
    if (sh0.kind === 'SH' && shBack.kind === 'SH') {
      expect(shBack.Q).toBeCloseTo(sh0.Q, 6);
    }
  });
});
