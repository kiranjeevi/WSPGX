/**
 * Unit conversion between WSPG dialects.
 *
 * The two flavors that actually require numeric conversion:
 *   - English ↔ SI: every length scales (ft ↔ m), every discharge scales.
 *
 * Within the same unit system (CFS-ft ↔ GPM-in or CMS-m ↔ LPS-cm) the
 * primary length unit stays the same — only the pipe diameter unit and
 * the Q unit change. We don't offer in-app conversion for that case
 * (the user is the better judge of whether their 36 ft of station is
 * really 36 inches of pipe).
 *
 * Manning's n stays untouched. The engine's Manning constant (1.486 for
 * English, 1.0 for SI) absorbs the dimensional difference, so the same
 * `n` value gives equivalent friction in either system.
 *
 * PlanX / PlanY / routePoints stay untouched too — plan-view coordinates
 * are independent of the hydraulic unit system; the user sets them via
 * backdrop calibration or drag in whatever units make sense for their map.
 */

import type { Project } from './project';
import type {
  Element,
  Reach,
  Junction,
  Transition,
  SystemOutlet,
  SystemHeadworks,
  Lateral,
} from './elements';
import type {
  ChannelSection,
  PipeSection,
  RectangularOpen,
  TrapezoidalOpen,
  TrapezoidalCovered,
  IrregularOpen,
  IrregularCovered,
  IrregularPiers,
  PierConfig,
} from './channels';
import type { UnitSystem } from './units';

/** Length and discharge scaling factors for a single conversion direction. */
export interface ConversionFactors {
  /** Multiply every length by this. */
  length: number;
  /** Multiply every discharge by this. */
  Q: number;
}

/**
 * English → SI factors (length: ft → m, Q: cfs → m³/s).
 *
 * 1 ft = 0.3048 m exactly.
 * 1 ft³ = 0.0283168465592 m³ (1 ft³/s ≈ 0.02831685 m³/s).
 */
export const ENGLISH_TO_SI: ConversionFactors = {
  length: 0.3048,
  Q: 0.0283168465592,
};

/** Inverse of ENGLISH_TO_SI. */
export const SI_TO_ENGLISH: ConversionFactors = {
  length: 1 / 0.3048, // ≈ 3.2808398950131
  Q: 1 / 0.0283168465592, // ≈ 35.314666721
};

/**
 * Compute the factors needed to convert a project from one unit system
 * to another. Returns null if no conversion is needed (same system).
 */
export function factorsBetweenSystems(
  from: UnitSystem,
  to: UnitSystem,
): ConversionFactors | null {
  if (from === to) return null;
  if (from === 'English' && to === 'SI') return ENGLISH_TO_SI;
  if (from === 'SI' && to === 'English') return SI_TO_ENGLISH;
  return null;
}

/**
 * Apply length + Q conversion factors to every numeric field in a project
 * that has physical units. Returns a new Project; the input is untouched.
 */
export function convertProject(project: Project, f: ConversionFactors): Project {
  return {
    ...project,
    sections: project.sections.map((s) => convertSection(s, f.length)),
    elements: project.elements.map((e) => convertElement(e, f)),
    profiles: project.profiles.map((p) =>
      p.qAtSH !== undefined ? { ...p, qAtSH: p.qAtSH * f.Q } : p,
    ),
  };
}

/* ─── element conversion ─────────────────────────────────────────── */

function convertElement(el: Element, f: ConversionFactors): Element {
  // Base fields common to every element.
  const base = {
    ...el,
    station: el.station * f.length,
    invert: el.invert * f.length,
    groundElev: el.groundElev !== undefined ? el.groundElev * f.length : undefined,
    // planX / planY intentionally NOT scaled — see module header.
  };

  switch (el.kind) {
    case 'SO': {
      const so = el as SystemOutlet;
      return {
        ...base,
        kind: 'SO',
        wsElev: so.wsElev !== undefined ? so.wsElev * f.length : undefined,
      } as SystemOutlet;
    }
    case 'SH': {
      const sh = el as SystemHeadworks;
      return {
        ...base,
        kind: 'SH',
        Q: sh.Q * f.Q,
        wsElev: sh.wsElev !== undefined ? sh.wsElev * f.length : undefined,
      } as SystemHeadworks;
    }
    case 'R':
    case 'TS': {
      const r = el as Reach | Transition;
      return {
        ...base,
        kind: r.kind,
        manningN: r.manningN, // unchanged — dialect-independent
        curveAngleDeg: r.curveAngleDeg, // angle, unchanged
        anglePointDeg: r.anglePointDeg, // angle, unchanged
        // routePoints stay in plan-view coords; not scaled.
      } as Reach | Transition;
    }
    case 'JX': {
      const j = el as Junction;
      return {
        ...base,
        kind: 'JX',
        manningN: j.manningN,
        curveAngleDeg: j.curveAngleDeg,
        anglePointDeg: j.anglePointDeg,
        laterals: j.laterals.map((lat) => convertLateral(lat, f)),
      } as Junction;
    }
    case 'WE':
    case 'BE': {
      // kC is dimensionless; lengths handled by `base`.
      return { ...base, kind: el.kind } as Element;
    }
    case 'WX':
    case 'BX':
      return { ...base, kind: el.kind } as Element;
    default:
      return base as Element;
  }
}

function convertLateral(lat: Lateral, f: ConversionFactors): Lateral {
  return {
    ...lat,
    Q: lat.Q * f.Q,
    invert: lat.invert * f.length,
    // angleDeg unchanged; sectionId unchanged.
  };
}

/* ─── section conversion ─────────────────────────────────────────── */

function convertSection(s: ChannelSection, lengthFactor: number): ChannelSection {
  switch (s.kind) {
    case 'pipe':
      return convertPipe(s as PipeSection, lengthFactor);
    case 'rectangular-open':
      return convertRect(s as RectangularOpen, lengthFactor);
    case 'trapezoidal-open':
      return convertTrapOpen(s as TrapezoidalOpen, lengthFactor);
    case 'trapezoidal-covered':
      return convertTrapCovered(s as TrapezoidalCovered, lengthFactor);
    case 'irregular-open':
    case 'irregular-covered':
      return convertIrregular(s as IrregularOpen | IrregularCovered, lengthFactor);
    default:
      return s;
  }
}

function convertPipe(s: PipeSection, lf: number): PipeSection {
  return {
    ...s,
    diameter: s.diameter * lf,
    // count, kind, id, name unchanged.
  };
}

function convertRect(s: RectangularOpen, lf: number): RectangularOpen {
  return {
    ...s,
    baseWidth: s.baseWidth * lf,
    icf: s.icf !== undefined ? s.icf * lf : undefined,
    piers: convertPiers(s.piers, lf),
  };
}

function convertTrapOpen(s: TrapezoidalOpen, lf: number): TrapezoidalOpen {
  return {
    ...s,
    baseWidth: s.baseWidth * lf,
    icf: s.icf !== undefined ? s.icf * lf : undefined,
    piers: convertPiers(s.piers, lf),
    // zL, zR are dimensionless side slopes — unchanged.
  };
}

function convertTrapCovered(s: TrapezoidalCovered, lf: number): TrapezoidalCovered {
  return {
    ...s,
    baseWidth: s.baseWidth * lf,
    height: s.height * lf,
    icf: s.icf !== undefined ? s.icf * lf : undefined,
    piers: convertPiers(s.piers, lf),
  };
}

function convertIrregular<S extends IrregularOpen | IrregularCovered>(s: S, lf: number): S {
  return {
    ...s,
    points: s.points.map((p) => ({ x: p.x * lf, y: p.y * lf })),
    piers: convertIrregularPiers(s.piers, lf),
  } as S;
}

function convertPiers(p: PierConfig | undefined, lf: number): PierConfig | undefined {
  if (!p) return undefined;
  return { ...p, avgWidth: p.avgWidth * lf };
}

function convertIrregularPiers(
  p: IrregularPiers | undefined,
  lf: number,
): IrregularPiers | undefined {
  if (!p) return undefined;
  return {
    ...p,
    avgWidth: p.avgWidth * lf,
    baseHeights: p.baseHeights.map((h) => h * lf),
  };
}
