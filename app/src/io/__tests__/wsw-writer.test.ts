import { describe, it, expect } from 'vitest';
import { writeCanonical } from '../wsw-writer';
import { parseWsw } from '../wsw-parser';
import type { Project } from '@/domain/project';

/**
 * Build a tiny but representative project — covers SO, R, JX, SH, plus pipe
 * + trapezoid sections. Round-tripping must reproduce these fields.
 */
function makeProject(): Project {
  return {
    title: ['Round Trip Test', 'Tiny network', 'Two sections'],
    units: 'English',
    dialect: 'CFS-ft',
    sections: [
      { id: 1, kind: 'pipe', diameter: 3.0, count: 2 },
      { id: 2, kind: 'trapezoidal-open', baseWidth: 8.0, zL: 1.5, zR: 1.5 },
    ],
    elements: [
      { id: 'n1', kind: 'SO', station: 0, invert: 100.0, sectionId: 1 },
      {
        id: 'n2',
        kind: 'R',
        station: 100,
        invert: 100.5,
        sectionId: 1,
        manningN: 0.013,
      },
      {
        id: 'n3',
        kind: 'JX',
        station: 200,
        invert: 101.5,
        sectionId: 1,
        manningN: 0.013,
        laterals: [{ Q: 5.0, invert: 101.5, angleDeg: 90 }],
      },
      { id: 'n4', kind: 'SH', station: 300, invert: 105.0, sectionId: 2, Q: 25.0 },
    ],
    profiles: [{ qFactor: 1.0, qAtSH: 25.0 }],
  };
}

describe('writeCanonical', () => {
  it('produces a non-empty .wsw text starting with T1', () => {
    const text = writeCanonical(makeProject());
    expect(text.length).toBeGreaterThan(0);
    expect(text.split('\n')[0]).toMatch(/^T1/);
  });

  it('emits one CD line per section', () => {
    const text = writeCanonical(makeProject());
    const cds = text.split('\n').filter((l) => l.startsWith('CD'));
    expect(cds).toHaveLength(2);
  });

  it('emits one element line per element', () => {
    const text = writeCanonical(makeProject());
    const elementCodes = ['SO', 'R ', 'JX', 'SH'];
    for (const code of elementCodes) {
      const matched = text.split('\n').filter((l) => l.startsWith(code));
      expect(matched.length).toBeGreaterThan(0);
    }
  });

  it('emits a Q line per profile', () => {
    const text = writeCanonical(makeProject());
    const qs = text.split('\n').filter((l) => /^Q\s/.test(l));
    expect(qs).toHaveLength(1);
  });

  it('places station values with the decimal anchored at column 10', () => {
    const text = writeCanonical(makeProject());
    const soLine = text.split('\n').find((l) => l.startsWith('SO'))!;
    // Station 0 should render as ".000" with the dot at col 10 (1-based).
    // Cols 5-13 hold the station (9 chars wide).
    expect(soLine.charAt(9)).toBe('.'); // col 10 (0-based 9)
  });
});

describe('writeCanonical → parseWsw round-trip', () => {
  it('preserves titles, dialect, sections, elements, and profiles', () => {
    const project = makeProject();
    const text = writeCanonical(project);
    const { project: roundTripped, errors } = parseWsw(text);
    const fatal = errors.filter((e) => e.severity === 'error');
    expect(fatal).toEqual([]);
    expect(roundTripped.title).toEqual(project.title);
    expect(roundTripped.dialect).toBe(project.dialect);
    expect(roundTripped.sections).toHaveLength(project.sections.length);
    expect(roundTripped.elements).toHaveLength(project.elements.length);
    expect(roundTripped.profiles).toHaveLength(project.profiles.length);
  });

  it('preserves section dimensions to 3 decimal places', () => {
    const project = makeProject();
    const text = writeCanonical(project);
    const { project: rt } = parseWsw(text);
    const pipe = rt.sections.find((s) => s.kind === 'pipe');
    expect(pipe).toBeDefined();
    if (pipe?.kind === 'pipe') {
      expect(pipe.diameter).toBeCloseTo(3.0, 3);
      expect(pipe.count).toBe(2);
    }
    const trap = rt.sections.find((s) => s.kind === 'trapezoidal-open');
    if (trap?.kind === 'trapezoidal-open') {
      expect(trap.baseWidth).toBeCloseTo(8.0, 3);
      expect(trap.zL).toBeCloseTo(1.5, 3);
      expect(trap.zR).toBeCloseTo(1.5, 3);
    }
  });

  it('preserves element station/invert/sectionId across the round-trip', () => {
    const project = makeProject();
    const text = writeCanonical(project);
    const { project: rt } = parseWsw(text);
    for (let i = 0; i < project.elements.length; i++) {
      const orig = project.elements[i]!;
      const rtEl = rt.elements[i]!;
      expect(rtEl.kind).toBe(orig.kind);
      expect(rtEl.station).toBeCloseTo(orig.station, 3);
      expect(rtEl.invert).toBeCloseTo(orig.invert, 3);
      expect(rtEl.sectionId).toBe(orig.sectionId);
    }
  });

  it('preserves Reach.manningN and Junction lateral data', () => {
    const project = makeProject();
    const text = writeCanonical(project);
    const { project: rt } = parseWsw(text);
    const r = rt.elements.find((e) => e.kind === 'R');
    if (r?.kind === 'R') expect(r.manningN).toBeCloseTo(0.013, 3);
    const j = rt.elements.find((e) => e.kind === 'JX');
    if (j?.kind === 'JX') {
      expect(j.manningN).toBeCloseTo(0.013, 3);
      expect(j.laterals).toHaveLength(1);
      expect(j.laterals[0]!.Q).toBeCloseTo(5.0, 3);
      expect(j.laterals[0]!.angleDeg).toBeCloseTo(90, 1);
    }
  });

  it('preserves SH.Q via the Q line', () => {
    const project = makeProject();
    const text = writeCanonical(project);
    const { project: rt } = parseWsw(text);
    // SH.Q in the round-trip may live on the SH element (node/link dialect)
    // OR on the profile.qAtSH (canonical dialect). Either is acceptable.
    const sh = rt.elements.find((e) => e.kind === 'SH');
    const qFromSh = sh?.kind === 'SH' ? sh.Q : undefined;
    const qFromProfile = rt.profiles[0]?.qAtSH;
    expect(qFromSh ?? qFromProfile).toBeCloseTo(25.0, 3);
  });
});
