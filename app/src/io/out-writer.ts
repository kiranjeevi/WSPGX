/**
 * WSPG-style `.OUT` report writer.
 *
 * Produces a printable text report from a solved project: a banner, the
 * title block, then one section per Q profile with a per-element results
 * table (station, invert, depth, water-surface, Q, velocity, velocity
 * head, EGL, critical depth, flow mode), followed by a warning summary.
 *
 * The layout mirrors what `out-parser.ts` expects (title lines, a
 * `PROFILE n  Q_FACTOR = …  Q_AT_HEADWORKS = …` header, a keyword table
 * header, then data rows whose first eight numeric tokens are
 * STATION INVERT DEPTH WS Q V HV EGL), so a written report round-trips
 * back through the parser. Station is rendered in WSPG `X+YY.ZZ` form.
 */

import type { Project } from '@/domain/project';
import type { SolveResult, ProfilePoint, SolverDiagnostic } from '@/engine/solver';

const BANNER = '*************************************';

function fmtStation(s: number): string {
  const sign = s < 0 ? '-' : '';
  const a = Math.abs(s);
  const whole = Math.floor(a / 100);
  const frac = a - whole * 100;
  return `${sign}${whole}+${frac.toFixed(2).padStart(5, '0')}`;
}

/** Right-align a number in a fixed field. */
function n(v: number | undefined, width: number, dp = 2): string {
  const str = v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(dp);
  return str.padStart(width);
}

function pad(s: string, width: number): string {
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

function diagLine(d: SolverDiagnostic): string {
  const tag = d.level === 'error' ? 'ERROR' : d.level === 'warn' ? 'WARNING' : 'NOTE';
  const where = d.elementId ? ` [${d.elementId}]` : '';
  return ` ${tag}${where}: ${d.message}`;
}

export function writeOut(project: Project, result: SolveResult): string {
  const out: string[] = [];
  out.push(BANNER);
  out.push('Water Surface Pressure Gradient (WSPG)');
  out.push('WSPGX  TypeScript engine');
  out.push(BANNER);
  out.push('');
  out.push('TITLE INFORMATION');
  out.push(BANNER);
  for (const t of project.title) {
    if (t && t.trim() !== '') out.push(` ${t.trim()}`);
  }
  out.push('');

  result.profiles.forEach((prof, i) => {
    const spec = project.profiles[prof.profileIndex] ?? project.profiles[i];
    const qFactor = spec?.qFactor ?? 1;
    const qSh = spec?.qAtSH;
    out.push(
      `PROFILE ${i + 1}   Q_FACTOR = ${qFactor.toFixed(2)}` +
        (qSh !== undefined ? `   Q_AT_HEADWORKS = ${qSh.toFixed(2)}` : ''),
    );
    out.push(BANNER);
    // Table header — keyword-rich so out-parser recognises it.
    out.push(
      '  ' +
        pad('STATION', 11) +
        n2('INVERT') +
        n2('DEPTH') +
        n2('WS_ELEV') +
        n2('Q') +
        n2('V') +
        n2('HV') +
        n2('EGL_ELEV') +
        n2('Dc') +
        '  MODE   ELEMENT',
    );
    out.push('  ' + '-'.repeat(96));
    for (const p of prof.points) {
      out.push(rowFor(p));
    }
    // Per-profile diagnostics.
    const diags = prof.diagnostics;
    if (diags.length > 0) {
      out.push('');
      out.push(`PROFILE ${i + 1} NOTES`);
      out.push(BANNER);
      for (const d of diags) out.push(diagLine(d));
    }
    out.push('');
  });

  // Solver-level (non-profile) diagnostics.
  out.push('WARNING SUMMARY');
  out.push(BANNER);
  const top = result.diagnostics;
  if (top.length === 0) {
    out.push(' No solver-level warnings.');
  } else {
    for (const d of top) out.push(diagLine(d));
  }
  out.push('');

  return out.join('\r\n');
}

/** Header-cell helper: right-pad a column label to the 10-wide data field. */
function n2(label: string): string {
  return label.padStart(10);
}

function rowFor(p: ProfilePoint): string {
  return (
    '  ' +
    pad(fmtStation(p.station), 11) +
    n(p.invert, 10) +
    n(p.D, 10, 3) +
    n(p.HGL, 10) +
    n(p.Q, 10) +
    n(p.V, 10) +
    n(p.HV, 10, 3) +
    n(p.EGL, 10) +
    n(p.Dc, 10, 3) +
    '  ' +
    pad(p.flowMode === 'pressure' ? 'PRESS' : 'open', 6) +
    ' ' +
    `${p.kind} ${p.elementId}`
  );
}
