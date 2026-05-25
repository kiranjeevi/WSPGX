/**
 * `.wsw` file parser — top-level dispatcher.
 *
 * The public entry point `parseWsw` sniffs the dialect and forwards to either
 * the node/link parser (this file — matches `Full_Properties_Test.wsw`, the
 * format emitted by newer WSPG UIs) or the canonical column-fixed parser
 * (`wsw-parser-canonical.ts` — EX1..EX8 from the 1986 WSPG distribution).
 *
 * Design contract (both dialects):
 *   - Never throws on data errors. Accumulates `ParseError`s.
 *   - Preserves line numbers so the UI can point the user at problems.
 *   - Returns a best-effort `Project` even when errors were seen, so the
 *     editor can still render something.
 *
 * See `docs/wsw-format.md` for the grammar and worked examples.
 */
import type { ChannelSection } from '../domain/channels';
import type { Element, ElementKind, Reach } from '../domain/elements';
import { parseCanonical } from './wsw-parser-canonical';
import type { ParseError, ParseResult, Severity } from './wsw-parser-types';

export type { ParseError, ParseResult, Severity };

// ─────────────────────────────────────────────────────────────────────────────
// Dialect detection and public entry point
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Sniff the dialect by inspecting the first few non-blank lines.
 *
 * Canonical fingerprint: a line starting with "T1 " (T1 followed by a space,
 * not a character) OR any element line where cols 1–2 are a code (SO/R /TS/
 * JX/WE/WX/BE/BX/SH) and col 3 is a space (i.e. fixed layout with fields
 * starting at col 5). The node/link dialect uses "T1Title" with no space and
 * uses indented whitespace-separated rows that begin with whitespace.
 */
export function detectDialect(text: string): 'canonical' | 'node-link' {
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    if (raw.length === 0) continue;
    // Canonical T1: "T1 " or "T1<tab>"; node/link T1: "T1Title..." (no space).
    if (raw.startsWith('T1')) {
      const c2 = raw.charAt(2);
      if (c2 === ' ' || c2 === '\t') return 'canonical';
      if (c2 === '') return 'canonical'; // bare "T1" line
      // Any other character = title text touching the T1 code = node/link.
      return 'node-link';
    }
  }
  // No T1 line at all — fall back to the node/link parser which tolerates it
  // and will emit an appropriate diagnostic.
  return 'node-link';
}

export function parseWsw(text: string): ParseResult {
  if (detectDialect(text) === 'canonical') {
    return parseCanonical(text);
  }
  return parseNodeLink(text);
}

// ─────────────────────────────────────────────────────────────────────────────
// Lexer regexes & helpers
// ─────────────────────────────────────────────────────────────────────────────

const ELEMENT_CODES: ReadonlySet<string> = new Set([
  'SO',
  'JX',
  'SH',
  'TS',
  'WE',
  'WX',
  'BE',
  'BX',
]);

const STATION_RE = /^-?\d+\+\d+(?:\.\d+)?$/;
const NUM_RE = /^-?\d+(?:\.\d+)?$/;

/** `1+00.00` → 100.00, `2+50.5` → 250.5. Returns `null` on malformed input. */
export function parseStation(s: string): number | null {
  if (!STATION_RE.test(s)) return null;
  const neg = s.startsWith('-');
  const body = neg ? s.slice(1) : s;
  const [whole, frac] = body.split('+');
  const v = Number(whole) * 100 + Number(frac);
  return neg ? -v : v;
}

/** `-` → `undefined` (absent). Numeric string → number. Malformed → `null`. */
function parseDashable(s: string): number | undefined | null {
  if (s === '-') return undefined;
  if (!NUM_RE.test(s)) return null;
  return Number(s);
}

function formatStation(station: number): string {
  const neg = station < 0 ? '-' : '';
  const abs = Math.abs(station);
  const whole = Math.floor(abs / 100);
  const frac = abs - whole * 100;
  return `${neg}${whole}+${frac.toFixed(2).padStart(5, '0')}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Intermediate representation (before assembly)
// ─────────────────────────────────────────────────────────────────────────────

type NodeKind = Exclude<ElementKind, 'R'>;

interface RawNode {
  kind: NodeKind;
  num: number;
  station: number;
  invert: number;
  Q: number | undefined;
  wsElev: number | undefined;
  line: number;
}

interface RawLink {
  upStation: number;
  dnStation: number;
  geometry: string;
  length: number;
  manningN: number;
  sizeSpec: string; // free-form suffix, e.g. "3.0000 ft dia"
  line: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Node/link dialect parser (exported for tests; `parseWsw` dispatches here)
// ─────────────────────────────────────────────────────────────────────────────

export function parseNodeLink(text: string): ParseResult {
  const errors: ParseError[] = [];
  const rawNodes: RawNode[] = [];
  const rawLinks: RawLink[] = [];
  const titles: [string, string, string] = ['', '', ''];

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const lineNum = i + 1;

    // Title lines: columns 1-2 are the code, rest is free text. Leading
    // whitespace is NOT allowed on title lines (matches canonical layout).
    if (raw.length >= 2 && (raw[0] === 'T' && (raw[1] === '1' || raw[1] === '2' || raw[1] === '3'))) {
      const idx = Number(raw[1]) - 1;
      titles[idx] = raw.substring(2);
      continue;
    }

    const trimmed = raw.trim();
    if (trimmed === '') continue;
    if (trimmed.startsWith('#')) continue;

    const tokens = trimmed.split(/\s+/);
    const first = tokens[0] ?? '';

    if (ELEMENT_CODES.has(first)) {
      parseNodeLine(tokens, lineNum, rawNodes, errors);
      continue;
    }
    if (STATION_RE.test(first)) {
      parseLinkLine(tokens, lineNum, rawLinks, errors);
      continue;
    }
    errors.push({
      severity: 'error',
      code: 'UNKNOWN_RECORD',
      line: lineNum,
      message: `Unrecognized record starting with "${first}"`,
    });
  }

  return assembleProject(titles, rawNodes, rawLinks, errors);
}

// ─────────────────────────────────────────────────────────────────────────────
// Line-level parsers
// ─────────────────────────────────────────────────────────────────────────────

function parseNodeLine(
  tokens: string[],
  lineNum: number,
  rawNodes: RawNode[],
  errors: ParseError[],
): void {
  // Expected: CODE NUM STATION INVERT DISCHARGE WS_ELEV
  if (tokens.length < 6) {
    errors.push({
      severity: 'error',
      code: 'NODE_SHORT',
      line: lineNum,
      message: `Node line has ${tokens.length} field(s); expected 6 (code, num, station, invert, Q, ws)`,
    });
    return;
  }
  const [code, numStr, staStr, invStr, qStr, wsStr] = tokens as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];

  const num = Number(numStr);
  if (!Number.isFinite(num)) {
    errors.push({
      severity: 'error',
      code: 'BAD_NODE_NUM',
      line: lineNum,
      message: `Invalid node number "${numStr}"`,
    });
    return;
  }
  const station = parseStation(staStr);
  if (station === null) {
    errors.push({
      severity: 'error',
      code: 'BAD_STATION',
      line: lineNum,
      message: `Malformed station "${staStr}" (expected form "1+23.45")`,
    });
    return;
  }
  const invert = Number(invStr);
  if (!Number.isFinite(invert)) {
    errors.push({
      severity: 'error',
      code: 'BAD_INVERT',
      line: lineNum,
      message: `Invalid invert "${invStr}"`,
    });
    return;
  }
  const Q = parseDashable(qStr);
  if (Q === null) {
    errors.push({
      severity: 'error',
      code: 'BAD_Q',
      line: lineNum,
      message: `Invalid discharge "${qStr}"`,
    });
    return;
  }
  const wsElev = parseDashable(wsStr);
  if (wsElev === null) {
    errors.push({
      severity: 'error',
      code: 'BAD_WS_ELEV',
      line: lineNum,
      message: `Invalid water surface elevation "${wsStr}"`,
    });
    return;
  }

  rawNodes.push({
    kind: code as NodeKind,
    num,
    station,
    invert,
    Q,
    wsElev,
    line: lineNum,
  });
}

function parseLinkLine(
  tokens: string[],
  lineNum: number,
  rawLinks: RawLink[],
  errors: ParseError[],
): void {
  // Expected: UP_STA DN_STA GEOM LENGTH N  [size-spec …]
  if (tokens.length < 5) {
    errors.push({
      severity: 'error',
      code: 'LINK_SHORT',
      line: lineNum,
      message: `Link line has ${tokens.length} field(s); expected ≥5`,
    });
    return;
  }
  const [upStr, dnStr, geometry, lenStr, nStr, ...rest] = tokens as [
    string,
    string,
    string,
    string,
    string,
    ...string[],
  ];

  const upStation = parseStation(upStr);
  const dnStation = parseStation(dnStr);
  if (upStation === null) {
    errors.push({
      severity: 'error',
      code: 'BAD_STATION',
      line: lineNum,
      message: `Malformed upstream station "${upStr}"`,
    });
    return;
  }
  if (dnStation === null) {
    errors.push({
      severity: 'error',
      code: 'BAD_STATION',
      line: lineNum,
      message: `Malformed downstream station "${dnStr}"`,
    });
    return;
  }
  const length = Number(lenStr);
  if (!Number.isFinite(length)) {
    errors.push({
      severity: 'error',
      code: 'BAD_LENGTH',
      line: lineNum,
      message: `Invalid link length "${lenStr}"`,
    });
    return;
  }
  const manningN = Number(nStr);
  if (!Number.isFinite(manningN)) {
    errors.push({
      severity: 'error',
      code: 'BAD_MANNING',
      line: lineNum,
      message: `Invalid Manning's n "${nStr}"`,
    });
    return;
  }

  rawLinks.push({
    upStation,
    dnStation,
    geometry,
    length,
    manningN,
    sizeSpec: rest.join(' '),
    line: lineNum,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Assembly: nodes + links → Project
// ─────────────────────────────────────────────────────────────────────────────

function assembleProject(
  titles: [string, string, string],
  rawNodes: RawNode[],
  rawLinks: RawLink[],
  errors: ParseError[],
): ParseResult {
  // SO/SH bookends
  if (rawNodes.length === 0) {
    errors.push({
      severity: 'error',
      code: 'EMPTY_NETWORK',
      message: 'No network nodes found',
    });
  } else {
    const first = rawNodes[0]!;
    const last = rawNodes[rawNodes.length - 1]!;
    if (first.kind !== 'SO') {
      errors.push({
        severity: 'error',
        code: 'MISSING_SO',
        line: first.line,
        message: `First element must be SO (got ${first.kind})`,
      });
    }
    if (last.kind !== 'SH') {
      errors.push({
        severity: 'error',
        code: 'MISSING_SH',
        line: last.line,
        message: `Last element must be SH (got ${last.kind})`,
      });
    }
  }

  // Monotonic stations (d/s → u/s). Emit errors but proceed in given order.
  for (let i = 1; i < rawNodes.length; i++) {
    const prev = rawNodes[i - 1]!;
    const cur = rawNodes[i]!;
    if (cur.station < prev.station) {
      errors.push({
        severity: 'error',
        code: 'NON_MONOTONIC',
        line: cur.line,
        message: `Station ${formatStation(cur.station)} is upstream of ${formatStation(prev.station)} (stations must increase d/s→u/s)`,
      });
    }
  }

  // Infer channel sections from unique (geometry, sizeSpec) pairs.
  const sectionKey = (l: RawLink): string => `${l.geometry.toLowerCase()}|${l.sizeSpec}`;
  const sectionIdByKey = new Map<string, number>();
  const sections: ChannelSection[] = [];
  for (const link of rawLinks) {
    const key = sectionKey(link);
    if (sectionIdByKey.has(key)) continue;
    const sec = inferSection(link, sections.length + 1, errors);
    if (sec) {
      sectionIdByKey.set(key, sec.id);
      sections.push(sec);
    }
  }

  // Index links by upstream station; flag duplicates.
  const linkByUp = new Map<number, RawLink>();
  for (const l of rawLinks) {
    if (linkByUp.has(l.upStation)) {
      errors.push({
        severity: 'warning',
        code: 'DUPLICATE_LINK',
        line: l.line,
        message: `Multiple links share upstream station ${formatStation(l.upStation)}`,
      });
    } else {
      linkByUp.set(l.upStation, l);
    }
  }

  // Orphan links (referencing unknown stations).
  const nodeStations = new Set(rawNodes.map((n) => n.station));
  for (const l of rawLinks) {
    if (!nodeStations.has(l.upStation) || !nodeStations.has(l.dnStation)) {
      errors.push({
        severity: 'error',
        code: 'ORPHAN_LINK',
        line: l.line,
        message: `Link ${formatStation(l.upStation)} → ${formatStation(l.dnStation)} references a station with no node`,
      });
    }
  }

  // Fallback section for nodes that have no link (first node = SO).
  const fallbackSectionId = sections[0]?.id ?? 1;

  // Build elements. Synthetic Reach is inserted before zero-length non-SO nodes
  // that have an incoming link, so the link's Manning's n is carried by some
  // length-bearing element.
  const LENGTH_BEARING = new Set<ElementKind>(['R', 'JX', 'TS']);
  const elements: Element[] = [];
  let synCounter = 0;

  for (const node of rawNodes) {
    const link = linkByUp.get(node.station);
    const sectionId = link
      ? sectionIdByKey.get(sectionKey(link)) ?? fallbackSectionId
      : fallbackSectionId;

    if (link && node.kind !== 'SO' && !LENGTH_BEARING.has(node.kind)) {
      synCounter++;
      const synR: Reach = {
        kind: 'R',
        id: `rs${synCounter}`,
        station: node.station,
        invert: node.invert,
        sectionId,
        manningN: link.manningN,
      };
      elements.push(synR);
    }

    elements.push(buildElement(node, sectionId, link));
  }

  // If we ended up with no sections at all (parser failure on geometries),
  // synthesize a placeholder so Project.sections is non-empty.
  if (sections.length === 0 && elements.length > 0) {
    sections.push({
      kind: 'pipe',
      id: 1,
      diameter: 0,
      count: 1,
      name: 'unresolved',
    });
  }

  return {
    project: {
      title: titles,
      units: 'English',
      sections,
      elements,
      profiles: [{ qFactor: 1.0 }],
    },
    errors,
  };
}

function buildElement(node: RawNode, sectionId: number, link: RawLink | undefined): Element {
  const { kind, station, invert, num, wsElev, Q } = node;
  const id = `n${num}`;
  const n = link?.manningN ?? 0;

  switch (kind) {
    case 'SO':
      return wsElev !== undefined
        ? { id, kind: 'SO', station, invert, sectionId, wsElev }
        : { id, kind: 'SO', station, invert, sectionId };
    case 'SH':
      return wsElev !== undefined
        ? { id, kind: 'SH', station, invert, sectionId, Q: Q ?? 0, wsElev }
        : { id, kind: 'SH', station, invert, sectionId, Q: Q ?? 0 };
    case 'JX':
      return { id, kind: 'JX', station, invert, sectionId, manningN: n, laterals: [] };
    case 'TS':
      return { id, kind: 'TS', station, invert, sectionId, manningN: n };
    case 'WE':
      return { id, kind: 'WE', station, invert, sectionId };
    case 'WX':
      return { id, kind: 'WX', station, invert, sectionId };
    case 'BE':
      return { id, kind: 'BE', station, invert, sectionId };
    case 'BX':
      return { id, kind: 'BX', station, invert, sectionId };
    default: {
      // Exhaustiveness guard — NodeKind excludes 'R' so this is unreachable.
      const _exhaust: never = kind;
      void _exhaust;
      throw new Error(`Unreachable: unknown node kind`);
    }
  }
}

function inferSection(
  link: RawLink,
  nextId: number,
  errors: ParseError[],
): ChannelSection | null {
  const geom = link.geometry.toLowerCase();
  if (geom === 'pipe') {
    // e.g. "3.0000 ft dia", "3 ft dia", "3.0 dia"
    const m = /^(\d+(?:\.\d+)?)\s*(?:ft|m)?\s*dia(?:meter)?/i.exec(link.sizeSpec);
    if (!m) {
      errors.push({
        severity: 'error',
        code: 'BAD_PIPE_SIZE',
        line: link.line,
        message: `Cannot parse pipe size from "${link.sizeSpec}"`,
      });
      return null;
    }
    const diameter = Number(m[1]);
    return {
      kind: 'pipe',
      id: nextId,
      diameter,
      count: 1,
      name: `${diameter} ft pipe`,
    };
  }

  errors.push({
    severity: 'warning',
    code: 'UNSUPPORTED_GEOMETRY',
    line: link.line,
    message: `Geometry "${link.geometry}" is not yet supported by the parser`,
  });
  return null;
}
