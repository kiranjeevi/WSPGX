import { useRef } from 'react';
import { useProjectStore } from '@/state/project-store';
import { MainCanvas } from './MainCanvas';
import { PlanView } from './PlanView';
import { exportSvgAsPng, svgToPngDataUrl, filenameSlug } from './svg-export';
import { buildReportHtml } from './report';

/**
 * Tab-switched container for the central canvas. Two modes:
 *   - Profile: station × elevation hydraulic profile (existing)
 *   - Plan:    XY layout over an optional reference image (new)
 *
 * View mode lives on the project store so the choice persists across
 * panel re-renders and across profile switches.
 */
export function CanvasArea() {
  const viewMode = useProjectStore((s) => s.viewMode);
  const setViewMode = useProjectStore((s) => s.setViewMode);
  const projectTitle = useProjectStore((s) => s.project.title[0] ?? '');
  const snapEnabled = useProjectStore((s) => s.snapEnabled);
  const snapSpacing = useProjectStore((s) => s.snapSpacing);
  const setSnapEnabled = useProjectStore((s) => s.setSnapEnabled);
  const setSnapSpacing = useProjectStore((s) => s.setSnapSpacing);
  const solveResult = useProjectStore((s) => s.solveResult);
  const baselineResult = useProjectStore((s) => s.baselineResult);
  const baselineLabel = useProjectStore((s) => s.baselineLabel);
  const captureBaseline = useProjectStore((s) => s.captureBaseline);
  const clearBaseline = useProjectStore((s) => s.clearBaseline);
  const stageRef = useRef<HTMLDivElement>(null);

  const onExport = async () => {
    // Both Plan and Profile views render their content into a single SVG
    // mounted inside the stage container. Find it at export time so we
    // don't have to plumb refs through both view components.
    const svg = stageRef.current?.querySelector('svg');
    if (!svg) {
      window.alert('No view to export — load or build a network first.');
      return;
    }
    const slug = filenameSlug(projectTitle, 'wspgx');
    const suffix = viewMode === 'plan' ? 'plan' : 'profile';
    try {
      await exportSvgAsPng(svg as SVGSVGElement, {
        filename: `${slug}-${suffix}`,
        pixelRatio: 2,
      });
    } catch (err) {
      window.alert(
        `Export failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const onPrint = async () => {
    const project = useProjectStore.getState().project;
    const profileIndex = useProjectStore.getState().selectedProfileIndex;
    // Embed the profile plot when we're on the Profile tab.
    let profilePng: string | undefined;
    const svg = stageRef.current?.querySelector('svg');
    if (svg) {
      try {
        profilePng = await svgToPngDataUrl(svg as SVGSVGElement, 2);
      } catch {
        // Plot embed is best-effort; the report still prints the table.
      }
    }
    const html = buildReportHtml(project, solveResult, { profilePng, profileIndex });
    const win = window.open('', '_blank');
    if (!win) {
      window.alert('Could not open a print window — check your popup blocker.');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    // Give the embedded image a tick to load before invoking print.
    win.onload = () => {
      win.focus();
      win.print();
    };
  };

  return (
    <div className="h-full w-full flex flex-col">
      <div className="flex items-center gap-1 px-3 py-1 border-b border-surface-200 bg-surface-0 text-xs">
        <ViewTab
          active={viewMode === 'profile'}
          onClick={() => setViewMode('profile')}
          label="Profile"
          hint="Station × elevation, with HGL / EGL after solver runs"
        />
        <ViewTab
          active={viewMode === 'plan'}
          onClick={() => setViewMode('plan')}
          label="Plan"
          hint="2D layout — drop nodes spatially, optionally over a reference image"
        />
        <div className="flex-1" />
        <label
          className="flex items-center gap-1 select-none cursor-pointer"
          title="Snap node + waypoint drops to a grid (hold Shift during a drag to bypass)"
        >
          <input
            type="checkbox"
            checked={snapEnabled}
            onChange={(e) => setSnapEnabled(e.target.checked)}
            className="cursor-pointer"
          />
          <span className="text-surface-700">Snap</span>
        </label>
        <input
          type="number"
          step={0.5}
          min={0.01}
          value={snapSpacing}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (Number.isFinite(v) && v > 0) setSnapSpacing(v);
          }}
          disabled={!snapEnabled}
          title="Grid spacing (in plan units / station ft / elevation ft)"
          className="w-14 px-1 py-0.5 border border-surface-200 rounded font-mono text-right disabled:opacity-40"
        />
        {viewMode === 'profile' && (
          <>
            <span className="mx-1 text-surface-300">·</span>
            {baselineResult ? (
              <button
                onClick={clearBaseline}
                title={`Comparing against captured baseline${baselineLabel ? ` "${baselineLabel}"` : ''}. Click to clear.`}
                className="px-2 py-1 rounded border border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100"
              >
                ✕ Clear baseline
              </button>
            ) : (
              <button
                onClick={captureBaseline}
                disabled={!solveResult}
                title={
                  solveResult
                    ? 'Capture the current solve as a baseline; subsequent solves overlay it as ghost HGL/EGL lines'
                    : 'Run the solver first, then capture a baseline to compare against'
                }
                className="px-2 py-1 rounded border border-surface-200 hover:bg-surface-100 text-surface-700 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                ⊕ Capture baseline
              </button>
            )}
          </>
        )}
        <span className="mx-1 text-surface-300">·</span>
        <button
          onClick={onExport}
          title={`Export the current ${viewMode} view as a PNG image`}
          className="px-2 py-1 rounded border border-surface-200 hover:bg-surface-100 text-surface-700"
        >
          ⬇ Export PNG
        </button>
        <button
          onClick={onPrint}
          title="Print a report (profile plot + results table) — use the browser's Save as PDF"
          className="px-2 py-1 rounded border border-surface-200 hover:bg-surface-100 text-surface-700"
        >
          🖨 Print / PDF
        </button>
      </div>
      <div ref={stageRef} className="flex-1 min-h-0">
        {viewMode === 'profile' ? <MainCanvas /> : <PlanView />}
      </div>
    </div>
  );
}

function ViewTab({
  active,
  onClick,
  label,
  hint,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  hint: string;
}) {
  return (
    <button
      onClick={onClick}
      title={hint}
      className={[
        'px-3 py-1 rounded-t border-b-2 -mb-px',
        active
          ? 'border-accent-500 text-accent-700 font-semibold bg-white'
          : 'border-transparent text-surface-700 hover:bg-surface-100',
      ].join(' ')}
    >
      {label}
    </button>
  );
}
