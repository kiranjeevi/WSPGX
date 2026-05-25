/**
 * Geometry factory — dispatch on `section.kind` to the right implementation.
 *
 * One per Channel Type per the LA County WSPG manual:
 *
 *   1 trapezoidal-open       → TrapezoidalOpenGeometry
 *   2 rectangular-open       → RectangularOpenGeometry
 *   3 trapezoidal-covered    → TrapezoidalCoveredGeometry
 *   4 pipe                   → PipeGeometry  (multi-barrel)
 *   5 irregular-open         → IrregularOpenGeometry
 *   6 irregular-covered      → IrregularCoveredGeometry
 *
 * All implementations expose the same `ChannelGeometry` interface so callers
 * never have to switch on type after construction.
 */

import type { ChannelSection } from '@/domain/channels';
import type { ChannelGeometry } from './types';
import { TrapezoidalOpenGeometry } from './trapezoidal-open';
import { RectangularOpenGeometry } from './rectangular-open';
import { TrapezoidalCoveredGeometry } from './trapezoidal-covered';
import { PipeGeometry } from './pipe';
import { IrregularOpenGeometry } from './irregular-open';
import { IrregularCoveredGeometry } from './irregular-covered';

export type { ChannelGeometry } from './types';
export { TrapezoidalOpenGeometry } from './trapezoidal-open';
export { RectangularOpenGeometry } from './rectangular-open';
export { TrapezoidalCoveredGeometry } from './trapezoidal-covered';
export { PipeGeometry } from './pipe';
export { IrregularOpenGeometry } from './irregular-open';
export { IrregularCoveredGeometry } from './irregular-covered';
export { bisect, IterationFailure, type BisectionOptions } from './iteration';

export function geometryFor(section: ChannelSection): ChannelGeometry {
  switch (section.kind) {
    case 'trapezoidal-open':
      return new TrapezoidalOpenGeometry(section);
    case 'rectangular-open':
      return new RectangularOpenGeometry(section);
    case 'trapezoidal-covered':
      return new TrapezoidalCoveredGeometry(section);
    case 'pipe':
      return new PipeGeometry(section);
    case 'irregular-open':
      return new IrregularOpenGeometry(section);
    case 'irregular-covered':
      return new IrregularCoveredGeometry(section);
    default: {
      const exhaustive: never = section;
      throw new Error(`geometryFor: unknown section kind ${(exhaustive as { kind: string }).kind}`);
    }
  }
}
