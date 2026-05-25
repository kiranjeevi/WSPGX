import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseWsx } from '../wsx-parser';
import { writeWsx } from '../wsx-writer';

const SAMPLE = fs.readFileSync(
  path.resolve(__dirname, 'fixtures/bellmont.wsx'),
  'utf8',
);

describe('wsx round-trip (parse → write → parse)', () => {
  it('preserves element ids, kinds and order', () => {
    const a = parseWsx(SAMPLE).project;
    const b = parseWsx(writeWsx(a)).project;
    expect(b.elements.map((e) => e.id)).toEqual(a.elements.map((e) => e.id));
    expect(b.elements.map((e) => e.kind)).toEqual(a.elements.map((e) => e.kind));
  });

  it('preserves stations within tolerance', () => {
    const a = parseWsx(SAMPLE).project;
    const b = parseWsx(writeWsx(a)).project;
    for (let i = 0; i < a.elements.length; i++) {
      expect(b.elements[i]!.station).toBeCloseTo(a.elements[i]!.station, 2);
      expect(b.elements[i]!.invert).toBeCloseTo(a.elements[i]!.invert, 2);
    }
  });

  it('preserves channels (count, kind, pipe diameters)', () => {
    const a = parseWsx(SAMPLE).project;
    const b = parseWsx(writeWsx(a)).project;
    expect(b.sections.length).toBe(a.sections.length);
    for (let i = 0; i < a.sections.length; i++) {
      const sa = a.sections[i]!;
      const sb = b.sections.find((s) => s.name === sa.name)!;
      expect(sb).toBeDefined();
      expect(sb.kind).toBe(sa.kind);
      if (sa.kind === 'pipe' && sb.kind === 'pipe') {
        expect(sb.diameter).toBeCloseTo(sa.diameter, 3);
        expect(sb.count).toBe(sa.count);
      }
    }
  });

  it('preserves headworks discharge and junction laterals', () => {
    const a = parseWsx(SAMPLE).project;
    const b = parseWsx(writeWsx(a)).project;
    expect(b.profiles[0]!.qAtSH).toBeCloseTo(a.profiles[0]!.qAtSH!, 3);
    const ja = a.elements.find((e) => e.id === 'Node2')!;
    const jb = b.elements.find((e) => e.id === 'Node2')!;
    if (ja.kind === 'JX' && jb.kind === 'JX') {
      expect(jb.laterals.length).toBe(ja.laterals.length);
      expect(jb.laterals[0]!.invert).toBeCloseTo(ja.laterals[0]!.invert, 2);
    }
  });

  it('emits all required INI sections', () => {
    const wsx = writeWsx(parseWsx(SAMPLE).project);
    for (const sec of ['[TITLE]', '[NETWORK]', '[OUTLET]', '[HEADWORK]', '[JUNCTION]', '[REACH]', '[CHANNEL]']) {
      expect(wsx).toContain(sec);
    }
  });
});
