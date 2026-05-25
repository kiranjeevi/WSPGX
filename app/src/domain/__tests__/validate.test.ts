import { describe, it, expect } from 'vitest';
import { validateProject } from '../validate';
import { fullPropertiesTest } from '../fixtures/full-properties-test';
import type { Project } from '../project';
import type { Element } from '../elements';
import type { ChannelSection } from '../channels';

describe('validateProject — happy path', () => {
  it('the fixture project validates clean (no errors)', () => {
    const issues = validateProject(fullPropertiesTest);
    const errors = issues.filter((i) => i.level === 'error');
    expect(errors).toEqual([]);
  });
});

describe('validateProject — bookend errors', () => {
  it('empty network → warning', () => {
    const empty: Project = { ...fullPropertiesTest, elements: [] };
    const issues = validateProject(empty);
    expect(issues.some((i) => /Empty network/i.test(i.message))).toBe(true);
  });

  it('first element not SO → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      elements: fullPropertiesTest.elements.slice(1),
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => i.level === 'error' && /First element must be SO/.test(i.message))).toBe(true);
  });

  it('last element not SH → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      elements: fullPropertiesTest.elements.slice(0, -1),
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => i.level === 'error' && /Last element must be SH/.test(i.message))).toBe(true);
  });

  it('multiple SOs → error', () => {
    const so2: Element = { id: 'so2', kind: 'SO', station: 0.5, invert: 100, sectionId: 1 };
    const proj: Project = {
      ...fullPropertiesTest,
      elements: [fullPropertiesTest.elements[0]!, so2, ...fullPropertiesTest.elements.slice(1)],
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => i.level === 'error' && /SO elements/.test(i.message))).toBe(true);
  });
});

describe('validateProject — station + invert', () => {
  it('decreasing station → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      elements: fullPropertiesTest.elements.map((e, i) =>
        i === 2 ? { ...e, station: 50 } : e,
      ),
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => i.level === 'error' && /listed below/.test(i.message))).toBe(true);
  });

  it('large adverse-slope drop → warning (not error)', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      elements: fullPropertiesTest.elements.map((e, i) =>
        i === 2 ? { ...e, invert: 50 } : e, // big drop
      ),
    };
    const issues = validateProject(proj);
    expect(
      issues.some((i) => i.level === 'warning' && /Adverse-slope/.test(i.message)),
    ).toBe(true);
  });
});

describe('validateProject — section references', () => {
  it('element references missing section → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      elements: fullPropertiesTest.elements.map((e, i) =>
        i === 1 ? { ...e, sectionId: 999 } : e,
      ),
    };
    const issues = validateProject(proj);
    expect(
      issues.some((i) => i.level === 'error' && /references section #999/.test(i.message)),
    ).toBe(true);
  });

  it('unused section → info', () => {
    const unused: ChannelSection = { id: 99, kind: 'pipe', diameter: 1, count: 1 };
    const proj: Project = {
      ...fullPropertiesTest,
      sections: [...fullPropertiesTest.sections, unused],
    };
    const issues = validateProject(proj);
    expect(
      issues.some((i) => i.level === 'info' && /Section #99.*not referenced/.test(i.message)),
    ).toBe(true);
  });
});

describe('validateProject — section dimensions', () => {
  it('pipe with diameter ≤ 0 → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      sections: [{ id: 1, kind: 'pipe', diameter: 0, count: 1 }],
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => /diameter must be > 0/.test(i.message))).toBe(true);
  });

  it('piers wider than channel → error (bnet ≤ 0)', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      sections: [
        {
          id: 1,
          kind: 'rectangular-open',
          baseWidth: 5,
          piers: { count: 5, avgWidth: 2 }, // 10 ft of pier in 5 ft of channel
        },
      ],
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => /entire base width|bnet/.test(i.message))).toBe(true);
  });

  it('positive icf → error (must be ≤ 0)', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      sections: [
        { id: 1, kind: 'trapezoidal-open', baseWidth: 10, zL: 1, zR: 1, icf: 0.5 },
      ],
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => /icf.*must be ≤ 0/.test(i.message))).toBe(true);
  });

  it('irregular section with < 3 points → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      sections: [
        {
          id: 1,
          kind: 'irregular-open',
          points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
        },
      ],
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => /need ≥ 3 points/.test(i.message))).toBe(true);
  });

  it('irregular pier baseHeights mismatch → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      sections: [
        {
          id: 1,
          kind: 'irregular-open',
          points: [{ x: 0, y: 5 }, { x: 5, y: 0 }, { x: 10, y: 5 }],
          piers: { count: 2, avgWidth: 1, baseHeights: [1] }, // wrong length
        },
      ],
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => /baseHeights.*must match/.test(i.message))).toBe(true);
  });
});

describe('validateProject — junction laterals', () => {
  it('lateral angle outside ±90° → warning', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      elements: fullPropertiesTest.elements.map((e) =>
        e.kind === 'JX'
          ? { ...e, laterals: [{ Q: 5, invert: 100, angleDeg: 120 }] }
          : e,
      ),
    };
    const issues = validateProject(proj);
    expect(
      issues.some((i) => i.level === 'warning' && /angle 120/.test(i.message)),
    ).toBe(true);
  });

  it('too many laterals → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      elements: fullPropertiesTest.elements.map((e) =>
        e.kind === 'JX'
          ? {
              ...e,
              laterals: [
                { Q: 1, invert: 100, angleDeg: 90 },
                { Q: 2, invert: 100, angleDeg: 90 },
                { Q: 3, invert: 100, angleDeg: 90 },
              ],
            }
          : e,
      ),
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => /3 laterals.*caps at 2/.test(i.message))).toBe(true);
  });
});

describe('validateProject — profiles', () => {
  it('zero profiles → error', () => {
    const proj: Project = { ...fullPropertiesTest, profiles: [] };
    const issues = validateProject(proj);
    expect(issues.some((i) => /No profiles defined/.test(i.message))).toBe(true);
  });

  it('> 5 profiles → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      profiles: [
        { qFactor: 1 },
        { qFactor: 1 },
        { qFactor: 1 },
        { qFactor: 1 },
        { qFactor: 1 },
        { qFactor: 1 },
      ],
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => /caps at 5/.test(i.message))).toBe(true);
  });

  it('profile without seed Q AND no SH.Q → error', () => {
    const proj: Project = {
      ...fullPropertiesTest,
      elements: fullPropertiesTest.elements.map((e) =>
        e.kind === 'SH' ? { ...e, Q: 0 } : e,
      ),
      profiles: [{ qFactor: 1 }], // no qAtSH override
    };
    const issues = validateProject(proj);
    expect(issues.some((i) => /no positive starting discharge/.test(i.message))).toBe(true);
  });
});
