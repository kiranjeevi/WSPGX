import type { ChannelSection } from './channels';
import type { Annotation, Element } from './elements';
import type { UnitDialect, UnitSystem } from './units';

/**
 * A WSPG project is: titles + units + CD table + ordered elements (d/s → u/s) + profile list.
 *
 * Invariants (enforced by parser and validated before solve):
 *   - elements[0].kind === 'SO'
 *   - elements[last].kind === 'SH'
 *   - stations monotonically increase (EQ annotations renumber but don't reorder)
 *   - every element.sectionId references a ChannelSection.id in `sections`
 *   - profiles.length ∈ [1, 5]
 */
export interface Project {
  title: [string, string, string];
  units: UnitSystem;
  /**
   * WSPG reporting dialect (T1 col-80). Governs Q unit (CFS/CMS/GPM/LPS)
   * and pipe-diameter unit (ft/m/in/cm). Optional: absent = 'CFS-ft'.
   */
  dialect?: UnitDialect;
  sections: ChannelSection[];
  elements: Element[];
  /**
   * REM (remarks) and EQ (station equations) — non-network rows kept for
   * round-trip fidelity. Not touched by the solver.
   */
  annotations?: Annotation[];
  profiles: ProfileSpec[];
  /**
   * Optional plan-view backdrop. The image is stored as a data URL so
   * projects round-trip standalone (no external file dependencies).
   * `scale` is plan-units-per-pixel; `originX/originY` are the plan-coords
   * of the image's top-left corner. Defaults: scale=1, origin=(0,0).
   */
  planBackdrop?: PlanBackdrop;
}

export interface PlanBackdrop {
  /** Image as a base64 data URL (PNG / JPEG). */
  dataUrl: string;
  /** Native pixel dimensions. */
  pixelWidth: number;
  pixelHeight: number;
  /** Plan-units per image pixel (1 = pixel coords; <1 = zoomed out). */
  scale: number;
  /** Plan-coords of the image's top-left corner. */
  originX: number;
  originY: number;
}

export interface ProfileSpec {
  /** Multiplier on lateral Qs; first profile is typically 1.0. */
  qFactor: number;
  /**
   * Starting discharge at the system headworks for this profile, in the project's
   * dialect units (CFS/CMS/GPM/LPS). Canonical `.wsw` files express this on each
   * `Q` line; the node/link dialect carries it on the SH element instead and
   * leaves this field unset.
   */
  qAtSH?: number;
  label?: string;
}

export function createEmptyProject(): Project {
  // A new model is seeded with the minimum valid network: a System Outlet (d/s
  // boundary), one Reach, and a System Headworks (u/s boundary), plus one
  // default 12-in (1-ft) pipe channel section they all reference. SO and SH
  // are singletons; the user adds interior elements between them.
  return {
    title: ['', '', ''],
    units: 'English',
    dialect: 'CFS-ft',
    sections: [{ id: 1, kind: 'pipe', diameter: 1.0, count: 1, name: '1: 12-in pipe' }],
    elements: [
      { id: 'n1', kind: 'SO', station: 0, invert: 100, sectionId: 1 },
      { id: 'n2', kind: 'R', station: 100, invert: 101, sectionId: 1, manningN: 0.013 },
      { id: 'n3', kind: 'SH', station: 200, invert: 102, sectionId: 1, Q: 10 },
    ],
    annotations: [],
    profiles: [{ qFactor: 1.0 }],
  };
}
