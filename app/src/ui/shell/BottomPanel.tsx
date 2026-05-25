import { useEffect, useMemo, useRef } from 'react';
import { useProjectStore } from '@/state/project-store';
import { validateProject, type ValidationIssue } from '@/domain/validate';
import type { ProfilePoint } from '@/engine/solver';

export function BottomPanel() {
  const project = useProjectStore((s) => s.project);
  const diagnostics = useProjectStore((s) => s.diagnostics);
  const sourceName = useProjectStore((s) => s.sourceName);
  const solveResult = useProjectStore((s) => s.solveResult);
  const selectedProfileIndex = useProjectStore((s) => s.selectedProfileIndex);

  // Live network validation — runs on every project change. Pure + cheap;
  // catches structural issues before the user hits Run.
  const validationIssues = useMemo(() => validateProject(project), [project]);

  const errors = diagnostics.filter((d) => d.severity === 'error');
  const warnings = diagnostics.filter((d) => d.severity === 'warning');

  const validationErrors = validationIssues.filter((i) => i.level === 'error').length;
  const validationWarnings = validationIssues.filter((i) => i.level === 'warning').length;

  // Show only the SELECTED profile's diagnostics (plus solver-level
  // diagnostics that aren't profile-scoped). Switching profiles changes the
  // visible noise without changing the underlying solve result.
  const idx = Math.max(
    0,
    Math.min(selectedProfileIndex, (solveResult?.profiles.length ?? 1) - 1),
  );
  const solverDiags = [
    ...(solveResult?.diagnostics ?? []),
    ...(solveResult?.profiles[idx]?.diagnostics ?? []),
  ];
  const solverErrors = solverDiags.filter((d) => d.level === 'error').length;
  const solverWarnings = solverDiags.filter((d) => d.level === 'warn').length;

  const hasAnything =
    diagnostics.length > 0 || validationIssues.length > 0 || !!solveResult;

  return (
    <div className="p-3 text-sm h-full flex flex-col min-h-0">
      <h2 className="font-semibold text-surface-700 uppercase tracking-wide text-xs mb-2">
        Results &amp; Diagnostics
        {diagnostics.length > 0 && (
          <span className="ml-2 font-normal normal-case tracking-normal text-surface-700">
            — parser: {errors.length}E / {warnings.length}W
            {sourceName && ` in ${sourceName}`}
          </span>
        )}
        {validationIssues.length > 0 && (
          <span className="ml-2 font-normal normal-case tracking-normal text-surface-700">
            · validation: {validationErrors}E / {validationWarnings}W
          </span>
        )}
        {solveResult && (
          <span className="ml-2 font-normal normal-case tracking-normal text-surface-700">
            · solver: {solveResult.profiles.length} profile
            {solveResult.profiles.length === 1 ? '' : 's'}, {solverErrors}E / {solverWarnings}W
          </span>
        )}
      </h2>

      {!hasAnything ? (
        <p className="text-xs text-surface-700">
          Open a .wsw file or build a network with the left panel. Validation issues will
          appear here as you edit; click <strong>Run</strong> to compute the water-surface
          profile and draw HGL / EGL.
        </p>
      ) : (
        <div className="overflow-auto flex-1 min-h-0 space-y-3">
          {solveResult && solveResult.profiles[idx] && (
            <ResultsTable points={solveResult.profiles[idx]!.points} />
          )}
          {validationIssues.length > 0 && (
            <ValidationTable issues={validationIssues} />
          )}
          {diagnostics.length > 0 && (
            <ParserDiagnosticsTable diags={diagnostics} />
          )}
          {solveResult && (
            <SolverDiagnosticsTable diags={solverDiags} />
          )}
        </div>
      )}
    </div>
  );
}

/* ─── Section: per-element hydraulic results ───────────────────────── */

function ResultsTable({ points }: { points: ProfilePoint[] }) {
  const selectElement = useProjectStore((s) => s.selectElement);
  const selectedElementId = useProjectStore((s) => s.selectedElementId);

  /**
   * Scroll the row matching the newly-selected element into view. Triggered
   * when the user picks a marker on the canvas (or a row in the left panel)
   * while the results table is the focused/visible bottom-panel section.
   * `block: 'nearest'` keeps already-visible rows from jumping.
   */
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (!selectedElementId || !tbodyRef.current) return;
    const row = tbodyRef.current.querySelector(
      `[data-element-id="${cssEscape(selectedElementId)}"]`,
    );
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selectedElementId]);

  if (points.length === 0) return null;

  // Compact dense table — one row per profile point, columns matching the
  // values an engineer would scan in a WSPG .OUT report.
  return (
    <div>
      <SectionHeader>Profile points ({points.length})</SectionHeader>
      <table className="w-full text-xs font-mono">
        <thead className="text-left text-surface-700 sticky top-0 bg-white">
          <tr>
            <Th>Station</Th>
            <Th>El</Th>
            <Th right>Invert</Th>
            <Th right>Depth</Th>
            <Th right>WS</Th>
            <Th right>V</Th>
            <Th right>HV</Th>
            <Th right>EGL</Th>
            <Th right>Q</Th>
            <Th right>Dc</Th>
            <Th>Mode</Th>
          </tr>
        </thead>
        <tbody ref={tbodyRef}>
          {points.map((p, i) => {
            const isSel = p.elementId === selectedElementId;
            return (
              <tr
                key={i}
                data-element-id={p.elementId ?? ''}
                onClick={() =>
                  selectElement(isSel ? null : (p.elementId as string))
                }
                className={[
                  'cursor-pointer border-t border-surface-200',
                  isSel ? 'bg-sky-50' : 'hover:bg-surface-50',
                ].join(' ')}
                title="Click to select this element in the right panel"
              >
                <Td>{formatStation(p.station)}</Td>
                <Td>
                  <span className="font-semibold">{p.kind}</span>
                  <span className="text-surface-700"> {p.elementId}</span>
                </Td>
                <Td right>{p.invert.toFixed(2)}</Td>
                <Td right>{p.D.toFixed(3)}</Td>
                <Td right>{p.HGL.toFixed(2)}</Td>
                <Td right>{p.V.toFixed(2)}</Td>
                <Td right>{p.HV.toFixed(3)}</Td>
                <Td right>{p.EGL.toFixed(2)}</Td>
                <Td right>{p.Q.toFixed(2)}</Td>
                <Td right>{p.Dc !== undefined ? p.Dc.toFixed(3) : '—'}</Td>
                <Td>
                  <span
                    className={
                      p.flowMode === 'pressure' ? 'text-amber-700 font-semibold' : 'text-surface-700'
                    }
                  >
                    {p.flowMode === 'pressure' ? 'PRESS' : 'open'}
                  </span>
                </Td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th className={['px-2 py-1 font-medium', right ? 'text-right' : ''].join(' ')}>
      {children}
    </th>
  );
}

function Td({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return <td className={['px-2 py-1', right ? 'text-right' : ''].join(' ')}>{children}</td>;
}

function formatStation(s: number): string {
  const sign = s < 0 ? '-' : '';
  const a = Math.abs(s);
  const whole = Math.floor(a / 100);
  const frac = a - whole * 100;
  return `${sign}${whole}+${frac.toFixed(2).padStart(5, '0')}`;
}

/* ─── Section: pre-flight validation ───────────────────────────────── */

function ValidationTable({ issues }: { issues: ValidationIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <div>
      <SectionHeader>Pre-flight validation</SectionHeader>
      <table className="w-full text-xs">
        <thead className="text-left text-surface-700 sticky top-0 bg-white">
          <tr>
            <th className="px-2 py-1 font-medium">Level</th>
            <th className="px-2 py-1 font-medium">Ref</th>
            <th className="px-2 py-1 font-medium">Message</th>
          </tr>
        </thead>
        <tbody>
          {issues.map((d, i) => (
            <tr key={i} className="border-t border-surface-200">
              <td className={'px-2 py-1 font-medium ' + levelClass(d.level)}>{d.level}</td>
              <td className="px-2 py-1 font-mono text-surface-700">{refOf(d)}</td>
              <td className="px-2 py-1">{d.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ─── Section: parser diagnostics (file load) ──────────────────────── */

function ParserDiagnosticsTable({
  diags,
}: {
  diags: { severity: 'error' | 'warning'; line?: number; code: string; message: string }[];
}) {
  return (
    <div>
      <SectionHeader>Parser diagnostics</SectionHeader>
      <table className="w-full text-xs">
        <thead className="text-left text-surface-700 sticky top-0 bg-white">
          <tr>
            <th className="px-2 py-1 font-medium">Severity</th>
            <th className="px-2 py-1 font-medium">Line</th>
            <th className="px-2 py-1 font-medium">Code</th>
            <th className="px-2 py-1 font-medium">Message</th>
          </tr>
        </thead>
        <tbody>
          {diags.map((d, i) => (
            <tr key={i} className="border-t border-surface-200">
              <td className={'px-2 py-1 font-medium ' + levelClass(d.severity)}>{d.severity}</td>
              <td className="px-2 py-1 text-surface-700">{d.line ?? '—'}</td>
              <td className="px-2 py-1 font-mono">{d.code}</td>
              <td className="px-2 py-1">{d.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ─── Section: solver diagnostics ──────────────────────────────────── */

function SolverDiagnosticsTable({
  diags,
}: {
  diags: { level: 'info' | 'warn' | 'error'; message: string; elementId?: string; station?: number }[];
}) {
  return (
    <div>
      <SectionHeader>Solver diagnostics</SectionHeader>
      {diags.length === 0 ? (
        <p className="text-xs text-surface-700">Solver ran clean — no diagnostics to show.</p>
      ) : (
        <table className="w-full text-xs">
          <thead className="text-left text-surface-700 sticky top-0 bg-white">
            <tr>
              <th className="px-2 py-1 font-medium">Level</th>
              <th className="px-2 py-1 font-medium">Element</th>
              <th className="px-2 py-1 font-medium">Station</th>
              <th className="px-2 py-1 font-medium">Message</th>
            </tr>
          </thead>
          <tbody>
            {diags.map((d, i) => (
              <tr key={i} className="border-t border-surface-200">
                <td className={'px-2 py-1 font-medium ' + levelClass(d.level)}>{d.level}</td>
                <td className="px-2 py-1 font-mono text-surface-700">{d.elementId ?? '—'}</td>
                <td className="px-2 py-1 font-mono text-surface-700">
                  {d.station !== undefined ? d.station.toFixed(2) : '—'}
                </td>
                <td className="px-2 py-1">{d.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* ─── helpers ──────────────────────────────────────────────────────── */

function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[10px] uppercase tracking-wide text-surface-700 font-semibold mb-1">
      {children}
    </div>
  );
}

function levelClass(level: string): string {
  switch (level) {
    case 'error':
      return 'text-red-600';
    case 'warning':
    case 'warn':
      return 'text-amber-600';
    default:
      return 'text-surface-700';
  }
}

/** Same escape helper as LeftPanel — see notes there. */
function cssEscape(s: string): string {
  if (typeof (globalThis as { CSS?: { escape?: (v: string) => string } }).CSS?.escape === 'function') {
    return (globalThis as { CSS: { escape: (v: string) => string } }).CSS.escape(s);
  }
  return s.replace(/["'\\]/g, '\\$&');
}

function refOf(issue: ValidationIssue): string {
  if (issue.elementId) return issue.elementId;
  if (issue.sectionId !== undefined) return `#${issue.sectionId}`;
  if (issue.profileIndex !== undefined) return `P${issue.profileIndex + 1}`;
  return '—';
}
