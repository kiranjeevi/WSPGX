/**
 * Element analyzers — one per WSPG element type beyond the simple R reach.
 *
 *   wallStep          → WE, WX, BE, BX (zero-length sudden change)
 *   transitionStep    → TS               (length-bearing gradual change)
 *   junctionStep      → JX               (length-bearing reach + laterals)
 *
 * The reach R is handled directly by `engine/reach/reachStep`. SO and SH
 * are boundary conditions, not stepping elements — the orchestrator uses
 * them to seed the lower- and upper-stage profiles.
 */

export {
  wallStep,
  type WallKind,
  type WallStepInputs,
  type WallStepResult,
} from './wall';

export {
  transitionStep,
  type TransitionStepInputs,
  type TransitionStepResult,
} from './transition';

export {
  junctionStep,
  type JunctionStepInputs,
  type JunctionStepResult,
} from './junction';
