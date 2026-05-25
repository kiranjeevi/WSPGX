/**
 * Default constructors for new elements / sections — the "what does this look
 * like before the user has touched it" templates.
 *
 * Defaults aim for sensible storm-drain values in English/CFS-ft units. The
 * UI lets the user override anything immediately after creation.
 */

import type { Project } from '@/domain/project';
import type {
  Element,
  ElementKind,
  Reach,
  Junction,
  Transition,
  WallEntrance,
  WallExit,
  BridgeEntrance,
  BridgeExit,
  SystemOutlet,
  SystemHeadworks,
} from '@/domain/elements';
import type { ChannelSection, ChannelKind } from '@/domain/channels';

const DEFAULT_N = 0.013;
const DEFAULT_REACH_LEN = 100;
const DEFAULT_INVERT_DROP = 1.0;
const DEFAULT_Q = 10.0;

export function defaultElementFor(
  kind: ElementKind,
  project: Project,
  selectedId?: string,
): Element | null {
  // Elements can be created before any channel section exists so the user can
  // lay out the network topology first. When there is no section yet, assign
  // the sentinel id 0 ("unassigned"); the section dropdown lets the user pick a
  // real section later, and the solver reports a clear "section not found"
  // diagnostic until one is assigned.
  const sectionId = project.sections[0]?.id ?? 0;
  const id = nextElementId(project, kind);

  // Append-at-end placement, used by SH which must always be the MOST-UPSTREAM
  // (last) element in the network.
  const sorted = [...project.elements].sort((a, b) => a.station - b.station);
  const last = sorted.at(-1);
  const endStation = last ? last.station + DEFAULT_REACH_LEN : 0;
  const endInvert = last ? last.invert + DEFAULT_INVERT_DROP : 100;

  // Interior placement: a new element is inserted directly BELOW the selected
  // element (one station downstream of its u/s neighbour), and NEVER past SH —
  // see insertionPoint. Falls back to append-at-end when there's no anchor.
  const ins = insertionPoint(sorted, selectedId);
  const baseStation = ins ? ins.station : endStation;
  const baseInvert = ins ? ins.invert : endInvert;

  switch (kind) {
    case 'SO': {
      // A new SO replaces the role of d/s boundary. Place it at the
      // smallest station (0) and use the lowest existing invert if any.
      const minInv = Math.min(...project.elements.map((e) => e.invert), endInvert);
      const so: SystemOutlet = {
        id,
        kind: 'SO',
        station: 0,
        invert: minInv - DEFAULT_INVERT_DROP,
        sectionId,
      };
      return so;
    }
    case 'SH': {
      // U/S boundary — always appended at the upstream end so it stays the
      // most-upstream element regardless of the current selection.
      const sh: SystemHeadworks = {
        id,
        kind: 'SH',
        station: endStation,
        invert: endInvert,
        sectionId,
        Q: lastQ(project) ?? DEFAULT_Q,
      };
      return sh;
    }
    case 'R': {
      const r: Reach = {
        id,
        kind: 'R',
        station: baseStation,
        invert: baseInvert,
        sectionId,
        manningN: DEFAULT_N,
      };
      return r;
    }
    case 'JX': {
      const j: Junction = {
        id,
        kind: 'JX',
        station: baseStation,
        invert: baseInvert,
        sectionId,
        manningN: DEFAULT_N,
        laterals: [],
      };
      return j;
    }
    case 'TS': {
      const t: Transition = {
        id,
        kind: 'TS',
        station: baseStation,
        invert: baseInvert,
        sectionId,
        manningN: DEFAULT_N,
      };
      return t;
    }
    case 'WE': {
      const w: WallEntrance = {
        id,
        kind: 'WE',
        station: baseStation,
        invert: baseInvert,
        sectionId,
        kC: 0.5,
      };
      return w;
    }
    case 'WX': {
      const w: WallExit = {
        id,
        kind: 'WX',
        station: baseStation,
        invert: baseInvert,
        sectionId,
      };
      return w;
    }
    case 'BE': {
      const b: BridgeEntrance = {
        id,
        kind: 'BE',
        station: baseStation,
        invert: baseInvert,
        sectionId,
      };
      return b;
    }
    case 'BX': {
      const b: BridgeExit = {
        id,
        kind: 'BX',
        station: baseStation,
        invert: baseInvert,
        sectionId,
      };
      return b;
    }
    default:
      return null;
  }
}

export function defaultSectionFor(kind: ChannelKind, id: number): ChannelSection {
  switch (kind) {
    case 'pipe':
      return { id, kind: 'pipe', diameter: 2.0, count: 1, name: `${id}: 2-ft pipe` };
    case 'rectangular-open':
      return { id, kind: 'rectangular-open', baseWidth: 10.0, name: `${id}: 10-ft rect` };
    case 'trapezoidal-open':
      return {
        id,
        kind: 'trapezoidal-open',
        baseWidth: 10.0,
        zL: 1.5,
        zR: 1.5,
        name: `${id}: trapezoid`,
      };
    case 'trapezoidal-covered':
      return {
        id,
        kind: 'trapezoidal-covered',
        baseWidth: 10.0,
        height: 6.0,
        zL: 0,
        zR: 0,
        name: `${id}: covered box`,
      };
    case 'irregular-open':
      return {
        id,
        kind: 'irregular-open',
        points: [
          { x: 0, y: 5 },
          { x: 5, y: 0 },
          { x: 10, y: 5 },
        ],
        name: `${id}: irregular V`,
      };
    case 'irregular-covered':
      return {
        id,
        kind: 'irregular-covered',
        points: [
          { x: 0, y: 5 },
          { x: 5, y: 0 },
          { x: 10, y: 5 },
        ],
        name: `${id}: irregular closed`,
      };
    default:
      // Exhaustiveness guard — all `ChannelKind` should be handled.
      throw new Error(`defaultSectionFor: unknown kind ${kind as string}`);
  }
}

/* helpers ────────────────────────────────────────────────────────────── */

/**
 * Where to place a newly-added interior element (R / JX / TS / walls / bridges).
 *
 * Rules:
 *   - If an element is selected, the new element is inserted directly BELOW it
 *     (one row down in the station-sorted list) — i.e. between the selected
 *     element and its next-upstream neighbour, at the midpoint station/invert.
 *   - SH must remain the MOST-UPSTREAM element, so nothing is ever placed after
 *     it. If SH itself is selected, the new element is inserted just below it.
 *   - With no selection, the element is inserted just before SH (or appended at
 *     the upstream end when there is no SH yet).
 *
 * Returns null when there are no elements to anchor against (the caller then
 * falls back to the append-at-end defaults).
 */
function insertionPoint(
  sorted: Element[],
  selectedId: string | undefined,
): { station: number; invert: number } | null {
  if (sorted.length === 0) return null;
  const shIdx = sorted.findIndex((e) => e.kind === 'SH');
  const selIdx = selectedId ? sorted.findIndex((e) => e.id === selectedId) : -1;

  let anchorIdx: number;
  if (selIdx >= 0 && sorted[selIdx]!.kind === 'SH') {
    anchorIdx = shIdx - 1;
  } else if (selIdx >= 0) {
    anchorIdx = selIdx;
  } else {
    anchorIdx = shIdx >= 0 ? shIdx - 1 : sorted.length - 1;
  }

  if (anchorIdx < 0) {
    const sh = sorted[shIdx];
    if (sh) {
      return { station: sh.station - DEFAULT_REACH_LEN, invert: sh.invert - DEFAULT_INVERT_DROP };
    }
    return null;
  }

  const anchor = sorted[anchorIdx]!;
  const next = sorted[anchorIdx + 1];
  if (next) {
    return {
      station: (anchor.station + next.station) / 2,
      invert: (anchor.invert + next.invert) / 2,
    };
  }
  return { station: anchor.station + DEFAULT_REACH_LEN, invert: anchor.invert + DEFAULT_INVERT_DROP };
}

function nextElementId(project: Project, kind: ElementKind): string {
  // n1, n2, n3 … unique across the whole project regardless of kind.
  const used = new Set(project.elements.map((e) => e.id));
  let i = project.elements.length + 1;
  while (used.has(`n${i}`)) i++;
  void kind; // kept for future per-kind id schemes
  return `n${i}`;
}

function lastQ(project: Project): number | undefined {
  const sh = project.elements.find((e) => e.kind === 'SH') as SystemHeadworks | undefined;
  return sh?.Q;
}
