/**
 * .OUT report writer — assemble a fixed-width text report from a SolveResult,
 * matching the WSPG .OUT format closely enough for engineers familiar with
 * the original tool to read it without retraining.
 *
 * Format outline (the LA County WSPG manual output samples):
 *
 *   WATER SURFACE PROFILE — TITLE LINE 1
 *                           TITLE LINE 2
 *                           TITLE LINE 3
 *
 *   PROFILE 1   Q_FACTOR = 1.000   Q_AT_HEADWORKS = 1.0 cfs
 *   ────────────────────────────────────────────────────────────
 *   STATION   INVERT  DEPTH  WS_ELEV    Q     V    HV   EGL    Dc   MODE
 *   ────────────────────────────────────────────────────────────
 *   0+00     100.00   0.66   100.66   1.0   0.65  0.01  100.67  0.66  open  SO
 *   1+00     103.00   0.45   103.45   1.0   1.21  0.02  103.47  0.66  open  JX
 *   ...
 *   ────────────────────────────────────────────────────────────
 *   DIAGNOSTICS:
 *     [info ] Boundary at SO #n1: D=0.660, mode=open, Dc=0.660
 *     [warn ] ...
 *
 * Numeric formatting:
 *   - station rendered as "X+YY.ZZ" (WSPG stationing convention)
 *   - elevations: 2 decimal places
 *   - depth / HV / V / Sf: 3 decimal places
 *   - mode flag: 'open' / 'PRESS'
 */

import type { Project } from '@/domain/project';
import type { SolveResult, ProfilePoint, SolverDiagnostic } from '../solver/types';

export function writeOut(project: Project, result: SolveResult): string {
  const lines: string[] = [];
  lines.push(...titleBlock(project));
  lines.push('');

  for (const profile of result.profiles) {
    const spec = project.profiles[profile.profileIndex] ?? { qFactor: 1.0 };
    lines.push(profileHeader(profile.profileIndex, spec.qFactor, profile.points));
    lines.push(SEP);
    lines.push(tableHeader());
    lines.push(SEP);
    for (const p of profile.points) lines.push(rowFor(p));
    lines.push(SEP);
    if (profile.diagnostics.length > 0) {
      lines.push('PROFILE DIAGNOSTICS:');
      for (const d of profile.diagnostics) lines.push('  ' + diagLine(d));
      lines.push('');
    }
    lines.push('');
  }

  if (result.diagnostics.length > 0) {
    lines.push('SOLVER DIAGNOSTICS:');
    for (const d of result.diagnostics) lines.push('  ' + diagLine(d));
    lines.push('');
  }

  return lines.join('\n');
}

const SEP = '─'.repeat(108);

function titleBlock(project: Project): string[] {
  const [t1, t2, t3] = project.title;
  return [
    'WATER SURFACE PROFILE'.padEnd(28) + (t1 || ''),
    ' '.repeat(28) + (t2 || ''),
    ' '.repeat(28) + (t3 || ''),
  ];
}

function profileHeader(idx: number, qFactor: number, points: ProfilePoint[]): string {
  const sh = points.find((p) => p.kind === 'SH');
  const qSh = sh?.Q ?? points.at(-1)?.Q ?? 0;
  return `PROFILE ${idx + 1}   Q_FACTOR = ${qFactor.toFixed(3)}   Q_AT_HEADWORKS = ${qSh.toFixed(2)}`;
}

function tableHeader(): string {
  return [
    pad('STATION', 12),
    pad('INVERT', 10),
    pad('DEPTH', 8),
    pad('WS_ELEV', 10),
    pad('Q', 10),
    pad('V', 8),
    pad('HV', 8),
    pad('EGL', 10),
    pad('Dc', 8),
    pad('Sf', 10),
    pad('MODE', 6),
    pad('EL', 4),
  ].join(' ');
}

function rowFor(p: ProfilePoint): string {
  return [
    pad(formatStation(p.station), 12),
    pad(p.invert.toFixed(2), 10),
    pad(p.D.toFixed(3), 8),
    pad(p.HGL.toFixed(2), 10),
    pad(p.Q.toFixed(2), 10),
    pad(p.V.toFixed(2), 8),
    pad(p.HV.toFixed(3), 8),
    pad(p.EGL.toFixed(2), 10),
    pad(p.Dc !== undefined ? p.Dc.toFixed(3) : '—', 8),
    pad(p.Sf !== undefined ? p.Sf.toExponential(2) : '—', 10),
    pad(p.flowMode === 'pressure' ? 'PRESS' : 'open', 6),
    pad(p.kind, 4),
  ].join(' ');
}

function diagLine(d: SolverDiagnostic): string {
  const lvl = d.level.toUpperCase().padEnd(5);
  const loc = d.elementId
    ? ` [${d.elementId}${d.station !== undefined ? ` @ ${formatStation(d.station)}` : ''}]`
    : '';
  return `[${lvl}]${loc} ${d.message}`;
}

function pad(s: string, width: number): string {
  if (s.length >= width) return s.slice(0, width);
  return s + ' '.repeat(width - s.length);
}

/** Render a station value in WSPG "X+YY.ZZ" format. */
export function formatStation(s: number): string {
  const sign = s < 0 ? '-' : '';
  const a = Math.abs(s);
  const whole = Math.floor(a / 100);
  const frac = a - whole * 100;
  return `${sign}${whole}+${frac.toFixed(2).padStart(5, '0')}`;
}
