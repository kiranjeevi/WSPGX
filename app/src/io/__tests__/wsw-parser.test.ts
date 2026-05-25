import { describe, expect, it } from 'vitest';
import type { Junction, Reach, SystemHeadworks, SystemOutlet } from '../../domain/elements';
import type { PipeSection } from '../../domain/channels';
import { parseStation, parseWsw } from '../wsw-parser';

const FULL_PROPERTIES_TEST = `T1Full Properties Test
T2Test created by automated test
T3Node-Link Architecture

# Network Nodes
# Type Num Station      Invert    Discharge  WS Elev
# ---- --- ------------ --------- ---------- ---------
  SO     1 0+00.00         100.00          -         -
  JX     2 1+00.00         103.00          -         -
  JX     3 2+00.00         105.00          -         -
  SH     4 3+00.00         110.00     1.0000         -

# Network Links (Reaches)
# Upstream Node    Downstream Node  Geometry   Length   Manning's n  Diameter/Width
# --------------- ---------------- ---------- -------- ------------ --------------
  1+00.00         0+00.00          Pipe         100.00       0.0130 3.0000 ft dia
  2+00.00         1+00.00          Pipe         100.00       0.0130 3.0000 ft dia
  3+00.00         2+00.00          Pipe         100.00       0.0130 3.0000 ft dia
`;

describe('parseStation', () => {
  it('converts 1+00.00 → 100', () => {
    expect(parseStation('1+00.00')).toBe(100);
  });

  it('converts 2+50.5 → 250.5', () => {
    expect(parseStation('2+50.5')).toBe(250.5);
  });

  it('handles zero station', () => {
    expect(parseStation('0+00.00')).toBe(0);
  });

  it('handles negative stations', () => {
    expect(parseStation('-1+50.00')).toBe(-150);
  });

  it('rejects malformed input', () => {
    expect(parseStation('1.00')).toBeNull();
    expect(parseStation('abc')).toBeNull();
    expect(parseStation('+50.00')).toBeNull();
  });
});

describe('parseWsw — happy path (Full_Properties_Test)', () => {
  const { project, errors } = parseWsw(FULL_PROPERTIES_TEST);

  it('reports no errors', () => {
    expect(errors).toEqual([]);
  });

  it('captures all three titles', () => {
    expect(project.title).toEqual([
      'Full Properties Test',
      'Test created by automated test',
      'Node-Link Architecture',
    ]);
  });

  it('infers a single 3-ft pipe section', () => {
    expect(project.sections).toHaveLength(1);
    const sec = project.sections[0] as PipeSection;
    expect(sec.kind).toBe('pipe');
    expect(sec.id).toBe(1);
    expect(sec.diameter).toBeCloseTo(3.0);
    expect(sec.count).toBe(1);
  });

  it('produces 5 elements: SO, JX, JX, synth-R, SH', () => {
    expect(project.elements.map((e) => e.kind)).toEqual(['SO', 'JX', 'JX', 'R', 'SH']);
  });

  it('places elements at the expected stations', () => {
    expect(project.elements.map((e) => e.station)).toEqual([0, 100, 200, 300, 300]);
  });

  it('carries manningN on every length-bearing element', () => {
    const jx1 = project.elements[1] as Junction;
    const jx2 = project.elements[2] as Junction;
    const synR = project.elements[3] as Reach;
    expect(jx1.manningN).toBeCloseTo(0.013);
    expect(jx2.manningN).toBeCloseTo(0.013);
    expect(synR.manningN).toBeCloseTo(0.013);
  });

  it('sets SO and SH invert + Q correctly', () => {
    const so = project.elements[0] as SystemOutlet;
    const sh = project.elements[4] as SystemHeadworks;
    expect(so.invert).toBeCloseTo(100.0);
    expect(sh.invert).toBeCloseTo(110.0);
    expect(sh.Q).toBeCloseTo(1.0);
  });

  it('references section id=1 on all elements', () => {
    for (const el of project.elements) {
      expect(el.sectionId).toBe(1);
    }
  });

  it('synthetic reach is a new id, distinct from node ids', () => {
    const ids = project.elements.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(project.elements[3].id).toMatch(/^rs/);
  });

  it('initializes one profile with qFactor 1.0', () => {
    expect(project.profiles).toEqual([{ qFactor: 1.0 }]);
  });
});

describe('parseWsw — error cases', () => {
  it('flags missing SH', () => {
    const src = `T1No SH
  SO     1 0+00.00         100.00          -         -
  JX     2 1+00.00         103.00          -         -
  1+00.00         0+00.00          Pipe         100.00       0.0130 3.0000 ft dia
`;
    const { errors } = parseWsw(src);
    expect(errors.some((e) => e.code === 'MISSING_SH')).toBe(true);
  });

  it('flags missing SO', () => {
    const src = `T1No SO
  JX     1 0+00.00         100.00          -         -
  SH     2 1+00.00         103.00          1.0         -
  1+00.00         0+00.00          Pipe         100.00       0.0130 3.0000 ft dia
`;
    const { errors } = parseWsw(src);
    expect(errors.some((e) => e.code === 'MISSING_SO')).toBe(true);
  });

  it('flags non-monotonic stations', () => {
    const src = `T1Non-monotonic
  SO     1 0+00.00         100.00          -         -
  JX     2 2+00.00         103.00          -         -
  JX     3 1+00.00         105.00          -         -
  SH     4 3+00.00         110.00     1.0000         -
  2+00.00         0+00.00          Pipe         200.00       0.0130 3.0000 ft dia
  1+00.00         2+00.00          Pipe         100.00       0.0130 3.0000 ft dia
  3+00.00         1+00.00          Pipe         200.00       0.0130 3.0000 ft dia
`;
    const { errors } = parseWsw(src);
    expect(errors.some((e) => e.code === 'NON_MONOTONIC')).toBe(true);
  });

  it('flags unknown element codes', () => {
    const src = `T1Unknown record
  XX     1 0+00.00         100.00          -         -
  SO     2 0+00.00         100.00          -         -
  SH     3 1+00.00         103.00     1.0000         -
  1+00.00         0+00.00          Pipe         100.00       0.0130 3.0000 ft dia
`;
    const { errors } = parseWsw(src);
    expect(errors.some((e) => e.code === 'UNKNOWN_RECORD')).toBe(true);
  });

  it('flags malformed stations on node lines', () => {
    const src = `T1Bad station
  SO     1 notastation     100.00          -         -
  SH     2 1+00.00         103.00     1.0000         -
  1+00.00         0+00.00          Pipe         100.00       0.0130 3.0000 ft dia
`;
    const { errors } = parseWsw(src);
    expect(errors.some((e) => e.code === 'BAD_STATION')).toBe(true);
  });

  it('flags orphan links that reference a missing node', () => {
    const src = `T1Orphan link
  SO     1 0+00.00         100.00          -         -
  SH     2 1+00.00         103.00     1.0000         -
  1+00.00         0+00.00          Pipe         100.00       0.0130 3.0000 ft dia
  5+00.00         4+00.00          Pipe         100.00       0.0130 3.0000 ft dia
`;
    const { errors } = parseWsw(src);
    expect(errors.some((e) => e.code === 'ORPHAN_LINK')).toBe(true);
  });

  it('warns on unsupported geometries', () => {
    const src = `T1Unsupported geometry
  SO     1 0+00.00         100.00          -         -
  SH     2 1+00.00         103.00     1.0000         -
  1+00.00         0+00.00          Trap         100.00       0.0130 5.0 base
`;
    const { errors } = parseWsw(src);
    expect(errors.some((e) => e.code === 'UNSUPPORTED_GEOMETRY' && e.severity === 'warning')).toBe(true);
  });

  it('does not throw on a completely empty input', () => {
    const { project, errors } = parseWsw('');
    expect(project.elements).toEqual([]);
    expect(errors.some((e) => e.code === 'EMPTY_NETWORK')).toBe(true);
  });
});

describe('parseWsw — synthetic reach placement', () => {
  it('inserts synth-R before SH so the upstream link n is carried', () => {
    const { project } = parseWsw(FULL_PROPERTIES_TEST);
    const kinds = project.elements.map((e) => e.kind);
    const shIdx = kinds.lastIndexOf('SH');
    expect(kinds[shIdx - 1]).toBe('R');
    const synR = project.elements[shIdx - 1] as Reach;
    const sh = project.elements[shIdx] as SystemHeadworks;
    expect(synR.station).toBe(sh.station);
    expect(synR.invert).toBe(sh.invert);
  });

  it('does not insert a synthetic reach before the SO node', () => {
    const { project } = parseWsw(FULL_PROPERTIES_TEST);
    expect(project.elements[0].kind).toBe('SO');
  });
});
