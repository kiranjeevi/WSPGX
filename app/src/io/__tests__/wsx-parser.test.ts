import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseWsx } from '../wsx-parser';

/**
 * Importer tests against the real Innovyze / XP WSPG sample
 * (Belmont Aquatic Center dewatering discharge, City of Long Beach).
 */
const SAMPLE = fs.readFileSync(
  path.resolve(__dirname, 'fixtures/bellmont.wsx'),
  'utf8',
);

describe('parseWsx — Innovyze .wsx importer', () => {
  it('parses the title block', () => {
    const { project } = parseWsx(SAMPLE);
    expect(project.title[0]).toMatch(/Aquatic Center/i);
    expect(project.title[1]).toMatch(/Dewatering/i);
    expect(project.title[2]).toMatch(/Long Beach/i);
  });

  it('maps the network to SO-first, SH-last element order', () => {
    const { project } = parseWsx(SAMPLE);
    expect(project.elements.length).toBeGreaterThan(0);
    expect(project.elements[0]!.kind).toBe('SO');
    expect(project.elements[project.elements.length - 1]!.kind).toBe('SH');
    // The outlet keeps its given station (319.18 in the sample).
    expect(project.elements[0]!.station).toBeCloseTo(319.18, 2);
  });

  it('uses the Innovyze names as element ids', () => {
    const { project } = parseWsx(SAMPLE);
    const ids = project.elements.map((e) => e.id);
    expect(ids).toContain('Node15'); // outlet
    expect(ids).toContain('HEADWORKS'); // headwork
    expect(ids).toContain('Link14-72in RCP'); // a reach
  });

  it('accumulates per-reach LENGTH into monotonically increasing stations', () => {
    const { project } = parseWsx(SAMPLE);
    const st = project.elements.map((e) => e.station);
    for (let i = 1; i < st.length; i++) {
      expect(st[i]!).toBeGreaterThanOrEqual(st[i - 1]!);
    }
    // Outlet 319.18 + first reach length 738 = 1057.18 for Link14.
    const link14 = project.elements.find((e) => e.id === 'Link14-72in RCP')!;
    expect(link14.station).toBeCloseTo(319.18 + 738, 1);
  });

  it('builds named channels as numeric sections with pipe diameters', () => {
    const { project } = parseWsx(SAMPLE);
    // 10 distinct RCP channels in the sample.
    expect(project.sections.length).toBe(10);
    const pipes = project.sections.filter((s) => s.kind === 'pipe');
    expect(pipes.length).toBe(10);
    // "72in RCP" → diameter 6 ft.
    const outlet = project.elements[0]!;
    const outletSection = project.sections.find((s) => s.id === outlet.sectionId);
    expect(outletSection?.kind).toBe('pipe');
    if (outletSection?.kind === 'pipe') {
      expect(outletSection.diameter).toBeCloseTo(6, 3);
    }
  });

  it('captures the headworks discharge as the profile qAtSH', () => {
    const { project } = parseWsx(SAMPLE);
    expect(project.profiles[0]!.qAtSH).toBeCloseTo(4, 3);
    const sh = project.elements.find((e) => e.kind === 'SH')!;
    expect((sh as { Q: number }).Q).toBeCloseTo(4, 3);
  });

  it('attaches laterals to junctions', () => {
    const { project } = parseWsx(SAMPLE);
    const node2 = project.elements.find((e) => e.id === 'Node2')!;
    expect(node2.kind).toBe('JX');
    if (node2.kind === 'JX') {
      expect(node2.laterals.length).toBe(1);
      expect(node2.laterals[0]!.invert).toBeCloseTo(14.12, 2);
    }
  });

  it('flags invalid lateral channels ("...") without crashing', () => {
    const { project } = parseWsx(SAMPLE);
    // Node11_Lateral1 has channel "..." → no sectionId, but parse succeeds.
    const node11 = project.elements.find((e) => e.id === 'Node11')!;
    expect(node11.kind).toBe('JX');
    if (node11.kind === 'JX') {
      expect(node11.laterals[0]!.sectionId).toBeUndefined();
    }
  });
});
