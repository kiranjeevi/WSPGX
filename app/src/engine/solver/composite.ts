/**
 * Composite stitching — combine the lower-stage (supercritical, u/s control)
 * and upper-stage (subcritical, d/s control) profiles into a single
 * physically consistent water-surface profile, detecting and marking
 * hydraulic jumps along the way.
 *
 * Per the LA County WSPG manual composite procedure:
 *
 *   At each station the dominant flow regime is the one with the LARGER
 *   specific force F = Q²/(g·A) + P. This is the "momentum criterion":
 *   the regime that can transmit more momentum is the one that physically
 *   exists at that section.
 *
 *     - F_upper ≥ F_lower → SUBcritical (use upper-stage depth)
 *     - F_upper <  F_lower → SUPERcritical (use lower-stage depth)
 *
 *   A HYDRAULIC JUMP is located where the dominance flips between two
 *   adjacent stations. Walking d/s → u/s, the only physically valid
 *   transition is sub → super (we encounter the post-jump tailwater first,
 *   then the pre-jump supercritical reach further upstream). The reverse
 *   (super → sub going upstream) is impossible without external energy
 *   input — we still record it as a "regime change" diagnostic but don't
 *   call it a jump.
 *
 * Output:
 *   - One ProfilePoint per element station (the dominant stage's depth)
 *   - At jump locations, the dominated point gets a "jump from D=X" note
 *     plus the conjugate depth recorded in `notes`. A future iteration
 *     can interpolate the precise jump location between stations.
 */

import type { ProfilePoint, ProfileResult, SolverDiagnostic } from './types';

export function composite(
  upper: ProfileResult,
  lower: ProfileResult,
): ProfileResult {
  const diagnostics: SolverDiagnostic[] = [...upper.diagnostics, ...lower.diagnostics];
  const byStation = new Map<string, { upper?: ProfilePoint; lower?: ProfilePoint }>();
  for (const p of upper.points) {
    const key = pointKey(p);
    const e = byStation.get(key) ?? {};
    e.upper = p;
    byStation.set(key, e);
  }
  for (const p of lower.points) {
    const key = pointKey(p);
    const e = byStation.get(key) ?? {};
    e.lower = p;
    byStation.set(key, e);
  }

  const sortedKeys = [...byStation.keys()].sort((a, b) => {
    const aS = parseFloat(a.split('|')[1]!);
    const bS = parseFloat(b.split('|')[1]!);
    return aS - bS;
  });

  const points: ProfilePoint[] = [];
  let prevDominant: 'upper' | 'lower' | null = null;
  let prevPoint: ProfilePoint | null = null;

  for (const key of sortedKeys) {
    const { upper: u, lower: l } = byStation.get(key)!;
    let dominant: 'upper' | 'lower' | null = null;
    let composite: ProfilePoint;

    if (u && l) {
      dominant = pickDominant(u, l);
      const winner = dominant === 'upper' ? u : l;
      const loser = dominant === 'upper' ? l : u;
      composite = {
        ...winner,
        stage: 'composite',
        notes: [
          ...(winner.notes ?? []),
          `dominance=${dominant} (F_upper=${fmt(u.F)}, F_lower=${fmt(l.F)})`,
        ],
      };

      // Jump detection: dominance flipped between previous and current
      // station. The jump physically sits between them.
      if (prevDominant && prevDominant !== dominant && prevPoint) {
        // Iteration order is d/s → u/s (low index → high index). Flow goes
        // the other way (u/s → d/s). A hydraulic jump in flow direction is
        // super → sub; in iteration order that shows up as sub (upper)
        // first, then super (lower) — i.e. prevDominant='upper' followed by
        // dominant='lower'. The OPPOSITE pattern (super d/s + sub u/s) is
        // sub-above-super, which requires an external structure (chute,
        // drop, sluice gate) to explain.
        const isJump = prevDominant === 'upper' && dominant === 'lower';
        const note = isJump
          ? `Hydraulic JUMP between ${fmtSta(winner.station)} and ${fmtSta(prevPoint.station)}: super (D≈${fmt(winner.D)}) → sub (D≈${fmt(prevPoint.D)}) in flow direction`
          : `Regime change between ${fmtSta(prevPoint.station)} and ${fmtSta(winner.station)}: sub → super going upstream (unusual; check for chute / drop / sluice control)`;
        composite.notes = [...(composite.notes ?? []), note];
        diagnostics.push({
          level: isJump ? 'info' : 'warn',
          message: note,
          elementId: winner.elementId,
          station: winner.station,
        });
        composite.notes.push(
          `conjugate (${dominant === 'upper' ? 'lower' : 'upper'}-stage) D=${fmt(loser.D)}, F=${fmt(loser.F)}`,
        );
      }
    } else if (u) {
      composite = { ...u, stage: 'composite' };
      dominant = 'upper';
    } else if (l) {
      composite = { ...l, stage: 'composite' };
      dominant = 'lower';
    } else {
      continue;
    }

    points.push(composite);
    prevDominant = dominant;
    prevPoint = composite;
  }

  return {
    profileIndex: upper.profileIndex,
    points,
    converged: upper.converged && lower.converged,
    diagnostics,
  };
}

/**
 * Decide which stage dominates at a station via the specific-force criterion.
 * Falls back to deeper-D when F is unavailable (degenerate boundary points,
 * pre-engine fixtures, etc.).
 */
function pickDominant(u: ProfilePoint, l: ProfilePoint): 'upper' | 'lower' {
  if (u.F !== undefined && l.F !== undefined) {
    return u.F >= l.F ? 'upper' : 'lower';
  }
  // Fallback heuristic: deeper depth wins (matches the v1 composite).
  return u.D >= l.D ? 'upper' : 'lower';
}

function pointKey(p: ProfilePoint): string {
  return `${p.elementId}|${p.station}`;
}

function fmt(v: number | undefined): string {
  return v === undefined ? '—' : v.toFixed(3);
}

function fmtSta(s: number): string {
  const sign = s < 0 ? '-' : '';
  const a = Math.abs(s);
  const whole = Math.floor(a / 100);
  const frac = a - whole * 100;
  return `${sign}${whole}+${frac.toFixed(2).padStart(5, '0')}`;
}
