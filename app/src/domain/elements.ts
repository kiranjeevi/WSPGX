/**
 * Network elements.
 *
 * WSPG defines nine element types. We mirror the codes exactly so engineers
 * familiar with the original tool aren't relearning anything.
 *
 *   SO — System Outlet (first element; zero length)
 *   R  — Reach (length-bearing)
 *   JX — Junction (length-bearing; up to 2 laterals)
 *   TS — Transition Structure (length-bearing)
 *   WE — Wall Entrance (zero length; sudden contraction)
 *   WX — Wall Exit (zero length; sudden expansion)
 *   BE — Bridge Entrance (zero length; piered d/s)
 *   BX — Bridge Exit (zero length; piered u/s)
 *   SH — System Headworks (last element; carries starting Q)
 *
 * Station + invert are always at the element's UPSTREAM end.
 * Length of length-bearing elements = station_here − station_of_previous_element.
 * Zero-length elements share station/invert with the adjacent downstream element.
 */

export interface ElementBase {
  id: string; // stable internal id (not the station — stations can change)
  station: number; // at u/s end
  invert: number; // at u/s end
  sectionId: number; // references ChannelSection.id (IDNO)
  remarks?: string;
  /**
   * Optional surveyed ground/pavement elevation at this station. Used only by
   * the profile view to render a "top of ground" line above the channel; the
   * solver ignores it.
   */
  groundElev?: number;
  /**
   * Optional 2D plan-view coordinates (X = east-ish, Y = north-ish).
   * Independent of `station` (which is 1D chainage along the network) —
   * a network can have meaningful station + elevation defined for the
   * solver, AND a separate (planX, planY) layout for the plan view.
   * The plan view falls back to (station, 0) when these are absent.
   */
  planX?: number;
  planY?: number;
}

export interface LengthBearing extends ElementBase {
  manningN: number;
  /** Total curve angle from previous station to this station. +right / -left, looking upstream. */
  curveAngleDeg?: number;
  /** Abrupt angle change at u/s end (covered channels only, ≤15°). */
  anglePointDeg?: number;
  /**
   * Optional plan-view waypoints traversed by this length-bearing element
   * BETWEEN the previous element's plan position and this element's plan
   * position. Drives the polyline route shown in the Plan view so reaches
   * can bend around obstacles. Order: u/s direction (matches WSPG element
   * walk). The solver ignores these — they're a display-only refinement.
   */
  routePoints?: Array<{ x: number; y: number }>;
}

export interface Reach extends LengthBearing {
  kind: 'R';
  /** Manhole count for pressure-flow loss (0.05 · Vh · N). Open flow: ignored. */
  manholes?: number;
}

export interface Transition extends LengthBearing {
  kind: 'TS';
}

export interface Lateral {
  Q: number; // + inflow, − outflow (no losses computed when negative)
  invert: number;
  angleDeg: number; // −90..+90; + right of main, looking upstream
  sectionId?: number;
}

export interface Junction extends LengthBearing {
  kind: 'JX';
  laterals: Lateral[]; // 0..2
}

export interface SystemOutlet extends ElementBase {
  kind: 'SO';
  wsElev?: number; // optional; if absent or ≤ invert → critical depth control
}

export interface SystemHeadworks extends ElementBase {
  kind: 'SH';
  Q: number; // cfs
  wsElev?: number;
}

export interface WallEntrance extends ElementBase {
  kind: 'WE';
  /** Minor loss factor for pressure d/s control. Default 0.5. */
  kC?: number;
}

export interface WallExit extends ElementBase {
  kind: 'WX';
}

export interface BridgeEntrance extends ElementBase {
  kind: 'BE';
  /**
   * Minor-loss coefficient at the bridge entrance (cols 31-34 in canonical
   * .wsw, decimal at col 32). Optional; default 0.5 per the LA County WSPG manual.
   * Same field semantics as WE.kC — exposed here so the parser/writer can
   * round-trip the value.
   */
  kC?: number;
}

export interface BridgeExit extends ElementBase {
  kind: 'BX';
}

export type Element =
  | SystemOutlet
  | Reach
  | Junction
  | Transition
  | WallEntrance
  | WallExit
  | BridgeEntrance
  | BridgeExit
  | SystemHeadworks;

export type ElementKind = Element['kind'];

export const LENGTH_BEARING_KINDS: readonly ElementKind[] = ['R', 'TS', 'JX'] as const;
export const ZERO_LENGTH_KINDS: readonly ElementKind[] = [
  'SO',
  'WE',
  'WX',
  'BE',
  'BX',
  'SH',
] as const;

export function isLengthBearing(el: Element): el is Reach | Transition | Junction {
  return el.kind === 'R' || el.kind === 'TS' || el.kind === 'JX';
}

/* ───────────────────────────────────────────────────────────────────────────
 * Annotations — non-network lines that appear in the element stream.
 *
 * `REM` and `EQ` rows sit between elements in a `.wsw` file. They aren't
 * part of the hydraulic network (no section, no flow), but we keep them
 * alongside so the writer can round-trip them back out. The solver ignores
 * them; `EQ` is consulted by the stationing display layer only.
 * ─────────────────────────────────────────────────────────────────────── */

export interface Remark {
  id: string;
  kind: 'REM';
  /** Free text, cols 5–80 of the source line. */
  text: string;
  /** 1-based source line number; writers sort annotations by this to preserve order. */
  sourceLine?: number;
}

export interface StationEquation {
  id: string;
  kind: 'EQ';
  /** The station on the d/s side of the equation (= previous element's station). */
  station: number;
  /** The renumbered value to use from this point upstream. */
  newStation: number;
  sourceLine?: number;
}

export type Annotation = Remark | StationEquation;
export type AnnotationKind = Annotation['kind'];
