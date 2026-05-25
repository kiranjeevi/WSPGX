/**
 * Innovyze / XP WSPG `.wsx` exporter — the inverse of `wsx-parser.ts`.
 *
 * Serialises a WSPGX `Project` back to the INI-section `.wsx` format so
 * edits made in WSPGX can round-trip into Innovyze / XP WSPG. The output
 * uses fixed-width columns matching the sample layout so it both re-imports
 * cleanly here and stays readable by the original tool.
 *
 * Reverse mappings (see wsx-parser for the forward direction):
 *   - Element kinds → XP type names (SO→Outlet, SH→Headwork, …).
 *   - Cumulative `station` → per-element LENGTH (station − prev station)
 *     for length-bearing elements (R/JX/TS).
 *   - Numeric section ids → channel NAMEs (uses section.name, else a
 *     synthesised "Channel <id>").
 *   - Junction laterals → "<Node>_LateralN" sub-rows.
 */

import type { Project } from '@/domain/project';
import type { Element } from '@/domain/elements';
import type { ChannelSection } from '@/domain/channels';
import { CHANNEL_TYPE_CODE } from '@/domain/channels';

/** Left-align `s` in a field `w` chars wide (plus a trailing space). */
function col(s: string | number, w: number): string {
  const str = typeof s === 'number' ? fmtNum(s) : s;
  return str.length >= w ? str + ' ' : str + ' '.repeat(w - str.length);
}

/** Format a number compactly: drop trailing zeros, no exponent. */
function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (Number.isInteger(n)) return String(n);
  // Up to 4 decimals, trimmed.
  return parseFloat(n.toFixed(4)).toString();
}

/** Quote a name for a NAME column. */
function q(name: string): string {
  return `"${name}"`;
}

/** Resolve a channel id to its export name. */
function channelName(sections: ChannelSection[], id: number): string {
  const s = sections.find((c) => c.id === id);
  return s?.name ?? `Channel ${id}`;
}

/** XP type label for the [NETWORK] section. */
const KIND_TO_XP: Record<Element['kind'], string> = {
  SO: 'Outlet',
  SH: 'Headwork',
  R: 'Reach',
  JX: 'Junction',
  TS: 'Transition',
  WE: 'WallEntrance',
  WX: 'WallExit',
  BE: 'BridgeEntrance',
  BX: 'BridgeExit',
};

export function writeWsx(project: Project): string {
  const out: string[] = [];
  const sections = project.sections;
  const els = project.elements;

  // ── [TITLE] ──────────────────────────────────────────────────────────
  out.push('[TITLE]');
  for (const line of project.title) {
    if (line && line.trim() !== '') out.push(` ${line}`);
  }
  out.push('');

  // ── [REPORT] ─────────────────────────────────────────────────────────
  out.push('[REPORT]');
  out.push('COMPOSITE_ONLY');
  out.push('');

  // ── [NETWORK] ────────────────────────────────────────────────────────
  out.push('[NETWORK]');
  out.push('**TYPE           NAME');
  out.push('**-----          -------');
  for (const el of els) {
    out.push(`${col(KIND_TO_XP[el.kind], 16)} ${q(el.id)}`);
  }
  out.push('');
  out.push('**BRANCH DEFINITIONS');
  out.push('');

  // Precompute per-element LENGTH from cumulative station.
  const lengthOf = new Map<string, number>();
  for (let i = 0; i < els.length; i++) {
    const prev = els[i - 1];
    lengthOf.set(els[i]!.id, prev ? Math.abs(els[i]!.station - prev.station) : 0);
  }

  const groundOf = (el: Element): string =>
    el.groundElev !== undefined ? fmtNum(el.groundElev) : '';

  // ── [OUTLET] ─────────────────────────────────────────────────────────
  out.push('[OUTLET]');
  out.push('**NAME              STATION    INVERT     GROUND     CHANNEL     WATER SURFACE');
  out.push('**                             ELEV       ELEV       ID          ELEV (opt.)');
  out.push('**------------      ---------  ---------- ---------- ----------  ----------');
  for (const el of els) {
    if (el.kind !== 'SO') continue;
    const ws = (el as { wsElev?: number }).wsElev;
    out.push(
      `${col(q(el.id), 18)} ${col(el.station, 10)} ${col(el.invert, 10)} ` +
        `${col(groundOf(el), 10)} ${col(q(channelName(sections, el.sectionId)), 11)} ` +
        `${col(ws !== undefined ? fmtNum(ws) : '0', 10)}`,
    );
  }
  out.push('');

  // ── [HEADWORK] ───────────────────────────────────────────────────────
  out.push('[HEADWORK]');
  out.push('**NAME              INVERT     GROUND     CHANNEL     FLOW       WATER SURFACE');
  out.push('**                  ELEV       ELEV       ID                     ELEV (opt.)');
  out.push('**------------      ---------  ---------- ----------  ---------- ----------');
  for (const el of els) {
    if (el.kind !== 'SH') continue;
    const flow = (el as { Q?: number }).Q ?? project.profiles[0]?.qAtSH ?? 0;
    const ws = (el as { wsElev?: number }).wsElev;
    out.push(
      `${col(q(el.id), 18)} ${col(el.invert, 10)} ${col(groundOf(el), 10)} ` +
        `${col(q(channelName(sections, el.sectionId)), 11)} ${col(flow, 10)} ` +
        `${col(ws !== undefined ? fmtNum(ws) : '', 10)}`,
    );
  }
  out.push('');

  // ── [WALLENTRANCE] / [WALLEXIT] / [BRIDGEENTRANCE] / [BRIDGEEXIT] ──────
  const emitZeroLen = (
    header: string,
    kind: Element['kind'],
    coeffLabel: string,
  ): void => {
    out.push(`[${header}]`);
    out.push(`**NAME              INVERT     GROUND     CHANNEL     ${coeffLabel}`);
    out.push('**                  ELEV       ELEV       ID          (opt.)');
    out.push('**------------      ---------  ---------- ----------  --------------');
    for (const el of els) {
      if (el.kind !== kind) continue;
      const kC = (el as { kC?: number }).kC;
      out.push(
        `${col(q(el.id), 18)} ${col(el.invert, 10)} ${col(groundOf(el), 10)} ` +
          `${col(q(channelName(sections, el.sectionId)), 11)} ${col(kC !== undefined ? fmtNum(kC) : '', 14)}`,
      );
    }
    out.push('');
  };
  emitZeroLen('WALLENTRANCE', 'WE', 'LOSS COEFFICIENT');
  emitZeroLen('WALLEXIT', 'WX', 'LOSS COEFFICIENT');
  emitZeroLen('BRIDGEENTRANCE', 'BE', 'REDUCTION FACTOR');
  emitZeroLen('BRIDGEEXIT', 'BX', 'REDUCTION FACTOR');

  // ── [JOIN] (always emitted empty — WSPGX models junctions as JX) ──────
  out.push('[JOIN]');
  out.push('**NAME              INVERT     GROUND     CHANNEL     LENGTH     MANNINGS n NUMBER OF  CONFLUENCE');
  out.push('**                  ELEV       ELEV       ID                                BRANCHES   ANGLE');
  out.push('**------------      ---------  ---------- ----------  ---------- ---------- ---------- ----------');
  out.push('');

  // ── [JUNCTION] ───────────────────────────────────────────────────────
  out.push('[JUNCTION]');
  out.push('**Name              INVERT     GROUND     CHANNEL     LENGTH     MANNINGS n NUMBER OF  CONFLUENCE FLOW');
  out.push('**                  ELEV       ELEV       ID                                LATERALS   ANGLE');
  out.push('**------------      ---------  ---------- ----------  ---------- ---------- ---------- ---------- ----------');
  for (const el of els) {
    if (el.kind !== 'JX') continue;
    const length = lengthOf.get(el.id) ?? 0;
    const n = (el as { manningN?: number }).manningN ?? 0.013;
    const laterals = el.laterals ?? [];
    out.push(
      `${col(q(el.id), 18)} ${col(el.invert, 10)} ${col(groundOf(el), 10)} ` +
        `${col(q(channelName(sections, el.sectionId)), 11)} ${col(length, 10)} ` +
        `${col(n, 10)} ${col(laterals.length, 10)}`,
    );
    laterals.forEach((lat, i) => {
      const latChan = lat.sectionId !== undefined ? channelName(sections, lat.sectionId) : '...';
      out.push(
        `${col(q(`${el.id}_Lateral${i + 1}`), 18)} ${col(lat.invert, 10)} ${col('', 10)} ` +
          `${col(q(latChan), 11)} ${col('', 10)} ${col('', 10)} ${col('', 10)} ` +
          `${col(lat.angleDeg ?? 0, 10)} ${col(lat.Q ?? 0, 10)}`,
      );
    });
    out.push('');
  }

  // ── [TRANSITION] ─────────────────────────────────────────────────────
  out.push('[TRANSITION]');
  out.push('**NAME              INVERT     GROUND     CHANNEL     LENGTH     MANNINGS n');
  out.push('**                  ELEV       ELEV       ID');
  out.push('**------------      ---------  ---------- ----------  ---------- ----------');
  for (const el of els) {
    if (el.kind !== 'TS') continue;
    const length = lengthOf.get(el.id) ?? 0;
    const n = (el as { manningN?: number }).manningN ?? 0.013;
    out.push(
      `${col(q(el.id), 18)} ${col(el.invert, 10)} ${col(groundOf(el), 10)} ` +
        `${col(q(channelName(sections, el.sectionId)), 11)} ${col(length, 10)} ${col(n, 10)}`,
    );
  }
  out.push('');

  // ── [REACH] ──────────────────────────────────────────────────────────
  out.push('[REACH]');
  out.push('**NAME              INVERT     GROUND     CHANNEL     LENGTH     MANNINGS n CURVE      ANGLE      NUMBER');
  out.push('**                  ELEV       ELEV       ID                                (opt)      POINT(opt) MANHOLES(opt)');
  out.push('**------------      ---------  ---------- ----------  ---------- ---------- ---------- ---------- ----------');
  for (const el of els) {
    if (el.kind !== 'R') continue;
    const length = lengthOf.get(el.id) ?? 0;
    const r = el as {
      manningN?: number;
      curveAngleDeg?: number;
      anglePointDeg?: number;
      manholes?: number;
    };
    out.push(
      `${col(q(el.id), 18)} ${col(el.invert, 10)} ${col(groundOf(el), 10)} ` +
        `${col(q(channelName(sections, el.sectionId)), 11)} ${col(length, 10)} ` +
        `${col(r.manningN ?? 0.013, 10)} ${col(r.curveAngleDeg ?? 0, 10)} ` +
        `${col(r.anglePointDeg ?? 0, 10)} ${col(r.manholes ?? 0, 10)}`,
    );
  }
  out.push('');

  // ── [DROP] (empty — no WSPGX equivalent) ──────────────────────────────
  out.push('[DROP]');
  out.push('**Name              INVERT     GROUND     CHANNEL     LOSS');
  out.push('**                  ELEV       ELEV       ID          COEFFICIENT');
  out.push('**------------      ---------  ---------- ----------  ----------');
  out.push('');

  // ── [CHANNEL] ────────────────────────────────────────────────────────
  out.push('[CHANNEL]');
  out.push('**REGULAR TYPES 1-4 7-8');
  out.push(
    '**ID          TYPE HEIGHT     WIDTH      LEFT       RIGHT      NUMBER     AVG PIER   INVERT     NUM OF',
  );
  out.push(
    '**                                       SLOPE      SLOPE      PIERS      WIDTH      CROSS FALL BARRELS',
  );
  out.push(
    '**----------  ---- ---------- ---------- ---------- ---------- ---------- ---------- ---------- ---------',
  );
  for (const s of sections) {
    const type = CHANNEL_TYPE_CODE[s.kind];
    const name = q(s.name ?? `Channel ${s.id}`);
    if (s.kind === 'pipe') {
      // ID TYPE HEIGHT(=diameter) [blanks…] BARRELS
      out.push(
        `${col(name, 12)} ${col(type, 4)} ${col(s.diameter, 10)} ${col('', 10)} ${col('', 10)} ` +
          `${col('', 10)} ${col('', 10)} ${col('', 10)} ${col('', 10)} ${col(s.count ?? 1, 9)}`,
      );
    } else if (s.kind === 'rectangular-open') {
      out.push(
        `${col(name, 12)} ${col(type, 4)} ${col('', 10)} ${col(s.baseWidth, 10)} ${col('', 10)} ` +
          `${col('', 10)} ${col('', 10)} ${col('', 10)} ${col(s.icf ?? '', 10)} ${col(1, 9)}`,
      );
    } else if (s.kind === 'trapezoidal-open') {
      out.push(
        `${col(name, 12)} ${col(type, 4)} ${col('', 10)} ${col(s.baseWidth, 10)} ${col(s.zL, 10)} ` +
          `${col(s.zR, 10)} ${col('', 10)} ${col('', 10)} ${col(s.icf ?? '', 10)} ${col(1, 9)}`,
      );
    } else if (s.kind === 'trapezoidal-covered') {
      out.push(
        `${col(name, 12)} ${col(type, 4)} ${col(s.height, 10)} ${col(s.baseWidth, 10)} ${col(s.zL, 10)} ` +
          `${col(s.zR, 10)} ${col('', 10)} ${col('', 10)} ${col(s.icf ?? '', 10)} ${col(1, 9)}`,
      );
    } else {
      // Irregular (type 5/6): emit id + type + the point count. The actual
      // cross-section coordinates go in the [CHANNELPOINTS] extension below.
      out.push(`${col(name, 12)} ${col(type, 4)} ${col(s.points.length, 10)}`);
    }
  }
  out.push('');
  out.push('**IRREGULAR TYPES 5-6');
  out.push('');

  // ── [CHANNELPOINTS] (WSPGX extension) ────────────────────────────────
  // Irregular channel cross-section points. Innovyze ignores unknown
  // sections, so this carries irregular geometry through WSPGX round-trips
  // without disturbing the standard [CHANNEL] table.
  const irregular = sections.filter(
    (s) => s.kind === 'irregular-open' || s.kind === 'irregular-covered',
  );
  if (irregular.length > 0) {
    out.push('[CHANNELPOINTS]');
    out.push('**CHANNEL_ID   XCOORD     YCOORD');
    out.push('**----------   ---------- ----------');
    for (const s of irregular) {
      const name = q(s.name ?? `Channel ${s.id}`);
      for (const p of (s as { points: { x: number; y: number }[] }).points) {
        out.push(`${col(name, 12)} ${col(p.x, 10)} ${col(p.y, 10)}`);
      }
    }
    out.push('');
  }

  // ── [POINT] ──────────────────────────────────────────────────────────
  out.push('[POINT]');
  out.push('**ID          XCOORD     YCOORD');
  out.push('**----------- ---------- ----------');
  for (const el of els) {
    if (el.planX !== undefined && el.planY !== undefined) {
      out.push(`${col(q(el.id), 12)} ${col(el.planX, 10)} ${col(el.planY, 10)}`);
    }
  }
  out.push('');

  return out.join('\r\n');
}
