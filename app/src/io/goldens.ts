/**
 * Loader for golden .OUT / .EDT fixtures produced by the original
 * a reference WSPG implementation. Test code imports `loadGolden('EX1')` and
 * gets back the input .WSW text plus the reference output strings.
 *
 * Files live under repo-root `goldens/<name>/` — see goldens/README.md.
 *
 * The browser bundle never touches these — the loader is gated on Node
 * and only used in vitest. Vite's `import.meta.glob` is not used here so
 * production builds tree-shake this module out entirely.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

export interface GoldenSet {
  name: string;
  wsw: string; // raw .WSW input text
  out: string; // raw .OUT reference output
  edt: string; // raw .EDT reference edit report
  dir: string; // absolute path to the goldens/<name>/ directory
}

const GOLDENS_DIR = path.resolve(__dirname, '../../../goldens');

export function goldensRoot(): string {
  return GOLDENS_DIR;
}

export function listGoldens(): string[] {
  if (!fs.existsSync(GOLDENS_DIR)) return [];
  return fs
    .readdirSync(GOLDENS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

export function hasGolden(name: string): boolean {
  const dir = path.join(GOLDENS_DIR, name);
  return (
    fs.existsSync(path.join(dir, `${name}.WSW`)) &&
    fs.existsSync(path.join(dir, `${name}.OUT`)) &&
    fs.existsSync(path.join(dir, `${name}.EDT`))
  );
}

export function loadGolden(name: string): GoldenSet {
  const dir = path.join(GOLDENS_DIR, name);
  const read = (ext: string): string => {
    const p = path.join(dir, `${name}.${ext}`);
    if (!fs.existsSync(p)) {
      throw new Error(`Golden file missing: ${p}`);
    }
    return fs.readFileSync(p, 'utf8');
  };
  return {
    name,
    dir,
    wsw: read('WSW'),
    out: read('OUT'),
    edt: read('EDT'),
  };
}
