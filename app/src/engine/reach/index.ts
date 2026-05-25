/**
 * Reach analysis entry point. Single-step Bernoulli/Manning solver for
 * length-bearing elements (R, JX, TS). The orchestrator (Slice E) calls
 * `reachStep` repeatedly, marching upstream from the system outlet (lower
 * stage) or downstream from the system headworks (upper stage).
 */

export {
  reachStep,
  type ReachStepInputs,
  type ReachStepResult,
  type FlowMode,
  type Branch,
} from './reach';
