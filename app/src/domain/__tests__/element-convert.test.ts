import { describe, it, expect } from 'vitest';
import {
  compatibleKinds,
  hasDataLoss,
  convertElementKind,
  LENGTH_BEARING_GROUP,
  ZERO_LENGTH_GROUP,
} from '../element-convert';
import type { Element, Reach, Junction, Transition, WallEntrance } from '../elements';

const baseFields = {
  id: 'n1',
  station: 100,
  invert: 99.5,
  sectionId: 1,
  remarks: 'note',
  planX: 50,
  planY: 25,
};

describe('compatibleKinds', () => {
  it('length-bearing kinds can convert among themselves', () => {
    for (const k of LENGTH_BEARING_GROUP) {
      const compat = compatibleKinds(k);
      expect(compat).toEqual(LENGTH_BEARING_GROUP);
    }
  });
  it('zero-length kinds can convert among themselves', () => {
    for (const k of ZERO_LENGTH_GROUP) {
      const compat = compatibleKinds(k);
      expect(compat).toEqual(ZERO_LENGTH_GROUP);
    }
  });
  it('boundary kinds (SO, SH) get an empty set', () => {
    expect(compatibleKinds('SO')).toEqual(new Set());
    expect(compatibleKinds('SH')).toEqual(new Set());
  });
});

describe('hasDataLoss', () => {
  it('same kind = no loss', () => {
    const r: Reach = { ...baseFields, kind: 'R', manningN: 0.013 };
    expect(hasDataLoss(r, 'R')).toBe(false);
  });
  it('JX with laterals → R loses data', () => {
    const j: Junction = {
      ...baseFields,
      kind: 'JX',
      manningN: 0.013,
      laterals: [{ Q: 5, invert: 99, angleDeg: 90 }],
    };
    expect(hasDataLoss(j, 'R')).toBe(true);
  });
  it('JX with no laterals → R is non-destructive', () => {
    const j: Junction = { ...baseFields, kind: 'JX', manningN: 0.013, laterals: [] };
    expect(hasDataLoss(j, 'R')).toBe(false);
  });
  it('WE with kC → WX loses data', () => {
    const w: WallEntrance = { ...baseFields, kind: 'WE', kC: 0.4 };
    expect(hasDataLoss(w, 'WX')).toBe(true);
  });
  it('WE without kC → WX is non-destructive', () => {
    const w: WallEntrance = { ...baseFields, kind: 'WE' };
    expect(hasDataLoss(w, 'WX')).toBe(false);
  });
});

describe('convertElementKind — length-bearing group', () => {
  const r: Reach = {
    ...baseFields,
    kind: 'R',
    manningN: 0.013,
    curveAngleDeg: 15,
    anglePointDeg: 5,
    manholes: 3,
    routePoints: [{ x: 10, y: 20 }],
  };

  it('R → TS preserves common + length-bearing fields, drops manholes', () => {
    const ts = convertElementKind(r, 'TS') as Transition;
    expect(ts.kind).toBe('TS');
    expect(ts.station).toBe(100);
    expect(ts.invert).toBe(99.5);
    expect(ts.sectionId).toBe(1);
    expect(ts.manningN).toBe(0.013);
    expect(ts.curveAngleDeg).toBe(15);
    expect(ts.anglePointDeg).toBe(5);
    expect(ts.routePoints).toEqual([{ x: 10, y: 20 }]);
    // 'manholes' shouldn't be on a TS — TypeScript won't even let us access it.
    expect((ts as { manholes?: number }).manholes).toBeUndefined();
  });

  it('R → JX preserves length-bearing fields and adds empty laterals', () => {
    const jx = convertElementKind(r, 'JX') as Junction;
    expect(jx.kind).toBe('JX');
    expect(jx.manningN).toBe(0.013);
    expect(jx.laterals).toEqual([]);
  });

  it('JX → R drops laterals; manningN preserved', () => {
    const j: Junction = {
      ...baseFields,
      kind: 'JX',
      manningN: 0.02,
      laterals: [{ Q: 5, invert: 99, angleDeg: 90 }],
    };
    const r2 = convertElementKind(j, 'R') as Reach;
    expect(r2.kind).toBe('R');
    expect(r2.manningN).toBe(0.02);
    // Laterals are gone — the new R has no `laterals` field.
    expect((r2 as { laterals?: unknown }).laterals).toBeUndefined();
  });

  it('R → R is identity', () => {
    const r2 = convertElementKind(r, 'R');
    expect(r2).toBe(r);
  });

  it('preserves planX and planY across kind changes', () => {
    const jx = convertElementKind(r, 'JX');
    expect(jx.planX).toBe(50);
    expect(jx.planY).toBe(25);
  });
});

describe('convertElementKind — zero-length group', () => {
  const we: WallEntrance = { ...baseFields, kind: 'WE', kC: 0.4 };

  it('WE → BE preserves kC', () => {
    const be = convertElementKind(we, 'BE') as WallEntrance;
    expect(be.kind).toBe('BE');
    expect(be.kC).toBe(0.4);
  });

  it('WE → WX drops kC', () => {
    const wx = convertElementKind(we, 'WX');
    expect(wx.kind).toBe('WX');
    expect((wx as { kC?: number }).kC).toBeUndefined();
  });

  it('WX → WE returns WE without kC (uses default 0.5 at engine time)', () => {
    const wx: Element = { ...baseFields, kind: 'WX' };
    const we2 = convertElementKind(wx, 'WE') as WallEntrance;
    expect(we2.kind).toBe('WE');
    expect(we2.kC).toBeUndefined();
  });
});

describe('convertElementKind — invalid conversions', () => {
  it('throws on R → WE (cross-group)', () => {
    const r: Reach = { ...baseFields, kind: 'R', manningN: 0.013 };
    expect(() => convertElementKind(r, 'WE')).toThrow(/compatibility group/);
  });
  it('throws on SO → SH (boundary kinds aren’t convertible)', () => {
    const so: Element = { ...baseFields, kind: 'SO' };
    expect(() => convertElementKind(so, 'SH')).toThrow(/compatibility group/);
  });
});
