/**
 * Multi-sample bracketing helper for non-monotonic 1-D root finders.
 *
 * The energy / momentum equations used by the reach and element analyzers
 * are NOT monotonic in depth — there's typically one supercritical root
 * (D < critical) and one subcritical root (D > critical) on either side of a
 * minimum at critical depth. Naive bracketing that only checks the endpoints
 * may report "no sign change" even when one or two roots exist in between.
 *
 * `findBracket` samples the function at N evenly-spaced points across
 * [lo, hi] and returns a [lo', hi'] pair where the function changes sign,
 * or null if no sign change is found at the requested resolution. The caller
 * then bisects within the returned bracket.
 *
 * `branch` selects which root to return when two exist:
 *   - 'first' (default): the LOWEST sign-change pair (subcritical-side for
 *     the energy equation, where roots are found below ↔ above critical)
 *   - 'last': the HIGHEST sign-change pair (the OTHER root)
 *
 * For energy-equation use the orchestrator picks 'last' for subcritical
 * profiles (the larger D) and 'first' for supercritical (smaller D).
 */

export type Branch = 'first' | 'last';

export function findBracket(
  f: (x: number) => number,
  lo: number,
  hi: number,
  samples = 32,
  branch: Branch = 'last',
): [number, number] | null {
  if (samples < 2) samples = 2;
  const xs: number[] = [];
  const fs: number[] = [];
  for (let i = 0; i < samples; i++) {
    const x = lo + ((hi - lo) * i) / (samples - 1);
    xs.push(x);
    fs.push(f(x));
  }
  // Walk indices and collect every sign-change pair.
  const pairs: Array<[number, number]> = [];
  for (let i = 1; i < samples; i++) {
    const a = fs[i - 1]!;
    const b = fs[i]!;
    if (a === 0) return [xs[i - 1]!, xs[i - 1]!];
    if (b === 0) return [xs[i]!, xs[i]!];
    if (a * b < 0) pairs.push([xs[i - 1]!, xs[i]!]);
  }
  if (pairs.length === 0) return null;
  return branch === 'first' ? pairs[0]! : pairs[pairs.length - 1]!;
}
