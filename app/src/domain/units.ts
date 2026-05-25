/**
 * Units system.
 *
 * Two layers:
 *   1. `UnitSystem` — the physics basis. Drives gravity and Manning's constant.
 *   2. `UnitDialect` — the WSPG reporting dialect (T1 column 80). Drives the
 *      flow-rate unit and the pipe diameter unit, which may differ from the
 *      length unit (e.g., English base but pipes specified in inches).
 *
 *   English base: length = ft, Const = 1.486, g = 32.2 ft/s^2
 *   SI base:      length = m,  Const = 1.0,   g = 9.81 m/s^2
 *
 * WSPG dialect (T1 col-80 flag):
 *   0 = English, flow = CFS,  pipes = ft
 *   1 = SI,      flow = CMS,  pipes = m
 *   2 = English, flow = GPM,  pipes = in
 *   4 = SI,      flow = L/s,  pipes = cm
 */
export type UnitSystem = 'English' | 'SI';

export type UnitDialect = 'CFS-ft' | 'CMS-m' | 'GPM-in' | 'LPS-cm';

export const DIALECT_FLAG: Record<UnitDialect, 0 | 1 | 2 | 4> = {
  'CFS-ft': 0,
  'CMS-m': 1,
  'GPM-in': 2,
  'LPS-cm': 4,
};

export const DIALECT_SYSTEM: Record<UnitDialect, UnitSystem> = {
  'CFS-ft': 'English',
  'CMS-m': 'SI',
  'GPM-in': 'English',
  'LPS-cm': 'SI',
};

/** Inverse of DIALECT_FLAG. Returns null for unknown flag values. */
export function dialectFromFlag(flag: number): UnitDialect | null {
  switch (flag) {
    case 0:
      return 'CFS-ft';
    case 1:
      return 'CMS-m';
    case 2:
      return 'GPM-in';
    case 4:
      return 'LPS-cm';
    default:
      return null;
  }
}

export const GRAVITY: Record<UnitSystem, number> = {
  English: 32.2,
  SI: 9.81,
};

export const MANNINGS_CONST: Record<UnitSystem, number> = {
  English: 1.486,
  SI: 1.0,
};
