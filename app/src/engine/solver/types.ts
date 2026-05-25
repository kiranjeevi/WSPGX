/**
 * Solver result types — what the orchestrator produces and what the GUI /
 * .OUT writer consume.
 *
 * One ProfilePoint per element per Q profile. Stations match the element
 * stations exactly; intermediate sub-station detail (jumps, flow-mode
 * transitions) lands as additional ProfilePoints with the same elementId
 * but distinct station / role tags.
 */

import type { Element } from '@/domain/elements';

export type FlowMode = 'open' | 'pressure';

/** Which iteration stage produced (or contributed to) a profile point. */
export type StageTag = 'lower' | 'upper' | 'composite' | 'boundary';

export interface ProfilePoint {
  /** Stable element id; multiple points may share this when sub-stations
   *  exist (e.g. a hydraulic jump is recorded on the host reach). */
  elementId: Element['id'];
  /** Element kind for downstream rendering / formatting. */
  kind: Element['kind'];
  station: number;
  invert: number;
  /** Depth above invert. For pressure flow, equal to HGL − invert. */
  D: number;
  /** Water-surface (or HGL) elevation = invert + D. */
  HGL: number;
  /** Velocity head V²/(2g). */
  HV: number;
  /** Energy-grade-line elevation = HGL + HV. */
  EGL: number;
  /** Mean velocity Q/A. */
  V: number;
  /** Discharge at this station. May change at junctions. */
  Q: number;
  flowMode: FlowMode;
  stage: StageTag;
  /** Critical depth at this section, for the local Q. Used by the report
   *  writer to flag near-critical or pressurised conditions. */
  Dc?: number;
  /**
   * Normal depth at this section, for the local Q + n + slope. Undefined
   * when normal depth isn't well-defined (zero or adverse slope, section
   * pressurises before reaching normal). Used by the profile chart to draw
   * a Dn reference line so the engineer can see at a glance whether flow
   * is subcritical (HGL above Dn) or supercritical (HGL below Dn).
   */
  Dn?: number;
  /** Friction slope at this section. */
  Sf?: number;
  /**
   * Specific force F = Q²/(g·A) + P at this depth — the momentum function.
   * Used by the composite stitcher to detect hydraulic jumps via the
   * dominance criterion (the regime with higher F transmits momentum).
   */
  F?: number;
  /** Optional notes (jump markers, chokes, mode switches). */
  notes?: string[];
}

export interface SolverDiagnostic {
  level: 'info' | 'warn' | 'error';
  message: string;
  elementId?: Element['id'];
  station?: number;
}

export interface ProfileResult {
  /** Profile spec index (0..4) — points back into Project.profiles. */
  profileIndex: number;
  /** Per-element points, ordered d/s → u/s (matches Project.elements order). */
  points: ProfilePoint[];
  /** True if both stages converged for every element. */
  converged: boolean;
  diagnostics: SolverDiagnostic[];
}

export interface SolveResult {
  profiles: ProfileResult[];
  diagnostics: SolverDiagnostic[];
}
