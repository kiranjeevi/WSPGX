/**
 * Print / PDF report builder.
 *
 * Produces a self-contained, print-friendly HTML document combining the
 * project metadata, the profile plot (embedded as a PNG so it survives the
 * print pipeline), and a per-element results table. The caller opens a new
 * window, writes this HTML, and triggers `window.print()` — the browser's
 * "Save as PDF" then yields a submittal-ready document.
 */

import type { Project } from '@/domain/project';
import type { SolveResult, ProfilePoint } from '@/engine/solver';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtStation(s: number): string {
  const sign = s < 0 ? '-' : '';
  const a = Math.abs(s);
  const whole = Math.floor(a / 100);
  const frac = a - whole * 100;
  return `${sign}${whole}+${frac.toFixed(2).padStart(5, '0')}`;
}

function num(v: number | undefined, dp = 2): string {
  return v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(dp);
}

function resultsTable(points: ProfilePoint[]): string {
  if (points.length === 0) {
    return '<p class="muted">No solver results — run the analysis before printing.</p>';
  }
  const rows = points
    .map(
      (p) => `<tr>
        <td>${esc(`${p.kind} ${p.elementId}`)}</td>
        <td class="r">${fmtStation(p.station)}</td>
        <td class="r">${num(p.invert)}</td>
        <td class="r">${num(p.D, 3)}</td>
        <td class="r">${num(p.HGL)}</td>
        <td class="r">${num(p.Q)}</td>
        <td class="r">${num(p.V)}</td>
        <td class="r">${num(p.HV, 3)}</td>
        <td class="r">${num(p.EGL)}</td>
        <td class="r">${num(p.Dc, 3)}</td>
        <td>${p.flowMode === 'pressure' ? 'PRESS' : 'open'}</td>
      </tr>`,
    )
    .join('\n');
  return `<table>
    <thead><tr>
      <th>Element</th><th class="r">Station</th><th class="r">Invert</th>
      <th class="r">Depth</th><th class="r">WS</th><th class="r">Q</th>
      <th class="r">V</th><th class="r">HV</th><th class="r">EGL</th>
      <th class="r">Dc</th><th>Mode</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

export interface ReportOptions {
  /** Profile plot as a PNG data URL (from svgToPngDataUrl). Optional. */
  profilePng?: string;
  /** Which profile index the table + plot represent. */
  profileIndex?: number;
}

export function buildReportHtml(
  project: Project,
  result: SolveResult | null,
  opts: ReportOptions = {},
): string {
  const idx = opts.profileIndex ?? 0;
  const points = result?.profiles[idx]?.points ?? [];
  const title = project.title.filter((t) => t && t.trim() !== '');
  const now = new Date().toLocaleString();
  const meta = [
    `${project.elements.length} elements`,
    `${project.sections.length} channel sections`,
    `units: ${project.units}`,
    `dialect: ${project.dialect ?? 'CFS-ft'}`,
  ].join(' · ');

  const diagBlock = (() => {
    const diags = [
      ...(result?.diagnostics ?? []),
      ...(result?.profiles[idx]?.diagnostics ?? []),
    ];
    if (diags.length === 0) return '';
    const items = diags
      .map((d) => `<li class="${d.level}">${esc(d.message)}</li>`)
      .join('');
    return `<h2>Diagnostics</h2><ul class="diags">${items}</ul>`;
  })();

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${esc(title[0] ?? 'WSPGX Report')}</title>
<style>
  * { box-sizing: border-box; }
  body { font: 12px/1.4 -apple-system, Segoe UI, Roboto, sans-serif; color: #0f172a; margin: 24px; }
  h1 { font-size: 18px; margin: 0 0 2px; }
  h2 { font-size: 13px; margin: 18px 0 6px; text-transform: uppercase; letter-spacing: .04em; color: #475569; }
  .sub { color: #475569; font-size: 12px; margin: 0; }
  .meta { color: #64748b; font-size: 11px; margin: 6px 0 0; }
  .plot { margin: 14px 0; border: 1px solid #cbd5e1; border-radius: 4px; }
  .plot img { width: 100%; display: block; }
  table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
  th, td { padding: 3px 6px; border-bottom: 1px solid #e2e8f0; text-align: left; }
  th { background: #f1f5f9; }
  td.r, th.r { text-align: right; font-variant-numeric: tabular-nums; }
  .muted { color: #94a3b8; font-style: italic; }
  ul.diags { margin: 4px 0; padding-left: 18px; }
  ul.diags li.error { color: #b91c1c; }
  ul.diags li.warn { color: #b45309; }
  ul.diags li.info { color: #475569; }
  .foot { margin-top: 18px; color: #94a3b8; font-size: 10px; border-top: 1px solid #e2e8f0; padding-top: 6px; }
  @media print { body { margin: 0; } @page { margin: 14mm; } }
</style>
</head>
<body>
  <h1>${esc(title[0] ?? '(untitled project)')}</h1>
  ${title[1] ? `<p class="sub">${esc(title[1])}</p>` : ''}
  ${title[2] ? `<p class="sub">${esc(title[2])}</p>` : ''}
  <p class="meta">${esc(meta)} · generated ${esc(now)}</p>

  ${opts.profilePng ? `<div class="plot"><img src="${opts.profilePng}" alt="Profile" /></div>` : ''}

  <h2>Profile results${result && result.profiles.length > 1 ? ` (profile ${idx + 1})` : ''}</h2>
  ${resultsTable(points)}

  ${diagBlock}

  <div class="foot">Generated by WSPGX — Water Surface Pressure Gradient</div>
</body>
</html>`;
}
