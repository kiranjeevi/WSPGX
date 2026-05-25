/**
 * Polygon-clipping primitives for irregular cross sections (Channel Types 5
 * and 6). Implements area, wetted perimeter, top width, and hydrostatic
 * pressure as line integrals along edges clipped at the water surface.
 *
 * Conventions (per the LA County WSPG manual):
 *   - Cross-section vertices (X, Y) are ordered counter-clockwise (CCW)
 *     viewed from the upstream end, starting from the minimum-X bank.
 *   - For OPEN sections (Type 5), the n vertices define n-1 physical edges;
 *     the implicit P_n → P_1 segment is the open top, NOT a wall.
 *   - For COVERED sections (Type 6), all n edges are physical (the closing
 *     edge is the cover/lid).
 *   - Depth D is measured from the channel invert Y_min upward.
 *   - Y_ws (water-surface elevation) = Y_min + D.
 *
 * Geometry primitives (for a closed polygon, generalised by passing the right
 * edge list):
 *
 *   AREA: Green's theorem A = ∮ x dy along CCW boundary clipped at Y_ws.
 *         Per-edge contribution: (X_a + X_b)/2 · (Y_b - Y_a).
 *         The closing segment along the water surface contributes 0 because
 *         dy = 0 there — so for open sections we just skip it.
 *
 *   WETTED PERIMETER: sum of |edge| for each edge segment that lies at or
 *         below Y_ws (the water surface itself is NOT part of the wetted
 *         perimeter — it's a free surface).
 *
 *   TOP WIDTH: count horizontal-line crossings of the polygon boundary at
 *         elevation Y_ws and sum the chord lengths between consecutive pairs
 *         (left-to-right, in/out alternation).
 *
 *   HYDROSTATIC PRESSURE: P = ∫∫ (Y_ws - y) dA. For each edge segment below
 *         the water surface, the contribution from the trapezoid bounded by
 *         the edge, two vertical lines through its endpoints, and the water
 *         surface is:
 *
 *           ΔP = (X_b - X_a) · (h_a² + h_a·h_b + h_b²) / 6
 *
 *         where h = Y_ws - y is the depth-below-surface at each endpoint.
 *         This is the standard "trapezoidal second moment" formula and sums
 *         (over a CCW boundary clipped at Y_ws) to the wetted first moment
 *         about the surface.
 *
 *   PIER CORRECTIONS (per pier with base elevation Y_P and width bp):
 *           ΔA  = -bp · max(0, Y_ws - Y_P)           (pier displaces flow)
 *           ΔWP = +2  · max(0, Y_ws - Y_P)           (both faces wetted)
 *           ΔB  = -bp                                  (top width reduction)
 *           ΔP  = -bp · max(0, Y_ws - Y_P)² / 2       (pier moment about WS)
 *
 *   PRESSURISED COVERED (Type 6 only, D > D_max): A and WP are fixed at the
 *         full-polygon values; B = 0; pressure extends linearly:
 *           P(D) = P_open(D_max) + (D - D_max) · A_full
 */

import type { Pt } from '@/domain/channels';

export interface ClipEndpoint {
  x: number;
  y: number;
}

/**
 * Clip a single edge (a → b) against the horizontal line Y = yws, keeping the
 * portion at or below yws. Returns null if the edge is entirely above.
 * If exactly one endpoint is above, the upper endpoint is replaced by the
 * intersection. If both are below, the edge is returned unchanged.
 */
export function clipEdgeBelow(a: ClipEndpoint, b: ClipEndpoint, yws: number): [ClipEndpoint, ClipEndpoint] | null {
  const aBelow = a.y <= yws;
  const bBelow = b.y <= yws;
  if (!aBelow && !bBelow) return null;
  if (aBelow && bBelow) return [a, b];
  // Crossing: parameter t in [0,1] where y(t) = yws.
  const t = (yws - a.y) / (b.y - a.y);
  const xi = a.x + t * (b.x - a.x);
  const xn: ClipEndpoint = { x: xi, y: yws };
  if (aBelow) return [a, xn];
  return [xn, b];
}

/** Build edge list. For open sections we omit the closing edge (Pn → P1). */
export function edges(points: Pt[], closed: boolean): Array<[Pt, Pt]> {
  const e: Array<[Pt, Pt]> = [];
  for (let i = 0; i < points.length - 1; i++) {
    e.push([points[i]!, points[i + 1]!]);
  }
  if (closed && points.length > 0) {
    e.push([points[points.length - 1]!, points[0]!]);
  }
  return e;
}

/** Compute Green-theorem area below yws over the given edge list (CCW). */
export function clippedArea(edgeList: Array<[Pt, Pt]>, yws: number): number {
  let sum = 0;
  for (const [a, b] of edgeList) {
    const clip = clipEdgeBelow(a, b, yws);
    if (!clip) continue;
    const [p, q] = clip;
    sum += ((p.x + q.x) / 2) * (q.y - p.y);
  }
  return sum;
}

/** Length of all edges (or edge segments) that lie at or below yws. */
export function clippedWettedPerimeter(edgeList: Array<[Pt, Pt]>, yws: number): number {
  let sum = 0;
  for (const [a, b] of edgeList) {
    const clip = clipEdgeBelow(a, b, yws);
    if (!clip) continue;
    const [p, q] = clip;
    sum += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return sum;
}

/**
 * Total chord width at the horizontal line y = yws across the polygon.
 * Iterates edges, finds intersections, sorts by X, and pairs them up
 * (in/out for a closed polygon). Edges that lie ON the water line are
 * treated as full-width contributors so the user sees the cover at flush
 * elevation correctly.
 */
export function clippedTopWidth(edgeList: Array<[Pt, Pt]>, yws: number): number {
  const xs: number[] = [];
  for (const [a, b] of edgeList) {
    if (a.y === yws && b.y === yws) {
      // Horizontal edge exactly at water surface — contributes a chord directly.
      xs.push(Math.min(a.x, b.x));
      xs.push(Math.max(a.x, b.x));
      continue;
    }
    const aBelow = a.y < yws;
    const bBelow = b.y < yws;
    // Strict-below comparison so vertices exactly on the line aren't double-counted.
    if (aBelow === bBelow) continue;
    const t = (yws - a.y) / (b.y - a.y);
    xs.push(a.x + t * (b.x - a.x));
  }
  xs.sort((a, b) => a - b);
  let w = 0;
  for (let i = 0; i + 1 < xs.length; i += 2) {
    w += xs[i + 1]! - xs[i]!;
  }
  return w;
}

/** First moment of wetted area about the water surface. */
export function clippedFirstMoment(edgeList: Array<[Pt, Pt]>, yws: number): number {
  let sum = 0;
  for (const [a, b] of edgeList) {
    const clip = clipEdgeBelow(a, b, yws);
    if (!clip) continue;
    const [p, q] = clip;
    const ha = yws - p.y;
    const hb = yws - q.y;
    sum += ((q.x - p.x) * (ha * ha + ha * hb + hb * hb)) / 6;
  }
  return sum;
}
