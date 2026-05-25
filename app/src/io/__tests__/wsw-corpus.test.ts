import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseWsw, detectDialect } from '../wsw-parser';

/**
 * Smoke-test the canonical parser against a local corpus of `.WSW` files.
 * We expect each one to parse without fatal errors and yield >=1 element.
 * This catches parser regressions whenever a new column edge case appears.
 *
 * The corpus directory is resolved from `WSPG_CORPUS_DIR`, else a
 * `reference-data/` folder at the project root. These reference inputs are
 * NOT committed (see the root .gitignore); when no corpus is present the
 * suite simply skips.
 */

const CORPUS_DIR =
  process.env.WSPG_CORPUS_DIR ??
  [
    path.resolve(__dirname, '../../../../reference-data'),
  ].find((d) => fs.existsSync(d)) ??
  '';

const files =
  CORPUS_DIR && fs.existsSync(CORPUS_DIR)
    ? fs
        .readdirSync(CORPUS_DIR)
        .filter((f) => f.toUpperCase().endsWith('.WSW'))
        .sort()
    : [];

describe.skipIf(files.length === 0)('WSPG .WSW corpus parses cleanly', () => {
  for (const fname of files) {
    it(`${fname}`, () => {
      const text = fs.readFileSync(path.join(CORPUS_DIR, fname), 'utf8');
      expect(detectDialect(text)).toBe('canonical');
      const r = parseWsw(text);
      const fatals = r.errors.filter((e) => e.severity === 'error');
      if (fatals.length > 0) {
        const first = fatals.slice(0, 3).map((e) => `L${e.line}: ${e.code}: ${e.message}`).join('\n');
        throw new Error(`${fname} produced ${fatals.length} fatal errors:\n${first}`);
      }
      expect(r.project.elements.length).toBeGreaterThan(0);
    });
  }
});

describe.skipIf(!CORPUS_DIR || !fs.existsSync(path.join(CORPUS_DIR, 'EX8.WSW')))(
  'EX8 zero-length inheritance (blank station/invert columns)',
  () => {
    /**
     * EX8 is the loose-formatted clone of EX4 — same network, but its zero-
     * length elements (BX/BE/SH) leave the station and invert columns BLANK
     * instead of writing the `.000` sentinel. Per spec gotcha #1, both
     * forms mean "inherit from the adjacent reach". Without this fix the
     * parser leaves them at literal 0/0, which collapses ~6 elements to a
     * single station and breaks downstream display + solver math.
     */
    it('zero-length elements inherit station/invert from the preceding reach', () => {
      const text = fs.readFileSync(path.join(CORPUS_DIR, 'EX8.WSW'), 'utf8');
      const { project } = parseWsw(text);

      const stations = project.elements.map((e) => e.station);
      const minStation = Math.min(...stations);
      expect(minStation).toBeGreaterThan(100);

      const zeroLength = new Set(['BX', 'BE', 'WX', 'WE', 'SH']);
      for (let i = 1; i < project.elements.length; i++) {
        const el = project.elements[i]!;
        if (!zeroLength.has(el.kind)) continue;
        const prev = project.elements[i - 1]!;
        expect(el.station).toBe(prev.station);
      }
    });
  },
);
