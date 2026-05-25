import { useEffect, useRef, useState } from 'react';
import { useProjectStore } from '@/state/project-store';
import type { ElementKind } from '@/domain/elements';
import type { ChannelKind } from '@/domain/channels';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';

/**
 * Network outline + editor controls. Lists every element + channel section
 * with click-to-select, an "Add" dropdown for each, and a delete button on
 * the row.
 */
export function LeftPanel() {
  const project = useProjectStore((s) => s.project);
  const selectedElementId = useProjectStore((s) => s.selectedElementId);
  const selectedSectionId = useProjectStore((s) => s.selectedSectionId);
  const selectElement = useProjectStore((s) => s.selectElement);
  const selectSection = useProjectStore((s) => s.selectSection);
  const addElement = useProjectStore((s) => s.addElement);
  const deleteElement = useProjectStore((s) => s.deleteElement);
  const addSection = useProjectStore((s) => s.addSection);
  const deleteSection = useProjectStore((s) => s.deleteSection);
  const sourceName = useProjectStore((s) => s.sourceName);
  const selectedProfileIndex = useProjectStore((s) => s.selectedProfileIndex);
  const selectProfile = useProjectStore((s) => s.selectProfile);
  const addProfile = useProjectStore((s) => s.addProfile);
  const deleteProfile = useProjectStore((s) => s.deleteProfile);
  const updateProfileSpec = useProjectStore((s) => s.updateProfileSpec);
  const duplicateElement = useProjectStore((s) => s.duplicateElement);

  /**
   * Right-click context menu for left-panel rows. Discriminated union:
   *   - 'element' → Select / Duplicate / Delete on an element row
   *   - 'section' → Select / Delete on a channel-section row
   */
  const [rowMenu, setRowMenu] = useState<
    | { kind: 'element'; x: number; y: number; elementId: string }
    | { kind: 'section'; x: number; y: number; sectionId: number }
    | null
  >(null);

  /**
   * When the selection changes (e.g. user clicked a marker on the canvas or
   * a row in the bottom-panel results table), scroll that element's row
   * into view here. `block: 'nearest'` means we only scroll the minimum
   * amount needed — rows already visible don't jump.
   */
  const elementsListRef = useRef<HTMLOListElement>(null);
  const sectionsListRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!selectedElementId || !elementsListRef.current) return;
    const row = elementsListRef.current.querySelector(
      `[data-element-id="${cssEscape(selectedElementId)}"]`,
    );
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selectedElementId]);
  useEffect(() => {
    if (!selectedSectionId || !sectionsListRef.current) return;
    const row = sectionsListRef.current.querySelector(
      `[data-section-id="${cssEscape(String(selectedSectionId))}"]`,
    );
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selectedSectionId]);

  return (
    <div className="p-3 text-sm flex flex-col h-full min-h-0">
      <h2 className="font-semibold text-surface-700 uppercase tracking-wide text-xs mb-2">
        Network
      </h2>
      <div className="text-xs text-surface-700 mb-1 truncate" title={project.title[0]}>
        {project.title[0] || '(untitled)'}
      </div>
      {sourceName && (
        <div className="text-[10px] text-surface-700 mb-2 italic truncate" title={sourceName}>
          {sourceName}
        </div>
      )}

      <AddElementMenu
        hasSO={project.elements.some((e) => e.kind === 'SO')}
        hasSH={project.elements.some((e) => e.kind === 'SH')}
        onAdd={(kind) => addElement(kind)}
      />

      <ol ref={elementsListRef} className="space-y-1 font-mono text-xs mt-2 overflow-auto">
        {project.elements.map((el) => {
          const isSel = el.id === selectedElementId;
          return (
            <li key={el.id} data-element-id={el.id} className="flex items-stretch gap-1">
              <button
                onClick={() => selectElement(isSel ? null : el.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setRowMenu({ kind: 'element', x: e.clientX, y: e.clientY, elementId: el.id });
                }}
                className={[
                  'flex-1 flex items-center justify-between px-2 py-1 rounded border text-left',
                  isSel
                    ? 'border-accent-500 bg-sky-50 ring-1 ring-accent-500'
                    : 'border-surface-200 bg-surface-50 hover:bg-white hover:border-surface-300',
                ].join(' ')}
              >
                <span className="font-semibold">{el.kind}</span>
                <span className="text-surface-700">
                  {formatStation(el.station)} / {el.invert.toFixed(2)}
                </span>
              </button>
              <button
                onClick={() => {
                  if (confirm(`Delete element ${el.id} (${el.kind})?`)) deleteElement(el.id);
                }}
                title="Delete element"
                className="px-2 py-1 rounded border border-surface-200 text-surface-700 hover:bg-red-50 hover:border-red-300 hover:text-red-700"
              >
                ×
              </button>
            </li>
          );
        })}
        {project.elements.length === 0 && (
          <li className="text-[11px] italic text-surface-700 px-1">
            No elements. Add a SO (system outlet) and SH (headworks) to start.
          </li>
        )}
      </ol>

      <h2 className="font-semibold text-surface-700 uppercase tracking-wide text-xs mt-6 mb-2">
        Channel Sections
      </h2>
      <AddSectionMenu onAdd={(kind) => addSection(kind)} />

      <ol ref={sectionsListRef} className="space-y-1 font-mono text-xs mt-2">
        {project.sections.map((s) => {
          const isSel = s.id === selectedSectionId;
          const inUse = project.elements.some((e) => e.sectionId === s.id);
          return (
            <li key={s.id} data-section-id={String(s.id)} className="flex items-stretch gap-1">
              <button
                onClick={() => selectSection(isSel ? null : s.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setRowMenu({ kind: 'section', x: e.clientX, y: e.clientY, sectionId: s.id });
                }}
                className={[
                  'flex-1 flex items-center justify-between px-2 py-1 rounded border text-left',
                  isSel
                    ? 'border-accent-500 bg-sky-50 ring-1 ring-accent-500'
                    : 'border-surface-200 bg-surface-50 hover:bg-white hover:border-surface-300',
                ].join(' ')}
              >
                <span className="font-semibold">#{s.id}</span>
                <span className="text-surface-700 truncate">{s.name ?? s.kind}</span>
              </button>
              <button
                onClick={() => {
                  if (inUse) {
                    alert(`Section #${s.id} is referenced by an element — reassign or delete those first.`);
                    return;
                  }
                  if (confirm(`Delete section #${s.id}?`)) deleteSection(s.id);
                }}
                title={inUse ? 'In use — cannot delete' : 'Delete section'}
                className={[
                  'px-2 py-1 rounded border text-surface-700',
                  inUse
                    ? 'border-surface-200 opacity-30 cursor-not-allowed'
                    : 'border-surface-200 hover:bg-red-50 hover:border-red-300 hover:text-red-700',
                ].join(' ')}
              >
                ×
              </button>
            </li>
          );
        })}
        {project.sections.length === 0 && (
          <li className="text-[11px] italic text-surface-700 px-1">
            No channel sections defined. Add one before placing elements.
          </li>
        )}
      </ol>

      <h2 className="font-semibold text-surface-700 uppercase tracking-wide text-xs mt-6 mb-2">
        Profiles
      </h2>
      <button
        onClick={() => addProfile()}
        disabled={project.profiles.length >= 5}
        title={
          project.profiles.length >= 5
            ? 'WSPG caps profiles at 5 per project'
            : 'Add a Q profile (multi-storm analysis)'
        }
        className={[
          'w-full text-xs px-2 py-1 rounded border text-left flex items-center justify-between',
          project.profiles.length >= 5
            ? 'border-surface-200 bg-surface-50 text-surface-700 opacity-60 cursor-not-allowed'
            : 'border-accent-300 bg-accent-50 text-accent-700 hover:bg-accent-100',
        ].join(' ')}
      >
        <span>+ Add profile</span>
        <span className="text-[10px]">{project.profiles.length}/5</span>
      </button>

      <ol className="space-y-1 text-xs mt-2">
        {project.profiles.map((p, i) => {
          const isSel = i === selectedProfileIndex;
          return (
            <li
              key={i}
              className={[
                'rounded border p-2 space-y-1',
                isSel
                  ? 'border-accent-500 bg-sky-50 ring-1 ring-accent-500'
                  : 'border-surface-200 bg-surface-50',
              ].join(' ')}
            >
              <div className="flex items-center justify-between">
                <button
                  onClick={() => selectProfile(i)}
                  className="font-semibold font-mono text-left"
                  title="Show this profile on the canvas"
                >
                  Profile {i + 1}
                </button>
                <button
                  onClick={() => {
                    if (project.profiles.length <= 1) {
                      alert('At least one profile is required.');
                      return;
                    }
                    if (confirm(`Delete profile ${i + 1}?`)) deleteProfile(i);
                  }}
                  title={
                    project.profiles.length <= 1
                      ? 'Cannot delete the last profile'
                      : 'Delete profile'
                  }
                  className={[
                    'px-1.5 py-0 rounded text-surface-700',
                    project.profiles.length <= 1
                      ? 'opacity-30 cursor-not-allowed'
                      : 'hover:bg-red-50 hover:text-red-700',
                  ].join(' ')}
                >
                  ×
                </button>
              </div>
              <ProfileFields
                spec={p}
                onChange={(patch) => updateProfileSpec(i, patch)}
              />
            </li>
          );
        })}
      </ol>

      {rowMenu && (
        <ContextMenu
          x={rowMenu.x}
          y={rowMenu.y}
          onClose={() => setRowMenu(null)}
          items={
            rowMenu.kind === 'element'
              ? buildElementRowMenu(
                  rowMenu.elementId,
                  selectElement,
                  duplicateElement,
                  deleteElement,
                  project.elements.find((e) => e.id === rowMenu.elementId)?.kind,
                )
              : buildSectionRowMenu(
                  rowMenu.sectionId,
                  selectSection,
                  deleteSection,
                  project.elements.some((e) => e.sectionId === rowMenu.sectionId),
                )
          }
        />
      )}
    </div>
  );
}

/** Context-menu items for an element row in the left panel. */
function buildElementRowMenu(
  id: string,
  select: (id: string | null) => void,
  duplicate: (id: string) => string | null,
  remove: (id: string) => void,
  kind: ElementKind | undefined,
): ContextMenuItem[] {
  return [
    { label: 'Select', onSelect: () => select(id) },
    { label: 'Duplicate', hint: 'Ctrl+D', onSelect: () => duplicate(id) },
    {
      label: 'Delete',
      hint: 'Del',
      destructive: true,
      onSelect: () => {
        if (confirm(`Delete element ${id}${kind ? ` (${kind})` : ''}?`)) remove(id);
      },
    },
  ];
}

/** Context-menu items for a channel-section row in the left panel. */
function buildSectionRowMenu(
  id: number,
  select: (id: number | null) => void,
  remove: (id: number) => void,
  inUse: boolean,
): ContextMenuItem[] {
  return [
    { label: 'Select', onSelect: () => select(id) },
    {
      label: 'Delete',
      destructive: true,
      disabled: inUse,
      title: inUse ? 'In use by an element — reassign or delete those first' : undefined,
      onSelect: () => {
        if (!inUse && confirm(`Delete section #${id}?`)) remove(id);
      },
    },
  ];
}

function ProfileFields({
  spec,
  onChange,
}: {
  spec: import('@/domain/project').ProfileSpec;
  onChange: (patch: Partial<import('@/domain/project').ProfileSpec>) => void;
}) {
  return (
    <div className="space-y-1">
      <label className="flex items-baseline gap-2 text-[11px]">
        <span className="text-surface-700 w-16 shrink-0" title="Multiplier on lateral Q values">
          qFactor
        </span>
        <input
          type="number"
          step={0.1}
          value={spec.qFactor}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (!Number.isNaN(v)) onChange({ qFactor: v });
          }}
          className="flex-1 px-1.5 py-0.5 border border-surface-300 rounded font-mono text-right"
        />
      </label>
      <label className="flex items-baseline gap-2 text-[11px]">
        <span
          className="text-surface-700 w-16 shrink-0"
          title="Override SH discharge for this profile (blank = use SH.Q)"
        >
          qAtSH
        </span>
        <input
          type="number"
          step={1}
          value={spec.qAtSH ?? ''}
          placeholder="(SH.Q)"
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === '') {
              onChange({ qAtSH: undefined });
              return;
            }
            const v = parseFloat(raw);
            if (!Number.isNaN(v)) onChange({ qAtSH: v });
          }}
          className="flex-1 px-1.5 py-0.5 border border-surface-300 rounded font-mono text-right"
        />
      </label>
    </div>
  );
}

/* ─── Add menus ────────────────────────────────────────────────────── */

const ELEMENT_KIND_LABELS: Array<{ kind: ElementKind; label: string }> = [
  { kind: 'SO', label: 'SO — System Outlet' },
  { kind: 'SH', label: 'SH — System Headworks' },
  { kind: 'R', label: 'R — Reach' },
  { kind: 'JX', label: 'JX — Junction' },
  { kind: 'TS', label: 'TS — Transition' },
  { kind: 'WE', label: 'WE — Wall Entrance' },
  { kind: 'WX', label: 'WX — Wall Exit' },
  { kind: 'BE', label: 'BE — Bridge Entrance' },
  { kind: 'BX', label: 'BX — Bridge Exit' },
];

// Inline glyphs for each element kind, styled after the toolbar icon sheet:
// brackets+arrows for walls (WE/WX), wedges for the SO/SH boundaries, a
// ring+dot for a reach (R), a tagged X for junctions (JX), folder+X for
// bridges (BE/BX), and a trapezoid for a transition (TS).
// Exact element glyphs supplied by the user (WSPGX_icons.svg), sliced to
// individual transparent PNGs under public/element-icons/. Rendered as
// <img> so the artwork is used verbatim (currentColor doesn't apply to
// raster, so disabled state dims via the button's opacity).
const ELEMENT_ICONS: Record<ElementKind, JSX.Element> = {
  SO: <img src="/element-icons/SO.png" alt="" className="w-5 h-5 object-contain" />,
  SH: <img src="/element-icons/SH.png" alt="" className="w-5 h-5 object-contain" />,
  R: <img src="/element-icons/R.png" alt="" className="w-5 h-5 object-contain" />,
  JX: <img src="/element-icons/JX.png" alt="" className="w-5 h-5 object-contain" />,
  TS: <img src="/element-icons/TS.png" alt="" className="w-5 h-5 object-contain" />,
  WE: <img src="/element-icons/WE.png" alt="" className="w-5 h-5 object-contain" />,
  WX: <img src="/element-icons/WX.png" alt="" className="w-5 h-5 object-contain" />,
  BE: <img src="/element-icons/BE.png" alt="" className="w-5 h-5 object-contain" />,
  BX: <img src="/element-icons/BX.png" alt="" className="w-5 h-5 object-contain" />,
};

function AddElementMenu({
  onAdd,
  hasSO,
  hasSH,
}: {
  onAdd: (kind: ElementKind) => void;
  hasSO: boolean;
  hasSH: boolean;
}) {
  // SO and SH are singletons; interior kinds need both boundaries present.
  const disabledFor = (kind: ElementKind): string | null => {
    if (kind === 'SO') return hasSO ? 'Only one System Outlet per model' : null;
    if (kind === 'SH') return hasSH ? 'Only one System Headworks per model' : null;
    if (!hasSO || !hasSH) return 'Define SO and SH first';
    return null;
  };
  return (
    <div className="grid grid-cols-3 gap-1" role="toolbar" aria-label="Add element">
      {ELEMENT_KIND_LABELS.map((opt) => {
        const reason = disabledFor(opt.kind);
        return (
          <button
            key={opt.kind}
            disabled={!!reason}
            title={reason ?? `Add ${opt.label}`}
            onClick={() => onAdd(opt.kind)}
            className={[
              'flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 rounded border text-[10px] font-semibold',
              reason
                ? 'border-surface-200 text-surface-400 opacity-50 cursor-not-allowed'
                : 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-accent-50 hover:border-accent-300',
            ].join(' ')}
          >
            <span className="flex items-center justify-center w-5 h-5">{ELEMENT_ICONS[opt.kind]}</span>
            <span>{opt.kind}</span>
          </button>
        );
      })}
    </div>
  );
}

const SECTION_KIND_LABELS: Array<{ kind: ChannelKind; label: string }> = [
  { kind: 'pipe', label: 'Type 4 — Pipe (one or more parallel)' },
  { kind: 'rectangular-open', label: 'Type 2 — Rectangular open' },
  { kind: 'trapezoidal-open', label: 'Type 1 — Trapezoidal open' },
  { kind: 'trapezoidal-covered', label: 'Type 3 — Covered trapezoid / box' },
  { kind: 'irregular-open', label: 'Type 5 — Irregular open' },
  { kind: 'irregular-covered', label: 'Type 6 — Irregular covered' },
];

function AddSectionMenu({ onAdd }: { onAdd: (kind: ChannelKind) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full text-xs px-2 py-1 rounded border border-accent-300 bg-accent-50 text-accent-700 hover:bg-accent-100 text-left flex items-center justify-between"
      >
        <span>+ Add channel section</span>
        <span className="text-[10px]">▾</span>
      </button>
      {open && (
        <div className="absolute z-10 mt-1 w-full bg-white border border-surface-200 rounded shadow-md text-xs">
          {SECTION_KIND_LABELS.map((opt) => (
            <button
              key={opt.kind}
              onClick={() => {
                onAdd(opt.kind);
                setOpen(false);
              }}
              className="block w-full text-left px-2 py-1 hover:bg-accent-50"
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function formatStation(s: number): string {
  const sign = s < 0 ? '-' : '';
  const a = Math.abs(s);
  const whole = Math.floor(a / 100);
  const frac = a - whole * 100;
  return `${sign}${whole}+${frac.toFixed(0).padStart(2, '0')}`;
}

/**
 * Defensive CSS attribute-selector escape. Falls back to a regex strip
 * when CSS.escape isn't available (test envs / very old browsers).
 */
function cssEscape(s: string): string {
  if (typeof (globalThis as { CSS?: { escape?: (v: string) => string } }).CSS?.escape === 'function') {
    return (globalThis as { CSS: { escape: (v: string) => string } }).CSS.escape(s);
  }
  return s.replace(/["'\\]/g, '\\$&');
}
