import { useMemo, useRef, useState, useEffect } from 'react';
import { useProjectStore } from '@/state/project-store';
import type { Element } from '@/domain/elements';
import { geometryFor } from '@/engine/geometry';
import type { ProfilePoint } from '@/engine/solver';
import { applySnap } from './snap';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';
import { ELEMENT_ICON_DATA, ELEMENT_ICON_ASPECT } from './element-icon-data';

/**
 * Pointer-movement distance (px) below which a pointerdown/up sequence is
 * treated as a click rather than a drag. Above this threshold we commit a
 * new station/invert via updateElement.
 */
const DRAG_THRESHOLD = 3;

/**
 * Profile-view of the project: station along the X axis, elevation along
 * the Y axis. Renders:
 *
 *   - Channel invert (always)
 *   - Pipe crown / conduit soffit (invert + maxDepth, where finite — closed
 *     conduits and covered irregular sections; open channels are unbounded
 *     so they don't appear here)
 *   - Surveyed ground / cover elevation (separately styled — distinct line
 *     from the crown so the user can see both at once when the conduit is
 *     buried)
 *   - Hydraulic Grade Line (HGL) — water-surface / piezometric elevation
 *     from the most recent solve
 *   - Energy Grade Line (EGL) — HGL + velocity head
 *   - Length labels on the segment between each pair of consecutive length-
 *     bearing elements (R, JX, TS), showing element-id and segment length
 *   - Junction bars at each JX station — vertical purple line from invert
 *     to crown, capped at the top, so the structure reads as a manhole box
 *   - Element markers (clickable, drives the Properties panel)
 *
 * The legend lives in the header bar above the plot so it never overlaps
 * the rising profile line.
 */
export function MainCanvas() {
  const project = useProjectStore((s) => s.project);
  const baselineResult = useProjectStore((s) => s.baselineResult);
  const selectedId = useProjectStore((s) => s.selectedElementId);
  const select = useProjectStore((s) => s.selectElement);
  const updateElement = useProjectStore((s) => s.updateElement);
  const solveResult = useProjectStore((s) => s.solveResult);
  const selectedProfileIndex = useProjectStore((s) => s.selectedProfileIndex);
  const selectProfile = useProjectStore((s) => s.selectProfile);
  const snapEnabled = useProjectStore((s) => s.snapEnabled);
  const snapSpacing = useProjectStore((s) => s.snapSpacing);
  const duplicateElement = useProjectStore((s) => s.duplicateElement);
  const deleteElement = useProjectStore((s) => s.deleteElement);
  const addElement = useProjectStore((s) => s.addElement);

  /**
   * Two-variant context menu:
   *   - `kind: 'element'` from right-clicking a marker → Select / Duplicate / Delete
   *   - `kind: 'canvas'`  from right-clicking empty space → Add element ▸ (per kind)
   *
   * Marker handlers `stopPropagation` so canvas-level right-click only fires
   * when the user actually clicked an empty area.
   */
  const [contextMenu, setContextMenu] = useState<
    | { kind: 'element'; x: number; y: number; elementId: string }
    | { kind: 'canvas'; x: number; y: number; station: number; invert: number }
    | null
  >(null);

  /**
   * Ref to the inner div that actually contains the SVG. We measure THIS,
   * not the outer flex container, so the SVG height excludes the header
   * bar (title + legend + optional profile tabs). Otherwise the X-axis
   * tick labels render below the visible area and look like they're
   * missing.
   */
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 400 });
  /** Live drag state for an element being repositioned on the canvas. */
  const [drag, setDrag] = useState<{ elementId: string; px: number; py: number } | null>(null);
  /**
   * Zoom/pan window in DATA units. null = auto-fit the whole network.
   * Wheel zooms toward the cursor; dragging empty canvas pans.
   */
  const [viewport, setViewport] = useState<Viewport | null>(null);
  /** Active background-pan drag (screen px at grab + the viewport at grab). */
  const panRef = useRef<{ px: number; py: number; vp: Viewport } | null>(null);
  const [panning, setPanning] = useState(false);

  /** Layers toggled off via the legend (click a legend item to hide/show). */
  const [hiddenLayers, setHiddenLayers] = useState<Set<LayerKey>>(() => new Set());
  const toggleLayer = (k: LayerKey) =>
    setHiddenLayers((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  const layerOff = (k: LayerKey) => hiddenLayers.has(k);

  // Track the stage size with a ResizeObserver. IMPORTANT: the stage div is
  // only rendered once the network is non-empty (an empty project shows a
  // placeholder via an early return). So this effect must re-run when the
  // stage mounts — keying on `hasElements` reattaches the observer the moment
  // the canvas appears, instead of bailing once on the empty first render and
  // leaving `size` stuck at its initial value.
  const hasStage = project.elements.length > 0;
  useEffect(() => {
    if (!stageRef.current) return;
    const measure = (w: number, h: number) =>
      setSize({ w: Math.max(300, w), h: Math.max(200, h) });
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]!.contentRect;
      measure(r.width, r.height);
    });
    ro.observe(stageRef.current);
    // Immediate measurement so the first paint after mount is full-size.
    const rect = stageRef.current.getBoundingClientRect();
    measure(rect.width, rect.height);
    return () => ro.disconnect();
  }, [hasStage]);

  /**
   * Selection-pulse bookkeeping: every time the selected element changes to
   * something non-null, bump a counter so the ElementMarker's halo SMIL
   * re-mounts and replays. Without this, opening another file or
   * round-tripping the same id wouldn't re-trigger the animation.
   */
  const [pulseTick, setPulseTick] = useState(0);
  const lastSelectionRef = useRef<string | null>(null);
  useEffect(() => {
    if (selectedId !== lastSelectionRef.current) {
      lastSelectionRef.current = selectedId;
      if (selectedId) setPulseTick((n) => n + 1);
    }
  }, [selectedId]);

  const view = useMemo(
    () => buildView(project.elements, project.sections, solveResult, selectedProfileIndex, size, baselineResult, viewport),
    [project.elements, project.sections, solveResult, selectedProfileIndex, size, baselineResult, viewport],
  );

  /**
   * Clamp a proposed window so the user can't zoom OUT past the full-network
   * fit. If the proposed window is as wide AND as tall as the fit, snap back
   * to fit (null = auto-fit). Otherwise cap each axis span at the fit span,
   * keeping the window centered. (No inner limit — zoom in as far as you like.)
   */
  const clampOut = (vp: Viewport): Viewport | null => {
    const f = view.fit;
    const fitW = f.xHi - f.xLo;
    const fitH = f.yHi - f.yLo;
    let { xLo, xHi, yLo, yHi } = vp;
    if (xHi - xLo >= fitW && yHi - yLo >= fitH) return null;
    if (xHi - xLo > fitW) {
      const c = (xLo + xHi) / 2;
      xLo = c - fitW / 2;
      xHi = c + fitW / 2;
    }
    if (yHi - yLo > fitH) {
      const c = (yLo + yHi) / 2;
      yLo = c - fitH / 2;
      yHi = c + fitH / 2;
    }
    return { xLo, xHi, yLo, yHi };
  };

  /**
   * Wheel zoom toward the cursor. We work in data units: convert the
   * cursor's pixel position to data coords, scale the window around it,
   * and commit a new viewport. First wheel event seeds the viewport from
   * the current auto-fit window so zooming is continuous.
   */
  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cur: Viewport = viewport ?? {
      xLo: view.xMin,
      xHi: view.xMax,
      yLo: view.yMin,
      yHi: view.yMax,
    };
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const dataX = view.pxToX(px);
    const dataY = view.pxToY(py);
    // Zoom factor: wheel up (negative deltaY) zooms in.
    const factor = e.deltaY < 0 ? 0.85 : 1 / 0.85;
    const next: Viewport = {
      xLo: dataX - (dataX - cur.xLo) * factor,
      xHi: dataX + (cur.xHi - dataX) * factor,
      yLo: dataY - (dataY - cur.yLo) * factor,
      yHi: dataY + (cur.yHi - dataY) * factor,
    };
    setViewport(clampOut(next));
  };

  /** Begin a background pan when the user presses on empty canvas. */
  const onBackgroundPointerDown = (e: React.PointerEvent) => {
    // Middle-button pans anywhere; left-button pans only when the press
    // lands on the chart background (the frame <rect> or the <svg> itself)
    // so element markers and clickable pipe polygons keep their clicks.
    const tag = (e.target as unknown as { tagName?: string }).tagName?.toLowerCase();
    const isBackground = tag === 'rect' || tag === 'svg';
    const wantPan = e.button === 1 || (e.button === 0 && isBackground);
    if (!wantPan) return;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cur: Viewport = viewport ?? {
      xLo: view.xMin,
      xHi: view.xMax,
      yLo: view.yMin,
      yHi: view.yMax,
    };
    panRef.current = { px: e.clientX, py: e.clientY, vp: cur };
    setPanning(true);
    (e.currentTarget as unknown as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onBackgroundPointerMove = (e: React.PointerEvent) => {
    const p = panRef.current;
    if (!p) return;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Convert the pixel delta to a data delta using the grabbed window.
    const innerW = Math.max(1, size.w - view.pad.l - view.pad.r);
    const innerH = Math.max(1, view.svgHeight - view.pad.t - view.pad.b);
    const dxData = ((e.clientX - p.px) / innerW) * (p.vp.xHi - p.vp.xLo);
    const dyData = ((e.clientY - p.py) / innerH) * (p.vp.yHi - p.vp.yLo);
    // Dragging right should move the content right → window shifts left.
    setViewport({
      xLo: p.vp.xLo - dxData,
      xHi: p.vp.xHi - dxData,
      yLo: p.vp.yLo + dyData, // screen Y is inverted vs data Y
      yHi: p.vp.yHi + dyData,
    });
  };

  const onBackgroundPointerUp = (e: React.PointerEvent) => {
    panRef.current = null;
    setPanning(false);
    (e.currentTarget as unknown as HTMLElement).releasePointerCapture?.(e.pointerId);
  };

  const resetView = () => setViewport(null);

  /** Zoom by a factor around the current window center (button controls). */
  const zoomBy = (factor: number) => {
    const cur: Viewport = viewport ?? {
      xLo: view.xMin,
      xHi: view.xMax,
      yLo: view.yMin,
      yHi: view.yMax,
    };
    const cx = (cur.xLo + cur.xHi) / 2;
    const cy = (cur.yLo + cur.yHi) / 2;
    setViewport(
      clampOut({
        xLo: cx - (cx - cur.xLo) * factor,
        xHi: cx + (cur.xHi - cx) * factor,
        yLo: cy - (cy - cur.yLo) * factor,
        yHi: cy + (cur.yHi - cy) * factor,
      }),
    );
  };

  /**
   * Convert a pointer event's clientX/Y to SVG-local pixel coordinates.
   * Uses the SVG's bounding rect so it works regardless of scroll / zoom.
   */
  const eventToSvgPx = (evt: { clientX: number; clientY: number }): { px: number; py: number } | null => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { px: evt.clientX - rect.left, py: evt.clientY - rect.top };
  };

  /**
   * Track total pointer-movement distance from the down event so we can
   * distinguish a click (no motion) from a drag (≥ DRAG_THRESHOLD pixels).
   */
  const dragStartRef = useRef<{ px: number; py: number; moved: boolean } | null>(null);

  const onMarkerPointerDown = (elementId: string, evt: React.PointerEvent) => {
    evt.stopPropagation();
    evt.preventDefault();
    const sp = eventToSvgPx(evt);
    if (!sp) return;
    (evt.currentTarget as unknown as HTMLElement).setPointerCapture?.(evt.pointerId);
    dragStartRef.current = { px: sp.px, py: sp.py, moved: false };
    setDrag({ elementId, px: sp.px, py: sp.py });
  };

  const onMarkerPointerMove = (evt: React.PointerEvent) => {
    if (!drag || !dragStartRef.current) return;
    const sp = eventToSvgPx(evt);
    if (!sp) return;
    const start = dragStartRef.current;
    const dist = Math.hypot(sp.px - start.px, sp.py - start.py);
    if (dist >= DRAG_THRESHOLD) start.moved = true;
    setDrag({ elementId: drag.elementId, px: sp.px, py: sp.py });
  };

  const onMarkerPointerUp = (evt: React.PointerEvent) => {
    if (!drag || !dragStartRef.current) return;
    (evt.currentTarget as unknown as HTMLElement).releasePointerCapture?.(evt.pointerId);
    const start = dragStartRef.current;
    const id = drag.elementId;
    if (!start.moved) {
      // Treat as a click — toggle selection without mutating geometry.
      select(id === selectedId ? null : id);
    } else {
      // Drag commit. Snap-to-grid kicks in if enabled (Shift bypasses).
      const cfg = { enabled: snapEnabled, spacing: snapSpacing };
      const station = applySnap(view.pxToX(drag.px), cfg, evt.shiftKey);
      const invert = applySnap(view.pxToY(drag.py), cfg, evt.shiftKey);
      updateElement(id, { station, invert });
    }
    dragStartRef.current = null;
    setDrag(null);
  };

  if (project.elements.length === 0) {
    return (
      <div className="h-full w-full flex items-center justify-center text-surface-700">
        <div className="text-center max-w-md p-8 space-y-2">
          <div className="text-sm uppercase tracking-wide font-semibold">Empty network</div>
          <p className="text-xs">
            Build one from scratch with the <span className="font-semibold">+ Add</span> buttons
            in the left panel — start with a channel section, then drop a{' '}
            <span className="font-mono">SO</span> (system outlet) and{' '}
            <span className="font-mono">SH</span> (headworks) and connect them with reaches.
          </p>
          <p className="text-xs">
            Or use <span className="font-semibold">Open .wsw…</span> in the top bar to load an
            existing WSPG file.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full w-full flex flex-col bg-surface-50">
      <Header
        title={project.title[0] || '(untitled)'}
        elementCount={project.elements.length}
        sectionCount={project.sections.length}
        dialect={project.dialect ?? 'CFS-ft'}
        hasResult={!!solveResult && solveResult.profiles.length > 0}
        profiles={project.profiles}
        selectedProfileIndex={selectedProfileIndex}
        onSelectProfile={selectProfile}
        hidden={hiddenLayers}
        onToggleLayer={toggleLayer}
      />
      <div ref={stageRef} className="relative flex-1 min-h-0">
        <svg
          ref={svgRef}
          width={size.w}
          height={view.svgHeight}
          viewBox={`0 0 ${size.w} ${view.svgHeight}`}
          className={`block touch-none ${panning ? 'cursor-grabbing' : ''}`}
          onWheel={onWheel}
          onPointerDown={onBackgroundPointerDown}
          onPointerMove={onBackgroundPointerMove}
          onPointerUp={onBackgroundPointerUp}
          onContextMenu={(evt) => {
            // Marker right-clicks call stopPropagation in their own handler,
            // so this only fires on empty canvas space. Convert click coords
            // to (station, invert) via the inverse view transform — the
            // new element will land where the user clicked.
            const rect = svgRef.current?.getBoundingClientRect();
            if (!rect) return;
            evt.preventDefault();
            const px = evt.clientX - rect.left;
            const py = evt.clientY - rect.top;
            setContextMenu({
              kind: 'canvas',
              x: evt.clientX,
              y: evt.clientY,
              station: Math.round(view.pxToX(px) * 100) / 100,
              invert: Math.round(view.pxToY(py) * 100) / 100,
            });
          }}
        >
          <Axes view={view} />

          {/* Clip all data layers to the plot rectangle so lines, crowns and
              labels never spill outside the axes (e.g. when zoomed/panned or
              when a conduit crown rises past the fit margin). The axis frame
              and tick labels live in <Axes> and are intentionally NOT clipped. */}
          <defs>
            <clipPath id="wspgx-plot-clip">
              <rect
                x={view.pad.l}
                y={view.pad.t}
                width={Math.max(0, size.w - view.pad.l - view.pad.r)}
                height={Math.max(0, view.svgHeight - view.pad.t - view.pad.b)}
              />
            </clipPath>
          </defs>
          <g clipPath="url(#wspgx-plot-clip)">

          {/* Pipe crown / conduit soffit — one dashed segment per closed
              conduit, parallel to the invert at +height across the full
              reach. Drawn per-segment (not one polyline) so a covered box
              or pipe shows its top over its whole length, including the
              span next to a boundary element. */}
          {!layerOff('crown') && view.crownSegments.map((c, i) => (
            <line
              key={`crown-${i}`}
              x1={c.ax}
              y1={c.ay}
              x2={c.bx}
              y2={c.by}
              stroke="#a3a3a3"
              strokeWidth={1}
              strokeDasharray="2 3"
              pointerEvents="none"
            />
          ))}

          {/* Surveyed ground / cover elevation — separate from crown so the
              user can see both when the conduit is buried. Drawn in earth
              brown with a slightly thicker stroke. */}
          {!layerOff('ground') && view.ground.length > 1 && (
            <polyline
              fill="none"
              stroke="#92400e"
              strokeWidth={1.25}
              strokeDasharray="4 2"
              points={view.ground.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          )}

          {/* Junction structure bars — vertical line at each JX station
              spanning invert→crown of the upstream conduit. Makes the JX
              visually distinct from a plain reach connection. */}
          {!layerOff('junction') && view.junctionBars.map((j, i) => (
            <g key={`jx-bar-${i}`} pointerEvents="none">
              <line
                x1={j.x}
                x2={j.x}
                y1={j.yInvert}
                y2={j.yCrown}
                stroke="#7c3aed"
                strokeWidth={2}
                opacity={0.6}
              />
              {/* Cap rectangle so the structure reads as a manhole box.
                  Width is fixed in screen-pixels (a real-world width isn't
                  in the data model). */}
              <rect
                x={j.x - 4}
                y={j.yCrown - 2}
                width={8}
                height={4}
                fill="#7c3aed"
                opacity={0.7}
              />
            </g>
          ))}

          {/* Headwall bars — boundary elements (SH/SO) drawn as a vertical
              wall from invert up to ground (or crown fallback), in the
              element's brand color. Matches the JX bar convention so the
              user reads each terminal as a structure rather than a point.
              Also draws a triangular footing at the base:
                - SH (headworks, upstream end): a "heel" extending AWAY
                  from the channel (to the right, higher station side)
                - SO (outlet, downstream end): a "toe" extending AWAY from
                  the channel (to the left, lower station side)
              The footing direction is inferred by comparing each element's
              station to the project mean — terminals on the high side get
              the heel pointing right; low-side terminals get the toe
              pointing left. Falls back to SH=right, SO=left otherwise. */}
          {!layerOff('structures') &&
            view.headwallBars.map((h, i) => (
              <g key={`hw-bar-${i}`} pointerEvents="none">
                {/* Vertical wall from invert to ground (mirrors the JX bar
                    convention). The terminal glyph marker is drawn by the
                    markers loop — no extra footing triangle here. */}
                <line
                  x1={h.x}
                  x2={h.x}
                  y1={h.yInvert}
                  y2={h.yTop}
                  stroke={h.color}
                  strokeWidth={2.5}
                  opacity={0.75}
                />
                {/* Cap rectangle at the top of the wall */}
                <rect x={h.x - 6} y={h.yTop - 3} width={12} height={5} fill={h.color} opacity={0.8} />
              </g>
            ))}

          {/* Length labels — element-id + segment length at the midpoint
              of each length-bearing element's incoming segment. Drawn
              before HGL/EGL so those overlay if they're at the same
              elevation. */}
          {view.lengthLabels.map((lab, i) => (
            <g key={`len-${i}`} pointerEvents="none" transform={`translate(${lab.x},${lab.y})`}>
              <rect
                x={-(lab.text.length * 2.7 + 4)}
                y={-16}
                width={lab.text.length * 5.4 + 8}
                height={11}
                rx={2}
                fill="white"
                opacity={0.85}
                stroke="#cbd5e1"
                strokeWidth={0.5}
              />
              <text
                y={-7}
                fontSize={9}
                textAnchor="middle"
                className="fill-surface-700 select-none"
              >
                {lab.text}
              </text>
            </g>
          ))}

          {/* Invert profile */}
          {!layerOff('invert') && (
            <polyline
              fill="none"
              stroke="#475569"
              strokeWidth={1.75}
              points={view.invert.map((p) => `${p.x},${p.y}`).join(' ')}
              pointerEvents="none"
            />
          )}

          {/* Clickable reach hit-zones + visible pipe body. For each pair of
              consecutive elements we draw a filled polygon covering the
              conduit cross-section between invert and crown (or a fixed
              fallback height for open channels). The polygon is:
                  - light blue tinted when the element is selected
                  - transparent otherwise (still grabs clicks via the fill)
              Clicking anywhere inside the pipe body — invert, crown, or
              middle — selects the upstream-side element. We render even
              when the upstream element is a boundary kind (SH/SO/WE/etc.)
              so EVERY visible pipe is clickable; the click just selects
              whichever element terminates that segment. */}
          {view.invert.slice(1).map((p, i) => {
            const el = p.el;
            const a = view.invert[i]!;
            const b = p;
            const isSel = el.id === selectedId;
            // Pull crown y at each station via the parallel `crownByIdx`
            // array. For open channels (null entry) we fall back to a fixed
            // pixel offset above the invert so the hit zone is still big
            // enough to be clickable.
            const ca = view.crownByIdx[i];
            const cb = view.crownByIdx[i + 1];
            const yCrownA = ca ? ca.y : a.y - 18;
            const yCrownB = cb ? cb.y : b.y - 18;
            const polyPts = `${a.x},${a.y} ${b.x},${b.y} ${b.x},${yCrownB} ${a.x},${yCrownA}`;
            return (
              <polygon
                key={`reach-hit-${el.id}`}
                points={polyPts}
                fill={isSel ? '#0ea5e9' : 'rgba(0,0,0,0.001)'}
                fillOpacity={isSel ? 0.18 : 1}
                stroke={isSel ? '#0284c7' : 'none'}
                strokeWidth={isSel ? 1.5 : 0}
                style={{ cursor: 'pointer' }}
                onClick={(evt) => {
                  evt.stopPropagation();
                  select(isSel ? null : el.id);
                }}
                onContextMenu={(evt) => {
                  evt.preventDefault();
                  evt.stopPropagation();
                  setContextMenu({
                    kind: 'element',
                    x: evt.clientX,
                    y: evt.clientY,
                    elementId: el.id,
                  });
                }}
              >
                <title>{`${el.kind} ${el.id} — click to select`}</title>
              </polygon>
            );
          })}

          {/* Highlighted reach — the segment ending at the selected element
              when that element is length-bearing (R, JX, TS). Drawn as an
              accent-colored overlay so the base invert polyline stays visible. */}
          {(() => {
            if (!selectedId) return null;
            const idx = view.invert.findIndex((p) => p.el.id === selectedId);
            if (idx <= 0) return null;
            const el = view.invert[idx]!.el;
            if (el.kind !== 'R' && el.kind !== 'JX' && el.kind !== 'TS') return null;
            const a = view.invert[idx - 1]!;
            const b = view.invert[idx]!;
            return (
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="#0ea5e9"
                strokeWidth={4}
                strokeLinecap="round"
                pointerEvents="none"
              />
            );
          })()}

          {/* Baseline ghost lines (comparison mode) — drawn UNDER the live
              HGL/EGL in muted tones so the current solve stays prominent. */}
          {!layerOff('hgl') && view.baselineHgl.length > 1 && (
            <polyline
              fill="none"
              stroke="#0ea5e9"
              strokeWidth={2.5}
              strokeOpacity={0.25}
              strokeLinecap="round"
              points={view.baselineHgl.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          )}
          {!layerOff('egl') && view.baselineEgl.length > 1 && (
            <polyline
              fill="none"
              stroke="#dc2626"
              strokeWidth={2.5}
              strokeOpacity={0.2}
              strokeLinecap="round"
              points={view.baselineEgl.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          )}

          {/* HGL — water surface / piezometric */}
          {!layerOff('hgl') && view.hgl.length > 1 && (
            <polyline
              fill="none"
              stroke="#0ea5e9"
              strokeWidth={1.75}
              points={view.hgl.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          )}

          {/* EGL — energy grade line */}
          {!layerOff('egl') && view.egl.length > 1 && (
            <polyline
              fill="none"
              stroke="#dc2626"
              strokeWidth={1.25}
              strokeDasharray="4 2"
              points={view.egl.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          )}

          {/* Critical depth reference (Dc) — purple dashed.
              Engineer-useful: where HGL crosses Dc, flow regime changes. */}
          {!layerOff('dc') && view.dc.length > 1 && (
            <polyline
              fill="none"
              stroke="#a855f7"
              strokeWidth={1}
              strokeDasharray="2 3"
              points={view.dc.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          )}

          {/* Normal depth reference (Dn) — green dashed.
              HGL above Dn = subcritical, below = supercritical. */}
          {!layerOff('dn') && view.dn.length > 1 && (
            <polyline
              fill="none"
              stroke="#16a34a"
              strokeWidth={1}
              strokeDasharray="2 3"
              points={view.dn.map((p) => `${p.x},${p.y}`).join(' ')}
            />
          )}

          {/* Element markers — render the dragged one at the cursor's
              live pixel position; everything else stays anchored to its
              data position. */}
          {view.markers.map((p) => {
            // A reach (R) is the channel itself, not a point structure — it's
            // represented by the invert + crown line and selectable via its
            // clickable pipe body, so we don't draw a node marker for it.
            if (p.el.kind === 'R') return null;
            // Honour the legend layer toggles for the marker groups.
            const k = p.el.kind;
            if ((k === 'SO' || k === 'SH') && layerOff('structures')) return null;
            if (k === 'JX' && layerOff('junction')) return null;
            if ((k === 'WE' || k === 'WX' || k === 'BE' || k === 'BX') && layerOff('wallbridge')) return null;
            const isBeingDragged = drag?.elementId === p.el.id;
            const renderX = isBeingDragged ? drag!.px : p.x;
            const renderY = isBeingDragged ? drag!.py : p.y;
            return (
              <ElementMarker
                key={p.el.id}
                x={renderX}
                y={renderY}
                el={p.el}
                selected={p.el.id === selectedId}
                dragging={isBeingDragged}
                pulseTick={pulseTick}
                onPointerDown={(evt) => onMarkerPointerDown(p.el.id, evt)}
                onPointerMove={onMarkerPointerMove}
                onPointerUp={onMarkerPointerUp}
                onContextMenu={(evt) => {
                  evt.preventDefault();
                  evt.stopPropagation();
                  setContextMenu({
                    kind: 'element',
                    x: evt.clientX,
                    y: evt.clientY,
                    elementId: p.el.id,
                  });
                }}
              />
            );
          })}
          </g>
        </svg>

        {/* Zoom controls — overlaid top-left as an opaque floating toolbar
            (solid background + shadow so chart content never bleeds through
            the gaps). Wheel zooms toward the cursor; drag the empty
            background (or middle-drag) to pan. */}
        <div className="absolute top-2 left-2 z-10 flex flex-col items-stretch gap-1 text-xs bg-white border border-surface-200 rounded-md shadow-sm p-1">
          <button
            type="button"
            onClick={() => zoomBy(0.8)}
            title="Zoom in"
            className="h-7 rounded border border-surface-300 bg-white hover:bg-surface-100 text-surface-700"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1 / 0.8)}
            title="Zoom out"
            className="h-7 rounded border border-surface-300 bg-white hover:bg-surface-100 text-surface-700"
          >
            −
          </button>
          <button
            type="button"
            onClick={resetView}
            disabled={!viewport}
            title="Fit the whole network in view"
            className={`px-2 h-7 rounded border ${
              viewport
                ? 'border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100'
                : 'border-surface-200 bg-white text-surface-400 cursor-default'
            }`}
          >
            Fit
          </button>
        </div>
      </div>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          items={
            contextMenu.kind === 'element'
              ? buildMarkerMenu(contextMenu.elementId, duplicateElement, deleteElement, select)
              : buildAddElementMenu(contextMenu.station, contextMenu.invert, addElement, project.sections.length === 0)
          }
        />
      )}
    </div>
  );
}

function buildMarkerMenu(
  id: string,
  duplicate: (id: string) => string | null,
  remove: (id: string) => void,
  select: (id: string | null) => void,
): ContextMenuItem[] {
  return [
    {
      label: 'Select',
      onSelect: () => select(id),
    },
    {
      label: 'Duplicate',
      hint: 'Ctrl+D',
      onSelect: () => duplicate(id),
      title: 'Clone this element with a fresh id, nudged slightly so it doesn’t overlap',
    },
    {
      label: 'Delete',
      hint: 'Del',
      destructive: true,
      onSelect: () => remove(id),
    },
  ];
}

/**
 * "Add element here" menu — one entry per kind, all dropped at the
 * right-click position (station + invert pre-filled from the cursor).
 * Disabled entirely when there are no channel sections defined, because
 * every element needs a sectionId to reference.
 */
function buildAddElementMenu(
  station: number,
  invert: number,
  add: (
    kind: import('@/domain/elements').ElementKind,
    overrides?: Partial<{ station: number; invert: number; planX: number; planY: number }>,
  ) => string | null,
  noSectionsYet: boolean,
): ContextMenuItem[] {
  const kinds: Array<{ kind: import('@/domain/elements').ElementKind; label: string }> = [
    { kind: 'SO', label: 'SO — System Outlet' },
    { kind: 'SH', label: 'SH — System Headworks' },
    { kind: 'R', label: 'R — Reach' },
    { kind: 'JX', label: 'JX — Junction' },
    { kind: 'TS', label: 'TS — Transition' },
    { kind: 'WE', label: 'WE — Wall Entrance' },
    { kind: 'WX', label: 'WX — Wall Exit' },
    { kind: 'BE', label: 'BE — Bridge Entrance' },
    { kind: 'BX', label: 'BX — Bridge Exit' },
  ];
  return kinds.map((k) => ({
    label: `Add ${k.label}`,
    disabled: noSectionsYet,
    title: noSectionsYet ? 'Add a channel section first (left panel)' : undefined,
    onSelect: () => add(k.kind, { station, invert }),
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Header (title block + legend)
// ─────────────────────────────────────────────────────────────────────────────

function Header({
  title,
  elementCount,
  sectionCount,
  dialect,
  hasResult,
  profiles,
  selectedProfileIndex,
  onSelectProfile,
  hidden,
  onToggleLayer,
}: {
  title: string;
  elementCount: number;
  sectionCount: number;
  dialect: string;
  hasResult: boolean;
  profiles: import('@/domain/project').ProfileSpec[];
  selectedProfileIndex: number;
  onSelectProfile: (i: number) => void;
  hidden: Set<LayerKey>;
  onToggleLayer: (k: LayerKey) => void;
}) {
  return (
    <div className="px-4 py-2 border-b border-surface-200 bg-white">
      <div className="flex items-baseline justify-between flex-wrap gap-x-6 gap-y-1">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-surface-900 truncate">{title}</div>
          <div className="text-[11px] text-surface-700 mt-0.5">
            {elementCount} elements · {sectionCount} channel section
            {sectionCount === 1 ? '' : 's'} · dialect {dialect}
            {!hasResult && (
              <span className="ml-2 italic text-surface-500">
                — Run the solver to draw HGL / EGL
              </span>
            )}
          </div>
        </div>
        <Legend hasResult={hasResult} hidden={hidden} onToggle={onToggleLayer} />
      </div>
      {profiles.length > 1 && (
        <ProfileTabs
          profiles={profiles}
          selectedIndex={selectedProfileIndex}
          onSelect={onSelectProfile}
        />
      )}
    </div>
  );
}

function ProfileTabs({
  profiles,
  selectedIndex,
  onSelect,
}: {
  profiles: import('@/domain/project').ProfileSpec[];
  selectedIndex: number;
  onSelect: (i: number) => void;
}) {
  return (
    <div className="flex items-center gap-1 mt-2 text-[11px]">
      <span className="text-surface-700 mr-1">Profile:</span>
      {profiles.map((p, i) => (
        <button
          key={i}
          onClick={() => onSelect(i)}
          className={[
            'px-2 py-0.5 rounded border',
            i === selectedIndex
              ? 'border-accent-500 bg-accent-50 text-accent-700 font-semibold'
              : 'border-surface-200 bg-white hover:bg-surface-50 text-surface-700',
          ].join(' ')}
          title={`qFactor = ${p.qFactor}${p.qAtSH !== undefined ? `, qAtSH = ${p.qAtSH}` : ''}`}
        >
          {i + 1} <span className="text-surface-500 font-normal">×{p.qFactor.toFixed(2)}</span>
        </button>
      ))}
    </div>
  );
}

/** Layer keys toggled via the legend. */
export type LayerKey =
  | 'invert'
  | 'crown'
  | 'ground'
  | 'hgl'
  | 'egl'
  | 'dc'
  | 'dn'
  | 'structures'
  | 'junction'
  | 'wallbridge';

function Legend({
  hasResult,
  hidden,
  onToggle,
}: {
  hasResult: boolean;
  hidden: Set<LayerKey>;
  onToggle: (k: LayerKey) => void;
}) {
  return (
    <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-[11px] text-surface-700">
      <LegendLine label="Invert" stroke="#475569" layerKey="invert" hidden={hidden} onToggle={onToggle} />
      <LegendLine label="Pipe crown" stroke="#a3a3a3" dashed layerKey="crown" hidden={hidden} onToggle={onToggle} />
      <LegendLine label="Ground" stroke="#92400e" dashed layerKey="ground" hidden={hidden} onToggle={onToggle} />
      <LegendLine label="HGL" stroke="#0ea5e9" muted={!hasResult} layerKey="hgl" hidden={hidden} onToggle={onToggle} />
      <LegendLine label="EGL" stroke="#dc2626" dashed muted={!hasResult} layerKey="egl" hidden={hidden} onToggle={onToggle} />
      <LegendLine label="Dc" stroke="#a855f7" dashed muted={!hasResult} layerKey="dc" hidden={hidden} onToggle={onToggle} />
      <LegendLine label="Dn" stroke="#16a34a" dashed muted={!hasResult} layerKey="dn" hidden={hidden} onToggle={onToggle} />
      <LegendMarker label="Outlet / Headworks" kinds={['SO', 'SH']} layerKey="structures" hidden={hidden} onToggle={onToggle} />
      <LegendMarker label="Junction" kinds={['JX', 'TS']} layerKey="junction" hidden={hidden} onToggle={onToggle} />
      <LegendMarker label="Wall / Bridge" kinds={['WE', 'BE']} layerKey="wallbridge" hidden={hidden} onToggle={onToggle} />
    </div>
  );
}

function LegendLine({
  label,
  stroke,
  dashed,
  muted,
  layerKey,
  hidden,
  onToggle,
}: {
  label: string;
  stroke: string;
  dashed?: boolean;
  muted?: boolean;
  layerKey: LayerKey;
  hidden: Set<LayerKey>;
  onToggle: (k: LayerKey) => void;
}) {
  const off = hidden.has(layerKey);
  return (
    <button
      type="button"
      onClick={() => onToggle(layerKey)}
      title={`${off ? 'Show' : 'Hide'} ${label}`}
      className={`inline-flex items-center gap-1.5 cursor-pointer hover:opacity-80 ${off ? 'opacity-30 line-through' : muted ? 'opacity-40' : ''}`}
    >
      <svg width={20} height={6}>
        <line
          x1={0}
          x2={20}
          y1={3}
          y2={3}
          stroke={stroke}
          strokeWidth={1.75}
          strokeDasharray={dashed ? '4 2' : undefined}
        />
      </svg>
      <span>{label}</span>
    </button>
  );
}

function LegendMarker({
  label,
  kinds,
  layerKey,
  hidden,
  onToggle,
}: {
  label: string;
  kinds: Element['kind'][];
  layerKey: LayerKey;
  hidden: Set<LayerKey>;
  onToggle: (k: LayerKey) => void;
}) {
  const off = hidden.has(layerKey);
  return (
    <button
      type="button"
      onClick={() => onToggle(layerKey)}
      title={`${off ? 'Show' : 'Hide'} ${label}`}
      className={`inline-flex items-center gap-1.5 cursor-pointer hover:opacity-80 ${off ? 'opacity-30 line-through' : ''}`}
    >
      <span className="inline-flex items-center gap-0.5">
        {kinds.map((k) => (
          <img key={k} src={ELEMENT_ICON_DATA[k]} alt="" className="h-[21px] w-auto" />
        ))}
      </span>
      <span>{label}</span>
    </button>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// View geometry
// ─────────────────────────────────────────────────────────────────────────────

interface Pt {
  x: number;
  y: number;
}

interface MarkerPt extends Pt {
  el: Element;
}

interface View {
  w: number;
  svgHeight: number;
  pad: { l: number; r: number; t: number; b: number };
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  invert: MarkerPt[];
  /**
   * Crown / soffit of closed conduits — invert + maxDepth wherever the
   * section has a finite cover (pipes, covered trap, covered irregular).
   * Drawn as a dashed gray line so the user can see the conduit "tube"
   * at a glance. Open channels are unbounded → no entry here.
   */
  crown: Pt[];
  /**
   * Crown points indexed parallel to `invert` (one entry per element,
   * `null` where the section is open / has no finite cover). Lets the
   * reach hit-test polygon look up the crown for a specific element
   * without a Map lookup.
   */
  crownByIdx: (Pt | null)[];
  /**
   * Crown drawn as one segment per closed conduit (R/JX/TS), parallel to
   * the invert at +maxDepth across the full reach. Replaces the single
   * connected polyline so a covered box / pipe shows its top across its
   * whole length, even next to a boundary element.
   */
  crownSegments: Array<{ ax: number; ay: number; bx: number; by: number }>;
  /**
   * Surveyed ground / cover elevation — element.groundElev where supplied.
   * Distinct from `crown`: the previous build conflated them and ground
   * elevation silently overwrote the pipe top, hiding the conduit cover.
   */
  ground: Pt[];
  /**
   * Per-element midpoint labels showing length-bearing element extents
   * (R, JX, TS). Position is the segment midpoint between the previous
   * element and this one; label text includes element id + length.
   */
  lengthLabels: Array<{ x: number; y: number; text: string; el: Element }>;
  /**
   * Junction structure rectangles — for JX elements, a vertical bar
   * spanning invert→crown at the JX station, plus the manhole-count text
   * if the JX has manholes (currently always 0 for JX, but reaches use
   * the manholes count — kept here for forward-compat).
   */
  junctionBars: Array<{
    x: number;
    yInvert: number;
    yCrown: number;
    el: Element;
  }>;
  /**
   * Headwall bars for boundary elements (SH headworks, SO outlet). Same
   * idea as junctionBars but extends from invert up to ground (or crown
   * fallback) and is colored to match the marker.
   */
  headwallBars: Array<{
    x: number;
    yInvert: number;
    yTop: number;
    color: string;
    stroke: string;
    el: Element;
  }>;
  hgl: Pt[];
  egl: Pt[];
  /** Ghosted baseline HGL/EGL for comparison mode (empty when no baseline). */
  baselineHgl: Pt[];
  baselineEgl: Pt[];
  /** Critical-depth reference line — invert + Dc per profile point. */
  dc: Pt[];
  /** Normal-depth reference line — invert + Dn per profile point (where Dn defined). */
  dn: Pt[];
  markers: MarkerPt[];
  /** Natural auto-fit window (whole network + margins). The zoom-out limit. */
  fit: Viewport;
  xToPx: (x: number) => number;
  yToPx: (y: number) => number;
  /** Inverse projections — needed by the drag handler. */
  pxToX: (px: number) => number;
  pxToY: (py: number) => number;
}

/** Explicit data window for zoom/pan; null = auto-fit to the network. */
export interface Viewport {
  xLo: number;
  xHi: number;
  yLo: number;
  yHi: number;
}

function buildView(
  elements: Element[],
  sections: import('@/domain/channels').ChannelSection[],
  solveResult: import('@/engine/solver').SolveResult | null,
  selectedProfileIndex: number,
  size: { w: number; h: number },
  baselineResult?: import('@/engine/solver').SolveResult | null,
  viewport?: Viewport | null,
): View {
  // SVG fills available height minus header (~56px). Container pre-computes
  // for us via flex.
  const svgHeight = Math.max(200, size.h);
  // Bottom pad reserves room for X-tick station labels (line 1) and the
  // "Station" axis label (line 2) below them.
  const pad = { l: 60, r: 16, t: 12, b: 44 };
  const sectionMap = new Map(sections.map((s) => [s.id, s]));

  const stations = elements.map((e) => e.station);
  const inverts = elements.map((e) => e.invert);
  // Collected separately so the Y-range fit considers both, but rendering
  // can use distinct line styles for each.
  const crownElevs: number[] = [];
  const groundElevs: number[] = [];
  for (const el of elements) {
    const s = sectionMap.get(el.sectionId);
    if (s) {
      try {
        const dMax = geometryFor(s).maxDepth();
        if (isFinite(dMax)) crownElevs.push(el.invert + dMax);
      } catch {
        // Bad section — skip in the chart; the diagnostics panel will surface it.
      }
    }
    if (el.groundElev !== undefined) groundElevs.push(el.groundElev);
  }

  // Use the user-selected profile (clamped to available index).
  const idx = Math.max(
    0,
    Math.min(selectedProfileIndex, (solveResult?.profiles.length ?? 1) - 1),
  );
  const profilePoints = solveResult?.profiles[idx]?.points ?? [];
  const hglElevs = profilePoints.map((p) => p.HGL);
  const eglElevs = profilePoints.map((p) => p.EGL);

  const allY = [...inverts, ...crownElevs, ...groundElevs, ...hglElevs, ...eglElevs];
  const yMin = Math.min(...allY);
  const yMax = Math.max(...allY);
  const xMin = Math.min(...stations);
  const xMax = Math.max(...stations);

  // Natural auto-fit bounds (the whole network + margins). Always computed
  // so the component can use them as the zoom-out limit and the Fit target.
  const yRange = Math.max(1e-6, yMax - yMin);
  const xRange = Math.max(1e-6, xMax - xMin);
  const fit: Viewport = {
    xLo: xMin - xRange * 0.02,
    xHi: xMax + xRange * 0.02,
    yLo: yMin - yRange * 0.1,
    yHi: yMax + yRange * 0.15,
  };
  // Actual window — the explicit zoom/pan viewport if set, else the fit.
  const yLo = viewport ? viewport.yLo : fit.yLo;
  const yHi = viewport ? viewport.yHi : fit.yHi;
  const xLo = viewport ? viewport.xLo : fit.xLo;
  const xHi = viewport ? viewport.xHi : fit.xHi;

  const innerW = Math.max(1, size.w - pad.l - pad.r);
  const innerH = Math.max(1, svgHeight - pad.t - pad.b);
  const xToPx = (x: number): number => pad.l + ((x - xLo) / (xHi - xLo)) * innerW;
  const yToPx = (y: number): number => pad.t + (1 - (y - yLo) / (yHi - yLo)) * innerH;
  const pxToX = (px: number): number => xLo + ((px - pad.l) / innerW) * (xHi - xLo);
  const pxToY = (py: number): number => yLo + (1 - (py - pad.t) / innerH) * (yHi - yLo);

  const invert: MarkerPt[] = elements.map((el) => ({
    x: xToPx(el.station),
    y: yToPx(el.invert),
    el,
  }));

  // Crown of the closed conduit (invert + maxDepth). Open channels are
  // unbounded — they get no entry here, so the resulting polyline naturally
  // breaks where the user transitions to an open section.
  //
  // We also build a parallel `crownByIdx` array (one entry per element,
  // null where the section is open) so per-element hit-test polygons can
  // look up the crown without re-scanning.
  const crown: Pt[] = [];
  const crownByIdx: (Pt | null)[] = [];
  for (const el of elements) {
    const s = sectionMap.get(el.sectionId);
    let pt: Pt | null = null;
    if (s) {
      try {
        const dMax = geometryFor(s).maxDepth();
        if (isFinite(dMax)) {
          pt = { x: xToPx(el.station), y: yToPx(el.invert + dMax) };
          crown.push(pt);
        }
      } catch {
        // ignore — diagnostics surface bad sections elsewhere
      }
    }
    crownByIdx.push(pt);
  }

  // Crown SEGMENTS — one per consecutive element pair whose UPSTREAM element
  // has a closed section. Each segment parallels the invert at +maxDepth over
  // the full span (prev element → this element), using THIS element's section
  // (WSPG convention: an element's section is the conduit at its u/s end).
  // Drawing for EVERY pair — not just R/JX/TS — means the crown reaches the
  // boundary elements too: the final span into the headworks (SH) and the
  // first span out of the outlet (SO) show their conduit top. Zero-length
  // elements share a station with their neighbour, so their segment collapses
  // to a point and draws nothing.
  const crownSegments: Array<{ ax: number; ay: number; bx: number; by: number }> = [];
  for (let i = 1; i < elements.length; i++) {
    const el = elements[i]!;
    const s = sectionMap.get(el.sectionId);
    if (!s) continue;
    let dMax: number;
    try {
      dMax = geometryFor(s).maxDepth();
    } catch {
      continue;
    }
    if (!isFinite(dMax)) continue;
    const prev = elements[i - 1]!;
    crownSegments.push({
      ax: xToPx(prev.station),
      ay: yToPx(prev.invert + dMax),
      bx: xToPx(el.station),
      by: yToPx(el.invert + dMax),
    });
  }

  // Surveyed ground / cover. Drawn distinctly from crown so the user can
  // see both at the same station (common case: pipe with shallow cover).
  const ground: Pt[] = [];
  for (const el of elements) {
    if (el.groundElev !== undefined) {
      ground.push({ x: xToPx(el.station), y: yToPx(el.groundElev) });
    }
  }

  // Length labels — one per length-bearing element (R, JX, TS), positioned
  // at the midpoint of the segment connecting the previous element's
  // station to this one. The label shows the element id and the segment
  // length (always positive, defined as station_i − station_(i−1)).
  const lengthLabels: Array<{ x: number; y: number; text: string; el: Element }> = [];
  for (let i = 1; i < elements.length; i++) {
    const el = elements[i]!;
    if (el.kind !== 'R' && el.kind !== 'JX' && el.kind !== 'TS') continue;
    const prev = elements[i - 1]!;
    const len = Math.abs(el.station - prev.station);
    if (len === 0) continue;
    const xMid = xToPx((el.station + prev.station) / 2);
    const yMid = yToPx((el.invert + prev.invert) / 2);
    lengthLabels.push({
      x: xMid,
      y: yMid,
      text: `${el.kind} ${el.id} · L=${len.toFixed(1)}`,
      el,
    });
  }

  // Junction bars — a vertical line at each JX station from invert up to
  // the crown (or invert+maxDepth) of the upstream section, so the JX
  // structure is visually distinct from a plain reach connection.
  const junctionBars: Array<{ x: number; yInvert: number; yCrown: number; el: Element }> = [];
  for (const el of elements) {
    if (el.kind !== 'JX') continue;
    const s = sectionMap.get(el.sectionId);
    if (!s) continue;
    let dMax: number;
    try {
      dMax = geometryFor(s).maxDepth();
    } catch {
      continue;
    }
    if (!isFinite(dMax)) {
      // Open channel — fall back to ~5× normal-marker height so the
      // bar is still visible.
      dMax = (yMax - yMin) * 0.08;
    }
    junctionBars.push({
      x: xToPx(el.station),
      yInvert: yToPx(el.invert),
      yCrown: yToPx(el.invert + dMax),
      el,
    });
  }

  // Headwall bars — boundary elements (SH headworks, SO outlet) render
  // as a vertical wall from invert up to ground (or crown if ground isn't
  // supplied, falling back to a fixed offset). Matches the JX convention
  // but in the element's brand color so SH/SO read as terminal structures.
  const headwallBars: Array<{
    x: number;
    yInvert: number;
    yTop: number;
    color: string;
    stroke: string;
    el: Element;
  }> = [];
  for (const el of elements) {
    if (el.kind !== 'SH' && el.kind !== 'SO') continue;
    let topElev: number | undefined;
    if (el.groundElev !== undefined) {
      topElev = el.groundElev;
    } else {
      const s = sectionMap.get(el.sectionId);
      if (s) {
        try {
          const dMax = geometryFor(s).maxDepth();
          if (isFinite(dMax)) topElev = el.invert + dMax;
        } catch {
          /* skip */
        }
      }
    }
    if (topElev === undefined) {
      // No ground or finite crown — fall back to a fixed visual height
      // so the headwall is still drawn.
      topElev = el.invert + (yMax - yMin) * 0.1;
    }
    headwallBars.push({
      x: xToPx(el.station),
      yInvert: yToPx(el.invert),
      yTop: yToPx(topElev),
      color: el.kind === 'SH' ? '#ef4444' : '#10b981',
      stroke: el.kind === 'SH' ? '#7f1d1d' : '#065f46',
      el,
    });
  }

  const stationToPoint = new Map<number, ProfilePoint>();
  for (const p of profilePoints) stationToPoint.set(p.station, p);
  const orderedPoints = elements
    .map((el) => stationToPoint.get(el.station))
    .filter((p): p is ProfilePoint => !!p);
  const hgl = orderedPoints.map((p) => ({ x: xToPx(p.station), y: yToPx(p.HGL) }));
  const egl = orderedPoints.map((p) => ({ x: xToPx(p.station), y: yToPx(p.EGL) }));

  // Baseline overlay (comparison mode). Map the captured baseline's profile
  // points through the SAME coordinate transforms so the ghost lines line
  // up with the current solve. We index the baseline by the same selected
  // profile, clamped. Plotted by station directly (not element-ordered) so
  // it still renders even if the element list changed since capture.
  const baselineProfile =
    baselineResult?.profiles[
      Math.max(0, Math.min(selectedProfileIndex, baselineResult.profiles.length - 1))
    ];
  const baselinePts = (baselineProfile?.points ?? [])
    .slice()
    .sort((a, b) => a.station - b.station);
  const baselineHgl = baselinePts.map((p) => ({ x: xToPx(p.station), y: yToPx(p.HGL) }));
  const baselineEgl = baselinePts.map((p) => ({ x: xToPx(p.station), y: yToPx(p.EGL) }));
  // Critical depth reference: invert + Dc at each point where Dc is finite
  // and the point is in OPEN flow (Dc is meaningless in pressurised reaches).
  const dc = orderedPoints
    .filter((p) => p.Dc !== undefined && Number.isFinite(p.Dc) && p.flowMode === 'open')
    .map((p) => ({ x: xToPx(p.station), y: yToPx(p.invert + (p.Dc as number)) }));
  // Normal depth reference: invert + Dn at each point where Dn is defined.
  // Skipped on adverse-slope reaches (Dn undefined) and on pressurised
  // points (Dn isn't physical there).
  const dn = orderedPoints
    .filter((p) => p.Dn !== undefined && Number.isFinite(p.Dn) && p.flowMode === 'open')
    .map((p) => ({ x: xToPx(p.station), y: yToPx(p.invert + (p.Dn as number)) }));

  return {
    w: size.w,
    svgHeight,
    pad,
    xMin: xLo,
    xMax: xHi,
    yMin: yLo,
    yMax: yHi,
    invert,
    crown,
    crownByIdx,
    crownSegments,
    ground,
    lengthLabels,
    junctionBars,
    headwallBars,
    hgl,
    egl,
    baselineHgl,
    baselineEgl,
    dc,
    dn,
    markers: invert,
    fit,
    xToPx,
    yToPx,
    pxToX,
    pxToY,
  };
}

// =============================================================================
// Axes & ticks
// =============================================================================

function Axes({ view }: { view: View }) {
  const { pad, w, svgHeight: h } = view;
  const x0 = pad.l;
  const x1 = w - pad.r;
  const y0 = pad.t;
  const y1 = h - pad.b;

  const xTicks = niceTicks(view.xMin, view.xMax, 6);
  const yTicks = niceTicks(view.yMin, view.yMax, 5);

  return (
    <g>
      <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="white" stroke="#cbd5e1" strokeWidth={1} />
      {xTicks.map((t) => {
        const px = view.xToPx(t);
        return (
          <g key={`x${t}`}>
            <line x1={px} y1={y0} x2={px} y2={y1} stroke="#e2e8f0" strokeWidth={1} />
            <line x1={px} y1={y1} x2={px} y2={y1 + 4} stroke="#94a3b8" strokeWidth={1} />
            <text x={px} y={y1 + 16} fontSize={11} textAnchor="middle" className="fill-surface-900">
              {formatStation(t)}
            </text>
          </g>
        );
      })}
      {yTicks.map((t) => {
        const py = view.yToPx(t);
        return (
          <g key={`y${t}`}>
            <line x1={x0} y1={py} x2={x1} y2={py} stroke="#e2e8f0" strokeWidth={1} />
            <text x={x0 - 6} y={py + 3} fontSize={10} textAnchor="end" className="fill-surface-700">
              {t.toFixed(1)}
            </text>
          </g>
        );
      })}
      <text x={(x0 + x1) / 2} y={h - 4} fontSize={10} fontWeight={600} textAnchor="middle" className="fill-surface-700">
        Station
      </text>
      <text x={-((y0 + y1) / 2)} y={14} fontSize={10} textAnchor="middle" transform="rotate(-90)" className="fill-surface-900">
        Elevation
      </text>
    </g>
  );
}

function formatStation(s: number): string {
  const sign = s < 0 ? '-' : '';
  const a = Math.abs(s);
  const whole = Math.floor(a / 100);
  const frac = a - whole * 100;
  return `${sign}${whole}+${frac.toFixed(0).padStart(2, '0')}`;
}

function niceTicks(min: number, max: number, target: number): number[] {
  if (max === min) return [min];
  const range = max - min;
  const rawStep = range / target;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out: number[] = [];
  const start = Math.ceil(min / step) * step;
  for (let v = start; v <= max + 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

// =============================================================================
// Element markers
// =============================================================================

function ElementMarker({
  x,
  y,
  el,
  selected,
  dragging,
  pulseTick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onContextMenu,
}: {
  x: number;
  y: number;
  el: Element;
  selected: boolean;
  dragging: boolean;
  pulseTick: number;
  onPointerDown: (evt: React.PointerEvent) => void;
  onPointerMove: (evt: React.PointerEvent) => void;
  onPointerUp: (evt: React.PointerEvent) => void;
  onContextMenu?: (evt: React.MouseEvent) => void;
}) {
  // Markers use the exact toolbar glyphs (recolored to each kind's marker
  // color, embedded as data URIs in element-icon-data.ts). The image box keeps
  // the glyph's native aspect ratio; height grows slightly when selected.
  const style = STYLE_FOR_KIND[el.kind];
  // SO / SH are the channel terminals — draw them at 2x and stand them ON the
  // invert (bottom-anchored) so the headwall vertical bar rises from the icon's
  // base and the two read as one aligned structure. Interior nodes stay
  // centered on their point at the normal size.
  const isBoundary = el.kind === 'SO' || el.kind === 'SH';
  const h = isBoundary ? (selected || dragging ? 32 : 28) : selected || dragging ? 18 : 14;
  const w = h * (ELEMENT_ICON_ASPECT[el.kind] ?? 1);
  const yImg = isBoundary ? -h : -h / 2; // top edge of the image box
  // Horizontal anchor: SH stands to the RIGHT of its headwall line, SO to the
  // LEFT, so each terminal sits beside the vertical bar (footing away from the
  // channel). Interior nodes stay centered on their station.
  const imgX = el.kind === 'SH' ? 0 : el.kind === 'SO' ? -w : -w / 2;
  const cx = imgX + w / 2; // icon center x (halo + label)
  const cy = yImg + h / 2; // icon visual center (for the selection halo)
  const labelY = isBoundary ? 11 : h / 2 + 9;
  const rad = Math.max(w, h) / 2 + 3;

  return (
    <g
      transform={`translate(${x},${y})`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onContextMenu={onContextMenu}
      className={dragging ? 'cursor-grabbing' : 'cursor-grab'}
      role="button"
      aria-label={`Element ${el.id} (${el.kind})`}
      opacity={dragging ? 0.85 : 1}
    >
      {selected && !dragging && (
        <g key={`pulse-${pulseTick}`} pointerEvents="none">
          <circle r={6} fill="none" stroke="#0284c7" strokeWidth={2}>
            <animate attributeName="r" from="6" to="22" dur="0.7s" fill="freeze" />
            <animate attributeName="opacity" from="0.9" to="0" dur="0.7s" fill="freeze" />
          </circle>
        </g>
      )}
      {dragging && (
        <g pointerEvents="none">
          <line x1={-9999} x2={9999} y1={0} y2={0} stroke="#0ea5e9" strokeWidth={0.5} strokeDasharray="3 3" />
          <line x1={0} x2={0} y1={-9999} y2={9999} stroke="#0ea5e9" strokeWidth={0.5} strokeDasharray="3 3" />
        </g>
      )}
      {(selected || dragging) && (
        <circle cx={cx} cy={cy} r={rad} fill={style.fill} opacity={0.16} stroke="#0f172a" strokeWidth={1} />
      )}
      <image
        href={ELEMENT_ICON_DATA[el.kind]}
        x={imgX}
        y={yImg}
        width={w}
        height={h}
        preserveAspectRatio="xMidYMid meet"
        pointerEvents="none"
      />
      <text x={cx} y={labelY} fontSize={9} textAnchor="middle" className="fill-surface-900 select-none">
        {el.kind}
      </text>
    </g>
  );
}

const STYLE_FOR_KIND: Record<
  Element['kind'],
  { shape: 'circle' | 'square' | 'triangle' | 'ring'; fill: string; stroke: string }
> = {
  SO: { shape: 'square', fill: '#10b981', stroke: '#065f46' },
  SH: { shape: 'square', fill: '#ef4444', stroke: '#7f1d1d' },
  R: { shape: 'ring', fill: '#ffffff', stroke: '#475569' },
  JX: { shape: 'circle', fill: '#3b82f6', stroke: '#1e3a8a' },
  TS: { shape: 'circle', fill: '#a855f7', stroke: '#581c87' },
  WE: { shape: 'triangle', fill: '#f97316', stroke: '#7c2d12' },
  WX: { shape: 'triangle', fill: '#fb923c', stroke: '#7c2d12' },
  BE: { shape: 'triangle', fill: '#f59e0b', stroke: '#78350f' },
  BX: { shape: 'triangle', fill: '#fbbf24', stroke: '#78350f' },
};
