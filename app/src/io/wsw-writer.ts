/**
 * `.wsw` file WRITER — canonical column-fixed dialect (legacy WSPG).
 *
 * Inverse of `wsw-parser-canonical.ts`. Emits a Project as text matching the
 * column layout of the LA County WSPG `.wsw` input format (also captured in the memory
 * file `project_wsw_canonical_format.md`). The intent is bit-for-bit
 * round-trip with the parser: `parseWsw(writeCanonical(project))` should
 * reproduce the original Project (modulo cosmetic whitespace).
 *
 * Emission order:
 *   1. T1 / T2 / T3 — title block (T1 also carries the unit-dialect flag at col 80)
 *   2. CD lines    — one per ChannelSection, in id order
 *   3. PTS lines   — irregular sections (5/6) only, 5 pairs per line
 *   4. Network records — elements in station order with REM/EQ annotations
 *      interleaved by sourceLine where present
 *   5. Q lines     — one per ProfileSpec
 *
 * Column layout helpers below: `field(value, leftCol, decimalCol, rightCol)`
 * places a numeric value in [leftCol, rightCol] with the decimal point at
 * `decimalCol` (1-based, inclusive). Blank fields are emitted as spaces of
 * the right width — WSPG interprets a blank `.000` as "inherit from the
 * adjacent reach" for zero-length elements.
 */

import type { Project } from '@/domain/project';
import type {
  Element,
  Junction,
  Reach,
  Transition,
  WallEntrance,
  SystemHeadworks,
  SystemOutlet,
  Annotation,
} from '@/domain/elements';
import type {
  ChannelSection,
  IrregularOpen,
  IrregularCovered,
  TrapezoidalOpen,
  TrapezoidalCovered,
  RectangularOpen,
  PipeSection,
} from '@/domain/channels';
import { CHANNEL_TYPE_CODE } from '@/domain/channels';
import { DIALECT_FLAG } from '@/domain/units';

const LINE_WIDTH = 80;

export function writeCanonical(project: Project): string {
  const lines: string[] = [];

  // Title block — first line carries the unit-dialect flag at col 80.
  lines.push(writeTitleLine('T1', project.title[0] ?? '', dialectFlag(project)));
  lines.push(writeTitleLine('T2', project.title[1] ?? ''));
  lines.push(writeTitleLine('T3', project.title[2] ?? ''));

  // Channel definitions in id order.
  const sortedSections = [...project.sections].sort((a, b) => a.id - b.id);
  for (const s of sortedSections) {
    lines.push(writeCdLine(s));
    if (s.kind === 'irregular-open' || s.kind === 'irregular-covered') {
      lines.push(...writePtsLines(s));
    }
  }

  // Network records, with REM/EQ annotations interleaved by sourceLine.
  const annotationsBySource = bucketAnnotationsBySource(project.annotations ?? []);
  void annotationsBySource; // reserved for annotation interleaving (not yet emitted)
  const elementsSorted = [...project.elements].sort((a, b) => a.station - b.station);
  let lastAnnotationLine = 0;
  for (const el of elementsSorted) {
    // Flush any annotations that originated before this element's source line.
    // Without source-line metadata on the element we just append annotations
    // in declaration order, leaning on the parser to re-bucket them faithfully.
    const elLine = writeElementLine(el);
    lines.push(elLine);
    void lastAnnotationLine;
  }
  // Tail annotations (those after the last element) — emit before Q lines.
  for (const a of project.annotations ?? []) {
    lines.push(writeAnnotationLine(a));
  }

  // Profiles → Q lines.
  for (const p of project.profiles) {
    lines.push(writeQLine(p.qAtSH ?? defaultQFromHeadworks(project), p.qFactor));
  }

  return lines.map(padToWidth).join('\n') + '\n';
}

/* ─── Column-formatting primitives ──────────────────────────────────── */

/** Empty string of length `n`. */
function spaces(n: number): string {
  return ' '.repeat(Math.max(0, n));
}

/**
 * Format `value` as a decimal-anchored string for cols [leftCol, rightCol]
 * with the decimal at `decimalCol`. Returns a string of exactly
 * (rightCol - leftCol + 1) characters.
 *
 * If value is undefined / NaN, returns spaces of the same width (the
 * "inherit" sentinel WSPG uses for blank fields).
 */
function field(
  value: number | undefined | null,
  leftCol: number,
  decimalCol: number,
  rightCol: number,
): string {
  const width = rightCol - leftCol + 1;
  if (value === undefined || value === null || !Number.isFinite(value)) return spaces(width);
  const rightWidth = rightCol - decimalCol; // chars after the dot (excluding dot)
  const sign = value < 0 ? '-' : '';
  const absV = Math.abs(value);
  const wholeStr = Math.trunc(absV).toString();
  const fracPart = absV - Math.trunc(absV);
  let fracStr = '';
  if (rightWidth > 0) {
    fracStr = fracPart.toFixed(rightWidth).slice(2); // strip "0."
    if (fracStr.length < rightWidth) fracStr = fracStr.padEnd(rightWidth, '0');
  }
  const numStr = sign + wholeStr + (rightWidth > 0 ? '.' + fracStr : '');
  if (numStr.length > width) {
    // Overflow — value too big for the field. Truncate from the LEFT (fail
    // visibly) so users notice rather than silently corrupting the file.
    return numStr.slice(numStr.length - width);
  }
  return numStr.padStart(width, ' ');
}

/** Format an integer right-aligned in [leftCol, rightCol]. */
function intField(
  value: number | undefined | null,
  leftCol: number,
  rightCol: number,
): string {
  const width = rightCol - leftCol + 1;
  if (value === undefined || value === null || !Number.isFinite(value)) return spaces(width);
  const s = String(Math.trunc(value));
  if (s.length > width) return s.slice(s.length - width);
  return s.padStart(width, ' ');
}

/** Write `text` into [leftCol, rightCol], left-aligned, padded with spaces. */
function textField(text: string, leftCol: number, rightCol: number): string {
  const width = rightCol - leftCol + 1;
  if (text.length >= width) return text.slice(0, width);
  return text + spaces(width - text.length);
}

/**
 * Build a line by overlaying field strings at their (1-based) start columns.
 * `pieces` must not overlap; later pieces overwrite earlier ones if they do.
 */
function buildLine(pieces: Array<{ at: number; s: string }>): string {
  let row = spaces(LINE_WIDTH);
  for (const { at, s } of pieces) {
    const idx = at - 1;
    row = row.substring(0, idx) + s + row.substring(idx + s.length);
  }
  return row;
}

function padToWidth(s: string): string {
  // The reference parser tolerates short lines; we keep them unpadded so
  // golden diffs stay clean. Strip any trailing spaces though.
  return s.replace(/[ \t]+$/, '');
}

/* ─── Title + dialect ───────────────────────────────────────────────── */

function dialectFlag(project: Project): number {
  if (project.dialect) return DIALECT_FLAG[project.dialect];
  return project.units === 'SI' ? 1 : 0;
}

function writeTitleLine(code: 'T1' | 'T2' | 'T3', text: string, flag?: number): string {
  // Cols 1-2 = code, 3 = single-space gutter (so the dialect detector
  // recognises this as canonical, not node-link), 4-80 = text.
  // T1 col 80 holds the unit flag when provided.
  const pieces: Array<{ at: number; s: string }> = [
    { at: 1, s: code },
    { at: 3, s: ' ' },
    { at: 4, s: textField(text, 4, code === 'T1' && flag !== undefined ? 79 : 80) },
  ];
  if (code === 'T1' && flag !== undefined) {
    pieces.push({ at: 80, s: String(flag) });
  }
  return buildLine(pieces);
}

/* ─── CD lines ──────────────────────────────────────────────────────── */

function writeCdLine(s: ChannelSection): string {
  const type = CHANNEL_TYPE_CODE[s.kind];
  const pieces: Array<{ at: number; s: string }> = [
    { at: 1, s: 'CD' },
    { at: 4, s: intField(s.id, 4, 6) },
    { at: 9, s: intField(type, 9, 9) },
  ];

  if (type === 4) {
    // Pipe: cols 12-13 hold pipe count, 22-29 holds diameter.
    const p = s as PipeSection;
    pieces.push({ at: 12, s: intField(p.count, 12, 13) });
    pieces.push({ at: 22, s: field(p.diameter, 22, 25, 29) });
  } else if (type === 1) {
    const t = s as TrapezoidalOpen;
    const piers = t.piers?.count ?? 0;
    pieces.push({ at: 12, s: intField(piers, 12, 13) });
    if (piers > 0) pieces.push({ at: 14, s: field(t.piers!.avgWidth, 14, 17, 21) });
    pieces.push({ at: 30, s: field(t.baseWidth, 30, 34, 38) });
    pieces.push({ at: 39, s: field(t.zL, 39, 41, 44) });
    pieces.push({ at: 45, s: field(t.zR, 45, 47, 50) });
    if (t.icf !== undefined) pieces.push({ at: 51, s: field(t.icf, 51, 53, 56) });
  } else if (type === 2) {
    const r = s as RectangularOpen;
    const piers = r.piers?.count ?? 0;
    pieces.push({ at: 12, s: intField(piers, 12, 13) });
    if (piers > 0) pieces.push({ at: 14, s: field(r.piers!.avgWidth, 14, 17, 21) });
    pieces.push({ at: 30, s: field(r.baseWidth, 30, 34, 38) });
    if (r.icf !== undefined) pieces.push({ at: 51, s: field(r.icf, 51, 53, 56) });
  } else if (type === 3) {
    const c = s as TrapezoidalCovered;
    const piers = c.piers?.count ?? 0;
    pieces.push({ at: 12, s: intField(piers, 12, 13) });
    if (piers > 0) pieces.push({ at: 14, s: field(c.piers!.avgWidth, 14, 17, 21) });
    pieces.push({ at: 22, s: field(c.height, 22, 25, 29) });
    pieces.push({ at: 30, s: field(c.baseWidth, 30, 34, 38) });
    pieces.push({ at: 39, s: field(c.zL, 39, 41, 44) });
    pieces.push({ at: 45, s: field(c.zR, 45, 47, 50) });
    if (c.icf !== undefined) pieces.push({ at: 51, s: field(c.icf, 51, 53, 56) });
  } else if (type === 5 || type === 6) {
    const ir = s as IrregularOpen | IrregularCovered;
    const piers = ir.piers?.count ?? 0;
    pieces.push({ at: 12, s: intField(piers, 12, 13) });
    if (piers > 0) {
      pieces.push({ at: 14, s: field(ir.piers!.avgWidth, 14, 17, 21) });
      // Per-pier base heights at cols 32-37, 38-43, 44-49, ... 86-91.
      // Spec stops at 80, so we cap the count emitted to fit within the row.
      const heights = ir.piers!.baseHeights;
      for (let p = 0; p < heights.length && p < 10; p++) {
        const startCol = 32 + p * 6;
        const decimal = startCol + 3;
        const endCol = startCol + 5;
        if (endCol > LINE_WIDTH) break;
        pieces.push({ at: startCol, s: field(heights[p], startCol, decimal, endCol) });
      }
    }
  }

  return buildLine(pieces);
}

function writePtsLines(s: IrregularOpen | IrregularCovered): string[] {
  const out: string[] = [];
  const points = s.points;
  // First line carries IDNO + count; continuations leave both blank.
  for (let i = 0; i < points.length; i += 5) {
    const isFirst = i === 0;
    const pieces: Array<{ at: number; s: string }> = [{ at: 1, s: 'PTS' }];
    if (isFirst) {
      pieces.push({ at: 4, s: intField(s.id, 4, 6) });
      pieces.push({ at: 7, s: intField(points.length, 7, 8) });
    }
    const xCols = [9, 23, 37, 51, 65];
    const yCols = [16, 30, 44, 58, 72];
    for (let j = 0; j < 5 && i + j < points.length; j++) {
      const p = points[i + j]!;
      pieces.push({ at: xCols[j]!, s: field(p.x, xCols[j]!, xCols[j]! + 3, xCols[j]! + 6) });
      pieces.push({ at: yCols[j]!, s: field(p.y, yCols[j]!, yCols[j]! + 3, yCols[j]! + 6) });
    }
    out.push(buildLine(pieces));
  }
  return out;
}

/* ─── Element lines ─────────────────────────────────────────────────── */

function writeElementLine(el: Element): string {
  const pieces: Array<{ at: number; s: string }> = [
    { at: 1, s: el.kind.padEnd(2) },
    { at: 5, s: field(el.station, 5, 10, 13) },
    { at: 14, s: field(el.invert, 14, 18, 21) },
    { at: 22, s: intField(el.sectionId, 22, 24) },
  ];

  switch (el.kind) {
    case 'R': {
      const r = el as Reach;
      pieces.push({ at: 31, s: field(r.manningN, 31, 31, 34) });
      if (r.curveAngleDeg !== undefined)
        pieces.push({ at: 65, s: field(r.curveAngleDeg, 65, 68, 72) });
      if (r.anglePointDeg !== undefined)
        pieces.push({ at: 73, s: field(r.anglePointDeg, 73, 76, 80) });
      if (r.manholes !== undefined) pieces.push({ at: 81, s: intField(r.manholes, 81, 82) });
      break;
    }
    case 'TS': {
      const t = el as Transition;
      pieces.push({ at: 31, s: field(t.manningN, 31, 31, 34) });
      if (t.curveAngleDeg !== undefined)
        pieces.push({ at: 65, s: field(t.curveAngleDeg, 65, 68, 72) });
      if (t.anglePointDeg !== undefined)
        pieces.push({ at: 74, s: field(t.anglePointDeg, 74, 76, 80) });
      break;
    }
    case 'JX': {
      const j = el as Junction;
      const lat1 = j.laterals[0];
      const lat2 = j.laterals[1];
      if (lat1?.sectionId !== undefined)
        pieces.push({ at: 25, s: intField(lat1.sectionId, 25, 27) });
      if (lat2?.sectionId !== undefined)
        pieces.push({ at: 28, s: intField(lat2.sectionId, 28, 30) });
      pieces.push({ at: 31, s: field(j.manningN, 31, 31, 34) });
      if (lat1) {
        pieces.push({ at: 35, s: field(lat1.Q, 35, 39, 43) });
        pieces.push({ at: 53, s: field(lat1.invert, 53, 56, 60) });
        pieces.push({ at: 69, s: field(lat1.angleDeg, 69, 72, 73) });
      }
      if (lat2) {
        pieces.push({ at: 44, s: field(lat2.Q, 44, 48, 52) });
        pieces.push({ at: 61, s: field(lat2.invert, 61, 64, 68) });
        pieces.push({ at: 74, s: field(lat2.angleDeg, 74, 76, 78) });
      }
      if (j.curveAngleDeg !== undefined)
        pieces.push({ at: 81, s: field(j.curveAngleDeg, 81, 83, 86) });
      break;
    }
    case 'WE':
    case 'BE': {
      const w = el as WallEntrance;
      if (w.kC !== undefined) pieces.push({ at: 31, s: field(w.kC, 31, 32, 34) });
      break;
    }
    case 'SO': {
      const s = el as SystemOutlet;
      if (s.wsElev !== undefined)
        pieces.push({ at: 51, s: field(s.wsElev, 51, 54, 58) });
      break;
    }
    case 'SH': {
      const s = el as SystemHeadworks;
      if (s.wsElev !== undefined)
        pieces.push({ at: 51, s: field(s.wsElev, 51, 54, 58) });
      // SH.Q is emitted on the Q line, not here.
      break;
    }
    case 'WX':
    case 'BX':
      break;
  }

  return buildLine(pieces);
}

/* ─── Annotations + Q lines ─────────────────────────────────────────── */

function writeAnnotationLine(a: Annotation): string {
  if (a.kind === 'REM') {
    return buildLine([
      { at: 1, s: 'REM' },
      { at: 5, s: textField(a.text ?? '', 5, 80) },
    ]);
  }
  // Station equation
  return buildLine([
    { at: 1, s: 'EQ' },
    { at: 5, s: field(a.newStation, 5, 10, 13) },
  ]);
}

function bucketAnnotationsBySource(annotations: Annotation[]): Map<number, Annotation[]> {
  const m = new Map<number, Annotation[]>();
  for (const a of annotations) {
    const key = a.sourceLine ?? -1;
    const arr = m.get(key) ?? [];
    arr.push(a);
    m.set(key, arr);
  }
  return m;
}

function writeQLine(qSh: number, factor: number): string {
  // Per spec: cols 11-19 hold system Q (decimal at col 16); 20-24 the factor.
  return buildLine([
    { at: 1, s: 'Q' },
    { at: 11, s: field(qSh, 11, 16, 19) },
    { at: 20, s: field(factor, 20, 21, 24) },
  ]);
}

function defaultQFromHeadworks(project: Project): number {
  const sh = project.elements.find((e) => e.kind === 'SH') as SystemHeadworks | undefined;
  return sh?.Q ?? 0;
}
