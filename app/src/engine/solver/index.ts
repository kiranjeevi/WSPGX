/**
 * Solver entry point — top-level `solve(project)` and the result types it
 * produces. Internal walkers (stage-walker, composite) are not re-exported;
 * they're implementation detail behind `solve`.
 */

export { solve, type SolveOptions } from './solve';
export type {
  ProfilePoint,
  ProfileResult,
  SolveResult,
  SolverDiagnostic,
  StageTag,
  FlowMode,
} from './types';
