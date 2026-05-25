import { describe, it, expect } from 'vitest';
import { listGoldens, hasGolden, loadGolden, goldensRoot } from '../goldens';
import { parseWsw } from '../wsw-parser';

/**
 * Golden-set sanity tests.
 *
 * These check the loader plumbing and (when goldens are present) that the
 * canonical .WSW parser at least accepts every checked-in fixture without
 * fatal errors. The numerical engine vs .OUT comparison comes in M3.
 *
 * If `goldens/` is empty (e.g. on a fresh clone before generate-goldens.ps1
 * has been run), the per-fixture cases are skipped — the suite still passes.
 */

describe('goldens loader', () => {
  it('points at the repo-root goldens/ directory', () => {
    expect(goldensRoot()).toMatch(/goldens$/);
  });

  it('listGoldens returns an array (possibly empty)', () => {
    const list = listGoldens();
    expect(Array.isArray(list)).toBe(true);
  });
});

const fixtures = listGoldens().filter(hasGolden);

describe.skipIf(fixtures.length === 0)('parser accepts every golden .WSW', () => {
  for (const name of fixtures) {
    it(`parses ${name}.WSW without fatal errors`, () => {
      const g = loadGolden(name);
      const r = parseWsw(g.wsw);
      const fatals = r.errors.filter((e) => e.severity === 'error');
      expect(fatals).toEqual([]);
      expect(r.project.elements.length).toBeGreaterThan(0);
    });
  }
});
