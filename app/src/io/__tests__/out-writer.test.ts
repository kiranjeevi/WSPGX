import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseWsx } from '../wsx-parser';
import { writeOut } from '../out-writer';
import { parseOut } from '../out-parser';
import { solve } from '@/engine/solver';

const SAMPLE = fs.readFileSync(
  path.resolve(__dirname, 'fixtures/bellmont.wsx'),
  'utf8',
);

describe('writeOut — WSPG-style report writer', () => {
  it('emits banner, title and a PROFILE section', () => {
    const project = parseWsx(SAMPLE).project;
    const text = writeOut(project, solve(project));
    expect(text).toContain('Water Surface Pressure Gradient');
    expect(text).toContain('TITLE INFORMATION');
    expect(text).toContain('Aquatic Center');
    expect(text).toContain('PROFILE 1');
    expect(text).toContain('STATION');
    expect(text).toContain('WARNING SUMMARY');
  });

  it('round-trips profile points back through parseOut', () => {
    const project = parseWsx(SAMPLE).project;
    const result = solve(project);
    const text = writeOut(project, result);
    const reparsed = parseOut(text);

    expect(reparsed.profiles.length).toBeGreaterThan(0);
    const orig = result.profiles[0]!.points;
    const back = reparsed.profiles[0]!.points;
    // Every emitted point satisfies WS = invert + D, so the parser keeps
    // them all — counts should match.
    expect(back.length).toBe(orig.length);
    for (let i = 0; i < orig.length; i++) {
      expect(back[i]!.station).toBeCloseTo(orig[i]!.station, 1);
      expect(back[i]!.invert).toBeCloseTo(orig[i]!.invert, 1);
      expect(back[i]!.WS).toBeCloseTo(orig[i]!.HGL, 1);
      expect(back[i]!.V).toBeCloseTo(orig[i]!.V, 1);
      expect(back[i]!.EGL).toBeCloseTo(orig[i]!.EGL, 1);
    }
  });

  it('includes element labels and flow mode in each row', () => {
    const project = parseWsx(SAMPLE).project;
    const text = writeOut(project, solve(project));
    expect(text).toMatch(/SO\s+Node15/);
    expect(text).toMatch(/SH\s+HEADWORKS/);
  });
});
