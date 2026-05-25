/**
 * Channel section definitions — the CD / IDNO table in a .wsw file.
 *
 * Six types from WSPG (the LA County WSPG manual):
 *   1 Trapezoidal open (+ piers)
 *   2 Rectangular open (+ piers)
 *   3 Box / covered trapezoidal (+ piers)
 *   4 Pipe(s) — 1+ parallel pipes of same diameter
 *   5 Irregular open (+ piers) — up to 35 (x,y) points, CCW from min-x
 *   6 Irregular covered — same as 5 plus auto-close to first point
 *
 * ZL, ZR: side slope = horizontal / vertical. 0 = vertical wall.
 * ICF (invert cross-fall): ≤0, inches or cm, V-shaped depression at channel bottom.
 *                          Types 1–3 only. Positive values disallowed.
 * Pier config: count ≤ 10, avgWidth required when count > 0.
 */

export interface Pt {
  x: number;
  y: number;
}

export interface PierConfig {
  count: number; // 0..10
  avgWidth: number; // canonical units (ft or m)
}

/** Pier base heights (irregular sections). One entry per declared pier. */
export interface IrregularPiers extends PierConfig {
  baseHeights: number[]; // length === count
}

interface ChannelSectionBase {
  id: number; // IDNO, 1..200
  name?: string;
}

export interface TrapezoidalOpen extends ChannelSectionBase {
  kind: 'trapezoidal-open';
  baseWidth: number;
  zL: number;
  zR: number;
  icf?: number; // ≤ 0
  piers?: PierConfig;
}

export interface RectangularOpen extends ChannelSectionBase {
  kind: 'rectangular-open';
  baseWidth: number;
  icf?: number;
  piers?: PierConfig;
}

export interface TrapezoidalCovered extends ChannelSectionBase {
  kind: 'trapezoidal-covered';
  baseWidth: number;
  height: number; // HT
  zL: number;
  zR: number;
  icf?: number;
  piers?: PierConfig;
}

export interface PipeSection extends ChannelSectionBase {
  kind: 'pipe';
  diameter: number;
  count: number; // NPP, parallel pipes of same diameter
}

export interface IrregularOpen extends ChannelSectionBase {
  kind: 'irregular-open';
  points: Pt[]; // 3..35
  piers?: IrregularPiers;
}

export interface IrregularCovered extends ChannelSectionBase {
  kind: 'irregular-covered';
  points: Pt[];
  piers?: IrregularPiers;
}

export type ChannelSection =
  | TrapezoidalOpen
  | RectangularOpen
  | TrapezoidalCovered
  | PipeSection
  | IrregularOpen
  | IrregularCovered;

export type ChannelKind = ChannelSection['kind'];

export const CHANNEL_TYPE_CODE: Record<ChannelKind, 1 | 2 | 3 | 4 | 5 | 6> = {
  'trapezoidal-open': 1,
  'rectangular-open': 2,
  'trapezoidal-covered': 3,
  pipe: 4,
  'irregular-open': 5,
  'irregular-covered': 6,
};
