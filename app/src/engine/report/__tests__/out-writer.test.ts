import { describe, it, expect } from 'vitest';
import { writeOut, formatStation } from '../out-writer';
import { solve } from '../../solver';
import { fullPropertiesTest } from '@/domain/fixtures/full-properties-test';

describe('formatStation', () => {
  it('renders 0 as 0+00.00', () => {
    expect(formatStation(0)).toBe('0+00.00');
  });
  it('renders 100 as 1+00.00', () => {
    expect(formatStation(100)).toBe('1+00.00');
  });
  it('renders 250.5 as 2+50.50', () => {
    expect(formatStation(250.5)).toBe('2+50.50');
  });
  it('renders 12345.67 as 123+45.67', () => {
    expect(formatStation(12345.67)).toBe('123+45.67');
  });
  it('renders -100 as -1+00.00', () => {
    expect(formatStation(-100)).toBe('-1+00.00');
  });
});

describe('writeOut', () => {
  const result = solve(fullPropertiesTest);
  const text = writeOut(fullPropertiesTest, result);

  it('starts with the WATER SURFACE PROFILE banner', () => {
    expect(text.split('\n')[0]).toMatch(/^WATER SURFACE PROFILE/);
  });

  it('includes all three project title lines', () => {
    for (const line of fullPropertiesTest.title) {
      if (line) expect(text).toContain(line);
    }
  });

  it('includes a PROFILE 1 header', () => {
    expect(text).toMatch(/PROFILE 1\s+Q_FACTOR = 1\.000/);
  });

  it('table header has the expected columns', () => {
    expect(text).toContain('STATION');
    expect(text).toContain('INVERT');
    expect(text).toContain('DEPTH');
    expect(text).toContain('WS_ELEV');
    expect(text).toContain('EGL');
    expect(text).toContain('MODE');
  });

  it('one data row per element', () => {
    // Match rows that begin with a station like "0+00.00 ", "1+00.00 ", etc.
    const dataRows = text.split('\n').filter((l) => /^\d+\+\d{2}\.\d{2}\s/.test(l));
    expect(dataRows).toHaveLength(fullPropertiesTest.elements.length);
  });

  it('MODE column shows "open" for unpressurised fixture', () => {
    // The fixture has Q=1.0 cfs in a 3 ft pipe — well below pressurisation.
    const dataRows = text.split('\n').filter((l) => /^\d+\+\d{2}\.\d{2}\s/.test(l));
    for (const r of dataRows) expect(r).toMatch(/open/);
  });

  it('renders profile diagnostics when present', () => {
    expect(text).toContain('PROFILE DIAGNOSTICS');
  });
});
