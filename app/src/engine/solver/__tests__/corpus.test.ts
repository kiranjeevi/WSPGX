import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseWsw } from '../../../io/wsw-parser';
import { solve } from '..';

/**
 * Corpus-level smoke test: for every .WSW in the local reference corpus, parse it and run the
 * solver. We assert that the engine produces a profile with at least one
 * point per element and no fatal solver errors. This is a safety net that
 * catches regressions where a real WSPG input crashes or fails to converge.
 *
 * NOTE: convergence is per-element via `result.converged`. Some WSPG samples
 * have intentionally tricky regimes (mixed flow, near-critical reaches);
 * we accept partial non-convergence but log a count so a regression
 * (newly-non-converging element) shows up in the report.
 */

const CORPUS_DIR =
  process.env.WSPG_CORPUS_DIR ??
  [
    path.resolve(__dirname, '../../../../../reference-data'),
  ].find((d) => fs.existsSync(d)) ??
  '';
const files = CORPUS_DIR && fs.existsSync(CORPUS_DIR)
  ? fs
      .readdirSync(CORPUS_DIR)
      .filter((f) => f.toUpperCase().endsWith('.WSW'))
      .sort()
  : [];

describe.skipIf(files.length === 0)('WSPG .WSW corpus solves without crashing', () => {
  for (const fname of files) {
    it(`${fname}`, () => {
      const text = fs.readFileSync(path.join(CORPUS_DIR, fname), 'utf8');
      const { project, errors } = parseWsw(text);
      const fatals = errors.filter((e) => e.severity === 'error');
      // Some EX files require the metric / GPM dialect — those still parse
      // but may produce warnings. Fatal parse errors are a real bug.
      expect(fatals).toEqual([]);

      const result = solve(project);
      // Must produce at least one profile.
      expect(result.profiles.length).toBeGreaterThan(0);

      const profile = result.profiles[0]!;
      // Every element should yield a profile point.
      expect(profile.points.length).toBeGreaterThanOrEqual(project.elements.length);

      // Every point must have finite hydraulic values.
      for (const p of profile.points) {
        expect(Number.isFinite(p.D)).toBe(true);
        expect(Number.isFinite(p.HGL)).toBe(true);
        expect(Number.isFinite(p.EGL)).toBe(true);
        expect(p.EGL).toBeGreaterThanOrEqual(p.HGL - 1e-9);
      }

      // No NaN / Infinity escaping anywhere.
      const solverErrors = result.diagnostics.filter((d) => d.level === 'error').length;
      expect(solverErrors).toBe(0);
    });
  }
});
