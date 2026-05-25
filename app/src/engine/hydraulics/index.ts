/**
 * Hydraulic primitives for the WSPG engine — Manning friction, energy/Bernoulli,
 * critical & normal depth, momentum, and minor-loss formulas.
 *
 * All functions are pure and unit-aware via `UnitSystem` (English / SI). They
 * compose with `ChannelGeometry` (one per Channel Type) to deliver the
 * one-dimensional hydraulics needed by the standard-step solver and the
 * specialised analyzers (transition, junction, wall/bridge).
 */

export {
  manningVelocity,
  manningConveyance,
  frictionSlope,
  averageFrictionSlope,
  type FrictionInputs,
} from './manning';

export {
  velocityHead,
  velocityHeadFromQA,
  specificEnergy,
  bernoulliResidual,
  type BernoulliInputs,
} from './energy';

export { criticalDepth, normalDepth, froudeNumber } from './critical-normal';

export { specificForce, sequentDepth } from './momentum';

export {
  anglePointLoss,
  bendLoss,
  manholeLoss,
  transitionLoss,
  wallEntranceLoss,
  wallExitLoss,
  type AnglePointLoss,
  type BendLoss,
  type ManholeLoss,
  type TransitionLoss,
  type WallEntranceLoss,
  type WallExitLoss,
} from './minor-losses';
