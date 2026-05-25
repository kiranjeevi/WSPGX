import { useMemo, useRef, useState, useEffect } from 'react';
import { useProjectStore } from '@/state/project-store';
import type { Element } from '@/domain/elements';
import type { PlanBackdrop } from '@/domain/project';
import { applySnap } from './snap';
import { isPdf, openPdf, rasterisePdfPage, type PdfHandle } from './pdf-loader';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';
import { PdfPagePicker } from './PdfPagePicker';

/**
 * 2D plan view of the network — x = east, y = north (with y axis inverted
 * for screen coords). Drops every element at its (planX, planY); falls back
 * to (station, 0) when those aren't set so the user always has something
 * to work with on a freshly imported network. Click selects, drag
 * repositions, the right panel drives the editor.
 *
 * Optional `planBackdrop` raster image is drawn behind the network as a
 * positioning aid (georeference is loose — origin + scale; no projection).
 */

const DRAG_THRESHOLD = 3;

/**
 * Two-point calibration state. The user clicks the backdrop in two places,
 * supplies the plan-coords for each via a prompt, and we solve for the
 * backdrop's scale + origin. Workflow:
 *   - 'idle'         : not calibrating (default)
 *   - 'awaiting-1'   : waiting for the user's first click
 *   - 'awaiting-2'   : first click + coords captured; waiting for the second
 */
type CalibrationState =
  | { mode: 'idle' }
  | { mode: 'awaiting-1' }
  | { mode: 'awaiting-2'; px1: number; py1: number; planX1: number; planY1: number };

export function PlanView() {
  const project = useProjectStore((s) => s.project);
  const selectedId = useProjectStore((s) => s.selectedElementId);
  const select = useProjectStore((s) => s.selectElement);
  const updateElement = useProjectStore((s) => s.updateElement);
  const setPlanBackdrop = useProjectStore((s) => s.setPlanBackdrop);
  const setPlanPositions = useProjectStore((s) => s.setPlanPositions);
  const snapEnabled = useProjectStore((s) => s.snapEnabled);
  const snapSpacing = useProjectStore((s) => s.snapSpacing);
  const duplicateElement = useProjectStore((s) => s.duplicateElement);
  const deleteElement = useProjectStore((s) => s.deleteElement);
  const addElement = useProjectStore((s) => s.addElement);
  const [contextMenu, setContextMenu] = useState<
    | { kind: 'element'; x: number; y: number; elementId: string }
    | { kind: 'canvas'; x: number; y: number; planX: number; planY: number }
    | null
  >(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 400 });
  const [drag, setDrag] = useState<{ elementId: string; px: number; py: number } | null>(null);
  const dragStartRef = useRef<{ px: number; py: number; moved: boolean } | null>(null);
  const [waypointDrag, setWaypointDrag] = useState<{
    elementId: string;
    routeIdx: number;
    px: number;
    py: number;
  } | null>(null);
  const waypointDragStartRef = useRef<{ px: number; py: number; moved: boolean } | null>(null);
  const [calibration, setCalibration] = useState<CalibrationState>({ mode: 'idle' });
  /** Zoom/pan data window. null = auto-fit. */
  const [viewport, setViewport] = useState<PlanViewport | null>(null);
  const panRef = useRef<{ px: number; py: number; vp: PlanViewport } | null>(null);
  const [panning, setPanning] = useState(false);

  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]!.contentRect;
      setSize({ w: Math.max(300, r.width), h: Math.max(200, r.height) });
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  /**
   * Pulse the selected node every time the selection changes — see the
   * matching block in MainCanvas. Bumping the counter forces the SMIL
   * `<animate>` elements to re-mount under a fresh key.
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
    () => buildPlanView(project.elements, project.planBackdrop, size, viewport),
    [project.elements, project.planBackdrop, size, viewport],
  );

  const curWindow = (): PlanViewport => ({
    xMin: view.xMin,
    xMax: view.xMax,
    yMin: view.yMin,
    yMax: view.yMax,
  });

  /** Wheel zoom toward the cursor (data-window approach, crisp text). */
  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cur = viewport ?? curWindow();
    const dataX = view.pxToX(e.clientX - rect.left);
    const dataY = view.pxToY(e.clientY - rect.top);
    const f = e.deltaY < 0 ? 0.85 : 1 / 0.85;
    setViewport({
      xMin: dataX - (dataX - cur.xMin) * f,
      xMax: dataX + (cur.xMax - dataX) * f,
      yMin: dataY - (dataY - cur.yMin) * f,
      yMax: dataY + (cur.yMax - dataY) * f,
    });
  };

  /** Background pan: middle-button anywhere, or left-button on empty bg. */
  const onBgPointerDown = (e: React.PointerEvent) => {
    const tag = (e.target as unknown as { tagName?: string }).tagName?.toLowerCase();
    const isBg = tag === 'svg' || tag === 'rect' || tag === 'image';
    if (!(e.button === 1 || (e.button === 0 && isBg))) return;
    if (calibration.mode !== 'idle') return; // don't pan during calibration clicks
    panRef.current = { px: e.clientX, py: e.clientY, vp: viewport ?? curWindow() };
    setPanning(true);
    (e.currentTarget as unknown as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onBgPointerMove = (e: React.PointerEvent) => {
    const p = panRef.current;
    if (!p) return;
    // Convert pixel delta to data delta. Plan uses a uniform scale; derive it
    // from the grabbed window and the larger fit dimension.
    const pad = 32;
    const innerW = Math.max(1, size.w - 2 * pad);
    const innerH = Math.max(1, size.h - 2 * pad);
    const sx = innerW / Math.max(1e-6, p.vp.xMax - p.vp.xMin);
    const sy = innerH / Math.max(1e-6, p.vp.yMax - p.vp.yMin);
    const s = Math.min(sx, sy);
    const dxData = (e.clientX - p.px) / s;
    const dyData = (e.clientY - p.py) / s;
    setViewport({
      xMin: p.vp.xMin - dxData,
      xMax: p.vp.xMax - dxData,
      yMin: p.vp.yMin + dyData, // screen Y inverted
      yMax: p.vp.yMax + dyData,
    });
  };

  const onBgPointerUp = (e: React.PointerEvent) => {
    panRef.current = null;
    setPanning(false);
    (e.currentTarget as unknown as HTMLElement).releasePointerCapture?.(e.pointerId);
  };

  const resetView = () => setViewport(null);
  const zoomBy = (f: number) => {
    const cur = viewport ?? curWindow();
    const cx = (cur.xMin + cur.xMax) / 2;
    const cy = (cur.yMin + cur.yMax) / 2;
    setViewport({
      xMin: cx - (cx - cur.xMin) * f,
      xMax: cx + (cur.xMax - cx) * f,
      yMin: cy - (cy - cur.yMin) * f,
      yMax: cy + (cur.yMax - cy) * f,
    });
  };

  if (project.elements.length === 0) {
    return (
      <div className="h-full w-full flex items-center justify-center text-surface-700">
        <div className="text-center max-w-md p-8 space-y-2">
          <div className="text-sm uppercase tracking-wide font-semibold">Empty network</div>
          <p className="text-xs">
            Add elements via the left panel. They'll plot here based on{' '}
            <span className="font-mono">planX</span> and{' '}
            <span className="font-mono">planY</span> (drag to position).
          </p>
        </div>
      </div>
    );
  }

  const eventToSvgPx = (evt: { clientX: number; clientY: number }) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { px: evt.clientX - rect.left, py: evt.clientY - rect.top };
  };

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
      select(id === selectedId ? null : id);
    } else {
      const cfg = { enabled: snapEnabled, spacing: snapSpacing };
      const planX = applySnap(view.pxToX(drag.px), cfg, evt.shiftKey);
      const planY = applySnap(view.pxToY(drag.py), cfg, evt.shiftKey);
      updateElement(id, { planX, planY });
    }
    dragStartRef.current = null;
    setDrag(null);
  };

  /**
   * Waypoint mutators — apply changes to the element's routePoints[] via
   * the existing updateElement action so undo/redo and history all work.
   */
  const setRoutePoints = (elementId: string, points: Array<{ x: number; y: number }>) => {
    updateElement(elementId, { routePoints: points } as Partial<Element>);
  };

  const onWaypointPointerDown = (
    elementId: string,
    routeIdx: number,
    evt: React.PointerEvent,
  ) => {
    evt.stopPropagation();
    evt.preventDefault();
    const sp = eventToSvgPx(evt);
    if (!sp) return;
    (evt.currentTarget as unknown as HTMLElement).setPointerCapture?.(evt.pointerId);
    waypointDragStartRef.current = { px: sp.px, py: sp.py, moved: false };
    setWaypointDrag({ elementId, routeIdx, px: sp.px, py: sp.py });
  };

  const onWaypointPointerMove = (evt: React.PointerEvent) => {
    if (!waypointDrag || !waypointDragStartRef.current) return;
    const sp = eventToSvgPx(evt);
    if (!sp) return;
    const start = waypointDragStartRef.current;
    const dist = Math.hypot(sp.px - start.px, sp.py - start.py);
    if (dist >= DRAG_THRESHOLD) start.moved = true;
    setWaypointDrag({ ...waypointDrag, px: sp.px, py: sp.py });
  };

  const onWaypointPointerUp = (evt: React.PointerEvent) => {
    if (!waypointDrag || !waypointDragStartRef.current) return;
    (evt.currentTarget as unknown as HTMLElement).releasePointerCapture?.(evt.pointerId);
    const start = waypointDragStartRef.current;
    const { elementId, routeIdx } = waypointDrag;
    if (start.moved) {
      const el = project.elements.find((e) => e.id === elementId);
      const route =
        (el as { routePoints?: Array<{ x: number; y: number }> } | undefined)?.routePoints ?? [];
      const cfg = { enabled: snapEnabled, spacing: snapSpacing };
      const planX = applySnap(view.pxToX(waypointDrag.px), cfg, evt.shiftKey);
      const planY = applySnap(view.pxToY(waypointDrag.py), cfg, evt.shiftKey);
      const next = route.map((p, i) => (i === routeIdx ? { x: planX, y: planY } : p));
      setRoutePoints(elementId, next);
    } else if (evt.shiftKey) {
      // Shift+click on a waypoint — delete it.
      const el = project.elements.find((e) => e.id === elementId);
      const route =
        (el as { routePoints?: Array<{ x: number; y: number }> } | undefined)?.routePoints ?? [];
      const next = route.filter((_, i) => i !== routeIdx);
      setRoutePoints(elementId, next);
    }
    waypointDragStartRef.current = null;
    setWaypointDrag(null);
  };

  const onSegmentMidClick = (
    elementId: string,
    insertIdx: number,
    evt: React.MouseEvent,
  ) => {
    evt.stopPropagation();
    const sp = eventToSvgPx(evt);
    if (!sp) return;
    const el = project.elements.find((e) => e.id === elementId);
    const route =
      (el as { routePoints?: Array<{ x: number; y: number }> } | undefined)?.routePoints ?? [];
    const cfg = { enabled: snapEnabled, spacing: snapSpacing };
    const planX = applySnap(view.pxToX(sp.px), cfg, evt.shiftKey);
    const planY = applySnap(view.pxToY(sp.py), cfg, evt.shiftKey);
    const next = [...route.slice(0, insertIdx), { x: planX, y: planY }, ...route.slice(insertIdx)];
    setRoutePoints(elementId, next);
  };

  /**
   * Auto-layout — seed planX/planY for every element so a freshly-imported
   * network spreads visibly instead of collapsing onto Y=0.
   *
   * Strategy: keep planX = station (preserves left-to-right stationing the
   * user already knows) and stagger planY along a gentle sine wave with
   * amplitude proportional to the network's station range. ~4 humps across
   * the whole network — enough to spread elements out without being absurd.
   *
   * Confirmation prompt if any element already has explicit plan coords —
   * we don't want to silently clobber a user's manual layout.
   */
  const autoLayout = () => {
    const elements = project.elements;
    if (elements.length === 0) return;
    const hasExisting = elements.some(
      (e) => e.planX !== undefined || e.planY !== undefined,
    );
    if (hasExisting) {
      const ok = window.confirm(
        'Some elements already have explicit plan coordinates. Auto-layout will overwrite them. Continue?',
      );
      if (!ok) return;
    }
    const stations = elements.map((e) => e.station);
    const minSta = Math.min(...stations);
    const maxSta = Math.max(...stations);
    const range = Math.max(1e-6, maxSta - minSta);
    // Amplitude ≈ 25% of the station range — visible but not overwhelming.
    const amp = range * 0.25;
    // 4 humps across the network ⇒ wavelength = range/4.
    const wavelength = range / 4;
    const positions = elements.map((el) => {
      const planX = el.station;
      const planY = amp * Math.sin((2 * Math.PI * (el.station - minSta)) / wavelength);
      return { elementId: el.id, planX, planY };
    });
    setPlanPositions(positions);
  };

  /**
   * Click handler for calibration mode — fires only on the SVG background
   * (markers stop propagation in their pointerdown handler). Records pixel
   * coords, prompts for plan-coords, advances the state machine. After two
   * good points it solves for scale + origin.
   */
  const onCanvasClick = (evt: React.MouseEvent<SVGSVGElement>) => {
    if (calibration.mode === 'idle') return;
    if (!project.planBackdrop) return;
    const sp = eventToSvgPx(evt);
    if (!sp) return;

    const xStr = window.prompt(
      `Calibration point ${calibration.mode === 'awaiting-1' ? 1 : 2}: enter the PLAN X coordinate at this pixel.`,
    );
    if (xStr === null) {
      setCalibration({ mode: 'idle' });
      return;
    }
    const yStr = window.prompt(
      `Calibration point ${calibration.mode === 'awaiting-1' ? 1 : 2}: enter the PLAN Y coordinate at this pixel.`,
    );
    if (yStr === null) {
      setCalibration({ mode: 'idle' });
      return;
    }
    const planX = parseFloat(xStr);
    const planY = parseFloat(yStr);
    if (Number.isNaN(planX) || Number.isNaN(planY)) {
      window.alert('Plan coordinates must be numbers — calibration cancelled.');
      setCalibration({ mode: 'idle' });
      return;
    }

    if (calibration.mode === 'awaiting-1') {
      setCalibration({
        mode: 'awaiting-2',
        px1: sp.px,
        py1: sp.py,
        planX1: planX,
        planY1: planY,
      });
      return;
    }

    // mode === 'awaiting-2' — solve and commit.
    solveAndApplyCalibration(
      calibration,
      sp.px,
      sp.py,
      planX,
      planY,
      project.planBackdrop,
      view,
      setPlanBackdrop,
    );
    setCalibration({ mode: 'idle' });
  };

  const cursorClass =
    calibration.mode !== 'idle' ? 'cursor-crosshair' : '';

  return (
    <div ref={containerRef} className="h-full w-full bg-surface-50 relative">
      <svg
        ref={svgRef}
        width={size.w}
        height={size.h}
        viewBox={`0 0 ${size.w} ${size.h}`}
        className={`block touch-none ${panning ? 'cursor-grabbing' : cursorClass}`}
        onClick={onCanvasClick}
        onWheel={onWheel}
        onPointerDown={onBgPointerDown}
        onPointerMove={onBgPointerMove}
        onPointerUp={onBgPointerUp}
        onContextMenu={(evt) => {
          // Marker handlers stop propagation, so this only fires on empty
          // canvas. Convert pixel coords → (planX, planY) so the new
          // element drops where the user clicked.
          const rect = svgRef.current?.getBoundingClientRect();
          if (!rect) return;
          evt.preventDefault();
          const px = evt.clientX - rect.left;
          const py = evt.clientY - rect.top;
          setContextMenu({
            kind: 'canvas',
            x: evt.clientX,
            y: evt.clientY,
            planX: Math.round(view.pxToX(px) * 100) / 100,
            planY: Math.round(view.pxToY(py) * 100) / 100,
          });
        }}
      >
        {/* Snap grid — faint dots at every (snapSpacing × snapSpacing)
            intersection visible in the current view. Skipped when snap
            is off, or when the resulting grid would have so many points
            it would dominate the rendering cost. */}
        {snapEnabled && (
          <SnapGrid view={view} spacing={snapSpacing} svgWidth={size.w} svgHeight={size.h} />
        )}

        {/* Reference image (if any) — drawn first, behind everything else. */}
        {view.backdrop && (
          <image
            href={view.backdrop.dataUrl}
            x={view.backdrop.x}
            y={view.backdrop.y}
            width={view.backdrop.w}
            height={view.backdrop.h}
            preserveAspectRatio="xMidYMid meet"
            opacity={0.65}
          />
        )}

        {/* Connecting lines between consecutive elements (the network walk). */}
        {view.connections.length > 0 && (
          <polyline
            fill="none"
            stroke="#1e3a8a"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            points={view.connections.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        )}

        {/* Highlighted reach — the incoming segment for the selected element
            (only for length-bearing kinds; boundary elements have no
            incoming reach). Drawn as an accent-colored overlay on top of
            the base connection line so the network walk stays visible. */}
        {(() => {
          if (!selectedId) return null;
          const seg = view.segmentByElementId.get(selectedId);
          if (!seg || seg.length < 2) return null;
          const el = project.elements.find((e) => e.id === selectedId);
          if (!el) return null;
          if (el.kind !== 'R' && el.kind !== 'JX' && el.kind !== 'TS') return null;
          return (
            <polyline
              fill="none"
              stroke="#0ea5e9"
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={seg.map((p) => `${p.x},${p.y}`).join(' ')}
              pointerEvents="none"
            />
          );
        })()}

        {/* Flow-direction arrows. Place one at every long-enough segment's
            midpoint, pointing FROM the u/s end TOWARD the d/s end. The
            polyline is drawn d/s → u/s (matching the elements[] order),
            so flow goes the OPPOSITE direction of the drawing order. */}
        {view.connections.length > 1 &&
          view.connections.slice(0, -1).map((a, i) => {
            const b = view.connections[i + 1]!;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const len = Math.hypot(dx, dy);
            // Skip arrows on tiny segments (would be visually busy).
            if (len < 24) return null;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            // Flow direction = a − b (drawn polyline goes a → b but flow
            // physically goes b → a since b is u/s of a in WSPG conventions).
            const angle = (Math.atan2(a.y - b.y, a.x - b.x) * 180) / Math.PI;
            return (
              <polygon
                key={`arrow-${i}`}
                points="0,-3.5 6,0 0,3.5"
                transform={`translate(${mx},${my}) rotate(${angle})`}
                fill="#1e3a8a"
                pointerEvents="none"
              />
            );
          })}

        {/* Mid-segment "+" handles for adding new waypoints. Pale by default,
            visible on group hover via CSS. */}
        {view.segmentMids.map((mid, i) => (
          <g
            key={`mid-${mid.elementId}-${i}`}
            transform={`translate(${mid.x},${mid.y})`}
            onClick={(e) => onSegmentMidClick(mid.elementId, mid.insertIdx, e)}
            className="cursor-copy opacity-30 hover:opacity-100"
          >
            <circle r={5} fill="white" stroke="#0ea5e9" strokeWidth={1} />
            <line x1={-3} x2={3} y1={0} y2={0} stroke="#0ea5e9" strokeWidth={1} />
            <line x1={0} x2={0} y1={-3} y2={3} stroke="#0ea5e9" strokeWidth={1} />
          </g>
        ))}

        {/* Existing waypoints — small draggable dots on the route polyline. */}
        {view.waypoints.map((wp, i) => {
          const isBeingDragged =
            waypointDrag?.elementId === wp.elementId && waypointDrag?.routeIdx === wp.routeIdx;
          const renderX = isBeingDragged ? waypointDrag!.px : wp.x;
          const renderY = isBeingDragged ? waypointDrag!.py : wp.y;
          return (
            <g
              key={`wp-${wp.elementId}-${wp.routeIdx}-${i}`}
              transform={`translate(${renderX},${renderY})`}
              onPointerDown={(e) => onWaypointPointerDown(wp.elementId, wp.routeIdx, e)}
              onPointerMove={onWaypointPointerMove}
              onPointerUp={onWaypointPointerUp}
              className={isBeingDragged ? 'cursor-grabbing' : 'cursor-grab'}
              opacity={isBeingDragged ? 0.85 : 1}
            >
              <circle r={4} fill="#0ea5e9" stroke="#0369a1" strokeWidth={1.25} />
            </g>
          );
        })}

        {/* Calibration pin: first click captured, awaiting the second. */}
        {calibration.mode === 'awaiting-2' && (
          <g pointerEvents="none">
            <circle
              cx={calibration.px1}
              cy={calibration.py1}
              r={6}
              fill="none"
              stroke="#dc2626"
              strokeWidth={2}
            />
            <line
              x1={calibration.px1 - 10}
              y1={calibration.py1}
              x2={calibration.px1 + 10}
              y2={calibration.py1}
              stroke="#dc2626"
              strokeWidth={1.5}
            />
            <line
              x1={calibration.px1}
              y1={calibration.py1 - 10}
              x2={calibration.px1}
              y2={calibration.py1 + 10}
              stroke="#dc2626"
              strokeWidth={1.5}
            />
            <text
              x={calibration.px1 + 10}
              y={calibration.py1 - 10}
              fontSize={10}
              className="fill-red-700 select-none"
            >
              ({calibration.planX1}, {calibration.planY1})
            </text>
          </g>
        )}

        {/* Element nodes with ID labels. */}
        {view.markers.map((m) => {
          const isBeingDragged = drag?.elementId === m.el.id;
          const renderX = isBeingDragged ? drag!.px : m.x;
          const renderY = isBeingDragged ? drag!.py : m.y;
          return (
            <PlanNode
              key={m.el.id}
              x={renderX}
              y={renderY}
              el={m.el}
              selected={m.el.id === selectedId}
              dragging={isBeingDragged}
              pulseTick={pulseTick}
              onPointerDown={(e) => onMarkerPointerDown(m.el.id, e)}
              onPointerMove={onMarkerPointerMove}
              onPointerUp={onMarkerPointerUp}
              onContextMenu={(evt) => {
                evt.preventDefault();
                evt.stopPropagation();
                setContextMenu({
                  kind: 'element',
                  x: evt.clientX,
                  y: evt.clientY,
                  elementId: m.el.id,
                });
              }}
            />
          );
        })}

        {/* Scale bar (bottom-right). Drawn last so it overlays everything
            else. Anchors in screen-px space so it doesn't pan with the
            data — it represents "how long does N plan units appear on
            screen at the current zoom". */}
        <ScaleBar view={view} svgWidth={size.w} svgHeight={size.h} />
      </svg>

      <BackdropControls
        canCalibrate={!!project.planBackdrop}
        calibrating={calibration.mode !== 'idle'}
        onStartCalibrate={() => setCalibration({ mode: 'awaiting-1' })}
        onCancelCalibrate={() => setCalibration({ mode: 'idle' })}
        onAutoLayout={autoLayout}
        canAutoLayout={project.elements.length > 0}
      />

      {/* Zoom controls (top-left). Wheel zooms toward the cursor; drag the
          empty background (or middle-drag) to pan. */}
      <div className="absolute top-2 left-2 flex items-center gap-1 text-xs">
        <button
          type="button"
          onClick={() => zoomBy(0.8)}
          title="Zoom in"
          className="w-7 h-7 rounded border border-surface-300 bg-white/90 hover:bg-surface-100 text-surface-700"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1 / 0.8)}
          title="Zoom out"
          className="w-7 h-7 rounded border border-surface-300 bg-white/90 hover:bg-surface-100 text-surface-700"
        >
          −
        </button>
        {viewport && (
          <button
            type="button"
            onClick={resetView}
            title="Reset to fit the whole network"
            className="px-2 h-7 rounded border border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100"
          >
            Fit
          </button>
        )}
      </div>

      <div className="absolute bottom-2 left-2 text-[10px] text-surface-700 bg-white/80 border border-surface-200 rounded px-2 py-1 leading-tight pointer-events-none">
        Drag a node to reposition · Click <span className="text-accent-700">⊕</span> on a segment
        to add a waypoint · Drag waypoint to move · Shift+click to delete
      </div>
      {calibration.mode !== 'idle' && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-red-50 border border-red-300 text-red-700 text-xs px-3 py-1.5 rounded shadow-sm">
          {calibration.mode === 'awaiting-1'
            ? 'Click point 1 on the backdrop, then enter its plan coordinates'
            : 'Click point 2 (different location), then enter its plan coordinates'}
          <button
            onClick={() => setCalibration({ mode: 'idle' })}
            className="ml-3 underline hover:text-red-900"
          >
            Cancel
          </button>
        </div>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          items={
            contextMenu.kind === 'element'
              ? buildPlanNodeMenu(
                  contextMenu.elementId,
                  duplicateElement,
                  deleteElement,
                  select,
                )
              : buildPlanAddElementMenu(
                  contextMenu.planX,
                  contextMenu.planY,
                  addElement,
                  project.sections.length === 0,
                )
          }
        />
      )}
    </div>
  );
}

function buildPlanNodeMenu(
  id: string,
  duplicate: (id: string) => string | null,
  remove: (id: string) => void,
  select: (id: string | null) => void,
): ContextMenuItem[] {
  return [
    { label: 'Select', onSelect: () => select(id) },
    {
      label: 'Duplicate',
      hint: 'Ctrl+D',
      title: 'Clone this element nearby with a fresh id',
      onSelect: () => duplicate(id),
    },
    { label: 'Delete', hint: 'Del', destructive: true, onSelect: () => remove(id) },
  ];
}

/**
 * "Add element here" menu for the Plan view — drops a new element at the
 * cursor's plan coordinates (planX / planY), letting the user place
 * elements spatially without going to the left panel.
 */
function buildPlanAddElementMenu(
  planX: number,
  planY: number,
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
    onSelect: () => add(k.kind, { planX, planY }),
  }));
}

/* ─── Plan-view node ─────────────────────────────────────────────── */

const KIND_COLOR: Record<Element['kind'], string> = {
  SO: '#10b981',
  SH: '#ef4444',
  R: '#94a3b8',
  JX: '#3b82f6',
  TS: '#a855f7',
  WE: '#f97316',
  WX: '#fb923c',
  BE: '#f59e0b',
  BX: '#fbbf24',
};

function PlanNode({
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
  /** Bumped on every selection change; restarts the halo SMIL animation. */
  pulseTick: number;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  const r = selected || dragging ? 8 : 6;
  const fill = KIND_COLOR[el.kind] ?? '#3b82f6';
  const stroke = selected || dragging ? '#0f172a' : '#1e293b';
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
      {/* One-shot selection pulse — see MainCanvas.ElementMarker for the
          same pattern. Keyed off pulseTick so re-selecting the same id
          still replays the animation. */}
      {selected && !dragging && (
        <g key={`pulse-${pulseTick}`} pointerEvents="none">
          <circle r={8} fill="none" stroke="#0284c7" strokeWidth={2}>
            <animate attributeName="r" from="8" to="26" dur="0.7s" fill="freeze" />
            <animate attributeName="opacity" from="0.9" to="0" dur="0.7s" fill="freeze" />
          </circle>
        </g>
      )}
      <circle r={r} fill={fill} stroke={stroke} strokeWidth={selected || dragging ? 2 : 1.25} />
      {/* Kind code centred in the circle for at-a-glance type ID */}
      <text
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={r > 6 ? 8 : 7}
        fontWeight={600}
        className="select-none fill-white pointer-events-none"
      >
        {el.kind}
      </text>
      {/* User-facing element ID below the node */}
      <text
        y={r + 11}
        textAnchor="middle"
        fontSize={9}
        className="fill-surface-900 select-none pointer-events-none"
      >
        {el.id}
      </text>
    </g>
  );
}

/* ─── View geometry ─────────────────────────────────────────────── */

interface PlanViewGeom {
  markers: { x: number; y: number; el: Element }[];
  /** Connecting polyline through node centers AND waypoints. */
  connections: { x: number; y: number }[];
  /**
   * Per-element segment paths. Each entry is the polyline from the previous
   * element's node through this element's routePoints to this element's
   * node, keyed by elementId so the renderer can highlight on selection.
   * Boundary elements (idx 0) have no incoming segment.
   */
  segmentByElementId: Map<string, { x: number; y: number }[]>;
  /**
   * Screen-coord waypoints with metadata for hit-testing and editing.
   * One entry per `(elementId, indexWithinThatElement's routePoints[])`.
   */
  waypoints: { x: number; y: number; elementId: string; routeIdx: number }[];
  /**
   * Mid-segment "+" handles users can click to ADD a waypoint. One per gap
   * between consecutive points along the connection polyline.
   */
  segmentMids: {
    x: number;
    y: number;
    elementId: string;
    /** Insertion index within the element's routePoints[] when the user clicks here. */
    insertIdx: number;
  }[];
  backdrop: { dataUrl: string; x: number; y: number; w: number; h: number } | null;
  pxToX: (px: number) => number;
  pxToY: (py: number) => number;
  /** Current data window (auto-fit or zoom/pan) — used to seed zoom/pan. */
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

/** Explicit data window for zoom/pan; null = auto-fit. */
export interface PlanViewport {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

function buildPlanView(
  elements: Element[],
  backdrop: PlanBackdrop | undefined,
  size: { w: number; h: number },
  viewport?: PlanViewport | null,
): PlanViewGeom {
  // Each element's plan coords default to (station, 0) so newly imported
  // networks render as a 1-D line until the user spreads them out.
  const xs = elements.map((e) => e.planX ?? e.station);
  const ys = elements.map((e) => e.planY ?? 0);

  // Bounds — include the backdrop's extent if present so the image is fully
  // visible on first load.
  let xMin = Math.min(...xs);
  let xMax = Math.max(...xs);
  let yMin = Math.min(...ys);
  let yMax = Math.max(...ys);
  if (backdrop) {
    const bxMax = backdrop.originX + backdrop.pixelWidth * backdrop.scale;
    const byMax = backdrop.originY + backdrop.pixelHeight * backdrop.scale;
    xMin = Math.min(xMin, backdrop.originX);
    xMax = Math.max(xMax, bxMax);
    yMin = Math.min(yMin, backdrop.originY);
    yMax = Math.max(yMax, byMax);
  }
  // Explicit zoom/pan window overrides the auto-fit bounds. The uniform-scale
  // centering below still applies, so aspect ratio is preserved.
  if (viewport) {
    xMin = viewport.xMin;
    xMax = viewport.xMax;
    yMin = viewport.yMin;
    yMax = viewport.yMax;
  }
  const xRange = Math.max(1e-6, xMax - xMin);
  const yRange = Math.max(1e-6, yMax - yMin);

  const pad = 32;
  const innerW = Math.max(1, size.w - 2 * pad);
  const innerH = Math.max(1, size.h - 2 * pad);
  const sx = innerW / xRange;
  const sy = innerH / yRange;
  const s = Math.min(sx, sy); // uniform scale, preserve aspect
  // Centre within the available space.
  const xOff = pad + (innerW - xRange * s) / 2;
  const yOff = pad + (innerH - yRange * s) / 2;
  const xToPx = (x: number): number => xOff + (x - xMin) * s;
  const yToPx = (y: number): number => yOff + (yMax - y) * s; // y inverted (north up)
  const pxToX = (px: number): number => xMin + (px - xOff) / s;
  const pxToY = (py: number): number => yMax - (py - yOff) / s;

  const markers = elements.map((el, i) => ({
    x: xToPx(xs[i]!),
    y: yToPx(ys[i]!),
    el,
  }));

  // Build the full connection polyline by walking through every length-bearing
  // element's routePoints[] BETWEEN its node and the previous node.
  const connections: { x: number; y: number }[] = [];
  const waypoints: PlanViewGeom['waypoints'] = [];
  const segmentMids: PlanViewGeom['segmentMids'] = [];
  const segmentByElementId: Map<string, { x: number; y: number }[]> = new Map();
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i]!;
    if (i === 0) {
      connections.push({ x: m.x, y: m.y });
      continue;
    }
    const prev = markers[i - 1]!;
    const route = (m.el as { routePoints?: Array<{ x: number; y: number }> }).routePoints ?? [];
    // Track points in the segment so we can place +-handles at the midpoints.
    const segPath: { x: number; y: number }[] = [{ x: prev.x, y: prev.y }];
    route.forEach((rp, ri) => {
      const wx = xToPx(rp.x);
      const wy = yToPx(rp.y);
      connections.push({ x: wx, y: wy });
      waypoints.push({ x: wx, y: wy, elementId: m.el.id, routeIdx: ri });
      segPath.push({ x: wx, y: wy });
    });
    connections.push({ x: m.x, y: m.y });
    segPath.push({ x: m.x, y: m.y });
    // Save the full per-element segment path for selection highlighting.
    segmentByElementId.set(m.el.id, segPath);
    // Midpoint handles between every consecutive pair in segPath. Insert
    // index = position WITHIN routePoints[] where a click would land.
    for (let k = 0; k < segPath.length - 1; k++) {
      const a = segPath[k]!;
      const b = segPath[k + 1]!;
      segmentMids.push({
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        elementId: m.el.id,
        insertIdx: k, // insert before route[k] (or push at the end when k = route.length)
      });
    }
  }

  let bd: PlanViewGeom['backdrop'] = null;
  if (backdrop) {
    const x = xToPx(backdrop.originX);
    // y is inverted; image's top-left in plan coords corresponds to top-left in screen
    const y = yToPx(backdrop.originY + backdrop.pixelHeight * backdrop.scale);
    bd = {
      dataUrl: backdrop.dataUrl,
      x,
      y,
      w: backdrop.pixelWidth * backdrop.scale * s,
      h: backdrop.pixelHeight * backdrop.scale * s,
    };
  }

  return {
    markers,
    connections,
    waypoints,
    segmentMids,
    segmentByElementId,
    backdrop: bd,
    pxToX,
    pxToY,
    xMin,
    xMax,
    yMin,
    yMax,
  };
}

/* ─── Snap-grid overlay ──────────────────────────────────────────── */

function SnapGrid({
  view,
  spacing,
  svgWidth,
  svgHeight,
}: {
  view: PlanViewGeom;
  spacing: number;
  svgWidth: number;
  svgHeight: number;
}) {
  // Determine the plan-coord range visible on screen by reverse-projecting
  // the SVG corners. Snap that to the grid spacing so we render aligned
  // intersections, then walk every grid point.
  const xMin = Math.floor(view.pxToX(0) / spacing) * spacing;
  const xMax = Math.ceil(view.pxToX(svgWidth) / spacing) * spacing;
  const yMin = Math.floor(view.pxToY(svgHeight) / spacing) * spacing;
  const yMax = Math.ceil(view.pxToY(0) / spacing) * spacing;
  const xCount = Math.round((xMax - xMin) / spacing) + 1;
  const yCount = Math.round((yMax - yMin) / spacing) + 1;
  // Cap total dots — extremely small spacing on a wide network would
  // produce millions of nodes and freeze the browser. 5000 is a practical
  // ceiling for this overlay.
  if (xCount * yCount > 5000) return null;

  const dots: { x: number; y: number }[] = [];
  for (let i = 0; i < xCount; i++) {
    for (let j = 0; j < yCount; j++) {
      const px = view.pxToX(0); // never used directly — see below
      void px;
      const planX = xMin + i * spacing;
      const planY = yMin + j * spacing;
      // Convert plan to screen px using the inverse of pxToX/pxToY.
      // pxToX(px) = planX  →  px = (planX − xMin_view) / s + offset.
      // We don't have those internals here, so re-project via a forward
      // transform recovered from view.pxToX / view.pxToY anchors. The
      // cheapest approach is to invert the linear maps numerically.
      const sx = invertLinear(view.pxToX, planX);
      const sy = invertLinear(view.pxToY, planY);
      dots.push({ x: sx, y: sy });
    }
  }
  return (
    <g pointerEvents="none">
      {dots.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={0.75} fill="#cbd5e1" />
      ))}
    </g>
  );
}

/**
 * Invert a 1-D affine map `f(px) = a·px + b` by sampling at two points and
 * solving the resulting linear system. Used by SnapGrid to project plan
 * coords back to screen px without exposing pxToX/pxToY internals.
 */
function invertLinear(f: (px: number) => number, target: number): number {
  // f(0), f(1000) give us a, b: f(0)=b, f(1000)-f(0)=1000·a.
  const f0 = f(0);
  const f1 = f(1000);
  const a = (f1 - f0) / 1000;
  if (a === 0) return 0;
  return (target - f0) / a;
}

/* ─── Scale bar (overlay) ──────────────────────────────────────── */

/**
 * Small horizontal scale bar in the bottom-right corner. Picks a "nice"
 * round plan-unit length (1, 2, 5, 10, 20, 50, 100, …) so the rendered
 * bar stays around 80–120 px wide at the current zoom.
 */
function ScaleBar({
  view,
  svgWidth,
  svgHeight,
}: {
  view: PlanViewGeom;
  svgWidth: number;
  svgHeight: number;
}) {
  const TARGET_PX = 100;
  // plan units per screen px (use the X axis for the bar — they're isotropic
  // since buildPlanView uses a single uniform scale).
  const planPerPx = view.pxToX(1) - view.pxToX(0);
  if (!Number.isFinite(planPerPx) || planPerPx <= 0) return null;
  // Target plan length to occupy TARGET_PX on screen, then snap to a "nice"
  // multiple of 1, 2, or 5 in the appropriate decade.
  const rawPlan = TARGET_PX * planPerPx;
  const nice = niceLength(rawPlan);
  const widthPx = nice / planPerPx;

  // Anchor at the bottom-right of the SVG with a 16 px margin.
  const margin = 16;
  const x1 = svgWidth - margin - widthPx;
  const x2 = svgWidth - margin;
  const y = svgHeight - margin;

  // Round trip the visible label so 100 doesn't render as "100.000".
  const label = formatNice(nice);

  return (
    <g pointerEvents="none">
      {/* Subtle white pill background so the bar reads over any backdrop */}
      <rect
        x={x1 - 6}
        y={y - 12}
        width={widthPx + 12}
        height={18}
        rx={3}
        fill="white"
        fillOpacity={0.85}
      />
      <line x1={x1} x2={x2} y1={y} y2={y} stroke="#0f172a" strokeWidth={1.5} />
      {/* End ticks */}
      <line x1={x1} x2={x1} y1={y - 4} y2={y + 4} stroke="#0f172a" strokeWidth={1.5} />
      <line x1={x2} x2={x2} y1={y - 4} y2={y + 4} stroke="#0f172a" strokeWidth={1.5} />
      <text
        x={(x1 + x2) / 2}
        y={y - 5}
        fontSize={10}
        textAnchor="middle"
        className="fill-surface-900"
      >
        {label}
      </text>
    </g>
  );
}

/**
 * Round `v` down to the nearest "nice" number — 1, 2, 5, 10, 20, 50, 100, …
 * The result is always ≤ v, so the rendered scale bar is always shorter
 * than the target pixel width (overshoot would push it off-screen).
 */
function niceLength(v: number): number {
  const decade = Math.pow(10, Math.floor(Math.log10(v)));
  const norm = v / decade;
  let mantissa: number;
  if (norm >= 5) mantissa = 5;
  else if (norm >= 2) mantissa = 2;
  else mantissa = 1;
  return mantissa * decade;
}

function formatNice(v: number): string {
  if (v >= 1) return v.toFixed(0);
  if (v >= 0.1) return v.toFixed(1);
  return v.toFixed(2);
}

/* ─── Backdrop import / clear controls ──────────────────────────── */

function BackdropControls({
  canCalibrate,
  calibrating,
  onStartCalibrate,
  onCancelCalibrate,
  onAutoLayout,
  canAutoLayout,
}: {
  canCalibrate: boolean;
  calibrating: boolean;
  onStartCalibrate: () => void;
  onCancelCalibrate: () => void;
  onAutoLayout: () => void;
  canAutoLayout: boolean;
}) {
  const planBackdrop = useProjectStore((s) => s.project.planBackdrop);
  const setPlanBackdrop = useProjectStore((s) => s.setPlanBackdrop);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Pending multi-page PDF awaiting a page choice via the visual picker.
  const [pendingPdf, setPendingPdf] = useState<{ handle: PdfHandle; fileName: string } | null>(null);

  const onPick = () => fileInputRef.current?.click();

  /** Rasterise the chosen page and commit it as the backdrop. */
  const applyPdfPage = async (handle: PdfHandle, pageIndex: number) => {
    const rendered = await rasterisePdfPage(handle, pageIndex);
    setPlanBackdrop({
      dataUrl: rendered.dataUrl,
      pixelWidth: rendered.pixelWidth,
      pixelHeight: rendered.pixelHeight,
      scale: 1,
      originX: 0,
      originY: 0,
    });
  };

  const onChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (isPdf(file)) {
        // Open via pdf.js (dynamically imported, so the ~200KB of pdf.js
        // code only lands when a user actually picks a PDF). Probe page
        // count first; if multi-page, show the visual thumbnail picker.
        const handle = await openPdf(file);
        if (handle.pageCount > 1) {
          setPendingPdf({ handle, fileName: file.name });
          return; // rendering happens when the user clicks a thumbnail
        }
        await applyPdfPage(handle, 0);
      } else {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const fr = new FileReader();
          fr.onerror = () => reject(fr.error);
          fr.onload = () => resolve(fr.result as string);
          fr.readAsDataURL(file);
        });
        const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
          const img = new Image();
          img.onerror = reject;
          img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
          img.src = dataUrl;
        });
        setPlanBackdrop({
          dataUrl,
          pixelWidth: dims.w,
          pixelHeight: dims.h,
          scale: 1,
          originX: 0,
          originY: 0,
        });
      }
    } catch (err) {
      window.alert(
        `Failed to load backdrop: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      e.target.value = '';
    }
  };

  return (
    <>
    <div className="absolute top-2 right-2 flex gap-1 text-xs">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,application/pdf,.pdf"
        className="hidden"
        onChange={onChosen}
      />
      {canAutoLayout && (
        <button
          onClick={onAutoLayout}
          className="px-2 py-1 rounded border border-surface-300 bg-white hover:bg-surface-100"
          title="Spread elements out across the plan view (assigns planX = station, planY = sine-wave offset)"
        >
          Auto-layout
        </button>
      )}
      <button
        onClick={onPick}
        className="px-2 py-1 rounded border border-surface-300 bg-white hover:bg-surface-100"
        title="Choose a raster image (PNG, JPEG) or a PDF site plan to use as a positioning backdrop"
      >
        {planBackdrop ? 'Replace backdrop…' : 'Set backdrop…'}
      </button>
      {canCalibrate && (
        <button
          onClick={calibrating ? onCancelCalibrate : onStartCalibrate}
          className={[
            'px-2 py-1 rounded border',
            calibrating
              ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
              : 'border-surface-300 bg-white hover:bg-surface-100',
          ].join(' ')}
          title="Click two known points on the backdrop and supply their plan-coordinates to set scale + origin"
        >
          {calibrating ? 'Cancel calibrate' : 'Calibrate…'}
        </button>
      )}
      {planBackdrop && (
        <button
          onClick={() => setPlanBackdrop(undefined)}
          className="px-2 py-1 rounded border border-surface-300 bg-white hover:bg-red-50 hover:text-red-700"
        >
          Clear
        </button>
      )}
    </div>
    {pendingPdf && (
      <PdfPagePicker
        handle={pendingPdf.handle}
        fileName={pendingPdf.fileName}
        onCancel={() => setPendingPdf(null)}
        onPick={async (pageIndex) => {
          const p = pendingPdf;
          setPendingPdf(null);
          await applyPdfPage(p.handle, pageIndex);
        }}
      />
    )}
    </>
  );
}

/**
 * Two-point backdrop calibration solver. See the call site in PlanView.
 */
function solveAndApplyCalibration(
  state: { px1: number; py1: number; planX1: number; planY1: number },
  px2: number,
  py2: number,
  planX2: number,
  planY2: number,
  backdrop: PlanBackdrop | undefined,
  view: PlanViewGeom,
  setPlanBackdrop: (b: PlanBackdrop | undefined) => void,
): void {
  if (!backdrop) return;
  if (!view.backdrop) return;
  const { x: drawX, y: drawY, w: drawW } = view.backdrop;
  const drawScale = drawW / backdrop.pixelWidth;

  const imgPx1 = (state.px1 - drawX) / drawScale;
  const imgPy1 = (state.py1 - drawY) / drawScale;
  const imgPx2 = (px2 - drawX) / drawScale;
  const imgPy2 = (py2 - drawY) / drawScale;

  const dxImg = imgPx2 - imgPx1;
  const dyImg = imgPy2 - imgPy1;
  const dxPlan = planX2 - state.planX1;
  const dyPlan = planY2 - state.planY1;

  let scale: number;
  if (Math.abs(dxImg) >= Math.abs(dyImg) && Math.abs(dxImg) > 1e-9) {
    scale = dxPlan / dxImg;
  } else if (Math.abs(dyImg) > 1e-9) {
    scale = -dyPlan / dyImg;
  } else {
    window.alert('Calibration points are too close together.');
    return;
  }
  if (!Number.isFinite(scale) || scale === 0) {
    window.alert('Could not solve calibration.');
    return;
  }

  const originX = state.planX1 - imgPx1 * scale;
  const originY = state.planY1 - (backdrop.pixelHeight - imgPy1) * scale;

  setPlanBackdrop({ ...backdrop, scale, originX, originY });
}
