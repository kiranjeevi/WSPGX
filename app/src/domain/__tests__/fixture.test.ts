import { describe, it, expect } from 'vitest';
import { fullPropertiesTest } from '../fixtures/full-properties-test';

describe('fullPropertiesTest fixture', () => {
  it('starts with SO and ends with SH', () => {
    const first = fullPropertiesTest.elements.at(0);
    const last = fullPropertiesTest.elements.at(-1);
    expect(first?.kind).toBe('SO');
    expect(last?.kind).toBe('SH');
  });

  it('stations are monotonically increasing', () => {
    const stations = fullPropertiesTest.elements.map((e) => e.station);
    for (let i = 1; i < stations.length; i++) {
      expect(stations[i]).toBeGreaterThan(stations[i - 1]!);
    }
  });

  it('every element references a defined channel section', () => {
    const ids = new Set(fullPropertiesTest.sections.map((s) => s.id));
    for (const el of fullPropertiesTest.elements) {
      expect(ids.has(el.sectionId)).toBe(true);
    }
  });

  it('headworks carries the starting flow', () => {
    const sh = fullPropertiesTest.elements.at(-1);
    if (sh?.kind !== 'SH') throw new Error('expected SH last');
    expect(sh.Q).toBeGreaterThan(0);
  });
});
