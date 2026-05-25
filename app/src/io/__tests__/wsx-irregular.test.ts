import { describe, it, expect } from 'vitest';
import { parseWsx } from '../wsx-parser';
import { writeWsx } from '../wsx-writer';
import type { Project } from '@/domain/project';

/**
 * Irregular channel geometry must survive a .wsx round-trip via the
 * [CHANNELPOINTS] extension section.
 */
function projectWithIrregular(): Project {
  return {
    title: ['Irregular round-trip', '', ''],
    units: 'English',
    dialect: 'CFS-ft',
    sections: [
      {
        id: 1,
        name: 'NaturalChannel',
        kind: 'irregular-open',
        points: [
          { x: 0, y: 10 },
          { x: 4, y: 2 },
          { x: 8, y: 0 },
          { x: 12, y: 2 },
          { x: 16, y: 10 },
        ],
      },
    ],
    elements: [
      { id: 'SO1', kind: 'SO', station: 0, invert: 100, sectionId: 1 },
      { id: 'R1', kind: 'R', station: 200, invert: 102, sectionId: 1, manningN: 0.03 },
      { id: 'SH1', kind: 'SH', station: 200, invert: 102, sectionId: 1, Q: 120 },
    ],
    profiles: [{ qFactor: 1, qAtSH: 120 }],
  };
}

describe('wsx irregular channel round-trip', () => {
  it('emits a [CHANNELPOINTS] section with the cross-section points', () => {
    const wsx = writeWsx(projectWithIrregular());
    expect(wsx).toContain('[CHANNELPOINTS]');
    expect(wsx).toContain('NaturalChannel');
  });

  it('round-trips irregular points through parse → write → parse', () => {
    const a = projectWithIrregular();
    const b = parseWsx(writeWsx(a)).project;
    const sa = a.sections[0]!;
    const sb = b.sections.find((s) => s.name === 'NaturalChannel')!;
    expect(sb).toBeDefined();
    expect(sb.kind).toBe('irregular-open');
    if (sa.kind === 'irregular-open' && sb.kind === 'irregular-open') {
      expect(sb.points.length).toBe(sa.points.length);
      for (let i = 0; i < sa.points.length; i++) {
        expect(sb.points[i]!.x).toBeCloseTo(sa.points[i]!.x, 3);
        expect(sb.points[i]!.y).toBeCloseTo(sa.points[i]!.y, 3);
      }
    }
  });

  it('preserves irregular-covered kind', () => {
    const a = projectWithIrregular();
    (a.sections[0] as { kind: string }).kind = 'irregular-covered';
    const b = parseWsx(writeWsx(a)).project;
    expect(b.sections[0]!.kind).toBe('irregular-covered');
  });
});
