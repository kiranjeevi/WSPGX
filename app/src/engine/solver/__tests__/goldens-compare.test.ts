import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseWsw } from '../../../io/wsw-parser';
import { parseOut } from '../../../io/out-parser';
import { solve } from '..';

/**
 * Goldens-comparison harness. For every `goldens/<NAME>/` folder that has
 * BOTH a `.WSW` input and a matching `.OUT` reference, parse the input,
 * run the WSPGX solver, parse the WSPG reference output, and compare key
 * profile-point values within tolerance.
 *
 * Activation: this suite stays SKIPPED until at least one populated goldens
 * folder appears. To populate, run `goldens/generate-goldens.ps1` on a
 * Windows machine with a reference WSPG implementation (Task #12 for the canonical workflow).
 *
 * Tolerances are generous on the first iteration — the WSPG report rounds
 * many values to 2 decimal places, and the .OUT parser is heuristic. As
 * real golden files land we'll tighten these.
 */

const GOLDENS = path.resolve(__dirname, '../../../../../goldens');

interface GoldenSet {
  name: string;
  wsw: string;
  out: string;
}

function discoverGoldens(): GoldenSet[] {
  if (!fs.existsSync(GOLDENS)) return [];
  const entries: GoldenSet[] = [];
  for (const dir of fs.readdirSync(GOLDENS)) {
    const dirPath = path.join(GOLDENS, dir);
    if (!fs.statSync(dirPath).isDirectory()) continue;
    // Find the .WSW and .OUT inside; case-insensitive match.
    const files = fs.readdirSync(dirPath);
    const wswFile = files.find((f) => f.toUpperCase().endsWith('.WSW'));
    const outFile = files.find((f) => f.toUpperCase().endsWith('.OUT'));
    if (!wswFile || !outFile) continue;
    entries.push({
      name: dir,
      wsw: fs.readFileSync(path.join(dirPath, wswFile), 'utf8'),
      out: fs.readFileSync(path.join(dirPath, outFile), 'utf8'),
    });
  }
  return entries;
}

const sets = discoverGoldens();

// Sanity fields tolerance budgets (ft, English units; tighten as confidence grows).
const TOL_DEPTH = 0.05;   // ft
const TOL_WS = 0.05;      // ft
const TOL_HV = 0.05;      // ft
const TOL_V = 0.5;        // ft/s

describe.skipIf(sets.length === 0)('WSPGX engine matches WSPG golden outputs', () => {
  for (const set of sets) {
    describe(set.name, () => {
      it('parses + solves without fatal errors', () => {
        const { project, errors } = parseWsw(set.wsw);
        const fatals = errors.filter((e) => e.severity === 'error');
        expect(fatals).toEqual([]);
        const result = solve(project);
        expect(result.profiles.length).toBeGreaterThan(0);
      });

      it('matches WSPG reference profile within tolerance', () => {
        const { project } = parseWsw(set.wsw);
        const result = solve(project);
        const reference = parseOut(set.out);

        expect(reference.profiles.length).toBeGreaterThan(0);
        const ourProfile = result.profiles[0]!;
        const refProfile = reference.profiles[0]!;

        // For each reference point, find the closest of our points by station
        // and compare. Stations should agree to ~0.1 ft after rounding.
        for (const refPt of refProfile.points) {
          const ours = closestByStation(ourProfile.points, refPt.station);
          if (!ours) continue;
          // Skip if station mismatch is huge (different element list).
          if (Math.abs(ours.station - refPt.station) > 1.0) continue;

          // Check WS first (most physical, least sensitive to interpretation).
          expect(ours.HGL, `${set.name} WS @ ${refPt.station}`).toBeCloseToVal(
            refPt.WS,
            TOL_WS,
          );
          // Depth, V, HV — looser tolerance.
          expect(ours.D, `${set.name} D @ ${refPt.station}`).toBeCloseToVal(
            refPt.D,
            TOL_DEPTH,
          );
          expect(ours.HV, `${set.name} HV @ ${refPt.station}`).toBeCloseToVal(
            refPt.HV,
            TOL_HV,
          );
          expect(ours.V, `${set.name} V @ ${refPt.station}`).toBeCloseToVal(
            refPt.V,
            TOL_V,
          );
        }
      });
    });
  }
});

function closestByStation<T extends { station: number }>(
  points: T[],
  station: number,
): T | null {
  let best: T | null = null;
  let bestDist = Infinity;
  for (const p of points) {
    const d = Math.abs(p.station - station);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

// Custom matcher: like toBeCloseTo but accepts an absolute tolerance.
declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-empty-interface
  interface Assertion {
    toBeCloseToVal(expected: number, tolerance: number): void;
  }
}

import { expect as expectFn } from 'vitest';
expectFn.extend({
  toBeCloseToVal(received: number, expected: number, tolerance: number) {
    const pass = Math.abs(received - expected) <= tolerance;
    return {
      pass,
      message: () =>
        `expected ${received} to be within ${tolerance} of ${expected} ` +
        `(diff = ${Math.abs(received - expected)})`,
    };
  },
});
