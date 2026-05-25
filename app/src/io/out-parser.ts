/**
 * Minimal `.OUT` parser — pulls profile points (station, depth, WS, V, HV) out
 * of a WSPG-produced output file. The .OUT format is a fixed-width tabular
 * report with two text rows per profile entry; layout per the LA County WSPG manual
 * sample outputs.
 *
 * Approximate column layout we look for (canonical English-units output):
 *
 *      |  STATION  | INVERT | DEPTH  | WS_ELEV |   Q    |   V    |  HV    | EGL_ELEV | Dc | Dn | ...
 *      |--row 1: hydraulic state at the point, one per element / sub-station
 *      |  L_to_next  Sf_avg  hLoss  ...
 *      |--row 2: reach-loss row, applies between this and next station
 *
 * We don't have a sample .OUT in-tree (those come from running a reference WSPG implementation on a
 * Windows machine). The parser below is calibrated against the manual's
 * sample on the LA County WSPG manual and is intentionally LENIENT: it walks line-by-line, skips
 * banner / heading rows, and tries to extract numeric fields from anything
 * that looks like a data row.
 *
 * Calibration may need adjustment once real .OUT files land in goldens/
 * (Task #12). When that happens, write a focused regression test against a
 * known-good sample and tighten the column slicing.
 */

export interface OutProfilePoint {
  station: number;
  invert: number;
  D: number;
  WS: number;
  Q: number;
  V: number;
  HV: number;
  EGL: number;
  Dc?: number;
  /** Pressure-flow flag inferred from the row when WSPG marks it. */
  pressure?: boolean;
  /** Original line number (1-based) for diagnostics. */
  sourceLine: number;
}

export interface OutParseResult {
  /** Title block from the report header. */
  title: string[];
  /** One entry per profile (multiple Q profiles produce multiple sections). */
  profiles: OutProfile[];
}

export interface OutProfile {
  qFactor?: number;
  qAtSH?: number;
  points: OutProfilePoint[];
}

/**
 * Parse a WSPG .OUT report. Returns one or more profiles in the order they
 * appear in the file. Heuristic-driven, so unrecognised content is skipped
 * silently rather than treated as an error.
 */
export function parseOut(text: string): OutParseResult {
  const lines = text.split(/\r?\n/);
  const title: string[] = [];
  const profiles: OutProfile[] = [];
  let currentProfile: OutProfile | null = null;

  // The .OUT typically starts with a banner and three title lines. We capture
  // the first 3 non-banner non-empty lines as titles and don't try too hard.
  let titleCount = 0;
  let inProfileTable = false;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i] ?? '';

    if (raw.trim() === '') continue;

    // Banner lines: rows of dashes, asterisks, or all-uppercase headers.
    if (/^[\s\-=*]+$/.test(raw)) continue;

    // Capture early title-ish lines until we hit the table header.
    if (titleCount < 3 && !looksLikeTableHeader(raw) && !looksLikeNumericRow(raw)) {
      const stripped = raw.trim();
      if (stripped.length > 0 && !stripped.startsWith('PROFILE')) {
        title.push(stripped);
        titleCount++;
        continue;
      }
    }

    // Detect a "PROFILE n" header — starts a new profile section.
    const profMatch = /^PROFILE\s+(\d+)/i.exec(raw);
    if (profMatch) {
      currentProfile = { points: [] };
      profiles.push(currentProfile);
      const factor = /Q[_\s]*FACTOR\s*[=:]\s*([\d.]+)/i.exec(raw);
      const qsh = /Q[_\s]*AT[_\s]*HEADWORKS\s*[=:]\s*([\d.]+)/i.exec(raw);
      if (factor) currentProfile.qFactor = parseFloat(factor[1]!);
      if (qsh) currentProfile.qAtSH = parseFloat(qsh[1]!);
      inProfileTable = false;
      continue;
    }

    // Hydraulic data rows look like "  1234.56  100.00 0.66  100.66 1.0 0.65 ..."
    // — many numeric columns, no leading capital code.
    if (looksLikeNumericRow(raw)) {
      const parsed = parseDataRow(raw, lineNum);
      if (parsed) {
        if (!currentProfile) {
          currentProfile = { points: [] };
          profiles.push(currentProfile);
        }
        currentProfile.points.push(parsed);
        inProfileTable = true;
      }
      continue;
    }

    // Skip everything else (table-header text, repeated banner, footer notes).
    void inProfileTable;
  }

  return { title, profiles };
}

function looksLikeTableHeader(raw: string): boolean {
  // A header row tends to contain a cluster of upper-case keywords.
  const keywords = ['STATION', 'INVERT', 'DEPTH', 'WS', 'EGL', 'HV'];
  let hits = 0;
  for (const k of keywords) if (raw.includes(k)) hits++;
  return hits >= 3;
}

function looksLikeNumericRow(raw: string): boolean {
  // Strip leading whitespace; the row should start with a digit, sign, or
  // decimal point and contain ≥4 numeric tokens.
  const trimmed = raw.trimStart();
  if (trimmed.length === 0) return false;
  if (!/^[\d.+-]/.test(trimmed)) return false;
  const tokens = trimmed.split(/\s+/);
  let nums = 0;
  for (const t of tokens) {
    if (/^[+-]?\d+(\.\d*)?(e[+-]?\d+)?$/i.test(t)) {
      nums++;
    } else if (/^-?\d+\+\d+(\.\d+)?$/.test(t)) {
      // WSPG station notation "X+YY.ZZ" — count as numeric.
      nums++;
    }
  }
  return nums >= 4;
}

function parseDataRow(raw: string, lineNum: number): OutProfilePoint | null {
  // Whitespace-tokenise rather than column-slice — different WSPG versions
  // pad differently. The first 8 numeric tokens are taken to be:
  //   STATION INVERT DEPTH WS_ELEV Q V HV EGL_ELEV
  // Trailing tokens (Dc, Dn, …) are ignored for now.
  const tokens = raw.trim().split(/\s+/);
  const nums: number[] = [];
  for (const t of tokens) {
    // WSPG renders stations in "X+YY.ZZ" form (e.g. "1+00.00" = 100 ft).
    // Recognise that pattern up front so the leading digit doesn't get
    // truncated by parseFloat at the "+" character.
    const stationMatch = /^(-?)(\d+)\+(\d+(?:\.\d+)?)$/.exec(t);
    if (stationMatch) {
      const sign = stationMatch[1] === '-' ? -1 : 1;
      const whole = parseInt(stationMatch[2]!, 10);
      const frac = parseFloat(stationMatch[3]!);
      nums.push(sign * (whole * 100 + frac));
      continue;
    }
    const n = parseFloat(t);
    if (!Number.isNaN(n)) nums.push(n);
  }
  if (nums.length < 8) return null;
  const [station, invert, D, WS, Q, V, HV, EGL] = nums;
  // Sanity: depth should equal WS - invert (within tolerance). If wildly off
  // we're probably looking at a "loss row" rather than a "state row".
  if (Math.abs(WS! - invert! - D!) > 0.05) return null;
  return {
    station: station!,
    invert: invert!,
    D: D!,
    WS: WS!,
    Q: Q!,
    V: V!,
    HV: HV!,
    EGL: EGL!,
    sourceLine: lineNum,
  };
}
