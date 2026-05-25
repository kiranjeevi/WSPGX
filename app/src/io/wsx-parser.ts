/**
 * Innovyze / XP WSPG `.wsx` importer.
 *
 * The `.wsx` format is an INI-style file with named sections (`[NETWORK]`,
 * `[REACH]`, `[JUNCTION]`, `[CHANNEL]`, …). It is the clean interchange
 * file produced by XP WSPG (Innovyze, "Engine Version 3.1") — a modern
 * reimplementation of the same LA County WSPG method this project rebuilds,
 * so the hydraulic model maps almost one-to-one onto our domain.
 *
 * Mapping summary
 * ───────────────
 *   Element types : Outlet→SO  Headwork→SH  Reach→R  Junction→JX
 *                   Transition→TS  WallEntrance→WE  WallExit→WX
 *                   BridgeEntrance→BE  BridgeExit→BX
 *                   (Join→JX best-effort, Drop→skipped, both with a warning)
 *   Channels      : named strings → numeric section ids (assigned in order
 *                   of first appearance). Type codes match WSPG (4 = pipe,
 *                   HEIGHT = diameter; 1-3 regular; 5-6 irregular).
 *   Stationing    : `.wsx` carries per-reach LENGTH + an explicit network
 *                   order (Outlet d/s → Headwork u/s). We accumulate lengths
 *                   along that walk to synthesise our cumulative `station`
 *                   field (Outlet keeps its given STATION; each subsequent
 *                   element's station = running total + its own length).
 *   Laterals      : junction sub-rows ("NodeX_LateralN") attach to the JX.
 *
 * Column handling: rows are tokenised with quotes preserved (so names like
 * "72in RCP" stay intact). Pipe channels leave middle columns blank, which
 * collapses under whitespace tokenising — so the pipe path reads the
 * diameter as the first numeric after TYPE and barrels as the last numeric.
 */

import type { Project, ProfileSpec } from '@/domain/project';
import type { Element, Lateral } from '@/domain/elements';
import type { ChannelSection } from '@/domain/channels';

export interface WsxParseError {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface WsxParseResult {
  project: Project;
  errors: WsxParseError[];
}

/** A raw INI section: header name (upper-case) → its non-comment data lines. */
type Sections = Map<string, string[]>;

/** Split the file into `[SECTION]` → lines, dropping `**` comment lines. */
function splitSections(text: string): { sections: Sections; titleLines: string[] } {
  const sections: Sections = new Map();
  const titleLines: string[] = [];
  let current: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    const header = line.match(/^\s*\[([A-Za-z0-9_]+)\]\s*$/);
    if (header) {
      current = header[1]!.toUpperCase();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (current === null) continue;
    // Comment lines start with ** — skip everywhere except we still want
    // them gone from data sections.
    if (/^\s*\*\*/.test(line)) continue;
    if (current === 'TITLE') {
      if (line.trim() !== '') titleLines.push(line.trim());
      continue;
    }
    if (line.trim() === '') continue;
    sections.get(current)!.push(line);
  }
  return { sections, titleLines };
}

/** Tokenise a row, keeping "quoted strings" (with spaces) as one token. */
function tokenize(line: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    tokens.push(m[1] !== undefined ? m[1] : m[2]!);
  }
  return tokens;
}

function num(tok: string | undefined): number | undefined {
  if (tok === undefined || tok === '') return undefined;
  const v = parseFloat(tok);
  return Number.isFinite(v) ? v : undefined;
}

/** XP channel TYPE code → our ChannelKind. */
const TYPE_TO_KIND: Record<number, ChannelSection['kind']> = {
  1: 'trapezoidal-open',
  2: 'rectangular-open',
  3: 'trapezoidal-covered',
  4: 'pipe',
  5: 'irregular-open',
  6: 'irregular-covered',
  7: 'rectangular-open', // 7-8 are pier/bridge regular variants → closest map
  8: 'rectangular-open',
};

interface ChannelInfo {
  id: number;
  section: ChannelSection;
}

/**
 * Parse the [CHANNEL] section into a name→{id, section} map. Ids are
 * assigned 1..N in order of first appearance. Only the "regular" rows
 * (types 1-4, 7-8) are parsed in full; irregular (5-6) get a placeholder
 * + warning since their geometry lives in the irregular sub-block which
 * the sample data doesn't populate.
 */
/**
 * Parse the WSPGX `[CHANNELPOINTS]` extension section into a
 * channel-name → cross-section points map. Each row is `"name" X Y`.
 * This section is a WSPGX addition (Innovyze ignores unknown sections)
 * used to carry irregular channel geometry through `.wsx` round-trips.
 */
function parseChannelPoints(lines: string[]): Map<string, { x: number; y: number }[]> {
  const map = new Map<string, { x: number; y: number }[]>();
  for (const line of lines) {
    const t = tokenize(line);
    if (t.length < 3) continue;
    const name = t[0]!;
    const x = num(t[1]);
    const y = num(t[2]);
    if (x === undefined || y === undefined) continue;
    if (!map.has(name)) map.set(name, []);
    map.get(name)!.push({ x, y });
  }
  return map;
}

function parseChannels(
  lines: string[],
  errors: WsxParseError[],
  pointsByChannel: Map<string, { x: number; y: number }[]>,
): Map<string, ChannelInfo> {
  const map = new Map<string, ChannelInfo>();
  let nextId = 1;
  for (const line of lines) {
    const t = tokenize(line);
    if (t.length < 2) continue;
    const name = t[0]!;
    const type = num(t[1]);
    if (type === undefined) continue;
    if (map.has(name)) continue;
    const id = nextId++;
    const kind = TYPE_TO_KIND[type] ?? 'pipe';
    let section: ChannelSection;
    if (kind === 'pipe') {
      // Pipe: HEIGHT (diameter) is the first numeric after TYPE; barrels is
      // the LAST numeric on the row (defaults to 1).
      const diameter = num(t[2]) ?? 0;
      const lastNum = num(t[t.length - 1]);
      const count = lastNum && lastNum >= 1 ? Math.round(lastNum) : 1;
      section = { id, name, kind: 'pipe', diameter, count };
    } else if (kind === 'rectangular-open') {
      section = { id, name, kind: 'rectangular-open', baseWidth: num(t[3]) ?? num(t[2]) ?? 0 };
    } else if (kind === 'trapezoidal-open') {
      section = {
        id,
        name,
        kind: 'trapezoidal-open',
        baseWidth: num(t[3]) ?? 0,
        zL: num(t[4]) ?? 0,
        zR: num(t[5]) ?? 0,
      };
    } else if (kind === 'trapezoidal-covered') {
      section = {
        id,
        name,
        kind: 'trapezoidal-covered',
        baseWidth: num(t[3]) ?? 0,
        height: num(t[2]) ?? 0,
        zL: num(t[4]) ?? 0,
        zR: num(t[5]) ?? 0,
      };
    } else {
      // Irregular (type 5 open / 6 covered). Cross-section points are stored
      // in the WSPGX [CHANNELPOINTS] extension section (Innovyze ignores
      // unknown sections); attach them when present.
      const pts = pointsByChannel.get(name) ?? [];
      const irKind = type === 6 ? 'irregular-covered' : 'irregular-open';
      if (pts.length === 0) {
        errors.push({
          severity: 'warning',
          code: 'WSX_IRREGULAR_NO_POINTS',
          message: `Channel "${name}" is irregular (type ${type}) but carries no cross-section points — verify geometry.`,
        });
      }
      section =
        irKind === 'irregular-covered'
          ? { id, name, kind: 'irregular-covered', points: pts }
          : { id, name, kind: 'irregular-open', points: pts };
    }
    map.set(name, { id, section });
  }
  return map;
}

/** One parsed network-walk entry. */
interface NetEntry {
  type: string; // upper-cased XP element type
  name: string;
}

function parseNetwork(lines: string[]): NetEntry[] {
  const out: NetEntry[] = [];
  for (const line of lines) {
    const t = tokenize(line);
    if (t.length < 2) continue;
    out.push({ type: t[0]!.toUpperCase(), name: t[1]! });
  }
  return out;
}

/** Build name→row-token map for an element section keyed by element name. */
function indexByName(lines: string[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const line of lines) {
    const t = tokenize(line);
    if (t.length === 0) continue;
    m.set(t[0]!, t);
  }
  return m;
}

const XP_TYPE_TO_KIND: Record<string, Element['kind']> = {
  OUTLET: 'SO',
  HEADWORK: 'SH',
  REACH: 'R',
  JUNCTION: 'JX',
  JOIN: 'JX',
  TRANSITION: 'TS',
  WALLENTRANCE: 'WE',
  WALLEXIT: 'WX',
  BRIDGEENTRANCE: 'BE',
  BRIDGEEXIT: 'BX',
};

export function parseWsx(text: string): WsxParseResult {
  const errors: WsxParseError[] = [];
  const { sections, titleLines } = splitSections(text);

  const channelPoints = parseChannelPoints(sections.get('CHANNELPOINTS') ?? []);
  const channels = parseChannels(sections.get('CHANNEL') ?? [], errors, channelPoints);
  const channelIdFor = (name: string | undefined): number | undefined => {
    if (!name || name === '...') return undefined;
    return channels.get(name)?.id;
  };

  // Index each element section by element name for quick lookup.
  const outletRows = indexByName(sections.get('OUTLET') ?? []);
  const headworkRows = indexByName(sections.get('HEADWORK') ?? []);
  const reachRows = indexByName(sections.get('REACH') ?? []);
  const transitionRows = indexByName(sections.get('TRANSITION') ?? []);
  const wallEntRows = indexByName(sections.get('WALLENTRANCE') ?? []);
  const wallExitRows = indexByName(sections.get('WALLEXIT') ?? []);
  const bridgeEntRows = indexByName(sections.get('BRIDGEENTRANCE') ?? []);
  const bridgeExitRows = indexByName(sections.get('BRIDGEEXIT') ?? []);

  // Junction section holds both the node row and its "_LateralN" sub-rows.
  const junctionRows = new Map<string, string[]>();
  const lateralRows = new Map<string, string[][]>(); // node name → lateral token-rows
  for (const line of sections.get('JUNCTION') ?? []) {
    const t = tokenize(line);
    if (t.length === 0) continue;
    const name = t[0]!;
    const latMatch = name.match(/^(.*)_Lateral\d+$/i);
    if (latMatch) {
      const node = latMatch[1]!;
      if (!lateralRows.has(node)) lateralRows.set(node, []);
      lateralRows.get(node)!.push(t);
    } else {
      junctionRows.set(name, t);
    }
  }
  // [JOIN] uses the same layout as [JUNCTION].
  for (const line of sections.get('JOIN') ?? []) {
    const t = tokenize(line);
    if (t.length === 0) continue;
    const name = t[0]!;
    const latMatch = name.match(/^(.*)_Lateral\d+$/i);
    if (latMatch) {
      const node = latMatch[1]!;
      if (!lateralRows.has(node)) lateralRows.set(node, []);
      lateralRows.get(node)!.push(t);
    } else {
      junctionRows.set(name, t);
    }
  }

  const network = parseNetwork(sections.get('NETWORK') ?? []);
  if (network.length === 0) {
    errors.push({
      severity: 'error',
      code: 'WSX_NO_NETWORK',
      message: 'No [NETWORK] section found — cannot determine element order.',
    });
  }

  // Walk the network from outlet (d/s) to headwork (u/s), accumulating
  // reach/junction LENGTH into a cumulative station.
  const elements: Element[] = [];
  let running = 0;
  let haveOutletStation = false;
  let qAtSH: number | undefined;

  for (const entry of network) {
    const kind = XP_TYPE_TO_KIND[entry.type];
    if (!kind) {
      if (entry.type === 'DROP') {
        errors.push({
          severity: 'warning',
          code: 'WSX_DROP_SKIPPED',
          message: `Drop element "${entry.name}" has no WSPGX equivalent and was skipped.`,
        });
      } else {
        errors.push({
          severity: 'warning',
          code: 'WSX_UNKNOWN_TYPE',
          message: `Unknown element type "${entry.type}" ("${entry.name}") was skipped.`,
        });
      }
      continue;
    }

    if (kind === 'SO') {
      const r = outletRows.get(entry.name);
      const station = num(r?.[1]) ?? 0;
      const invert = num(r?.[2]) ?? 0;
      const ground = num(r?.[3]);
      const sectionId = channelIdFor(r?.[4]) ?? 1;
      const ws = num(r?.[5]);
      running = station;
      haveOutletStation = true;
      const el: Element = {
        id: entry.name,
        kind: 'SO',
        station,
        invert,
        sectionId,
        ...(ground !== undefined ? { groundElev: ground } : {}),
        ...(ws !== undefined && ws > invert ? { wsElev: ws } : {}),
      } as Element;
      elements.push(el);
      continue;
    }

    if (kind === 'SH') {
      const r = headworkRows.get(entry.name);
      const invert = num(r?.[1]) ?? 0;
      const ground = num(r?.[2]);
      const sectionId = channelIdFor(r?.[3]) ?? 1;
      const flow = num(r?.[4]) ?? 0;
      const ws = num(r?.[5]);
      qAtSH = flow;
      const el: Element = {
        id: entry.name,
        kind: 'SH',
        station: running,
        invert,
        sectionId,
        Q: flow,
        ...(ground !== undefined ? { groundElev: ground } : {}),
        ...(ws !== undefined && ws > invert ? { wsElev: ws } : {}),
      } as Element;
      elements.push(el);
      continue;
    }

    // Length-bearing + zero-length interior elements.
    let row: string[] | undefined;
    if (kind === 'R') row = reachRows.get(entry.name);
    else if (kind === 'TS') row = transitionRows.get(entry.name);
    else if (kind === 'JX') row = junctionRows.get(entry.name);
    else if (kind === 'WE') row = wallEntRows.get(entry.name);
    else if (kind === 'WX') row = wallExitRows.get(entry.name);
    else if (kind === 'BE') row = bridgeEntRows.get(entry.name);
    else if (kind === 'BX') row = bridgeExitRows.get(entry.name);

    const invert = num(row?.[1]) ?? 0;
    const ground = num(row?.[2]);
    const sectionId = channelIdFor(row?.[3]) ?? 1;

    if (kind === 'R' || kind === 'TS' || kind === 'JX') {
      // Columns: NAME INVERT GROUND CHANNEL LENGTH MANNINGS …
      const length = num(row?.[4]) ?? 0;
      const manningN = num(row?.[5]) ?? 0.013;
      running += length;
      const base = {
        id: entry.name,
        station: running,
        invert: invert ?? 0,
        sectionId,
        manningN,
        ...(ground !== undefined ? { groundElev: ground } : {}),
      };
      if (kind === 'JX') {
        // Reach columns 6=curve, 7=angle; for JX col 6 = NUMBER OF LATERALS.
        const laterals: Lateral[] = [];
        for (const lat of lateralRows.get(entry.name) ?? []) {
          // Lateral row tokens: NAME INVERT CHANNEL ANGLE FLOW (blanks collapse).
          const latInvert = num(lat[1]) ?? invert ?? 0;
          const latSection = channelIdFor(lat[2]);
          const angle = num(lat[3]) ?? 0;
          const flow = num(lat[4]) ?? 0;
          laterals.push({
            Q: flow,
            invert: latInvert,
            angleDeg: angle,
            ...(latSection !== undefined ? { sectionId: latSection } : {}),
          });
        }
        elements.push({ ...base, kind: 'JX', laterals } as Element);
      } else if (kind === 'R') {
        const curve = num(row?.[6]);
        const angle = num(row?.[7]);
        const manholes = num(row?.[8]);
        elements.push({
          ...base,
          kind: 'R',
          ...(curve ? { curveAngleDeg: curve } : {}),
          ...(angle ? { anglePointDeg: angle } : {}),
          ...(manholes ? { manholes: Math.round(manholes) } : {}),
        } as Element);
      } else {
        elements.push({ ...base, kind: 'TS' } as Element);
      }
      continue;
    }

    // Zero-length interior (WE/WX/BE/BX) share the running station.
    const zero = {
      id: entry.name,
      station: running,
      invert: invert ?? 0,
      sectionId,
      ...(ground !== undefined ? { groundElev: ground } : {}),
    };
    if (kind === 'WE') {
      const kC = num(row?.[4]);
      elements.push({ ...zero, kind: 'WE', ...(kC !== undefined ? { kC } : {}) } as Element);
    } else if (kind === 'BE') {
      const kC = num(row?.[4]);
      elements.push({ ...zero, kind: 'BE', ...(kC !== undefined ? { kC } : {}) } as Element);
    } else {
      elements.push({ ...zero, kind } as Element);
    }
  }

  if (!haveOutletStation && elements.length > 0) {
    errors.push({
      severity: 'warning',
      code: 'WSX_NO_OUTLET_STATION',
      message: 'No outlet station found; stations were accumulated from 0.',
    });
  }

  const title: [string, string, string] = [
    titleLines[0] ?? '',
    titleLines[1] ?? '',
    titleLines[2] ?? '',
  ];

  const sectionsList: ChannelSection[] = Array.from(channels.values())
    .map((c) => c.section)
    .sort((a, b) => a.id - b.id);

  const profile: ProfileSpec = { qFactor: 1.0, ...(qAtSH !== undefined ? { qAtSH } : {}) };

  const project: Project = {
    title,
    units: 'English',
    dialect: 'CFS-ft',
    sections: sectionsList,
    elements,
    annotations: [],
    profiles: [profile],
  };

  return { project, errors };
}
