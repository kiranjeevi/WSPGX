/**
 * Single-stage profile walker. Marches through the elements list in one
 * direction, dispatching each element to the right analyzer (reach, wall,
 * transition, junction).
 *
 *   UPPER stage (subcritical, d/s control): start at SO with critical or
 *     specified WS, march UPSTREAM (forward through the d/s→u/s ordered
 *     elements list).
 *
 *   LOWER stage (supercritical, u/s control): start at SH with critical or
 *     specified WS, march DOWNSTREAM (reverse through the elements list).
 *
 * Each step consumes one element and produces one ProfilePoint at its
 * upstream end (when marching upstream) or downstream end (when marching
 * downstream). The d/s end of a length-bearing element is the SAME station
 * as the u/s end of the previous element; we don't double-count.
 *
 * Elements iterated:
 *   SO, SH                — boundary conditions (set the seed depth)
 *   R, JX, TS             — length-bearing
 *   WE, WX, BE, BX        — zero-length
 *
 * Annotations (REM, EQ) are ignored by the solver.
 */

import type { Project } from '@/domain/project';
import type {
  Element,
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
import type { ChannelSection } from '@/domain/channels';
import type { UnitSystem } from '@/domain/units';
import { geometryFor } from '../geometry';
import type { ChannelGeometry } from '../geometry/types';
import { reachStep } from '../reach/reach';
import { wallStep, type WallKind } from '../elements/wall';
import { transitionStep } from '../elements/transition';
import { junctionStep } from '../elements/junction';
import { criticalDepth, normalDepth } from '../hydraulics/critical-normal';
import { velocityHeadFromQA } from '../hydraulics/energy';
import { frictionSlope } from '../hydraulics/manning';
import { specificForce } from '../hydraulics/momentum';
import type { ProfilePoint, ProfileResult, SolverDiagnostic, StageTag, FlowMode } from './types';

export type StageDirection = 'upstream' | 'downstream';

export interface StageWalkInputs {
  project: Project;
  /** Starting discharge at the seed boundary (SH for upper stage, SO for lower). */
  Q: number;
  direction: StageDirection;
  system: UnitSystem;
  profileIndex: number;
  /** Multiplier applied to junction lateral inflows (WSPG qFactor). Default 1. */
  qFactor?: number;
}

const DEFAULT_N = 0.013;

/**
 * Walk one stage through the project. Returns the ordered profile points
 * (in the SAME order as project.elements — d/s → u/s — regardless of
 * march direction) and any diagnostics raised along the way.
 */
export function walkStage(args: StageWalkInputs): ProfileResult {
  const { project, Q: Q_seed, direction, system, profileIndex, qFactor = 1 } = args;
  const stage: StageTag = direction === 'upstream' ? 'upper' : 'lower';
  const sectionMap = buildSectionMap(project.sections);
  const diagnostics: SolverDiagnostic[] = [];
  const points: ProfilePoint[] = [];
  let converged = true;

  // Iterate elements in march order. For upstream march start at SO (index 0);
  // for downstream march start at SH (last index).
  const order =
    direction === 'upstream'
      ? project.elements.map((_, i) => i)
      : project.elements.map((_, i) => project.elements.length - 1 - i);

  let prevPoint: ProfilePoint | null = null;
  let Q = Q_seed;

  for (const i of order) {
    const el = project.elements[i]!;
    let pt: ProfilePoint | null = null;

    try {
      if (el.kind === 'SO' || el.kind === 'SH') {
        // Boundary condition. Seed the profile.
        pt = boundaryPoint(el, sectionMap, Q, stage, system, diagnostics);
      } else if (el.kind === 'R' || el.kind === 'TS' || el.kind === 'JX') {
        if (!prevPoint) {
          diagnostics.push({
            level: 'error',
            message: `Element ${el.id} (${el.kind}) has no upstream/downstream seed`,
            elementId: el.id,
          });
          converged = false;
          continue;
        }
        const result = stepLengthBearing(
          el,
          prevPoint,
          sectionMap,
          project.elements,
          Q,
          direction,
          stage,
          system,
          diagnostics,
          qFactor,
        );
        pt = result.point;
        Q = result.Q;
        if (!result.converged) converged = false;
      } else if (
        el.kind === 'WE' ||
        el.kind === 'WX' ||
        el.kind === 'BE' ||
        el.kind === 'BX'
      ) {
        if (!prevPoint) {
          diagnostics.push({
            level: 'error',
            message: `Element ${el.id} (${el.kind}) has no seed point`,
            elementId: el.id,
          });
          converged = false;
          continue;
        }
        const result = stepWall(
          el,
          prevPoint,
          sectionMap,
          Q,
          direction,
          stage,
          system,
          diagnostics,
        );
        pt = result.point;
        if (!result.converged) converged = false;
      }
    } catch (err) {
      diagnostics.push({
        level: 'error',
        message: `Failed to analyze ${el.kind} #${el.id}: ${(err as Error).message}`,
        elementId: el.id,
      });
      converged = false;
    }

    if (pt) {
      points.push(pt);
      prevPoint = pt;
    }
  }

  // Sort points back to canonical d/s → u/s order so consumers don't have to
  // care about march direction.
  points.sort((a, b) => a.station - b.station);

  return { profileIndex, points, converged, diagnostics };
}

/* ─────────────────────────────────────────────────────────────────────── */

function buildSectionMap(sections: ChannelSection[]): Map<number, ChannelSection> {
  const m = new Map<number, ChannelSection>();
  for (const s of sections) m.set(s.id, s);
  return m;
}

function getGeom(
  el: Element,
  sectionMap: Map<number, ChannelSection>,
): ChannelGeometry {
  const s = sectionMap.get(el.sectionId);
  if (!s) throw new Error(`Section #${el.sectionId} not found for element ${el.id}`);
  return geometryFor(s);
}

function findElementById(id: string, elements: Element[]): Element | null {
  for (const e of elements) if (e.id === id) return e;
  return null;
}

/**
 * Find the element immediately downstream of `el` — the one with the
 * greatest station strictly less than `el.station`. Used by the TS step
 * in the DOWNSTREAM march to resolve the d/s-end section (which lives on
 * the next-lower-station element) so a transition's section change is
 * honoured in both marches. Returns null when `el` is the most-downstream
 * element (no neighbour below it).
 */
function findDownstreamNeighbour(el: Element, elements: Element[]): Element | null {
  let best: Element | null = null;
  for (const e of elements) {
    if (e.id === el.id) continue;
    if (e.station < el.station) {
      if (best === null || e.station > best.station) best = e;
    }
  }
  return best;
}

function boundaryPoint(
  el: SystemOutlet | SystemHeadworks,
  sectionMap: Map<number, ChannelSection>,
  Q: number,
  stage: StageTag,
  system: UnitSystem,
  diagnostics: SolverDiagnostic[],
): ProfilePoint {
  const geom = getGeom(el as Element, sectionMap);
  const Dc = criticalDepth(geom, Q, system);
  // If the user gave a wsElev that's above invert, use it; otherwise critical.
  const explicitWS = el.wsElev;
  let D: number;
  if (explicitWS !== undefined && explicitWS > el.invert) {
    D = explicitWS - el.invert;
  } else {
    D = Dc;
  }
  const A = geom.area(D);
  const V = A > 0 ? Q / A : 0;
  const HV = velocityHeadFromQA(Q, A, system);
  const dMax = geom.maxDepth();
  const flowMode: FlowMode = isFinite(dMax) && D >= dMax ? 'pressure' : 'open';
  const R = geom.hydraulicRadius(D);
  const Sf = R > 0 ? frictionSlope({ Q, A, R, n: DEFAULT_N, system }) : 0;
  const F = D > 0 && A > 0 ? specificForce(geom, D, Q, system) : undefined;
  diagnostics.push({
    level: 'info',
    message: `Boundary at ${el.kind} #${el.id}: D=${D.toFixed(3)}, mode=${flowMode}, Dc=${Dc.toFixed(3)}`,
    elementId: el.id,
    station: el.station,
  });
  return {
    elementId: el.id,
    kind: el.kind,
    station: el.station,
    invert: el.invert,
    D,
    HGL: el.invert + D,
    HV,
    EGL: el.invert + D + HV,
    V,
    Q,
    flowMode,
    stage: 'boundary',
    Dc,
    Sf,
    F,
    notes: [stage === 'upper' ? 'd/s control seed' : 'u/s control seed'],
  };
}

function stepLengthBearing(
  el: Reach | Transition | Junction,
  prev: ProfilePoint,
  sectionMap: Map<number, ChannelSection>,
  /** Full element list — used by TS to find its d/s neighbour's section. */
  sectionMapElements: Element[],
  Q: number,
  direction: StageDirection,
  stage: StageTag,
  system: UnitSystem,
  diagnostics: SolverDiagnostic[],
  qFactor = 1,
): { point: ProfilePoint; converged: boolean; Q: number } {
  const geom = getGeom(el, sectionMap);
  const dL = Math.abs(el.station - prev.station);
  const drop = el.invert - prev.invert; // station of `el` is u/s
  // For UPSTREAM march: prev is d/s, el is u/s → known='ds', solve u/s.
  // For DOWNSTREAM march: prev is u/s, el is d/s → known='us', solve d/s.
  // The drop convention `inv_us - inv_ds` matches the upstream-march case.
  // For downstream march, the "el" we're stepping TO is d/s, so:
  //   inv_us = prev.invert, inv_ds = el.invert
  //   drop = inv_us - inv_ds = prev.invert - el.invert = -drop_above
  const dropAdj = direction === 'upstream' ? drop : prev.invert - el.invert;
  const knownEnd: 'us' | 'ds' = direction === 'upstream' ? 'ds' : 'us';
  const branch = stage === 'upper' ? 'subcritical' : 'supercritical';

  // Normal-depth reference for the profile chart. Defined for length-bearing
  // elements with a positive slope (the typical case) and the appropriate
  // Manning's n. Adverse / zero slope → undefined; the engine's normalDepth
  // throws on those so we guard.
  const Dn = computeDn(el, geom, Q, dL, dropAdj, system);

  let point: ProfilePoint;
  let converged: boolean;
  let Q_after = Q;

  if (el.kind === 'JX') {
    const result = junctionStep({
      geom,
      Q_ds: Q,
      laterals: el.laterals.map((l) => ({ ...l, Q: l.Q * qFactor })),
      n: el.manningN,
      dL,
      drop: dropAdj,
      D_known: prev.D,
      knownEnd,
      hMinor: minorLossesForLengthBearing(el, prev.HV),
      branch,
      system,
      // Wire the project's section table so junctionStep can resolve a
      // lateral's own cross-section when computing V_lat for the confluence
      // momentum balance.
      sectionLookup: (id) => sectionMap.get(id),
    });
    converged = result.converged;
    // Apply the confluence-corrected depth when the orchestrator was
    // marching upstream (knownEnd='ds'); otherwise the reach value is
    // already correct.
    const D_to_use =
      direction === 'upstream' ? result.D_other_with_confluence : result.D_other;
    point = assemblePoint(el, geom, D_to_use, Q, stage, system, undefined, Dn);
    Q_after = direction === 'upstream' ? result.Q_us : Q;
    if (!converged) {
      diagnostics.push({
        level: 'warn',
        message: `Junction #${el.id} did not converge`,
        elementId: el.id,
        station: el.station,
      });
    }
  } else if (el.kind === 'TS') {
    // A TS spans TWO cross sections per the canonical .wsw convention:
    //   - d/s end section = preceding element's sectionId
    //     (each element's own .sectionId is the section AT its u/s end,
    //      and the TS's d/s end shares a station with the previous
    //      element's u/s end → same section)
    //   - u/s end section = TS's own sectionId
    // For UPSTREAM march (knownEnd='ds'), prev is the d/s neighbour, so
    // we look up its element via prev.elementId and use its section.
    // For DOWNSTREAM march (knownEnd='us'), the d/s end of the TS is the
    // element immediately downstream (the next-lower station). We look it
    // up by station adjacency in the full element list so the section
    // change is honoured in BOTH marches — not just upstream. This is the
    // TS-adjacency fix: previously the downstream march fell back to the
    // TS's own section at both ends, losing the contraction/expansion.
    const prevEl =
      direction === 'upstream'
        ? findElementById(prev.elementId, sectionMapElements)
        : findDownstreamNeighbour(el, sectionMapElements);
    const dsSectionId = prevEl?.sectionId ?? el.sectionId;
    const geomDs = sectionMap.has(dsSectionId)
      ? geometryFor(sectionMap.get(dsSectionId)!)
      : geom;
    const geomUs = geom; // TS's own section
    const result = transitionStep({
      geomUs: direction === 'upstream' ? geomUs : geomDs,
      geomDs: direction === 'upstream' ? geomDs : geomUs,
      Q,
      n: el.manningN,
      dL,
      drop: dropAdj,
      D_known: prev.D,
      knownEnd,
      branch: branch === 'subcritical' ? 'last' : 'first',
      system,
    });
    converged = result.converged;
    // The "result point" represents the unknown end's depth. For TS, the
    // unknown end is at el.station with el.sectionId — assemblePoint uses
    // that geom by default.
    point = assemblePoint(el, geom, result.D_other, Q, stage, system, undefined, Dn);
    if (!converged) {
      diagnostics.push({
        level: 'warn',
        message: `Transition #${el.id} did not converge`,
        elementId: el.id,
        station: el.station,
      });
    }
    if (prevEl && prevEl.sectionId !== el.sectionId) {
      diagnostics.push({
        level: 'info',
        message: `Transition #${el.id}: section change ${prevEl.sectionId} (d/s) → ${el.sectionId} (u/s)`,
        elementId: el.id,
        station: el.station,
      });
    }
  } else {
    // Reach. Manholes are passed through separately so reachStep can apply
    // them only when the pressure-flow path runs (per the LA County WSPG manual.
    const r = el as Reach;
    const result = reachStep({
      geom,
      Q,
      n: r.manningN,
      dL,
      drop: dropAdj,
      D_known: prev.D,
      knownEnd,
      hMinor: minorLossesForLengthBearing(el, prev.HV),
      manholes: r.manholes,
      branch,
      system,
    });
    converged = result.converged;
    point = assemblePoint(el, geom, result.D_other, Q, stage, system, result.flowMode, Dn);
    // Inform the user that the manhole-loss term was applied (or skipped).
    if (r.manholes !== undefined && r.manholes > 0) {
      if (result.flowMode === 'pressure') {
        diagnostics.push({
          level: 'info',
          message: `Reach #${r.id}: applied manhole loss for ${r.manholes} manhole(s) (pressure flow)`,
          elementId: r.id,
          station: r.station,
        });
      } else {
        diagnostics.push({
          level: 'info',
          message: `Reach #${r.id}: ${r.manholes} manhole(s) declared but reach is open — manhole loss is zero per the LA County WSPG manual`,
          elementId: r.id,
          station: r.station,
        });
      }
    }
    if (!converged) {
      diagnostics.push({
        level: 'warn',
        message: `Reach #${el.id} did not converge`,
        elementId: el.id,
        station: el.station,
      });
    }
  }

  return { point, converged, Q: Q_after };
}

function stepWall(
  el: WallEntrance | WallExit | BridgeEntrance | BridgeExit,
  prev: ProfilePoint,
  sectionMap: Map<number, ChannelSection>,
  Q: number,
  direction: StageDirection,
  stage: StageTag,
  system: UnitSystem,
  _diagnostics: SolverDiagnostic[],
): { point: ProfilePoint; converged: boolean } {
  // Zero-length: el station = prev station. The two sides have different
  // sections though — `el.sectionId` is the section ON THE OTHER SIDE OF
  // THE WALL from prev. For the simple (single-section) project shape we
  // currently handle, both sides reuse the same section; a follow-up
  // wires u/s vs d/s section discovery from the elements list.
  const geomNew = getGeom(el, sectionMap);
  const geomPrev = sectionMap.has(prev.elementId as unknown as number)
    ? geomNew // fallback — prev's elementId is a string, not a sectionId
    : geomNew;
  const geomUs = direction === 'upstream' ? geomNew : geomPrev;
  const geomDs = direction === 'upstream' ? geomPrev : geomNew;
  const drop = direction === 'upstream' ? el.invert - prev.invert : prev.invert - el.invert;
  const knownEnd: 'us' | 'ds' = direction === 'upstream' ? 'ds' : 'us';
  const branch = stage === 'upper' ? 'last' : 'first';
  const kind = el.kind as WallKind;
  const Kc = (el as WallEntrance).kC;
  const result = wallStep({
    geomUs,
    geomDs,
    Q,
    D_known: prev.D,
    knownEnd,
    drop,
    kind,
    K: Kc,
    branch,
    system,
  });
  // Inherit Dn from prev: zero-length elements share a station with the
  // adjacent reach, so the Dn at the same station is the same.
  return {
    point: assemblePoint(el, geomNew, result.D_other, Q, stage, system, undefined, prev.Dn),
    converged: result.converged,
  };
}

function assemblePoint(
  el: Element,
  geom: ChannelGeometry,
  D: number,
  Q: number,
  stage: StageTag,
  system: UnitSystem,
  modeOverride?: FlowMode,
  /**
   * Optional normal depth — only meaningful for elements with a defined
   * positive slope (length-bearing reaches). Zero-length wall/bridge
   * elements inherit from their adjacent reach via the orchestrator.
   * Boundary elements (SO, SH) leave it undefined.
   */
  Dn?: number,
): ProfilePoint {
  const A = geom.area(D);
  const V = A > 0 ? Q / A : 0;
  const HV = velocityHeadFromQA(Q, A, system);
  const dMax = geom.maxDepth();
  const flowMode: FlowMode =
    modeOverride ?? (isFinite(dMax) && D >= dMax ? 'pressure' : 'open');
  const R = geom.hydraulicRadius(D);
  const Sf = R > 0 ? frictionSlope({ Q, A, R, n: DEFAULT_N, system }) : 0;
  const Dc = criticalDepth(geom, Q, system);
  const F = D > 0 && A > 0 ? specificForce(geom, D, Q, system) : undefined;
  return {
    elementId: el.id,
    kind: el.kind,
    station: el.station,
    invert: el.invert,
    D,
    HGL: el.invert + D,
    HV,
    EGL: el.invert + D + HV,
    V,
    Q,
    flowMode,
    stage,
    Dc,
    Dn,
    Sf,
    F,
  };
}

/**
 * Compute normal depth for the profile-chart Dn overlay. Defined for
 * length-bearing elements (R, JX, TS) with a positive slope; returns
 * undefined when the slope is zero/adverse (normalDepth throws on those)
 * or when the element doesn't carry a Manning's n.
 *
 * For multi-barrel pipe sections the engine's normalDepth() solves through
 * the combined-barrel geometry — same as the rest of the solver.
 */
function computeDn(
  el: Element,
  geom: ChannelGeometry,
  Q: number,
  dL: number,
  dropAdj: number,
  system: UnitSystem,
): number | undefined {
  // Only length-bearing elements carry a Manning's n + slope.
  if (el.kind !== 'R' && el.kind !== 'TS' && el.kind !== 'JX') return undefined;
  const n = (el as { manningN?: number }).manningN;
  if (n === undefined || n <= 0) return undefined;
  if (dL <= 0) return undefined;
  const So = dropAdj / dL;
  if (So <= 0) return undefined;
  try {
    return normalDepth(geom, Q, So, n, system);
  } catch {
    // normalDepth throws on adverse slopes etc. — treat as undefined for
    // the chart overlay.
    return undefined;
  }
}

/**
 * Sum the element's MODE-INDEPENDENT minor losses (bend, angle-point) given
 * the velocity head at the controlling end. Mode-DEPENDENT losses are
 * handled separately:
 *
 *   - Manhole loss (Reach.manholes) is passed straight to reachStep, which
 *     applies it only in pressure flow per the LA County WSPG manual.
 */
function minorLossesForLengthBearing(
  el: Reach | Transition | Junction,
  HV: number,
): number {
  let sum = 0;
  if ('curveAngleDeg' in el && el.curveAngleDeg) {
    sum += (0.2 * HV * Math.abs(el.curveAngleDeg)) / 90;
  }
  if ('anglePointDeg' in el && el.anglePointDeg) {
    sum += 0.0033 * Math.abs(el.anglePointDeg) * HV;
  }
  return sum;
}
