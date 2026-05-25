import { create } from 'zustand';
import type { Project, ProfileSpec, PlanBackdrop } from '@/domain/project';
import { createEmptyProject } from '@/domain/project';
import { convertProject, type ConversionFactors } from '@/domain/convert';
import { fullPropertiesTest } from '@/domain/fixtures/full-properties-test';
import type { ParseError } from '@/io/wsw-parser';
import type { SolveResult } from '@/engine/solver';
import type { Element, ElementKind } from '@/domain/elements';
import type { ChannelSection, ChannelKind } from '@/domain/channels';
import { defaultElementFor, defaultSectionFor } from './defaults';
import { convertElementKind } from '@/domain/element-convert';

/**
 * What can be selected in the GUI:
 *  - an element (string id) — drives the element editor in the right panel
 *  - a channel section (numeric id, prefixed 'section:') — drives section editor
 *  - null — show the "click something" placeholder
 */
type Selection = string | { kind: 'section'; id: number } | null;

interface ProjectState {
  project: Project;
  selectedElementId: string | null;
  selectedSectionId: number | null;
  /**
   * Index of the currently-displayed Q profile (0..project.profiles.length-1).
   * Drives which `solveResult.profiles[i]` the canvas + bottom panel show.
   * Auto-clamped if a profile is deleted.
   */
  selectedProfileIndex: number;
  /** Last-parsed source filename (for display only). */
  sourceName: string | null;
  /** Diagnostics from the most recent load. */
  diagnostics: ParseError[];
  /** Most recent solver run; null until the user has hit Run. */
  solveResult: SolveResult | null;
  /**
   * Captured "baseline" solve for comparison mode. When set, the profile
   * view overlays its HGL/EGL as ghosted reference lines so the user can
   * see how an edit shifted the hydraulics. Independent of solveResult —
   * survives project edits until explicitly cleared.
   */
  baselineResult: SolveResult | null;
  /** Optional label for the baseline (e.g. the title at capture time). */
  baselineLabel: string | null;

  /** Which canvas mode is shown — 'profile' (station × elevation) or 'plan' (XY layout). */
  viewMode: 'profile' | 'plan';

  /** Snap-to-grid for drag commits. Both views use the same value pair. */
  snapEnabled: boolean;
  snapSpacing: number;

  /**
   * Snapshot history of past Project states. Most-recent at the END.
   * Capped at MAX_HISTORY entries so memory stays bounded.
   */
  history: Project[];
  /**
   * Redo stack — projects we've undone past, ready to be reapplied.
   * Most-recent-undone at the FRONT (matches the LIFO usage pattern).
   */
  future: Project[];

  /* ─── load / lifecycle ─────────────────────────────────────────────── */
  setProject: (p: Project, opts?: { sourceName?: string; diagnostics?: ParseError[] }) => void;
  newProject: () => void;
  loadFixture: () => void;
  clearDiagnostics: () => void;
  setSolveResult: (r: SolveResult | null) => void;
  /** Capture the current solveResult as the comparison baseline. */
  captureBaseline: () => void;
  /** Clear the comparison baseline. */
  clearBaseline: () => void;

  /* ─── selection ────────────────────────────────────────────────────── */
  selectElement: (id: string | null) => void;
  selectSection: (id: number | null) => void;

  /* ─── element CRUD ─────────────────────────────────────────────────── */
  /**
   * Add a new element of the given kind. The `overrides` map lets callers
   * pin station / invert / planX / planY at creation time — used by the
   * right-click-on-canvas "Add element here" flow so the new element
   * lands where the user clicked instead of at the default tail-of-network
   * coords.
   */
  addElement: (
    kind: ElementKind,
    overrides?: Partial<Pick<Element, 'station' | 'invert' | 'planX' | 'planY'>>,
  ) => string | null;
  updateElement: (id: string, patch: Partial<Element>) => void;
  deleteElement: (id: string) => void;
  /**
   * Convert an element to a different kind in place, preserving common
   * fields. Only valid within compatibility groups (R/TS/JX, or
   * WE/WX/BE/BX). No-op if the conversion isn't compatible.
   */
  changeElementKind: (id: string, newKind: ElementKind) => void;
  /**
   * Clone an existing element with a fresh auto-id. The clone is nudged
   * slightly in station and planX so it doesn't sit exactly on top of the
   * original. Returns the new id (or null if the source isn't found).
   */
  duplicateElement: (id: string) => string | null;

  /* ─── section CRUD ─────────────────────────────────────────────────── */
  addSection: (kind: ChannelKind) => number;
  updateSection: (id: number, patch: Partial<ChannelSection>) => void;
  deleteSection: (id: number) => void;

  /* ─── profiles ─────────────────────────────────────────────────────── */
  selectProfile: (idx: number) => void;
  addProfile: () => number | null;
  deleteProfile: (idx: number) => void;

  /* ─── project metadata ─────────────────────────────────────────────── */
  updateProjectMeta: (patch: Partial<Pick<Project, 'title' | 'units' | 'dialect'>>) => void;
  updateProfileSpec: (idx: number, patch: Partial<ProfileSpec>) => void;

  /* ─── undo / redo ──────────────────────────────────────────────────── */
  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;

  /* ─── plan view ────────────────────────────────────────────────────── */
  setViewMode: (mode: 'profile' | 'plan') => void;
  setPlanBackdrop: (backdrop: PlanBackdrop | undefined) => void;

  /* ─── snap ──────────────────────────────────────────────────────────── */
  setSnapEnabled: (on: boolean) => void;
  setSnapSpacing: (s: number) => void;

  /* ─── bulk plan-position update (used by auto-layout) ──────────────── */
  setPlanPositions: (positions: Array<{ elementId: string; planX: number; planY: number }>) => void;

  /**
   * Atomic dialect/units change WITH value conversion. One history entry,
   * one solveResult invalidation. Used by the project settings editor
   * when the user switches between English and SI and answers "yes" to
   * the conversion prompt.
   */
  convertUnits: (
    patch: Partial<Pick<Project, 'units' | 'dialect'>>,
    factors: ConversionFactors,
  ) => void;
}

/** WSPG manual caps profiles at 5 per project. */
const MAX_PROFILES = 5;
/** Bounded history to keep memory reasonable; ~50 keystrokes worth. */
const MAX_HISTORY = 50;

/**
 * Document store. Starts with the Full_Properties_Test fixture so the UI
 * has something visible on first load.
 */
export const useProjectStore = create<ProjectState>((set, get) => {
  /**
   * Wrap a "before-mutation" snapshot push around a `set` call. Use this
   * for anything that changes `project` so undo/redo work consistently.
   */
  const withHistory = (
    next: (currentProject: Project) => Partial<ProjectState>,
  ): void => {
    const prev = get().project;
    const patch = next(prev);
    const history = [...get().history, prev].slice(-MAX_HISTORY);
    set({
      ...patch,
      history,
      future: [], // any new mutation kills the redo stack
    });
  };

  return {
    project: fullPropertiesTest,
    selectedElementId: null,
    selectedSectionId: null,
    selectedProfileIndex: 0,
    sourceName: null,
    diagnostics: [],
    solveResult: null,
    baselineResult: null,
    baselineLabel: null,
    viewMode: 'profile' as const,
    snapEnabled: false,
    snapSpacing: 1.0,
    history: [],
    future: [],

    setProject: (project, opts) =>
      // File load is a single, large mutation — push a snapshot so the user
      // can undo back to whatever they had before opening the new file.
      withHistory(() => ({
        project,
        selectedElementId: null,
        selectedSectionId: null,
        selectedProfileIndex: 0,
        sourceName: opts?.sourceName ?? null,
        diagnostics: opts?.diagnostics ?? [],
        solveResult: null,
      })),

    newProject: () =>
      withHistory(() => ({
        project: createEmptyProject(),
        selectedElementId: null,
        selectedSectionId: null,
        selectedProfileIndex: 0,
        sourceName: null,
        diagnostics: [],
        solveResult: null,
      })),

    loadFixture: () =>
      withHistory(() => ({
        project: fullPropertiesTest,
        selectedElementId: null,
        selectedSectionId: null,
        selectedProfileIndex: 0,
        sourceName: null,
        diagnostics: [],
        solveResult: null,
      })),

    clearDiagnostics: () => set({ diagnostics: [] }),
    setSolveResult: (solveResult) => set({ solveResult }),

    captureBaseline: () => {
      const { solveResult, project } = get();
      if (!solveResult) return;
      set({
        baselineResult: solveResult,
        baselineLabel: project.title[0]?.trim() || 'Baseline',
      });
    },
    clearBaseline: () => set({ baselineResult: null, baselineLabel: null }),

    selectElement: (id) => set({ selectedElementId: id, selectedSectionId: null }),
    selectSection: (id) => set({ selectedSectionId: id, selectedElementId: null }),

    addElement: (kind, overrides) => {
      const project = get().project;
      // SO and SH are singletons (one d/s boundary, one u/s boundary). Interior
      // elements (R / JX / TS / walls / bridges) require BOTH boundaries to
      // already exist so the network stays bracketed by SO … SH.
      const hasSO = project.elements.some((e) => e.kind === 'SO');
      const hasSH = project.elements.some((e) => e.kind === 'SH');
      if (kind === 'SO' && hasSO) return null;
      if (kind === 'SH' && hasSH) return null;
      if (kind !== 'SO' && kind !== 'SH' && (!hasSO || !hasSH)) return null;
      // Pass the current selection so a new interior element is inserted
      // directly below it (and never past SH). Explicit overrides below still
      // win for callers that place an element at a specific point (e.g. the
      // right-click "add here" on the canvas).
      const baseEl = defaultElementFor(kind, project, get().selectedElementId ?? undefined);
      if (!baseEl) return null;
      // Apply position overrides on top of the kind defaults. Only fields
      // explicitly passed in are touched — undefined values mean "use the
      // default the kind picked".
      const newEl: Element = overrides
        ? {
            ...baseEl,
            ...(overrides.station !== undefined ? { station: overrides.station } : {}),
            ...(overrides.invert !== undefined ? { invert: overrides.invert } : {}),
            ...(overrides.planX !== undefined ? { planX: overrides.planX } : {}),
            ...(overrides.planY !== undefined ? { planY: overrides.planY } : {}),
          }
        : baseEl;
      withHistory((prev) => ({
        project: { ...prev, elements: sortByStation([...prev.elements, newEl]) },
        selectedElementId: newEl.id,
        selectedSectionId: null,
        solveResult: null,
      }));
      return newEl.id;
    },

    updateElement: (id, patch) => {
      withHistory((prev) => {
        let changedStation = false;
        const elements = prev.elements.map((el) => {
          if (el.id !== id) return el;
          const merged = { ...el, ...patch } as Element;
          if (patch.station !== undefined && patch.station !== el.station) changedStation = true;
          return merged;
        });
        const final = changedStation ? sortByStation(elements) : elements;
        return {
          project: { ...prev, elements: final },
          solveResult: null,
        };
      });
    },

    deleteElement: (id) => {
      withHistory((prev) => ({
        project: { ...prev, elements: prev.elements.filter((e) => e.id !== id) },
        selectedElementId: get().selectedElementId === id ? null : get().selectedElementId,
        solveResult: null,
      }));
    },

    changeElementKind: (id, newKind) => {
      const prev = get().project;
      const target = prev.elements.find((e) => e.id === id);
      if (!target || target.kind === newKind) return;
      let converted: Element;
      try {
        converted = convertElementKind(target, newKind);
      } catch {
        // Incompatible — the UI should never offer this, but guard anyway.
        return;
      }
      withHistory((p) => ({
        project: {
          ...p,
          elements: p.elements.map((e) => (e.id === id ? converted : e)),
        },
        solveResult: null,
      }));
    },

    duplicateElement: (id) => {
      const prev = get().project;
      const source = prev.elements.find((e) => e.id === id);
      if (!source) return null;
      // Fresh id — keep trying n1, n2, …, nN until one isn't taken.
      const taken = new Set(prev.elements.map((e) => e.id));
      let i = prev.elements.length + 1;
      while (taken.has(`n${i}`)) i++;
      const newId = `n${i}`;
      // Small offset so the clone doesn't sit exactly on the original.
      // 1 station-unit nudge in X; mirror for planX (when set) so the
      // clone shows up next to the source on both views.
      const STATION_NUDGE = 1;
      const clone: Element = {
        ...source,
        id: newId,
        station: source.station + STATION_NUDGE,
        planX: source.planX !== undefined ? source.planX + STATION_NUDGE : undefined,
      };
      withHistory((p) => ({
        project: {
          ...p,
          elements: sortByStation([...p.elements, clone]),
        },
        selectedElementId: newId,
        solveResult: null,
      }));
      return newId;
    },

    addSection: (kind) => {
      const project = get().project;
      const id = nextSectionId(project.sections);
      const section = defaultSectionFor(kind, id);
      withHistory((prev) => ({
        project: { ...prev, sections: [...prev.sections, section] },
        selectedSectionId: id,
        selectedElementId: null,
        solveResult: null,
      }));
      return id;
    },

    updateSection: (id, patch) => {
      withHistory((prev) => ({
        project: {
          ...prev,
          sections: prev.sections.map((s) =>
            s.id === id ? ({ ...s, ...patch } as ChannelSection) : s,
          ),
        },
        solveResult: null,
      }));
    },

    deleteSection: (id) => {
      withHistory((prev) => ({
        project: { ...prev, sections: prev.sections.filter((s) => s.id !== id) },
        selectedSectionId: get().selectedSectionId === id ? null : get().selectedSectionId,
        solveResult: null,
      }));
    },

    updateProjectMeta: (patch) => {
      withHistory((prev) => ({
        project: { ...prev, ...patch },
        solveResult: null,
      }));
    },

    updateProfileSpec: (idx, patch) => {
      withHistory((prev) => ({
        project: {
          ...prev,
          profiles: prev.profiles.map((p, i) => (i === idx ? { ...p, ...patch } : p)),
        },
        solveResult: null,
      }));
    },

    selectProfile: (idx) => {
      const max = get().project.profiles.length - 1;
      const clamped = Math.max(0, Math.min(idx, max));
      set({ selectedProfileIndex: clamped });
    },

    addProfile: () => {
      const project = get().project;
      if (project.profiles.length >= MAX_PROFILES) return null;
      const newProfile: ProfileSpec = { qFactor: 1.0 };
      const idx = project.profiles.length;
      withHistory((prev) => ({
        project: { ...prev, profiles: [...prev.profiles, newProfile] },
        selectedProfileIndex: idx,
        solveResult: null,
      }));
      return idx;
    },

    deleteProfile: (idx) => {
      const project = get().project;
      if (project.profiles.length <= 1) return;
      withHistory((prev) => {
        const profiles = prev.profiles.filter((_, i) => i !== idx);
        const sel = get().selectedProfileIndex;
        const newSel = sel >= profiles.length ? profiles.length - 1 : sel;
        return {
          project: { ...prev, profiles },
          selectedProfileIndex: newSel,
          solveResult: null,
        };
      });
    },

    undo: () => {
      const state = get();
      if (state.history.length === 0) return;
      const restored = state.history[state.history.length - 1]!;
      set({
        project: restored,
        history: state.history.slice(0, -1),
        future: [state.project, ...state.future],
        // Selection may now point at a deleted element — leave it; the
        // editor handles missing-id gracefully via empty-state placeholder.
        solveResult: null,
      });
    },

    redo: () => {
      const state = get();
      if (state.future.length === 0) return;
      const next = state.future[0]!;
      set({
        project: next,
        history: [...state.history, state.project],
        future: state.future.slice(1),
        solveResult: null,
      });
    },

    canUndo: () => get().history.length > 0,
    canRedo: () => get().future.length > 0,

    setViewMode: (viewMode) => set({ viewMode }),

    setPlanBackdrop: (backdrop) => {
      withHistory((prev) => ({
        project: { ...prev, planBackdrop: backdrop },
      }));
    },

    setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
    setSnapSpacing: (snapSpacing) =>
      set({ snapSpacing: Number.isFinite(snapSpacing) && snapSpacing > 0 ? snapSpacing : 1 }),

    setPlanPositions: (positions) => {
      withHistory((prev) => {
        const byId = new Map(positions.map((p) => [p.elementId, p]));
        return {
          project: {
            ...prev,
            elements: prev.elements.map((el) => {
              const pos = byId.get(el.id);
              if (!pos) return el;
              return { ...el, planX: pos.planX, planY: pos.planY };
            }),
          },
          solveResult: null,
        };
      });
    },

    convertUnits: (patch, factors) => {
      withHistory((prev) => {
        const converted = convertProject(prev, factors);
        return {
          project: { ...converted, ...patch },
          solveResult: null,
        };
      });
    },
  };
});

// --- module helpers ---

function sortByStation<T extends { station: number }>(arr: T[]): T[] {
  return [...arr].sort((a, b) => a.station - b.station);
}

function nextSectionId(sections: ChannelSection[]): number {
  if (sections.length === 0) return 1;
  return Math.max(...sections.map((s) => s.id)) + 1;
}

// Re-export for callers that want the Selection union shape.
export type { Selection };
