/**
 * Cross-section preview — small SVG drawing of the channel shape.
 *
 * Renders one shape per ChannelSection.kind:
 *   pipe                — N circles side-by-side (multi-barrel)
 *   rectangular-open    — open box
 *   trapezoidal-open    — trapezoid using zL / zR
 *   trapezoidal-covered — trapezoid with a lid
 *   irregular-open      — polygon walk (open at top)
 *   irregular-covered   — closed polygon
 *
 * Optional `depth` overlays a water surface as a horizontal cyan band
 * filled below the WS line, plus a top-of-water tick at depth above invert.
 *
 * Sized to fit a 220×120 viewport. The shape auto-fits to the viewport
 * with 8 px padding so the preview is always recognisable regardless of
 * actual channel dimensions.
 */

import type { ChannelSection } from '@/domain/channels';

const W = 220;
const H = 120;
const PAD = 10;

export function CrossSection({
  section,
  depth,
}: {
  section: ChannelSection;
  depth?: number;
}) {
  switch (section.kind) {
    case 'pipe':
      return <PipePreview diameter={section.diameter} count={section.count} depth={depth} />;
    case 'rectangular-open':
      return (
        <BoxPreview
          baseWidth={section.baseWidth}
          height={section.baseWidth * 0.6} // illustrative height for an open channel
          covered={false}
          piers={section.piers?.count ?? 0}
          depth={depth}
        />
      );
    case 'trapezoidal-open':
      return (
        <TrapPreview
          baseWidth={section.baseWidth}
          height={Math.max(section.baseWidth, 4) * 0.5}
          zL={section.zL}
          zR={section.zR}
          covered={false}
          piers={section.piers?.count ?? 0}
          depth={depth}
        />
      );
    case 'trapezoidal-covered':
      return (
        <TrapPreview
          baseWidth={section.baseWidth}
          height={section.height}
          zL={section.zL}
          zR={section.zR}
          covered
          piers={section.piers?.count ?? 0}
          depth={depth}
        />
      );
    case 'irregular-open':
    case 'irregular-covered':
      return (
        <IrregularPreview
          points={section.points}
          covered={section.kind === 'irregular-covered'}
          depth={depth}
        />
      );
    default:
      return null;
  }
}

/* ─── Pipe (Type 4) ─────────────────────────────────────────────────── */

function PipePreview({
  diameter,
  count,
  depth,
}: {
  diameter: number;
  count: number;
  depth?: number;
}) {
  // Lay barrels out side-by-side. Auto-fit the assembly into the viewport.
  const totalWidth = diameter * count;
  const totalHeight = diameter;
  const s = fitScale(totalWidth, totalHeight);
  const xOff = (W - totalWidth * s) / 2;
  const yOff = (H - totalHeight * s) / 2;
  const r = (diameter / 2) * s;
  return (
    <PreviewSvg>
      {Array.from({ length: count }).map((_, i) => {
        const cx = xOff + (i + 0.5) * diameter * s;
        const cy = H - yOff - r;
        return (
          <circle
            key={i}
            cx={cx}
            cy={cy}
            r={r}
            fill="white"
            stroke="#475569"
            strokeWidth={1.25}
          />
        );
      })}
      {depth !== undefined && depth > 0 && depth < diameter && (
        <PipeWaterFill
          xOff={xOff}
          yOff={yOff}
          r={r}
          diameter={diameter}
          count={count}
          depth={depth}
          scale={s}
        />
      )}
    </PreviewSvg>
  );
}

function PipeWaterFill({
  xOff,
  yOff,
  r,
  diameter,
  count,
  depth,
  scale,
}: {
  xOff: number;
  yOff: number;
  r: number;
  diameter: number;
  count: number;
  depth: number;
  scale: number;
}) {
  // Water surface elevation in pixel space (relative to viewport top).
  const wsY = H - yOff - depth * scale;
  // Clip the water rectangle to each circle.
  return (
    <g>
      {Array.from({ length: count }).map((_, i) => {
        const cx = xOff + (i + 0.5) * diameter * scale;
        const cy = H - yOff - r;
        const clipId = `pipe-clip-${i}`;
        return (
          <g key={i}>
            <defs>
              <clipPath id={clipId}>
                <circle cx={cx} cy={cy} r={r} />
              </clipPath>
            </defs>
            <rect
              x={cx - r}
              y={wsY}
              width={2 * r}
              height={cy + r - wsY}
              fill="#0ea5e9"
              fillOpacity={0.35}
              clipPath={`url(#${clipId})`}
            />
          </g>
        );
      })}
      <line x1={xOff} x2={xOff + diameter * count * scale} y1={wsY} y2={wsY} stroke="#0ea5e9" strokeWidth={1.5} />
    </g>
  );
}

/* ─── Open / covered rectangle (Type 2 & 3 vertical-walled) ────────── */

function BoxPreview({
  baseWidth,
  height,
  covered,
  piers,
  depth,
}: {
  baseWidth: number;
  height: number;
  covered: boolean;
  piers: number;
  depth?: number;
}) {
  return (
    <TrapPreview
      baseWidth={baseWidth}
      height={height}
      zL={0}
      zR={0}
      covered={covered}
      piers={piers}
      depth={depth}
    />
  );
}

/* ─── Trapezoid (Type 1, 3) ────────────────────────────────────────── */

function TrapPreview({
  baseWidth,
  height,
  zL,
  zR,
  covered,
  piers,
  depth,
}: {
  baseWidth: number;
  height: number;
  zL: number;
  zR: number;
  covered: boolean;
  piers: number;
  depth?: number;
}) {
  const topWidth = baseWidth + height * (zL + zR);
  const totalWidth = topWidth;
  const s = fitScale(totalWidth, height);
  const xOff = (W - totalWidth * s) / 2;
  const yOff = (H - height * s) / 2;
  const yBot = H - yOff;
  const yTop = H - yOff - height * s;
  // Left invert corner is at x = xOff + zL*height*s; right invert at xOff + zL*h*s + base*s.
  const xLeftInvert = xOff + zL * height * s;
  const xRightInvert = xLeftInvert + baseWidth * s;
  const xLeftTop = xOff;
  const xRightTop = xOff + topWidth * s;

  // Wall path: left top → left invert → right invert → right top
  const walls = `M ${xLeftTop} ${yTop} L ${xLeftInvert} ${yBot} L ${xRightInvert} ${yBot} L ${xRightTop} ${yTop}`;
  const cover = covered ? `M ${xLeftTop} ${yTop} L ${xRightTop} ${yTop}` : '';

  return (
    <PreviewSvg>
      {/* Optional water fill — drawn under the walls so the wall lines stay crisp. */}
      {depth !== undefined && depth > 0 && (
        <TrapWater
          xLeftInvert={xLeftInvert}
          xRightInvert={xRightInvert}
          yBot={yBot}
          height={height}
          zL={zL}
          zR={zR}
          scale={s}
          depth={depth}
          maxDepth={height}
        />
      )}
      <path d={walls} fill="none" stroke="#475569" strokeWidth={1.5} />
      {covered && <path d={cover} fill="none" stroke="#475569" strokeWidth={1.5} />}
      {/* Pier columns (rough — evenly spaced inside the channel for shape only) */}
      {piers > 0 &&
        Array.from({ length: piers }).map((_, i) => {
          const t = (i + 1) / (piers + 1);
          const xMid = xLeftInvert + t * (xRightInvert - xLeftInvert);
          return (
            <rect
              key={i}
              x={xMid - 1.5}
              y={yTop}
              width={3}
              height={yBot - yTop}
              fill="#cbd5e1"
              stroke="#475569"
              strokeWidth={0.5}
            />
          );
        })}
    </PreviewSvg>
  );
}

function TrapWater({
  xLeftInvert,
  xRightInvert,
  yBot,
  zL,
  zR,
  scale,
  depth,
  maxDepth,
}: {
  xLeftInvert: number;
  xRightInvert: number;
  yBot: number;
  height: number;
  zL: number;
  zR: number;
  scale: number;
  depth: number;
  maxDepth: number;
}) {
  const d = Math.min(depth, maxDepth);
  const wsY = yBot - d * scale;
  const xLeftWs = xLeftInvert - d * zL * scale;
  const xRightWs = xRightInvert + d * zR * scale;
  // Water polygon: left invert → right invert → right WS → left WS
  const path = `M ${xLeftInvert} ${yBot} L ${xRightInvert} ${yBot} L ${xRightWs} ${wsY} L ${xLeftWs} ${wsY} Z`;
  return (
    <g>
      <path d={path} fill="#0ea5e9" fillOpacity={0.35} stroke="none" />
      <line x1={xLeftWs} x2={xRightWs} y1={wsY} y2={wsY} stroke="#0ea5e9" strokeWidth={1.5} />
    </g>
  );
}

/* ─── Irregular (Type 5/6) ──────────────────────────────────────────── */

function IrregularPreview({
  points,
  covered,
  depth,
}: {
  points: { x: number; y: number }[];
  covered: boolean;
  depth?: number;
}) {
  if (points.length < 2) return <PreviewSvg />;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const xRange = Math.max(1e-6, xMax - xMin);
  const yRange = Math.max(1e-6, yMax - yMin);
  const s = fitScale(xRange, yRange);
  const xOff = (W - xRange * s) / 2;
  const yOff = (H - yRange * s) / 2;
  const proj = (p: { x: number; y: number }) => ({
    x: xOff + (p.x - xMin) * s,
    y: H - (yOff + (p.y - yMin) * s), // invert y-axis (drainage convention)
  });
  const projected = points.map(proj);
  const wallPath = projected.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const closingEdge = covered
    ? `${projected[projected.length - 1]!.x.toFixed(1)},${projected[projected.length - 1]!.y.toFixed(1)} ${projected[0]!.x.toFixed(1)},${projected[0]!.y.toFixed(1)}`
    : null;

  // Water: draw a horizontal band at the depth above invert (= yMin).
  const wsElev = yMin + (depth ?? 0);
  const wsY = H - (yOff + (wsElev - yMin) * s);
  const showWater = depth !== undefined && depth > 0;

  return (
    <PreviewSvg>
      {showWater && (
        <IrregularWaterFill projected={projected} wsY={wsY} fillBelow />
      )}
      <polyline points={wallPath} fill="none" stroke="#475569" strokeWidth={1.5} />
      {closingEdge && (
        <polyline
          points={closingEdge}
          fill="none"
          stroke="#475569"
          strokeWidth={1}
          strokeDasharray="3 2"
        />
      )}
      {showWater && (
        <line x1={xOff} x2={xOff + xRange * s} y1={wsY} y2={wsY} stroke="#0ea5e9" strokeWidth={1.5} />
      )}
    </PreviewSvg>
  );
}

/**
 * Crude water fill for irregular sections: clip a sky-blue rectangle below
 * `wsY` to the polygon. Uses an SVG clipPath built from the projected
 * vertices. Doesn't try to be exact on overhanging sections; good enough
 * for visual sanity.
 */
function IrregularWaterFill({
  projected,
  wsY,
  fillBelow,
}: {
  projected: { x: number; y: number }[];
  wsY: number;
  fillBelow: boolean;
}) {
  void fillBelow;
  const clipId = 'irreg-clip';
  const polyPath = projected.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') + ' Z';
  return (
    <g>
      <defs>
        <clipPath id={clipId}>
          <path d={polyPath} />
        </clipPath>
      </defs>
      <rect
        x={0}
        y={wsY}
        width={W}
        height={H - wsY}
        fill="#0ea5e9"
        fillOpacity={0.35}
        clipPath={`url(#${clipId})`}
      />
    </g>
  );
}

/* ─── Shared scaffolding ────────────────────────────────────────────── */

function PreviewSvg({ children }: { children?: React.ReactNode }) {
  return (
    <div className="border border-surface-200 rounded bg-white">
      <svg width={W} height={H} className="block" viewBox={`0 0 ${W} ${H}`}>
        {children}
      </svg>
    </div>
  );
}

function fitScale(targetW: number, targetH: number): number {
  const sx = (W - 2 * PAD) / Math.max(targetW, 1e-6);
  const sy = (H - 2 * PAD) / Math.max(targetH, 1e-6);
  return Math.min(sx, sy);
}
