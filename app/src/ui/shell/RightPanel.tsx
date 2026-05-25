import { useProjectStore } from '@/state/project-store';
import type {
  Element,
  Junction,
  Reach,
  SystemHeadworks,
  SystemOutlet,
  Transition,
  WallEntrance,
  Lateral,
} from '@/domain/elements';
import type {
  ChannelSection,
  PipeSection,
  RectangularOpen,
  TrapezoidalOpen,
  TrapezoidalCovered,
  IrregularOpen,
  IrregularCovered,
} from '@/domain/channels';
import { CrossSection } from './CrossSection';
import { compatibleKinds, hasDataLoss } from '@/domain/element-convert';

/**
 * Properties editor — switches between element-edit, section-edit, and the
 * empty-state placeholder based on the current selection. All inputs commit
 * changes directly into the store on `onChange`.
 */
export function RightPanel() {
  const project = useProjectStore((s) => s.project);
  const selectedElementId = useProjectStore((s) => s.selectedElementId);
  const selectedSectionId = useProjectStore((s) => s.selectedSectionId);

  const el = project.elements.find((e) => e.id === selectedElementId);
  const section = project.sections.find((s) => s.id === selectedSectionId);

  if (el) return <ElementEditor el={el} />;
  if (section) return <SectionEditor section={section} />;

  return <ProjectSettingsEditor />;
}

/* ─── Element editor ───────────────────────────────────────────────── */

function ElementEditor({ el }: { el: Element }) {
  const project = useProjectStore((s) => s.project);
  const update = useProjectStore((s) => s.updateElement);
  const solveResult = useProjectStore((s) => s.solveResult);
  const selectedProfileIndex = useProjectStore((s) => s.selectedProfileIndex);

  const section = project.sections.find((s) => s.id === el.sectionId);
  // If a solve has been run, look up the profile point at this element's
  // station so the cross-section preview can draw the live water level.
  const idx = Math.max(
    0,
    Math.min(selectedProfileIndex, (solveResult?.profiles.length ?? 1) - 1),
  );
  const point = solveResult?.profiles[idx]?.points.find((p) => p.elementId === el.id);

  return (
    <div className="p-3 text-sm space-y-4">
      <H>
        {el.kind} <span className="font-normal text-surface-700">— {el.id}</span>
      </H>

      {section && <CrossSection section={section} depth={point?.D} />}

      <FieldGroup title="Identification">
        <TextField
          label="ID"
          value={el.id}
          onChange={(v) => update(el.id, { id: v } as Partial<Element>)}
        />
        <KindConverter el={el} />
      </FieldGroup>

      <FieldGroup title="Geometry">
        <NumberField
          label="Station"
          value={el.station}
          onChange={(v) => update(el.id, { station: v })}
          step={0.01}
        />
        {/* Length input for length-bearing elements (R / JX / TS). The
            underlying data model stores station, but engineers usually
            think in pipe / junction LENGTH. Editing this field rewrites
            station as (prev_station + length). Shown only when there's a
            preceding element to anchor against. */}
        {(el.kind === 'R' || el.kind === 'JX' || el.kind === 'TS') && (() => {
          const sorted = [...project.elements].sort((a, b) => a.station - b.station);
          const myIdx = sorted.findIndex((e) => e.id === el.id);
          if (myIdx <= 0) return null;
          const prev = sorted[myIdx - 1]!;
          const length = el.station - prev.station;
          return (
            <NumberField
              label="Length"
              value={length}
              onChange={(v) => {
                if (!Number.isFinite(v) || v <= 0) return;
                update(el.id, { station: prev.station + v });
              }}
              step={0.1}
              hint={`Distance from previous element (${prev.kind} ${prev.id}) — edits station as prev + length`}
            />
          );
        })()}
        <NumberField
          label="Invert"
          value={el.invert}
          onChange={(v) => update(el.id, { invert: v })}
          step={0.01}
        />
        <NumberField
          label="Ground elev"
          value={el.groundElev ?? NaN}
          onChange={(v) => update(el.id, { groundElev: Number.isFinite(v) ? v : undefined })}
          step={0.01}
          allowEmpty
          hint="Optional surveyed top-of-ground elevation"
        />
      </FieldGroup>

      <FieldGroup title="Plan position">
        <NumberField
          label="Plan X"
          value={el.planX ?? NaN}
          onChange={(v) => update(el.id, { planX: Number.isFinite(v) ? v : undefined })}
          step={0.1}
          allowEmpty
          hint="Plan-view X coordinate (drag in Plan tab to set)"
        />
        <NumberField
          label="Plan Y"
          value={el.planY ?? NaN}
          onChange={(v) => update(el.id, { planY: Number.isFinite(v) ? v : undefined })}
          step={0.1}
          allowEmpty
          hint="Plan-view Y coordinate (drag in Plan tab to set)"
        />
      </FieldGroup>

      <FieldGroup title="Channel section">
        <SelectField
          label="Section ID"
          value={String(el.sectionId)}
          options={[
            // "(unassigned)" lets an element exist before any channel section
            // is defined, or before one has been picked. The solver flags an
            // unassigned element until a real section is selected here.
            { value: '0', label: '(unassigned)' },
            ...project.sections.map((s) => ({
              value: String(s.id),
              label: `#${s.id} — ${s.name ?? s.kind}`,
            })),
          ]}
          onChange={(v) => update(el.id, { sectionId: parseInt(v, 10) })}
          hint={
            project.sections.length === 0
              ? 'Add a channel section, then assign it here'
              : undefined
          }
        />
      </FieldGroup>

      <KindSpecificEditor el={el} />
    </div>
  );
}

/**
 * In-place kind conversion. Dropdown is greyed for boundary elements (SO, SH)
 * which have no compatible targets. For other kinds it lists the same-group
 * options and confirms before destructive conversions (JX with laterals → R
 * drops the laterals; WE with explicit kC → WX drops kC).
 */
function KindConverter({ el }: { el: Element }) {
  const changeElementKind = useProjectStore((s) => s.changeElementKind);
  const compat = compatibleKinds(el.kind);

  // Boundary kinds: no conversion offered — read-only display.
  if (compat.size === 0) {
    return (
      <div className="flex items-baseline gap-2 text-xs">
        <span className="text-surface-700 w-20 shrink-0">Kind</span>
        <span className="font-mono text-surface-900">
          {el.kind} <span className="text-surface-500">(boundary — not convertible)</span>
        </span>
      </div>
    );
  }

  // Build dropdown options in a friendly order.
  const targetKinds = Array.from(compat);
  return (
    <SelectField
      label="Kind"
      value={el.kind}
      options={targetKinds.map((k) => ({ value: k, label: k }))}
      onChange={(v) => {
        const newKind = v as Element['kind'];
        if (newKind === el.kind) return;
        if (hasDataLoss(el, newKind)) {
          const ok = window.confirm(
            `Converting ${el.kind} → ${newKind} will drop fields that don't exist on the new kind ` +
              `(e.g. laterals on JX, or kC on WE/BE). Continue?`,
          );
          if (!ok) return;
        }
        changeElementKind(el.id, newKind);
      }}
    />
  );
}

function KindSpecificEditor({ el }: { el: Element }) {
  const update = useProjectStore((s) => s.updateElement);
  const project = useProjectStore((s) => s.project);
  const selectedProfileIndex = useProjectStore((s) => s.selectedProfileIndex);
  const updateProfileSpec = useProjectStore((s) => s.updateProfileSpec);

  switch (el.kind) {
    case 'R':
    case 'TS':
    case 'JX': {
      const x = el as Reach | Transition | Junction;
      return (
        <FieldGroup title={el.kind === 'R' ? 'Reach' : el.kind === 'TS' ? 'Transition' : 'Junction'}>
          <NumberField
            label="Manning's n"
            value={x.manningN}
            onChange={(v) => update(el.id, { manningN: v } as Partial<Element>)}
            step={0.001}
          />
          <NumberField
            label="Curve angle"
            value={x.curveAngleDeg ?? NaN}
            onChange={(v) =>
              update(el.id, { curveAngleDeg: Number.isFinite(v) ? v : undefined } as Partial<Element>)
            }
            step={0.5}
            allowEmpty
            hint="Total bend angle across the reach (degrees)"
          />
          <NumberField
            label="Angle point"
            value={x.anglePointDeg ?? NaN}
            onChange={(v) =>
              update(el.id, { anglePointDeg: Number.isFinite(v) ? v : undefined } as Partial<Element>)
            }
            step={0.5}
            allowEmpty
            hint="Abrupt bend at u/s (covered conduits, ≤15°)"
          />
          {el.kind === 'R' && (
            <NumberField
              label="Manholes"
              value={(el as Reach).manholes ?? NaN}
              onChange={(v) =>
                update(el.id, {
                  manholes: Number.isFinite(v) ? Math.round(v) : undefined,
                } as Partial<Element>)
              }
              step={1}
              allowEmpty
            />
          )}
          {el.kind === 'JX' && <JunctionLateralsEditor j={el as Junction} />}
        </FieldGroup>
      );
    }
    case 'SO': {
      const s = el as SystemOutlet;
      return (
        <FieldGroup title="System Outlet">
          <NumberField
            label="WS Elev"
            value={s.wsElev ?? NaN}
            onChange={(v) => update(el.id, { wsElev: Number.isFinite(v) ? v : undefined } as Partial<Element>)}
            step={0.01}
            allowEmpty
            hint="Empty = critical depth control"
          />
        </FieldGroup>
      );
    }
    case 'SH': {
      const s = el as SystemHeadworks;
      // The solver's per-profile discharge is `profile.qAtSH ?? SH.Q`. When a
      // canonical .wsw set qAtSH, it overrides SH.Q — so editing SH.Q alone
      // appeared to do nothing. Bind this field to the EFFECTIVE discharge for
      // the selected profile: show qAtSH when present, and on edit write BOTH
      // SH.Q and the selected profile's qAtSH so the change actually drives the
      // solve (and stays consistent with the Profiles panel).
      const pIdx = Math.max(0, Math.min(selectedProfileIndex, project.profiles.length - 1));
      const activeSpec = project.profiles[pIdx];
      const effectiveQ = activeSpec?.qAtSH ?? s.Q;
      return (
        <FieldGroup title="System Headworks">
          <NumberField
            label="Q"
            value={effectiveQ}
            onChange={(v) => {
              update(el.id, { Q: v } as Partial<Element>);
              if (activeSpec) updateProfileSpec(pIdx, { qAtSH: v });
            }}
            step={0.1}
            hint="Discharge at headworks for the selected profile (cfs / CMS)"
          />
          <NumberField
            label="WS Elev"
            value={s.wsElev ?? NaN}
            onChange={(v) => update(el.id, { wsElev: Number.isFinite(v) ? v : undefined } as Partial<Element>)}
            step={0.01}
            allowEmpty
            hint="Empty = critical depth control"
          />
        </FieldGroup>
      );
    }
    case 'WE':
    case 'BE': {
      const w = el as WallEntrance;
      return (
        <FieldGroup title={el.kind === 'WE' ? 'Wall Entrance' : 'Bridge Entrance'}>
          <NumberField
            label="kC"
            value={w.kC ?? NaN}
            onChange={(v) => update(el.id, { kC: Number.isFinite(v) ? v : undefined } as Partial<Element>)}
            step={0.05}
            allowEmpty
            hint="Contraction loss coefficient (default 0.5)"
          />
        </FieldGroup>
      );
    }
    default:
      return null;
  }
}

function JunctionLateralsEditor({ j }: { j: Junction }) {
  const update = useProjectStore((s) => s.updateElement);
  const project = useProjectStore((s) => s.project);

  const updateLateral = (i: number, patch: Partial<Lateral>) => {
    const laterals = j.laterals.map((l, idx) => (idx === i ? { ...l, ...patch } : l));
    update(j.id, { laterals } as Partial<Element>);
  };
  const addLateral = () => {
    if (j.laterals.length >= 2) return; // manual caps at 2
    update(j.id, {
      laterals: [...j.laterals, { Q: 5, invert: j.invert, angleDeg: 90 }],
    } as Partial<Element>);
  };
  const removeLateral = (i: number) => {
    update(j.id, { laterals: j.laterals.filter((_, idx) => idx !== i) } as Partial<Element>);
  };

  return (
    <div className="mt-2">
      <div className="flex items-center justify-between text-[10px] uppercase tracking-wide text-surface-700 mb-1">
        <span>Laterals ({j.laterals.length}/2)</span>
        {j.laterals.length < 2 && (
          <button
            onClick={addLateral}
            className="px-1.5 py-0.5 text-[10px] rounded border border-accent-300 bg-accent-50 text-accent-700 hover:bg-accent-100 normal-case"
          >
            + Add lateral
          </button>
        )}
      </div>
      {j.laterals.map((lat, i) => (
        <div key={i} className="ml-2 mt-2 border-l-2 border-surface-300 pl-2 space-y-1">
          <div className="flex items-center justify-between">
            <div className="text-[10px] uppercase tracking-wide text-surface-700">
              Lateral {i + 1}
            </div>
            <button
              onClick={() => removeLateral(i)}
              className="px-1.5 py-0.5 text-[10px] rounded text-surface-700 hover:bg-red-50 hover:text-red-700"
            >
              ×
            </button>
          </div>
          <NumberField
            label="Q"
            value={lat.Q}
            onChange={(v) => updateLateral(i, { Q: v })}
            step={0.1}
            hint="+ inflow / − outflow"
          />
          <NumberField
            label="Invert"
            value={lat.invert}
            onChange={(v) => updateLateral(i, { invert: v })}
            step={0.01}
          />
          <NumberField
            label="Angle"
            value={lat.angleDeg}
            onChange={(v) => updateLateral(i, { angleDeg: v })}
            step={1}
            hint="−90 .. +90 (90 = perpendicular)"
          />
          <SelectField
            label="Section"
            value={lat.sectionId !== undefined ? String(lat.sectionId) : ''}
            options={[
              { value: '', label: '(same as main)' },
              ...project.sections.map((s) => ({ value: String(s.id), label: `#${s.id}` })),
            ]}
            onChange={(v) =>
              updateLateral(i, { sectionId: v === '' ? undefined : parseInt(v, 10) })
            }
          />
        </div>
      ))}
    </div>
  );
}

/* ─── Section editor ───────────────────────────────────────────────── */

function SectionEditor({ section }: { section: ChannelSection }) {
  const update = useProjectStore((s) => s.updateSection);

  return (
    <div className="p-3 text-sm space-y-4">
      <H>
        Section #{section.id}
        <span className="font-normal text-surface-700"> — {section.kind}</span>
      </H>

      <CrossSection section={section} />

      <FieldGroup title="Identification">
        <TextField
          label="Name"
          value={section.name ?? ''}
          onChange={(v) => update(section.id, { name: v || undefined } as Partial<ChannelSection>)}
        />
      </FieldGroup>

      <SectionFields section={section} update={update} />
    </div>
  );
}

function SectionFields({
  section,
  update,
}: {
  section: ChannelSection;
  update: (id: number, patch: Partial<ChannelSection>) => void;
}) {
  const id = section.id;
  switch (section.kind) {
    case 'pipe': {
      const p = section as PipeSection;
      return (
        <FieldGroup title="Pipe">
          <NumberField
            label="Diameter"
            value={p.diameter}
            onChange={(v) => update(id, { diameter: v } as Partial<ChannelSection>)}
            step={0.01}
          />
          <NumberField
            label="Pipes"
            value={p.count}
            onChange={(v) => update(id, { count: Math.max(1, Math.round(v)) } as Partial<ChannelSection>)}
            step={1}
            hint="Parallel barrels of equal diameter"
          />
        </FieldGroup>
      );
    }
    case 'rectangular-open': {
      const r = section as RectangularOpen;
      return (
        <FieldGroup title="Rectangular open">
          <NumberField
            label="Base width"
            value={r.baseWidth}
            onChange={(v) => update(id, { baseWidth: v } as Partial<ChannelSection>)}
            step={0.01}
          />
          <NumberField
            label="Cross-fall"
            value={r.icf ?? NaN}
            onChange={(v) =>
              update(id, { icf: Number.isFinite(v) ? v : undefined } as Partial<ChannelSection>)
            }
            step={0.01}
            allowEmpty
            hint="V-shaped invert depression (≤0, in or cm)"
          />
          <PiersEditor section={r} update={update} />
        </FieldGroup>
      );
    }
    case 'trapezoidal-open': {
      const t = section as TrapezoidalOpen;
      return (
        <FieldGroup title="Trapezoidal open">
          <NumberField
            label="Base width"
            value={t.baseWidth}
            onChange={(v) => update(id, { baseWidth: v } as Partial<ChannelSection>)}
            step={0.01}
          />
          <NumberField
            label="Z left"
            value={t.zL}
            onChange={(v) => update(id, { zL: v } as Partial<ChannelSection>)}
            step={0.1}
            hint="Side slope (H:V)"
          />
          <NumberField
            label="Z right"
            value={t.zR}
            onChange={(v) => update(id, { zR: v } as Partial<ChannelSection>)}
            step={0.1}
          />
          <PiersEditor section={t} update={update} />
        </FieldGroup>
      );
    }
    case 'trapezoidal-covered': {
      const c = section as TrapezoidalCovered;
      return (
        <FieldGroup title="Covered trapezoid / box">
          <NumberField
            label="Base width"
            value={c.baseWidth}
            onChange={(v) => update(id, { baseWidth: v } as Partial<ChannelSection>)}
            step={0.01}
          />
          <NumberField
            label="Height"
            value={c.height}
            onChange={(v) => update(id, { height: v } as Partial<ChannelSection>)}
            step={0.01}
          />
          <NumberField
            label="Z left"
            value={c.zL}
            onChange={(v) => update(id, { zL: v } as Partial<ChannelSection>)}
            step={0.1}
          />
          <NumberField
            label="Z right"
            value={c.zR}
            onChange={(v) => update(id, { zR: v } as Partial<ChannelSection>)}
            step={0.1}
          />
          <PiersEditor section={c} update={update} />
        </FieldGroup>
      );
    }
    case 'irregular-open':
    case 'irregular-covered': {
      const ir = section as IrregularOpen | IrregularCovered;
      return (
        <FieldGroup
          title={section.kind === 'irregular-open' ? 'Irregular open' : 'Irregular covered'}
        >
          <IrregularPointsEditor section={ir} update={update} />
          <IrregularPiersEditor section={ir} update={update} />
        </FieldGroup>
      );
    }
    default:
      return null;
  }
}

/* ─── Irregular-section point editor ──────────────────────────────── */

import type { Pt } from '@/domain/channels';

function IrregularPointsEditor({
  section,
  update,
}: {
  section: IrregularOpen | IrregularCovered;
  update: (id: number, patch: Partial<ChannelSection>) => void;
}) {
  const points = section.points;

  const setPoint = (i: number, patch: Partial<Pt>) => {
    const next = points.map((p, idx) => (idx === i ? { ...p, ...patch } : p));
    update(section.id, { points: next } as Partial<ChannelSection>);
  };
  const addPoint = () => {
    if (points.length >= 35) return; // manual cap
    // Insert a sensible new point at the end of the polygon. Use the last
    // point's coordinates so the user only has to nudge it.
    const last = points[points.length - 1] ?? { x: 0, y: 0 };
    update(section.id, {
      points: [...points, { x: last.x + 1, y: last.y }],
    } as Partial<ChannelSection>);
  };
  const insertAfter = (i: number) => {
    if (points.length >= 35) return;
    const here = points[i] ?? { x: 0, y: 0 };
    const nxt = points[i + 1] ?? here;
    const mid = { x: (here.x + nxt.x) / 2, y: (here.y + nxt.y) / 2 };
    const next = [...points.slice(0, i + 1), mid, ...points.slice(i + 1)];
    update(section.id, { points: next } as Partial<ChannelSection>);
  };
  const removePoint = (i: number) => {
    if (points.length <= 3) return; // geometry needs ≥ 3
    update(section.id, {
      points: points.filter((_, idx) => idx !== i),
    } as Partial<ChannelSection>);
  };

  // Validation: P1 must be at min-X (with tie broken by max-Y per spec).
  const ccwWarning = validateCcwOrdering(points);

  return (
    <div className="mt-2">
      <div className="flex items-center justify-between mb-1">
        <div className="text-[10px] uppercase tracking-wide text-surface-700">
          Points ({points.length}/35)
        </div>
        <button
          onClick={addPoint}
          disabled={points.length >= 35}
          className={[
            'px-1.5 py-0.5 text-[10px] rounded border normal-case',
            points.length >= 35
              ? 'border-surface-200 opacity-30 cursor-not-allowed'
              : 'border-accent-300 bg-accent-50 text-accent-700 hover:bg-accent-100',
          ].join(' ')}
        >
          + Add point
        </button>
      </div>

      <PolygonPreview points={points} closed={section.kind === 'irregular-covered'} />

      {ccwWarning && (
        <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-1 mb-1">
          {ccwWarning}
        </div>
      )}

      <div className="space-y-1 max-h-64 overflow-auto">
        {points.map((p, i) => (
          <div
            key={i}
            className="flex items-center gap-1 text-[11px] border border-surface-200 rounded px-1 py-0.5"
          >
            <span className="font-mono text-surface-700 w-5 text-right">{i + 1}</span>
            <input
              type="number"
              step={0.1}
              value={p.x}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (!Number.isNaN(v)) setPoint(i, { x: v });
              }}
              className="flex-1 px-1 py-0 border border-surface-300 rounded font-mono text-right min-w-0"
              title={`X coordinate of point ${i + 1}`}
            />
            <input
              type="number"
              step={0.1}
              value={p.y}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (!Number.isNaN(v)) setPoint(i, { y: v });
              }}
              className="flex-1 px-1 py-0 border border-surface-300 rounded font-mono text-right min-w-0"
              title={`Y coordinate of point ${i + 1}`}
            />
            <button
              onClick={() => insertAfter(i)}
              disabled={points.length >= 35}
              title={points.length >= 35 ? 'Capped at 35 points' : 'Insert a point after this one'}
              className={[
                'px-1 py-0 rounded text-[10px]',
                points.length >= 35
                  ? 'text-surface-300 cursor-not-allowed'
                  : 'text-surface-700 hover:bg-accent-50 hover:text-accent-700',
              ].join(' ')}
            >
              ＋
            </button>
            <button
              onClick={() => removePoint(i)}
              disabled={points.length <= 3}
              title={
                points.length <= 3
                  ? 'Need at least 3 points'
                  : `Delete point ${i + 1}`
              }
              className={[
                'px-1 py-0 rounded text-[10px]',
                points.length <= 3
                  ? 'text-surface-300 cursor-not-allowed'
                  : 'text-surface-700 hover:bg-red-50 hover:text-red-700',
              ].join(' ')}
            >
              ×
            </button>
          </div>
        ))}
      </div>

      <p className="text-[10px] text-surface-700 italic mt-1">
        Order: counter-clockwise from minimum-X (looking u/s).{' '}
        {section.kind === 'irregular-covered'
          ? 'Polygon auto-closes between the last and first point.'
          : 'Top is open; the implicit P_n→P_1 segment is the open surface, not a wall.'}
      </p>
    </div>
  );
}

/**
 * Tiny SVG preview of the polygon. Auto-fits to bounds, pads 5% on each
 * axis. For covered sections draws the closing edge dashed.
 */
function PolygonPreview({ points, closed }: { points: Pt[]; closed: boolean }) {
  if (points.length < 2) {
    return (
      <div className="h-24 mb-2 border border-surface-200 rounded bg-surface-50 flex items-center justify-center text-[10px] text-surface-700">
        Add ≥ 3 points to see a preview.
      </div>
    );
  }
  const W = 240;
  const H = 96;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const xRange = Math.max(1e-6, xMax - xMin);
  const yRange = Math.max(1e-6, yMax - yMin);
  const pad = 6;
  const sx = (W - 2 * pad) / xRange;
  const sy = (H - 2 * pad) / yRange;
  const s = Math.min(sx, sy);
  const xOff = (W - s * xRange) / 2;
  const yOff = (H - s * yRange) / 2;
  const proj = (p: Pt): { x: number; y: number } => ({
    x: xOff + (p.x - xMin) * s,
    // Y axis inverted (higher elevation = smaller pixel y, drainage convention)
    y: H - (yOff + (p.y - yMin) * s),
  });
  const projected = points.map(proj);
  const wallPath = projected.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const closingEdge = closed
    ? `${projected[projected.length - 1]!.x.toFixed(1)},${projected[projected.length - 1]!.y.toFixed(1)} ${projected[0]!.x.toFixed(1)},${projected[0]!.y.toFixed(1)}`
    : null;

  return (
    <div className="mb-2 border border-surface-200 rounded bg-white">
      <svg width={W} height={H} className="block">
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
        {projected.map((p, i) => (
          <g key={i}>
            <circle cx={p.x} cy={p.y} r={2.5} fill="#0ea5e9" stroke="#0369a1" strokeWidth={0.5} />
            <text x={p.x + 4} y={p.y - 4} fontSize={8} className="fill-surface-700">
              {i + 1}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

/**
 * Per the LA County WSPG manual: P_1 must be at min-X (tie broken by max-Y); the polygon
 * walks CCW from there. Returns a human-readable warning if the points
 * violate the rule, or null if they're OK.
 */
function validateCcwOrdering(points: Pt[]): string | null {
  if (points.length < 3) return 'Need at least 3 points to define a section.';
  const xMin = Math.min(...points.map((p) => p.x));
  if (points[0]!.x > xMin + 1e-9) {
    return `Point 1 should be at the minimum X (= ${xMin}). Re-order so the leftmost vertex comes first.`;
  }
  // Tie-breaker: among all points sharing min-X, P1 should have the largest Y.
  const minXPoints = points.filter((p) => Math.abs(p.x - xMin) < 1e-9);
  if (minXPoints.length > 1) {
    const yMaxAtMinX = Math.max(...minXPoints.map((p) => p.y));
    if (points[0]!.y < yMaxAtMinX - 1e-9) {
      return `Multiple points share min-X; Point 1 must be the one with the largest Y.`;
    }
  }
  // CCW shoelace check (open or closed polygon).
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    area += a.x * b.y - b.x * a.y;
  }
  if (area < 0) {
    return 'Vertices appear to walk CLOCKWISE. WSPG requires counter-clockwise from min-X.';
  }
  return null;
}

function IrregularPiersEditor({
  section,
  update,
}: {
  section: IrregularOpen | IrregularCovered;
  update: (id: number, patch: Partial<ChannelSection>) => void;
}) {
  const piers = section.piers;

  const setCount = (rawCount: number) => {
    const n = Math.max(0, Math.min(10, Math.round(rawCount)));
    if (n === 0) {
      // Removing piers entirely.
      update(section.id, { piers: undefined } as Partial<ChannelSection>);
      return;
    }
    const avgWidth = piers?.avgWidth ?? 1;
    // Sync baseHeights length: extend with 0s, truncate from the end.
    const old = piers?.baseHeights ?? [];
    const baseHeights = Array.from({ length: n }, (_, i) => old[i] ?? 0);
    update(section.id, {
      piers: { count: n, avgWidth, baseHeights },
    } as Partial<ChannelSection>);
  };

  const setWidth = (w: number) => {
    if (!piers) return;
    update(section.id, {
      piers: { ...piers, avgWidth: w },
    } as Partial<ChannelSection>);
  };

  const setHeight = (i: number, h: number) => {
    if (!piers) return;
    const baseHeights = piers.baseHeights.map((v, idx) => (idx === i ? h : v));
    update(section.id, {
      piers: { ...piers, baseHeights },
    } as Partial<ChannelSection>);
  };

  return (
    <div className="mt-2 border-t border-surface-200 pt-2">
      <div className="text-[10px] uppercase tracking-wide text-surface-700 mb-1">
        Piers
      </div>
      <NumberField
        label="Count"
        value={piers?.count ?? NaN}
        onChange={setCount}
        step={1}
        allowEmpty
        hint="0..10 piers per WSPG limit"
      />
      {piers && piers.count > 0 && (
        <>
          <NumberField label="Width" value={piers.avgWidth} onChange={setWidth} step={0.05} />
          <div className="text-[10px] uppercase tracking-wide text-surface-700 mt-2 mb-1">
            Base heights ({piers.baseHeights.length})
          </div>
          <div className="space-y-1 max-h-40 overflow-auto">
            {piers.baseHeights.map((h, i) => (
              <div
                key={i}
                className="flex items-center gap-2 text-[11px] border border-surface-200 rounded px-2 py-0.5"
              >
                <span className="font-mono text-surface-700 w-12 shrink-0">Pier {i + 1}</span>
                <input
                  type="number"
                  step={0.1}
                  value={h}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) setHeight(i, v);
                  }}
                  className="flex-1 px-1 py-0 border border-surface-300 rounded font-mono text-right min-w-0"
                  title={`Base elevation of pier ${i + 1}, in cross-section Y units`}
                />
              </div>
            ))}
          </div>
          <p className="text-[10px] text-surface-700 italic mt-1">
            Pier base height = elevation (in the cross-section's Y axis) of the pier's bottom
            edge. Water above this elevation flows around the pier; below it, around the pier
            base in the channel invert.
          </p>
        </>
      )}
    </div>
  );
}

function PiersEditor({
  section,
  update,
}: {
  section: TrapezoidalOpen | TrapezoidalCovered | RectangularOpen;
  update: (id: number, patch: Partial<ChannelSection>) => void;
}) {
  const piers = section.piers;
  return (
    <div className="mt-2 border-t border-surface-200 pt-2">
      <div className="text-[10px] uppercase tracking-wide text-surface-700 mb-1">Piers</div>
      <NumberField
        label="Count"
        value={piers?.count ?? NaN}
        onChange={(v) =>
          update(section.id, {
            piers: Number.isFinite(v) && v > 0
              ? { count: Math.round(v), avgWidth: piers?.avgWidth ?? 1 }
              : undefined,
          } as Partial<ChannelSection>)
        }
        step={1}
        allowEmpty
      />
      {piers && piers.count > 0 && (
        <NumberField
          label="Width"
          value={piers.avgWidth}
          onChange={(v) =>
            update(section.id, {
              piers: { ...piers, avgWidth: v },
            } as Partial<ChannelSection>)
          }
          step={0.05}
        />
      )}
    </div>
  );
}

/* ─── Project settings (default right-panel state) ────────────────── */

import type { UnitDialect, UnitSystem } from '@/domain/units';
import { DIALECT_SYSTEM } from '@/domain/units';
import type { Project } from '@/domain/project';
import { factorsBetweenSystems } from '@/domain/convert';

function ProjectSettingsEditor() {
  const project = useProjectStore((s) => s.project);
  const updateProjectMeta = useProjectStore((s) => s.updateProjectMeta);
  const convertUnits = useProjectStore((s) => s.convertUnits);
  const sourceName = useProjectStore((s) => s.sourceName);

  /**
   * Common entry point for both the System and Dialect dropdowns. If the
   * unit system actually changes (English ↔ SI), offer to convert all
   * numeric values via the conversion factors. If the user declines (or
   * if it's a same-system change), just update the flags — current
   * behaviour.
   */
  const applyMetaChange = (
    patch: Partial<Pick<Project, 'units' | 'dialect'>>,
  ) => {
    const fromSystem = project.units;
    const toSystem = patch.units ?? project.units;
    const factors = factorsBetweenSystems(fromSystem, toSystem);
    if (!factors || project.elements.length === 0) {
      updateProjectMeta(patch);
      return;
    }
    const dirLabel =
      toSystem === 'SI' ? 'English → SI (ft → m, cfs → m³/s)' : 'SI → English (m → ft, m³/s → cfs)';
    const ok = window.confirm(
      `Convert all existing values in the project to the new unit system?\n\n` +
        `Direction: ${dirLabel}\n\n` +
        `Click OK to convert (recommended).\n` +
        `Click Cancel to keep current numbers and just change the unit flag (silently reinterprets numbers under new units).`,
    );
    if (ok) {
      convertUnits(patch, factors);
    } else {
      updateProjectMeta(patch);
    }
  };

  const setTitle = (idx: 0 | 1 | 2, v: string) => {
    const t: [string, string, string] = [...project.title];
    t[idx] = v;
    updateProjectMeta({ title: t });
  };

  return (
    <div className="p-3 text-sm space-y-4">
      <H>Project</H>
      {sourceName && (
        <div className="text-[10px] text-surface-700 italic -mt-2 truncate" title={sourceName}>
          {sourceName}
        </div>
      )}

      <FieldGroup title="Title (T1 / T2 / T3)">
        <TextField label="Line 1" value={project.title[0]} onChange={(v) => setTitle(0, v)} />
        <TextField label="Line 2" value={project.title[1]} onChange={(v) => setTitle(1, v)} />
        <TextField label="Line 3" value={project.title[2]} onChange={(v) => setTitle(2, v)} />
        <p className="text-[10px] text-surface-700 italic">
          Three free-text lines (≤ 80 chars each) carried in the .wsw header. T1 also drives
          the canvas title and the default Save filename.
        </p>
      </FieldGroup>

      <FieldGroup title="Units">
        <SelectField
          label="System"
          value={project.units}
          options={[
            { value: 'English', label: 'English (ft, s)' },
            { value: 'SI', label: 'SI (m, s)' },
          ]}
          onChange={(v) => {
            const units = v as UnitSystem;
            // Keep the dialect compatible: switching units flips the dialect
            // to the matching default if the existing one mismatches.
            const dialectOk = project.dialect && DIALECT_SYSTEM[project.dialect] === units;
            const dialect: UnitDialect = dialectOk ? project.dialect! : units === 'SI' ? 'CMS-m' : 'CFS-ft';
            applyMetaChange({ units, dialect });
          }}
        />
        <SelectField
          label="Dialect"
          value={project.dialect ?? (project.units === 'SI' ? 'CMS-m' : 'CFS-ft')}
          options={[
            { value: 'CFS-ft', label: 'CFS-ft (English, cfs + ft)' },
            { value: 'CMS-m', label: 'CMS-m (SI, m³/s + m)' },
            { value: 'GPM-in', label: 'GPM-in (English, gpm + in)' },
            { value: 'LPS-cm', label: 'LPS-cm (SI, L/s + cm)' },
          ]}
          onChange={(v) => {
            const dialect = v as UnitDialect;
            // Keep units consistent with the chosen dialect.
            applyMetaChange({ dialect, units: DIALECT_SYSTEM[dialect] });
          }}
        />
        <p className="text-[10px] text-surface-700 italic">
          Dialect is the canonical .wsw flag at T1 col 80. Changing it overrides the unit
          system to match.
        </p>
      </FieldGroup>

      <FieldGroup title="Counts">
        <ReadOnlyField label="Elements" value={String(project.elements.length)} />
        <ReadOnlyField label="Sections" value={String(project.sections.length)} />
        <ReadOnlyField label="Profiles" value={String(project.profiles.length)} />
      </FieldGroup>

      <p className="text-xs text-surface-700">
        Click an element or channel section in the left panel to edit it instead.
      </p>
    </div>
  );
}

/* ─── Form primitives ──────────────────────────────────────────────── */

function H({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-semibold text-surface-700 uppercase tracking-wide text-xs mb-2">
      {children}
    </h2>
  );
}

function FieldGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide text-surface-700 mb-1">{title}</div>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2 text-xs">
      <span className="text-surface-700 w-20 shrink-0">{label}</span>
      <span className="font-mono text-surface-900">{value}</span>
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="text-surface-700 w-20 shrink-0">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="flex-1 px-2 py-0.5 border border-surface-300 rounded font-mono"
      />
    </label>
  );
}

function NumberField({
  label,
  value,
  onChange,
  step = 1,
  allowEmpty = false,
  hint,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  /** When true, emitting NaN clears the field (caller stores undefined). */
  allowEmpty?: boolean;
  hint?: string;
}) {
  const display = Number.isFinite(value) ? String(value) : '';
  return (
    <label className="flex items-baseline gap-2 text-xs">
      <span className="text-surface-700 w-20 shrink-0" title={hint}>
        {label}
      </span>
      <input
        type="number"
        step={step}
        value={display}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '' && allowEmpty) {
            onChange(NaN);
            return;
          }
          const v = parseFloat(raw);
          if (!Number.isNaN(v)) onChange(v);
        }}
        className="flex-1 px-2 py-0.5 border border-surface-300 rounded font-mono text-right"
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  hint?: string;
}) {
  return (
    <label className="flex items-baseline gap-2 text-xs">
      <span className="text-surface-700 w-20 shrink-0" title={hint}>
        {label}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="flex-1 px-1 py-0.5 border border-surface-300 rounded font-mono"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
