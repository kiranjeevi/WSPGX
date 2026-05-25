/**
 * Top-level solver entry point. Implements the WSPG three-phase procedure:
 *
 *   1. Lower-stage profile (supercritical, u/s control): march DOWNSTREAM
 *      from SH carrying the seed Q.
 *   2. Upper-stage profile (subcritical, d/s control): march UPSTREAM from
 *      SO carrying the same seed Q.
 *   3. Composite: stitch the two via momentum criterion (deeper-D first cut).
 *
 * Multi-Q profiles: Project.profiles is a list of (qFactor, qAtSH?) entries,
 * up to 5. Each is solved independently — they share geometry and elements,
 * differ only in the seed discharge fed into the stage walkers.
 *
 * Discharge sourcing per profile:
 *   - If `profile.qAtSH` is set (canonical .wsw), use it.
 *   - Else look at the SH element's `Q` field (node/link dialect).
 *   - Apply `profile.qFactor` (defaults to 1.0).
 */

import type { Project } from '@/domain/project';
import type { SystemHeadworks } from '@/domain/elements';
import type { UnitSystem } from '@/domain/units';
import { DIALECT_SYSTEM } from '@/domain/units';
import { walkStage } from './stage-walker';
import { composite } from './composite';
import type { ProfileResult, SolveResult, SolverDiagnostic } from './types';

export interface SolveOptions {
  /** Override the unit system; defaults to project.units / dialect. */
  system?: UnitSystem;
  /** Run only the indicated profile; default = all profiles. */
  profileIndex?: number;
}

export function solve(project: Project, opts: SolveOptions = {}): SolveResult {
  const system = opts.system ?? resolveUnitSystem(project);
  const diagnostics: SolverDiagnostic[] = [];

  if (project.elements.length === 0) {
    diagnostics.push({ level: 'error', message: 'No elements to solve' });
    return { profiles: [], diagnostics };
  }
  if (project.elements[0]!.kind !== 'SO') {
    diagnostics.push({
      level: 'error',
      message: `First element must be SO, got ${project.elements[0]!.kind}`,
    });
  }
  if (project.elements.at(-1)!.kind !== 'SH') {
    diagnostics.push({
      level: 'error',
      message: `Last element must be SH, got ${project.elements.at(-1)!.kind}`,
    });
  }

  const sh = project.elements.at(-1) as SystemHeadworks;
  const profiles: ProfileResult[] = [];
  const profileSpecs = project.profiles.length > 0 ? project.profiles : [{ qFactor: 1.0 }];
  const targetIndices =
    opts.profileIndex !== undefined ? [opts.profileIndex] : profileSpecs.map((_, i) => i);

  for (const i of targetIndices) {
    const spec = profileSpecs[i];
    if (!spec) continue;
    const Qbase = spec.qAtSH ?? sh.Q;
    if (Qbase === undefined || Qbase <= 0) {
      diagnostics.push({
        level: 'error',
        message: `Profile ${i}: no positive starting discharge (qAtSH or SH.Q)`,
      });
      continue;
    }
    // Main system flow is the headworks discharge as-entered. WSPG's
    // qFactor scales only the LATERAL inflows at junctions, NOT the main
    // headworks flow — so the system Q is Qbase, and qFactor is threaded
    // through to the junction lateral handling separately.
    const Q = Qbase;
    const qFactor = spec.qFactor ?? 1;

    const upper = walkStage({
      project,
      Q,
      direction: 'upstream',
      system,
      profileIndex: i,
      qFactor,
    });
    const lower = walkStage({
      project,
      Q,
      direction: 'downstream',
      system,
      profileIndex: i,
      qFactor,
    });
    profiles.push(composite(upper, lower));
  }

  return { profiles, diagnostics };
}

function resolveUnitSystem(project: Project): UnitSystem {
  if (project.dialect) return DIALECT_SYSTEM[project.dialect];
  return project.units;
}
