/**
 * Pre-flight network validation. Runs on every project mutation and flags
 * errors / warnings / info BEFORE the user hits Run, so they get fast
 * feedback while editing instead of cryptic solver diagnostics later.
 *
 * Pure function over a Project — fast and side-effect-free, suitable for
 * computing on every keystroke in the GUI. The check categories below are
 * roughly the same set the canonical .wsw parser already flags at load
 * time, but applied to the live in-memory project regardless of how it
 * got there (file open vs. authored from scratch via the GUI).
 */

import type { Project } from './project';
import type { ChannelSection } from './channels';
import type { Junction } from './elements';

export interface ValidationIssue {
  level: 'error' | 'warning' | 'info';
  message: string;
  /** Reference to the offending element (string id) or section (numeric id). */
  elementId?: string;
  sectionId?: number;
  /** Profile index (for profile-spec issues). */
  profileIndex?: number;
}

export function validateProject(project: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  validateBookends(project, issues);
  validateStations(project, issues);
  validateSectionRefs(project, issues);
  validateSections(project, issues);
  validateLaterals(project, issues);
  validateProfiles(project, issues);

  return issues;
}

/* ─── individual checks ────────────────────────────────────────────── */

function validateBookends(project: Project, issues: ValidationIssue[]): void {
  if (project.elements.length === 0) {
    issues.push({
      level: 'warning',
      message:
        'Empty network — add a SO (system outlet), SH (system headworks), and at least one reach to enable the solver.',
    });
    return;
  }
  if (project.elements[0]!.kind !== 'SO') {
    issues.push({
      level: 'error',
      message: `First element must be SO (system outlet); got ${project.elements[0]!.kind}.`,
      elementId: project.elements[0]!.id,
    });
  }
  const last = project.elements.at(-1)!;
  if (last.kind !== 'SH') {
    issues.push({
      level: 'error',
      message: `Last element must be SH (system headworks); got ${last.kind}.`,
      elementId: last.id,
    });
  }
  // Multiple SO / SH are illegal — the solver only seeds one of each.
  const soCount = project.elements.filter((e) => e.kind === 'SO').length;
  const shCount = project.elements.filter((e) => e.kind === 'SH').length;
  if (soCount > 1) {
    issues.push({ level: 'error', message: `Network has ${soCount} SO elements; expected exactly 1.` });
  }
  if (shCount > 1) {
    issues.push({ level: 'error', message: `Network has ${shCount} SH elements; expected exactly 1.` });
  }
}

function validateStations(project: Project, issues: ValidationIssue[]): void {
  // Stations must be MONOTONICALLY non-decreasing in d/s → u/s order.
  // Equality is permitted because zero-length elements (BX/BE/SH) share a
  // station with the adjacent reach.
  for (let i = 1; i < project.elements.length; i++) {
    const prev = project.elements[i - 1]!;
    const cur = project.elements[i]!;
    if (cur.station < prev.station - 1e-9) {
      issues.push({
        level: 'error',
        message: `Station ${formatSta(cur.station)} (${cur.kind} ${cur.id}) is upstream-of but listed below ${formatSta(prev.station)} (${prev.kind} ${prev.id}). Reorder so stations don't decrease.`,
        elementId: cur.id,
      });
    }
  }
  // Inverts should usually rise upstream too — flag (warning, not error)
  // anything that drops more than a foot, since negative slopes are unusual
  // in storm-drain design.
  for (let i = 1; i < project.elements.length; i++) {
    const prev = project.elements[i - 1]!;
    const cur = project.elements[i]!;
    if (cur.invert < prev.invert - 1.0) {
      issues.push({
        level: 'warning',
        message: `Adverse-slope reach: invert drops from ${prev.invert.toFixed(2)} to ${cur.invert.toFixed(2)} between ${prev.id} and ${cur.id}. WSPG handles this but it usually indicates a data-entry error.`,
        elementId: cur.id,
      });
    }
  }
}

function validateSectionRefs(project: Project, issues: ValidationIssue[]): void {
  const known = new Set(project.sections.map((s) => s.id));
  for (const el of project.elements) {
    if (!known.has(el.sectionId)) {
      issues.push({
        level: 'error',
        message: `Element ${el.id} (${el.kind}) references section #${el.sectionId} which doesn't exist.`,
        elementId: el.id,
      });
    }
  }
  // Unused sections — info only (not an error, but worth surfacing).
  const used = new Set<number>();
  for (const el of project.elements) used.add(el.sectionId);
  for (const s of project.sections) {
    if (!used.has(s.id)) {
      issues.push({
        level: 'info',
        message: `Section #${s.id} (${s.kind}) is defined but not referenced by any element.`,
        sectionId: s.id,
      });
    }
  }
}

function validateSections(project: Project, issues: ValidationIssue[]): void {
  for (const s of project.sections) {
    validateOneSection(s, issues);
  }
}

function validateOneSection(s: ChannelSection, issues: ValidationIssue[]): void {
  switch (s.kind) {
    case 'pipe':
      if (s.diameter <= 0) {
        issues.push({
          level: 'error',
          message: `Pipe section #${s.id}: diameter must be > 0; got ${s.diameter}.`,
          sectionId: s.id,
        });
      }
      if (s.count < 1) {
        issues.push({
          level: 'error',
          message: `Pipe section #${s.id}: pipe count must be ≥ 1; got ${s.count}.`,
          sectionId: s.id,
        });
      }
      break;
    case 'rectangular-open':
    case 'trapezoidal-open':
    case 'trapezoidal-covered': {
      if (s.baseWidth <= 0) {
        issues.push({
          level: 'error',
          message: `Section #${s.id}: baseWidth must be > 0; got ${s.baseWidth}.`,
          sectionId: s.id,
        });
      }
      const piers = s.piers;
      if (piers && piers.count > 0) {
        const bnet = s.baseWidth - piers.count * piers.avgWidth;
        if (bnet <= 0) {
          issues.push({
            level: 'error',
            message: `Section #${s.id}: piers (${piers.count} × ${piers.avgWidth} ft) consume the entire base width (${s.baseWidth} ft); bnet = ${bnet.toFixed(2)} must be > 0.`,
            sectionId: s.id,
          });
        }
      }
      if (s.kind === 'trapezoidal-covered' && s.height <= 0) {
        issues.push({
          level: 'error',
          message: `Covered trap #${s.id}: height must be > 0; got ${s.height}.`,
          sectionId: s.id,
        });
      }
      if (s.kind !== 'rectangular-open' && (s.zL < 0 || s.zR < 0)) {
        issues.push({
          level: 'warning',
          message: `Section #${s.id}: negative side slope (zL=${s.zL}, zR=${s.zR}) — channel walls flare INWARD, which is unusual.`,
          sectionId: s.id,
        });
      }
      if (s.kind !== 'rectangular-open' && s.icf !== undefined && s.icf > 0) {
        issues.push({
          level: 'error',
          message: `Section #${s.id}: invert cross-fall (icf) must be ≤ 0 per spec; got ${s.icf}.`,
          sectionId: s.id,
        });
      }
      break;
    }
    case 'irregular-open':
    case 'irregular-covered': {
      if (s.points.length < 3) {
        issues.push({
          level: 'error',
          message: `Irregular section #${s.id}: need ≥ 3 points; got ${s.points.length}.`,
          sectionId: s.id,
        });
      }
      if (s.points.length > 35) {
        issues.push({
          level: 'error',
          message: `Irregular section #${s.id}: too many points (${s.points.length}); WSPG caps at 35.`,
          sectionId: s.id,
        });
      }
      const piers = s.piers;
      if (piers && piers.baseHeights.length !== piers.count) {
        issues.push({
          level: 'error',
          message: `Irregular section #${s.id}: pier count is ${piers.count} but baseHeights[] has ${piers.baseHeights.length} entries — must match.`,
          sectionId: s.id,
        });
      }
      break;
    }
  }
}

function validateLaterals(project: Project, issues: ValidationIssue[]): void {
  for (const el of project.elements) {
    if (el.kind !== 'JX') continue;
    const j = el as Junction;
    if (j.laterals.length > 2) {
      issues.push({
        level: 'error',
        message: `Junction ${j.id}: ${j.laterals.length} laterals; WSPG caps at 2.`,
        elementId: j.id,
      });
    }
    for (let i = 0; i < j.laterals.length; i++) {
      const lat = j.laterals[i]!;
      if (lat.angleDeg < -90 || lat.angleDeg > 90) {
        issues.push({
          level: 'warning',
          message: `Junction ${j.id} lateral ${i + 1}: angle ${lat.angleDeg}° outside the −90..+90 range. WSPG measures angle relative to main flow direction; values beyond 90° imply outflow against main flow.`,
          elementId: j.id,
        });
      }
      if (lat.sectionId !== undefined && !project.sections.some((s) => s.id === lat.sectionId)) {
        issues.push({
          level: 'error',
          message: `Junction ${j.id} lateral ${i + 1}: references section #${lat.sectionId} which doesn't exist.`,
          elementId: j.id,
        });
      }
    }
  }
}

function validateProfiles(project: Project, issues: ValidationIssue[]): void {
  if (project.profiles.length === 0) {
    issues.push({
      level: 'error',
      message: 'No profiles defined — at least one profile (Q spec) is required.',
    });
    return;
  }
  if (project.profiles.length > 5) {
    issues.push({
      level: 'error',
      message: `${project.profiles.length} profiles defined; WSPG caps at 5.`,
    });
  }
  // Each profile must have a positive starting discharge from EITHER its
  // own qAtSH override OR the SH element's Q. Without one of these the
  // solver can't seed.
  const sh = project.elements.find((e) => e.kind === 'SH');
  const shQ = sh?.kind === 'SH' ? sh.Q : undefined;
  for (let i = 0; i < project.profiles.length; i++) {
    const p = project.profiles[i]!;
    const seed = p.qAtSH ?? shQ;
    if (seed === undefined || seed <= 0) {
      issues.push({
        level: 'error',
        message: `Profile ${i + 1}: no positive starting discharge (set qAtSH on the profile or Q on the SH element).`,
        profileIndex: i,
      });
    }
  }
}

/* ─── helpers ──────────────────────────────────────────────────────── */

function formatSta(s: number): string {
  const sign = s < 0 ? '-' : '';
  const a = Math.abs(s);
  const whole = Math.floor(a / 100);
  const frac = a - whole * 100;
  return `${sign}${whole}+${frac.toFixed(2).padStart(5, '0')}`;
}
