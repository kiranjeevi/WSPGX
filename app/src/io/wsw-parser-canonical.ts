/**
 * `.wsw` file parser — canonical column-fixed dialect (legacy WSPG).
 *
 * Authoritative column spec lives in `docs/wsw-format.md` and memory; the
 * source of truth is the LA County WSPG `.wsw` input format. Decimal-point anchored
 * columns mean fields can abut with no whitespace (see `.000150.000` in the
 * PTS lines of EX4), so we must slice by column, not split on whitespace.
 *
 * This dialect handles EX1–EX8 + EXM1–EXM7. Invoked via `parseWsw` once
 * `detectDialect` picks it.
 */
import type { ChannelSection, IrregularCovered, IrregularOpen, Pt } from '../domain/channels';
import type { Annotation, Element, Lateral, StationEquation } from '../domain/elements';
import type { ProfileSpec } from '../domain/project';
import { dialectFromFlag, type UnitDialect } from '../domain/units';
import type { ParseError, ParseResult } from './wsw-parser-types';

// ─────────────────────────────────────────────────────────────────────────────
// Column helpers — all ranges 1-based inclusive, matching the spec document.
// ─────────────────────────────────────────────────────────────────────────────

function slice(line: string, start: number, end: number): string {
  // end may exceed line length when the record is short; substring clips.
  return line.substring(start - 1, end);
}

function sliceTrim(line: string, start: number, end: number): string {
  return slice(line, start, end).trim();
}

function sliceNum(line: string, start: number, end: number): number | null {
  const s = sliceTrim(line, start, end);
  if (s === '' || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function sliceInt(line: string, start: number, end: number): number | null {
  const s = sliceTrim(line, start, end);
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && Number.isInteger(n) ? n : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Intermediate representation during the single-pass lex.
// ─────────────────────────────────────────────────────────────────────────────

type RawElement = {
  code: string; // 'SO' | 'R' | 'TS' | 'JX' | 'WE' | 'WX' | 'BE' | 'BX' | 'SH'
  station: number | null; // null ⇒ the `.000`-inherit case when invert is also .000
  invert: number | null;
  sectionId: number | null;
  line: number;

  // length-bearing
  n?: number | null;
  curveAngle?: number | null;
  anglePoint?: number | null;
  manholes?: number | null;

  // JX
  lat1SecId?: number | null;
  lat2SecId?: number | null;
  lat1Q?: number | null;
  lat2Q?: number | null;
  lat1Inv?: number | null;
  lat2Inv?: number | null;
  lat1Angle?: number | null;
  lat2Angle?: number | null;

  // BE / WE
  kC?: number | null;

  // SO / SH
  wsElev?: number | null;
};

type RawCd = {
  id: number;
  type: number; // 1..6
  piers: number;
  pierWidth: number;
  height: number;
  width: number;
  zL: number;
  zR: number;
  icf: number;
  /** Per-pier heights for irregular (types 5/6). */
  pierHeights: number[];
  line: number;
};

type RawPts = {
  id: number;
  count: number | null; // only the first PTS line of a section carries it
  pairs: Pt[];
  line: number;
};

type RawQ = { q: number; factor: number; line: number };

// ─────────────────────────────────────────────────────────────────────────────
// Entry point
// ─────────────────────────────────────────────────────────────────────────────

export function parseCanonical(text: string): ParseResult {
  const errors: ParseError[] = [];
  const titles: [string, string, string] = ['', '', ''];
  let unitDialect: UnitDialect = 'CFS-ft';

  const rawElements: RawElement[] = [];
  const annotations: Annotation[] = [];
  const cds: RawCd[] = [];
  const ptsLines: RawPts[] = [];
  const qLines: RawQ[] = [];

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const lineNum = i + 1;
    if (raw.length === 0) continue;

    const head = raw.substring(0, 3);
    const code2 = raw.substring(0, 2);

    // Title lines: T1 / T2 / T3 (col 80 of T1 is the unit flag — exclude
    // it from the title text or it gets baked into titles[0]).
    if (code2 === 'T1' || code2 === 'T2' || code2 === 'T3') {
      const idx = Number(code2.charAt(1)) - 1;
      const titleEnd = code2 === 'T1' ? 79 : raw.length;
      titles[idx] = raw.substring(2, titleEnd).replace(/\s+$/, '').trimStart();
      if (code2 === 'T1' && raw.length >= 80) {
        const flagCh = raw.charAt(79).trim();
        if (flagCh !== '') {
          const flag = Number(flagCh);
          const d = dialectFromFlag(flag);
          if (d) {
            unitDialect = d;
          } else {
            errors.push({
              severity: 'warning',
              code: 'UNKNOWN_UNIT_FLAG',
              line: lineNum,
              message: `Unknown T1 col-80 unit flag "${flagCh}"; defaulting to CFS-ft`,
            });
          }
        }
      }
      continue;
    }

    if (head === 'REM') {
      annotations.push({
        id: `rem${annotations.length + 1}`,
        kind: 'REM',
        text: sliceTrim(raw, 5, 80),
        sourceLine: lineNum,
      });
      continue;
    }

    if (code2 === 'EQ') {
      const newSta = sliceNum(raw, 5, 13);
      if (newSta === null) {
        errors.push({
          severity: 'error',
          code: 'BAD_EQ',
          line: lineNum,
          message: `EQ line missing or malformed new-station`,
        });
        continue;
      }
      const eq: StationEquation = {
        id: `eq${annotations.length + 1}`,
        kind: 'EQ',
        station: 0, // retroactively set during assembly from the previous element
        newStation: newSta,
        sourceLine: lineNum,
      };
      annotations.push(eq);
      continue;
    }

    if (code2 === 'CD') {
      parseCdLine(raw, lineNum, cds, errors);
      continue;
    }

    if (head === 'PTS') {
      parsePtsLine(raw, lineNum, ptsLines, errors);
      continue;
    }

    if (code2 === 'Q ' || (code2.charAt(0) === 'Q' && raw.charAt(1) === ' ')) {
      parseQLine(raw, lineNum, qLines, errors);
      continue;
    }

    if (
      code2 === 'SO' ||
      code2 === 'R ' ||
      code2 === 'TS' ||
      code2 === 'JX' ||
      code2 === 'WE' ||
      code2 === 'WX' ||
      code2 === 'BE' ||
      code2 === 'BX' ||
      code2 === 'SH'
    ) {
      parseElementLine(code2.trim(), raw, lineNum, rawElements, errors);
      continue;
    }

    // Blank / truly unknown
    if (raw.trim() === '') continue;
    errors.push({
      severity: 'error',
      code: 'UNKNOWN_RECORD',
      line: lineNum,
      message: `Unrecognized record code "${code2}"`,
    });
  }

  return assemble(
    titles,
    unitDialect,
    rawElements,
    cds,
    ptsLines,
    qLines,
    annotations,
    errors,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Line-level parsers
// ─────────────────────────────────────────────────────────────────────────────

function parseElementLine(
  code: string,
  raw: string,
  lineNum: number,
  out: RawElement[],
  errors: ParseError[],
): void {
  const el: RawElement = {
    code,
    station: sliceNum(raw, 5, 13),
    invert: sliceNum(raw, 14, 21),
    sectionId: sliceInt(raw, 22, 24),
    line: lineNum,
  };

  switch (code) {
    case 'R': {
      el.n = sliceNum(raw, 31, 34);
      el.curveAngle = sliceNum(raw, 65, 72);
      el.anglePoint = sliceNum(raw, 73, 80);
      el.manholes = sliceInt(raw, 81, 82);
      break;
    }
    case 'TS': {
      el.n = sliceNum(raw, 31, 34);
      el.curveAngle = sliceNum(raw, 65, 72);
      el.anglePoint = sliceNum(raw, 74, 80);
      break;
    }
    case 'JX': {
      el.lat1SecId = sliceInt(raw, 25, 27);
      el.lat2SecId = sliceInt(raw, 28, 30);
      el.n = sliceNum(raw, 31, 34);
      el.lat1Q = sliceNum(raw, 35, 43);
      el.lat2Q = sliceNum(raw, 44, 52);
      el.lat1Inv = sliceNum(raw, 53, 60);
      el.lat2Inv = sliceNum(raw, 61, 68);
      el.lat1Angle = sliceNum(raw, 69, 73);
      el.lat2Angle = sliceNum(raw, 74, 78);
      el.curveAngle = sliceNum(raw, 81, 86);
      break;
    }
    case 'WE':
    case 'BE': {
      el.kC = sliceNum(raw, 31, 34);
      break;
    }
    case 'WX':
    case 'BX': {
      break;
    }
    case 'SO':
    case 'SH': {
      el.wsElev = sliceNum(raw, 51, 58);
      break;
    }
  }

  // sectionId is the one required field for every element row.
  if (el.sectionId === null) {
    errors.push({
      severity: 'error',
      code: 'MISSING_SECTION',
      line: lineNum,
      message: `${code} line is missing its channel-definition (IDNO) number`,
    });
  }

  out.push(el);
}

function parseCdLine(raw: string, lineNum: number, out: RawCd[], errors: ParseError[]): void {
  const id = sliceInt(raw, 4, 6);
  const type = sliceInt(raw, 9, 9);
  if (id === null || type === null) {
    errors.push({
      severity: 'error',
      code: 'BAD_CD',
      line: lineNum,
      message: `CD line missing IDNO or type`,
    });
    return;
  }
  if (type < 1 || type > 6) {
    errors.push({
      severity: 'error',
      code: 'BAD_CD_TYPE',
      line: lineNum,
      message: `CD type must be 1..6; got ${type}`,
    });
    return;
  }

  const piers = sliceInt(raw, 12, 13) ?? 0;
  const pierWidth = sliceNum(raw, 14, 21) ?? 0;
  const height = sliceNum(raw, 22, 29) ?? 0;
  const width = sliceNum(raw, 30, 38) ?? 0;
  const zL = sliceNum(raw, 39, 44) ?? 0;
  const zR = sliceNum(raw, 45, 50) ?? 0;
  const icf = sliceNum(raw, 51, 56) ?? 0;

  const pierHeights: number[] = [];
  if (type === 5 || type === 6) {
    // Pier-height fields at cols 32-37, 38-43, 44-49, 50-55, 56-61, 62-67,
    // 68-73, 74-79, 80-85, 86-91. Read EXACTLY `piers` of them — reading
    // more pollutes the height list with adjacent fields (e.g. EX4's CD
    // line has slope or width data in cols beyond the declared pier count
    // because the spec allows other types to use those columns).
    const limit = Math.min(piers, 10);
    for (let p = 0; p < limit; p++) {
      const s = 32 + p * 6;
      const e = s + 5;
      const v = sliceNum(raw, s, e);
      // Push the value (or 0 when blank) — the geometry expects exactly
      // `piers.count` heights, never more.
      pierHeights.push(v ?? 0);
    }
  }

  out.push({ id, type, piers, pierWidth, height, width, zL, zR, icf, pierHeights, line: lineNum });
}

function parsePtsLine(
  raw: string,
  lineNum: number,
  out: RawPts[],
  errors: ParseError[],
): void {
  let id = sliceInt(raw, 4, 6);
  const count = sliceInt(raw, 7, 8);
  // Continuation: PTS lines after the first for a given CD leave the IDNO
  // (cols 4-6) blank. Inherit from the most-recent PTS group.
  if (id === null) {
    const prev = out[out.length - 1];
    if (prev) {
      id = prev.id;
    } else {
      errors.push({
        severity: 'error',
        code: 'BAD_PTS',
        line: lineNum,
        message: `PTS line missing IDNO and no preceding PTS group to continue`,
      });
      return;
    }
  }
  // 5 XY pairs per line, 7 columns each, starting at col 9.
  //   X: 9-15, 23-29, 37-43, 51-57, 65-71
  //   Y: 16-22, 30-36, 44-50, 58-64, 72-78
  const pairs: Pt[] = [];
  const xCols = [9, 23, 37, 51, 65];
  const yCols = [16, 30, 44, 58, 72];
  for (let i = 0; i < 5; i++) {
    const x = sliceNum(raw, xCols[i], xCols[i] + 6);
    const y = sliceNum(raw, yCols[i], yCols[i] + 6);
    if (x === null && y === null) continue;
    if (x === null || y === null) {
      errors.push({
        severity: 'warning',
        code: 'PTS_HALF_PAIR',
        line: lineNum,
        message: `PTS line has an incomplete (x,y) pair at index ${i + 1}`,
      });
      continue;
    }
    pairs.push({ x, y });
  }
  out.push({ id, count, pairs, line: lineNum });
}

function parseQLine(raw: string, lineNum: number, out: RawQ[], errors: ParseError[]): void {
  const q = sliceNum(raw, 11, 19);
  const factor = sliceNum(raw, 20, 24);
  if (q === null) {
    errors.push({
      severity: 'error',
      code: 'BAD_Q',
      line: lineNum,
      message: `Q line missing flow rate`,
    });
    return;
  }
  out.push({ q, factor: factor ?? 0, line: lineNum });
}

// ─────────────────────────────────────────────────────────────────────────────
// Assembly: raw records → Project
// ─────────────────────────────────────────────────────────────────────────────

function assemble(
  titles: [string, string, string],
  dialect: UnitDialect,
  rawElements: RawElement[],
  cds: RawCd[],
  ptsLines: RawPts[],
  qLines: RawQ[],
  annotations: Annotation[],
  errors: ParseError[],
): ParseResult {
  // Channel sections from CD + PTS.
  const sections: ChannelSection[] = buildSections(cds, ptsLines, errors);

  // Elements, resolving `.000` inheritance for zero-length codes.
  const elements: Element[] = [];
  let lastStation = 0;
  let lastInvert = 0;

  const ZERO_LENGTH_INHERITS: ReadonlySet<string> = new Set(['WE', 'WX', 'BE', 'BX', 'SH']);
  const LAST_INVERT_FROM_LENGTH_BEARING: ReadonlySet<string> = new Set(['R', 'TS', 'JX']);

  for (let idx = 0; idx < rawElements.length; idx++) {
    const el = rawElements[idx]!;
    let station = el.station;
    let invert = el.invert;

    // Zero-length inheritance: per canonical spec gotcha #1, BX/BE/WX/WE/SH
    // rows commonly write station/invert as the `.000` sentinel meaning
    // "inherit from the adjacent reach". EX8 takes this further and leaves
    // the columns BLANK (sliceNum returns null) — same intent. Either form
    // (0 OR null) on BOTH fields triggers inheritance.
    if (
      ZERO_LENGTH_INHERITS.has(el.code) &&
      (station === 0 || station === null) &&
      (invert === 0 || invert === null)
    ) {
      station = lastStation;
      invert = lastInvert;
    }
    if (station === null) station = 0;
    if (invert === null) invert = 0;

    if (LAST_INVERT_FROM_LENGTH_BEARING.has(el.code) || el.code === 'SO') {
      lastStation = station;
      lastInvert = invert;
    }

    const built = buildElement(el, idx + 1, station, invert);
    if (built) elements.push(built);
  }

  // SO/SH bookends.
  if (elements.length === 0) {
    errors.push({
      severity: 'error',
      code: 'EMPTY_NETWORK',
      message: 'No network elements found',
    });
  } else {
    if (elements[0]!.kind !== 'SO') {
      errors.push({
        severity: 'error',
        code: 'MISSING_SO',
        line: rawElements[0]?.line,
        message: `First element must be SO (got ${elements[0]!.kind})`,
      });
    }
    const last = elements[elements.length - 1]!;
    if (last.kind !== 'SH') {
      errors.push({
        severity: 'error',
        code: 'MISSING_SH',
        line: rawElements[rawElements.length - 1]?.line,
        message: `Last element must be SH (got ${last.kind})`,
      });
    }
  }

  // Retroactively resolve EQ annotation stations: EQ.station = station of the
  // previous element at that source line.
  resolveEqStations(annotations, rawElements);

  // Profiles + SH.Q.
  const profiles: ProfileSpec[] = [];
  for (const q of qLines) {
    profiles.push({ qFactor: q.factor, qAtSH: q.q });
  }
  if (profiles.length === 0) {
    profiles.push({ qFactor: 1.0 });
    errors.push({
      severity: 'warning',
      code: 'NO_Q_LINES',
      message: 'No Q lines found; profile defaulted to qFactor=1.0',
    });
  }
  // Set SH.Q from the first Q line (if SH is present).
  const shElement = elements.find((e) => e.kind === 'SH');
  if (shElement && qLines.length > 0) {
    (shElement as { Q: number }).Q = qLines[0]!.q;
  }

  // Verify all sectionId references resolve.
  const knownSectionIds = new Set(sections.map((s) => s.id));
  for (const el of elements) {
    if (!knownSectionIds.has(el.sectionId)) {
      errors.push({
        severity: 'error',
        code: 'BAD_SECTION_REF',
        message: `Element ${el.id} (${el.kind}) references unknown CD id ${el.sectionId}`,
      });
    }
    if (el.kind === 'JX') {
      for (const lat of el.laterals) {
        if (lat.sectionId !== undefined && !knownSectionIds.has(lat.sectionId)) {
          errors.push({
            severity: 'warning',
            code: 'BAD_LAT_SECTION_REF',
            message: `Lateral on ${el.id} references unknown CD id ${lat.sectionId}`,
          });
        }
      }
    }
  }

  return {
    project: {
      title: titles,
      units: dialect === 'CMS-m' || dialect === 'LPS-cm' ? 'SI' : 'English',
      dialect,
      sections,
      elements,
      annotations: annotations.length > 0 ? annotations : undefined,
      profiles,
    },
    errors,
  };
}

function resolveEqStations(annotations: Annotation[], rawElements: RawElement[]): void {
  for (const ann of annotations) {
    if (ann.kind !== 'EQ') continue;
    // Find the most-recent element with a source line strictly less than the EQ's.
    const eqLine = ann.sourceLine ?? -1;
    let prevSta: number | null = null;
    for (const el of rawElements) {
      if (el.line >= eqLine) break;
      if (el.station !== null) prevSta = el.station;
    }
    if (prevSta !== null) ann.station = prevSta;
  }
}

function buildElement(
  raw: RawElement,
  index: number,
  station: number,
  invert: number,
): Element | null {
  const id = `e${index}`;
  const sectionId = raw.sectionId ?? 0;
  switch (raw.code) {
    case 'SO': {
      const base = { id, kind: 'SO' as const, station, invert, sectionId };
      return raw.wsElev != null && raw.wsElev !== 0 ? { ...base, wsElev: raw.wsElev } : base;
    }
    case 'SH': {
      const base = { id, kind: 'SH' as const, station, invert, sectionId, Q: 0 };
      return raw.wsElev != null && raw.wsElev !== 0 ? { ...base, wsElev: raw.wsElev } : base;
    }
    case 'R': {
      const el = {
        id,
        kind: 'R' as const,
        station,
        invert,
        sectionId,
        manningN: raw.n ?? 0,
      } as Element;
      const r = el as { curveAngleDeg?: number; anglePointDeg?: number; manholes?: number };
      if (raw.curveAngle != null && raw.curveAngle !== 0) r.curveAngleDeg = raw.curveAngle;
      if (raw.anglePoint != null && raw.anglePoint !== 0) r.anglePointDeg = raw.anglePoint;
      if (raw.manholes != null && raw.manholes !== 0) r.manholes = raw.manholes;
      return el;
    }
    case 'TS': {
      const el = {
        id,
        kind: 'TS' as const,
        station,
        invert,
        sectionId,
        manningN: raw.n ?? 0,
      } as Element;
      const t = el as { curveAngleDeg?: number; anglePointDeg?: number };
      if (raw.curveAngle != null && raw.curveAngle !== 0) t.curveAngleDeg = raw.curveAngle;
      if (raw.anglePoint != null && raw.anglePoint !== 0) t.anglePointDeg = raw.anglePoint;
      return el;
    }
    case 'JX': {
      const laterals: Lateral[] = [];
      if (raw.lat1Q != null && raw.lat1Q !== 0) {
        const lat: Lateral = {
          Q: raw.lat1Q,
          invert: raw.lat1Inv ?? 0,
          angleDeg: raw.lat1Angle ?? 0,
        };
        if (raw.lat1SecId != null) lat.sectionId = raw.lat1SecId;
        laterals.push(lat);
      }
      if (raw.lat2Q != null && raw.lat2Q !== 0) {
        const lat: Lateral = {
          Q: raw.lat2Q,
          invert: raw.lat2Inv ?? 0,
          angleDeg: raw.lat2Angle ?? 0,
        };
        if (raw.lat2SecId != null) lat.sectionId = raw.lat2SecId;
        laterals.push(lat);
      }
      const el = {
        id,
        kind: 'JX' as const,
        station,
        invert,
        sectionId,
        manningN: raw.n ?? 0,
        laterals,
      } as Element;
      if (raw.curveAngle != null && raw.curveAngle !== 0) {
        (el as { curveAngleDeg?: number }).curveAngleDeg = raw.curveAngle;
      }
      return el;
    }
    case 'WE':
      return raw.kC != null
        ? { id, kind: 'WE' as const, station, invert, sectionId, kC: raw.kC }
        : { id, kind: 'WE' as const, station, invert, sectionId };
    case 'WX':
      return { id, kind: 'WX' as const, station, invert, sectionId };
    case 'BE':
      return raw.kC != null
        ? { id, kind: 'BE' as const, station, invert, sectionId, kC: raw.kC }
        : { id, kind: 'BE' as const, station, invert, sectionId };
    case 'BX':
      return { id, kind: 'BX' as const, station, invert, sectionId };
    default:
      return null;
  }
}

function buildSections(
  cds: RawCd[],
  ptsLines: RawPts[],
  errors: ParseError[],
): ChannelSection[] {
  // Group PTS lines by IDNO and stitch (count from the first line; continuations append).
  const ptsById = new Map<number, Pt[]>();
  const ptsCountById = new Map<number, number>();
  // Preserve source order so continuations follow their header.
  const sortedPts = [...ptsLines].sort((a, b) => a.line - b.line);
  for (const p of sortedPts) {
    if (!ptsById.has(p.id)) ptsById.set(p.id, []);
    ptsById.get(p.id)!.push(...p.pairs);
    if (p.count !== null && !ptsCountById.has(p.id)) ptsCountById.set(p.id, p.count);
  }

  const out: ChannelSection[] = [];
  for (const cd of cds) {
    switch (cd.type) {
      case 1:
        out.push({
          kind: 'trapezoidal-open',
          id: cd.id,
          baseWidth: cd.width,
          zL: cd.zL,
          zR: cd.zR,
          ...(cd.icf !== 0 ? { icf: cd.icf } : {}),
          ...(cd.piers > 0 ? { piers: { count: cd.piers, avgWidth: cd.pierWidth } } : {}),
        });
        break;
      case 2:
        out.push({
          kind: 'rectangular-open',
          id: cd.id,
          baseWidth: cd.width,
          ...(cd.icf !== 0 ? { icf: cd.icf } : {}),
          ...(cd.piers > 0 ? { piers: { count: cd.piers, avgWidth: cd.pierWidth } } : {}),
        });
        break;
      case 3:
        out.push({
          kind: 'trapezoidal-covered',
          id: cd.id,
          baseWidth: cd.width,
          height: cd.height,
          zL: cd.zL,
          zR: cd.zR,
          ...(cd.icf !== 0 ? { icf: cd.icf } : {}),
          ...(cd.piers > 0 ? { piers: { count: cd.piers, avgWidth: cd.pierWidth } } : {}),
        });
        break;
      case 4:
        out.push({
          kind: 'pipe',
          id: cd.id,
          diameter: cd.height,
          count: cd.piers > 0 ? cd.piers : 1,
        });
        break;
      case 5:
      case 6: {
        const pts = ptsById.get(cd.id);
        if (!pts || pts.length < 3) {
          errors.push({
            severity: 'error',
            code: 'MISSING_PTS',
            line: cd.line,
            message: `Irregular CD ${cd.id} has fewer than 3 PTS points`,
          });
          break;
        }
        const expected = ptsCountById.get(cd.id);
        if (expected !== undefined && expected !== pts.length) {
          errors.push({
            severity: 'warning',
            code: 'PTS_COUNT_MISMATCH',
            line: cd.line,
            message: `CD ${cd.id}: declared ${expected} points but found ${pts.length}`,
          });
        }
        const sec: IrregularOpen | IrregularCovered = {
          kind: cd.type === 5 ? 'irregular-open' : 'irregular-covered',
          id: cd.id,
          points: pts,
          ...(cd.piers > 0
            ? {
                piers: {
                  count: cd.piers,
                  avgWidth: cd.pierWidth,
                  baseHeights: cd.pierHeights,
                },
              }
            : {}),
        };
        out.push(sec);
        break;
      }
    }
  }
  return out;
}
