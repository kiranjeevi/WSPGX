import { describe, it, expect } from 'vitest';
import { geometryFor } from '..';
import type { ChannelSection } from '@/domain/channels';

describe('geometryFor', () => {
  it('dispatches Type 1 → trapezoidal', () => {
    const s: ChannelSection = {
      id: 1,
      kind: 'trapezoidal-open',
      baseWidth: 5,
      zL: 1,
      zR: 1,
    };
    expect(geometryFor(s).constructor.name).toBe('TrapezoidalOpenGeometry');
  });

  it('dispatches Type 2 → rectangular', () => {
    const s: ChannelSection = { id: 2, kind: 'rectangular-open', baseWidth: 8 };
    expect(geometryFor(s).constructor.name).toBe('RectangularOpenGeometry');
  });

  it('dispatches Type 3 → covered trapezoidal', () => {
    const s: ChannelSection = {
      id: 3,
      kind: 'trapezoidal-covered',
      baseWidth: 4,
      height: 5,
      zL: 0,
      zR: 0,
    };
    expect(geometryFor(s).constructor.name).toBe('TrapezoidalCoveredGeometry');
  });

  it('dispatches Type 4 → pipe', () => {
    const s: ChannelSection = { id: 4, kind: 'pipe', diameter: 2, count: 1 };
    expect(geometryFor(s).constructor.name).toBe('PipeGeometry');
  });

  it('dispatches Type 5 → irregular open', () => {
    const s: ChannelSection = {
      id: 5,
      kind: 'irregular-open',
      points: [
        { x: 0, y: 4 },
        { x: 5, y: 0 },
        { x: 10, y: 4 },
      ],
    };
    expect(geometryFor(s).constructor.name).toBe('IrregularOpenGeometry');
  });

  it('dispatches Type 6 → irregular covered', () => {
    const s: ChannelSection = {
      id: 6,
      kind: 'irregular-covered',
      points: [
        { x: 0, y: 4 },
        { x: 5, y: 0 },
        { x: 10, y: 4 },
      ],
    };
    expect(geometryFor(s).constructor.name).toBe('IrregularCoveredGeometry');
  });
});
