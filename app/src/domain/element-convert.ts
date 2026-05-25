/**
 * In-place element kind conversion.
 *
 * Two compatible groups:
 *   - Length-bearing: R, TS, JX (share station/invert/sectionId + manningN)
 *   - Zero-length contraction/expansion: WE, WX, BE, BX (share id/station/invert/sectionId)
 *
 * Boundary kinds (SO, SH) are intentionally NOT convertible — they're
 * one-per-network and carry uniquely different fields (SH has Q, SO
 * doesn't). Cross-group conversions (length-bearing ↔ zero-length) aren't
 * supported either because the user almost certainly means something
 * different and we'd lose meaning either way.
 */

import type {
  Element,
  ElementKind,
  Reach,
  Transition,
  Junction,
  WallEntrance,
  WallExit,
  BridgeEntrance,
  BridgeExit,
} from './elements';

export const LENGTH_BEARING_GROUP: ReadonlySet<ElementKind> = new Set(['R', 'TS', 'JX']);
export const ZERO_LENGTH_GROUP: ReadonlySet<ElementKind> = new Set(['WE', 'WX', 'BE', 'BX']);

/**
 * Which target kinds the user can pick from for a given source kind.
 * Boundary kinds return an empty set (no conversion offered).
 */
export function compatibleKinds(from: ElementKind): ReadonlySet<ElementKind> {
  if (LENGTH_BEARING_GROUP.has(from)) return LENGTH_BEARING_GROUP;
  if (ZERO_LENGTH_GROUP.has(from)) return ZERO_LENGTH_GROUP;
  return new Set();
}

/**
 * Returns true if changing kind from `from` to `to` would lose data the
 * user might want to keep — e.g. JX → R drops the laterals array.
 * Used by the UI to surface a confirm dialog before destructive changes.
 */
export function hasDataLoss(from: Element, to: ElementKind): boolean {
  if (from.kind === to) return false;
  // JX → anything-without-laterals drops laterals[].
  if (from.kind === 'JX' && to !== 'JX') {
    return (from as Junction).laterals.length > 0;
  }
  // WE/BE → WX/BX drops kC.
  if ((from.kind === 'WE' || from.kind === 'BE') && (to === 'WX' || to === 'BX')) {
    return (from as { kC?: number }).kC !== undefined;
  }
  return false;
}

/**
 * Convert an element to a new kind. Throws if the conversion isn't
 * compatible (boundary kinds, or cross-group). Use `compatibleKinds`
 * upstream so the UI never offers an incompatible target.
 */
export function convertElementKind(from: Element, to: ElementKind): Element {
  if (from.kind === to) return from;
  const compat = compatibleKinds(from.kind);
  if (!compat.has(to)) {
    throw new Error(
      `Cannot convert ${from.kind} → ${to}: not in the same compatibility group.`,
    );
  }

  // Common scalar fields that survive every conversion in either group.
  const common = {
    id: from.id,
    station: from.station,
    invert: from.invert,
    sectionId: from.sectionId,
    remarks: from.remarks,
    groundElev: from.groundElev,
    planX: from.planX,
    planY: from.planY,
  };

  // ── length-bearing group ────────────────────────────────────────────
  if (LENGTH_BEARING_GROUP.has(to) && LENGTH_BEARING_GROUP.has(from.kind)) {
    const src = from as Reach | Transition | Junction;
    const lengthBearing = {
      ...common,
      manningN: src.manningN,
      curveAngleDeg: src.curveAngleDeg,
      anglePointDeg: src.anglePointDeg,
      routePoints: src.routePoints,
    };
    if (to === 'R') {
      // R may have an optional manholes count; copy when present (only
      // meaningful when the source was already R).
      const maybeManholes = (from as Partial<Reach>).manholes;
      return {
        ...lengthBearing,
        kind: 'R',
        ...(maybeManholes !== undefined ? { manholes: maybeManholes } : {}),
      } as Reach;
    }
    if (to === 'TS') return { ...lengthBearing, kind: 'TS' } as Transition;
    if (to === 'JX') {
      const laterals = from.kind === 'JX' ? (from as Junction).laterals : [];
      return { ...lengthBearing, kind: 'JX', laterals } as Junction;
    }
  }

  // ── zero-length entrance/exit group ─────────────────────────────────
  if (ZERO_LENGTH_GROUP.has(to) && ZERO_LENGTH_GROUP.has(from.kind)) {
    if (to === 'WE' || to === 'BE') {
      const kC = (from as { kC?: number }).kC;
      return {
        ...common,
        kind: to,
        ...(kC !== undefined ? { kC } : {}),
      } as WallEntrance | BridgeEntrance;
    }
    if (to === 'WX' || to === 'BX') {
      return { ...common, kind: to } as WallExit | BridgeExit;
    }
  }

  // Unreachable thanks to the compatibility check above, but TypeScript
  // can't see that.
  throw new Error(`Unhandled conversion ${from.kind} → ${to}`);
}
