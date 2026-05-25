# WSPGX — Implementation Plan

**Status:** Draft for review
**Author:** Claude (for Kiran)
**Date:** 2026-04-21

## 1. What we're building

WSPGX is a modern web-based replacement for LA County's WSPG (Water Surface Pressure Gradient Package). WSPG — originally the LA County Flood Control District mainframe program F0515P, later rehosted for Windows by CIVILDESIGN/CIVILCADD — computes steady-flow water surface profiles and pressure gradients in open channels and closed conduits. Flow may alternate between sub-critical, super-critical, and pressure flow in any sequence. The engine uses Bernoulli's equation with the standard step method for reach analysis, Manning's formula for friction slope, and pressure/momentum theory at confluences and sudden contractions/expansions.

WSPGX keeps the hydraulic model and element semantics of WSPG (so engineers already familiar with the tool aren't relearning it) but replaces the DOS-era UX with a modern, interactive UI: a visual network editor, live validation, inline result plots (HGL/EGL profiles), and full round-trip interop with existing `.wsw` files.

### Success criteria for v1

1. Load the sample `Full_Properties_Test.wsw` (and similar real-world LA County files) and produce results that match WSPG's `.OUT` output to reasonable engineering tolerance.
2. Build a network of at least 50 elements interactively — add/move/edit nodes, configure channel sections, run analysis — without ever editing text by hand.
3. Display the resulting HGL/EGL profile and a plan-view plot of the network.
4. Export a valid `.wsw` that the legacy WSPG tool can re-open and run.

Non-goals for v1: DXF export, irregular-section CAD-style editing, multi-user collaboration, cloud persistence. All parked for v2.

## 2. Tech stack

- **Build**: Vite (fast HMR, TS-first, trivial config)
- **Language**: TypeScript, strict mode
- **UI**: React 18, plain function components
- **Styling**: Tailwind CSS. No component library for the shell — the prior attempt tangled with Radix Tabs layout. Hand-rolled flex/grid panels keep layout debuggable. Small helpers (dialog, tooltip) can come from Radix primitives *individually* if needed, but no Tabs.
- **State**: Zustand for the document/project store (small API, no ceremony, works well with undo/redo). React Context only for cross-cutting UI state (selection, theme).
- **Canvas/plotting**: Konva (or react-konva) for the interactive plan-view network editor — drag/drop nodes, snap to stations, pan/zoom. For the profile plot, a simple SVG renderer drawn directly; Plotly/Chart.js are overkill and fight with engineering-grade axis control.
- **Math**: Pure TypeScript. All hydraulic math is scalar, iterative, and small — `numeric.js`/WASM isn't justified. Keep it readable.
- **Testing**: Vitest for unit tests on the engine + parser. Playwright for a thin layer of end-to-end smoke tests. The calc engine is the high-leverage place to over-invest in tests (see the LA County WSPG manual).
- **File I/O**: File System Access API where available; fall back to download/upload for unsupported browsers. `.wsw` files are small ASCII — no streaming needed.
- **Tooling**: ESLint (tsc for type errors), Prettier, `tsc --noEmit` in CI. Node 20+.

## 3. Repo layout

```
WSPGX/
├── docs/
│   ├── PLAN.md                       # this file
│   ├── element-reference.md          # distilled from the LA County WSPG manual (docs/wspg-LA-manual.pdf)
│   └── wsw-format.md                 # .wsw line-by-line spec
├── wspg-LA-manual.pdf                # LA County WSPG manual — authoritative open-source spec
├── Full_Properties_Test.wsw          # existing fixture; used by tests
├── background-wspgw.PNG              # reference (not used by app)
└── app/
    ├── index.html
    ├── package.json
    ├── vite.config.ts
    ├── tsconfig.json
    ├── tailwind.config.ts
    ├── public/
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── ui/
        │   ├── shell/                # layout: top bar, panels, status bar
        │   ├── network-editor/       # Konva canvas, node/reach widgets
        │   ├── properties/           # right-hand inspector panels per element type
        │   ├── results/              # tabular results grid
        │   └── profile-plot/         # SVG HGL/EGL profile
        ├── domain/
        │   ├── units.ts              # English vs SI
        │   ├── elements.ts           # Node (SO, SH, JX, TS, WE, WX, BE, BX), Reach
        │   ├── channels.ts           # ChannelSection types 1–6, piers, ICF
        │   ├── project.ts            # top-level Project model
        │   └── fixtures/             # sample networks as TS
        ├── io/
        │   ├── wsw-parser.ts         # .wsw → Project
        │   ├── wsw-writer.ts         # Project → .wsw (round-trippable)
        │   └── __tests__/            # parse/write/parse round-trips
        ├── engine/
        │   ├── geometry/             # area, wetted perimeter, pressure, depth per channel type
        │   ├── losses/               # bend, angle-point, manhole, transition, wall/bridge
        │   ├── step/                 # standard step method (reach)
        │   ├── junction.ts           # Thompson Delta-Y
        │   ├── critical.ts           # critical depth by specific energy
        │   ├── normal.ts             # normal depth by Manning iteration
        │   ├── solver.ts             # Phase I + II + III orchestration
        │   ├── types.ts              # shared engine types (Profile, Point, Diagnostics)
        │   └── __tests__/            # see the LA County WSPG manual
        └── state/
            ├── project-store.ts      # Zustand store: project + selection + history
            └── solver-store.ts       # results, diagnostics, status
```

## 4. Domain model

### 4.1 Units

```ts
type UnitSystem = 'English' | 'SI';
// English: ft, cfs.  SI: m, m^3/s.  Small-pipe mode (in/cm, gpm/L-s) tracked but converted internally.
```

All values stored in canonical internal units (ft, cfs) regardless of display system. Display layer formats; engine never branches on units except for Manning's `Const` (1.486 English, 1.000 SI).

### 4.2 Channel section (the IDNO table)

Six types from WSPG, numbered 1–6:

```ts
type ChannelSection =
  | { kind: 'trapezoidal-open';    id: number; baseWidth: number; zL: number; zR: number; icf?: number; piers?: PierConfig }
  | { kind: 'rectangular-open';    id: number; baseWidth: number; icf?: number; piers?: PierConfig }
  | { kind: 'trapezoidal-covered'; id: number; baseWidth: number; height: number; zL: number; zR: number; icf?: number; piers?: PierConfig }
  | { kind: 'pipe';                id: number; diameter: number; count: number }       // 1+ parallel pipes, same size
  | { kind: 'irregular-open';      id: number; points: Pt[]; piers?: IrregularPiers }  // up to 35 (x,y)
  | { kind: 'irregular-covered';   id: number; points: Pt[]; piers?: IrregularPiers };

type PierConfig = { count: number; avgWidth: number };
```

### 4.3 Network elements

WSPG identifies elements by type code (`SO`, `R`, `JX`, `TS`, `WE`, `WX`, `BE`, `BX`, `SH`). We mirror that exactly. Each element carries a station (monotonically increasing upstream) and upstream invert elevation; length-bearing elements (`R`, `TS`, `JX`) derive length from station difference. The downstream section of each element is always the upstream section of the adjacent downstream element — the engine walks the implicit chain, we don't duplicate.

```ts
type Element =
  | SystemOutlet
  | Reach
  | Transition
  | Junction
  | WallEntrance | WallExit
  | BridgeEntrance | BridgeExit
  | SystemHeadworks;

interface ElementBase {
  id: string;                // stable internal ID (NOT the station)
  station: number;           // at upstream end
  invert: number;            // at upstream end
  sectionId: number;         // references ChannelSection.id (IDNO)
  remarks?: string;
}

interface LengthBearing extends ElementBase {
  manningN: number;
  curveAngleDeg?: number;    // signed; +right, -left (looking upstream)
  anglePointDeg?: number;    // abrupt angle at u/s end
}

interface Reach extends LengthBearing { kind: 'R'; manholes?: number }
interface Transition extends LengthBearing { kind: 'TS' }
interface Junction  extends LengthBearing { kind: 'JX'; laterals: Lateral[] } // 0..2

interface Lateral {
  Q: number;                 // cfs (positive = inflow, negative allowed with no-loss warning)
  invert: number;
  angleDeg: number;          // -90..+90
  sectionId?: number;        // describes the lateral's mouth, optional
}

interface SystemOutlet   extends ElementBase { kind: 'SO'; wsElev?: number }
interface SystemHeadworks extends ElementBase { kind: 'SH'; Q: number; wsElev?: number }

interface WallEntrance   extends ElementBase { kind: 'WE'; kC?: number }   // default 0.5
interface WallExit       extends ElementBase { kind: 'WX' }
interface BridgeEntrance extends ElementBase { kind: 'BE' }
interface BridgeExit     extends ElementBase { kind: 'BX' }
```

### 4.4 Project

```ts
interface Project {
  title: [string, string, string];
  units: UnitSystem;
  sections: ChannelSection[];        // the CD table, keyed by id (IDNO)
  elements: Element[];               // downstream → upstream; index 0 must be SO, last must be SH
  profiles: ProfileSpec[];           // 1..5; first one is the base; additional have a Q factor
}

interface ProfileSpec { qFactor: number; label?: string }
```

Stationing equations (the `EQ` line in `.wsw`) are stored as sparse overrides rather than mutating station values — cleaner for editing.

## 5. Hydraulic engine

The engine is a pure function: `solve(project) → SolverResult`. No React, no DOM, no file I/O — so it's trivially testable and we can run it in a Web Worker later if needed.

### 5.1 Three-phase orchestration (matching WSPG)

| Phase | Direction | Control | Purpose |
|-------|-----------|---------|---------|
| I  | u/s → d/s | upstream control | lower-stage profile; advances while energy supports supercritical flow |
| II | d/s → u/s | downstream control | upper-stage profile; advances while sub-critical support holds |
| III | composite | — | search for equal-energy points, locate hydraulic jump/drop, stitch together |

Each phase produces an array of `ProfilePoint { station, invert, depth, wsElev, egl, hgl, velocity, froude, area, wettedPerimeter, friction, diagnostics[] }`. Phase III composes the two into a final `Profile`.

### 5.2 Per-element analysis

- **Reach**: standard step method. `dL = (E2 − E1) / (S₀ − Sfa)`. Insert intermediate points so that `|ΔVh| ≤ 10%` between consecutive points, up to 100 points per reach (then error out, as WSPG does). Apply manhole loss `0.05·Vh·Nmh` only when full-pressure flow.
- **Transition**: `HTS = k · (Vh₂ − Vh₁)` where `k ∈ {0.1, 0.2, or angle-based formula}` depending on expansion vs contraction and convergence angle > 5.75°, capped at 0.5.
- **Junction (Thompson Delta-Y)**: solve `dYJ = dL·Sfa + (1/g)[Q₂V₂/A₂ − Q₁V₁cos(angle)/A₁ − ΣQᵢVᵢcos(Tᵢ)/Aᵢ]`, then `HJX = dY + Vh₁ − Vh₂`. Warn if lateral Q > upstream Q, if mixed channel types, or irregular sections.
- **Wall entrance (sudden contraction)**: lower stage uses momentum (`M₂ + P₂ = M₁(A₁−A₁wall)/A₁ + P₁ − P₁wall`); upper stage uses `Kc·|Vh₂−Vh₁|` when pressurized.
- **Wall exit (sudden expansion)**: loss = `1.0·|Vh₂−Vh₁|`, solve by iteration.
- **Bridge entrance/exit**: like wall entrance/exit but with pier handling on one side.

### 5.3 Section geometry (the heart of the engine)

Each channel type gets four functions, mechanically translated from Appendix A:

```ts
interface SectionGeometry {
  area(D: number, section: ChannelSection): number;
  wettedPerimeter(D: number, section: ChannelSection): number;
  pressure(D: number, section: ChannelSection): number;
  depthFromArea(A: number, section: ChannelSection): number;   // or from HGL in pressure flow
  topWidth(D: number, section: ChannelSection): number;
}
```

One implementation per kind, dispatched on `section.kind`. Depth-from-area for pipes and irregular sections uses bisection/Newton. Pier subtraction is handled uniformly.

### 5.4 Super-elevation

Computed on length-bearing elements in curves under open-channel flow. `SE = V²·TW / (n·G·CR)` where `n=2` sub-critical, `n=1` super-critical. Safety factors: 1.0 rectangular/box/pipe, 1.15 trapezoidal/irregular sub-crit, 1.30 super-crit. Plan-view tapering follows Appendix A's wave-front angle formula.

### 5.5 Diagnostics

Every element/point can emit `Diagnostic { severity: 'info'|'warn'|'error', code, message }`. The engine never throws for flow conditions — warnings surface in the UI. It only throws for programmer errors (malformed project).

## 6. `.wsw` file I/O

The `.wsw` format is line-oriented ASCII. Column-fixed, 2-char element code at columns 1–2, then space-delimited fields. The test fixture `Full_Properties_Test.wsw` is a good minimal example; real LA County files include `T1/T2/T3`, `EQ`, `REM`, `SO`/`R`/`JX`/`TS`/`WE`/`WX`/`BE`/`BX`/`SH` element lines, `CD` channel definitions, `PTS` cross-section points for irregular channels, and `Q` profile lines.

### 6.1 Parser

Tokenizer reads lines, dispatches on the first-two-char code, validates required fields per the element spec (matching WSPG's edit-phase checks in Appendix B so users see familiar error messages), and produces `Project | ParseError[]`. We stay very defensive: parse errors never throw, they accumulate, and unknown codes are flagged but subsequent lines still parse.

### 6.2 Writer

`Project → string`. Preserves column layout so legacy WSPG can re-read the file. Round-trip property test: `parse(write(parse(file))) ≡ parse(file)` for every fixture we can get our hands on. The fixture set ships alongside the engine — we'll grow it as we find edge cases.

## 7. UI architecture

### 7.1 Layout

Simple 3-row × 2-column grid using CSS grid (not tabs, not Radix) — explicitly to avoid the layout issues the prior attempt hit:

```
┌──────────────────────────────────────────────────────────────┐
│ Top bar: file ops, units, run, status                        │
├──────────┬─────────────────────────────────────┬─────────────┤
│ Left:    │                                     │ Right:      │
│ element  │  Main canvas                        │ properties  │
│ list +   │  (network editor ↔ profile plot)    │ of selected │
│ CD table │                                     │ element     │
├──────────┴─────────────────────────────────────┴─────────────┤
│ Bottom: results grid + diagnostics console                   │
└──────────────────────────────────────────────────────────────┘
```

All sizes are `fr` units with draggable gutters. No `overflow: hidden` on ancestors. No `min-height: auto` surprises.

### 7.2 Network editor

Konva stage with:
- **Plan view** (default): nodes as typed shapes on a station axis, reaches as connecting splines with curve angle visualized, laterals drawn as angled arrows on junctions.
- **Profile view** (toggle): inverts, channel height, HGL, EGL, critical depth, normal depth, super-elevation lines. Same underlying element list, different projection.

Editing primitives: add element at end (hotkey append), insert element between two, delete element, drag station to renumber. All operations go through the store so undo/redo is free.

### 7.3 Properties panel

Per-element type form. Validations match WSPG edit-phase rules (station monotonicity, required section reference, etc.). Section (CD) editing gets its own modal that lists IDNOs and lets you add/clone/delete.

### 7.4 Results

Tabular: one row per output point, columns station/depth/WS elev/EGL/HGL/V/Vh/Froude/A/WP/Sf/diagnostics. Filterable; diagnostics show as inline chips. Profile plot renders HGL/EGL/critical/normal depth vs station with the invert and channel-height lines for context.

## 8. Testing strategy

The engine is numerical and has no visible "API surface" most users will see — bugs manifest as slightly-wrong results that engineers catch only when comparing with legacy WSPG. So we over-invest here.

1. **Unit tests per section-geometry function** — hand-computed truth values for trapezoidal, rectangular, pipe (including the angle-based area/WP/pressure formulas), and synthetic irregular sections. Sub-ft/cm accuracy.
2. **Golden-file tests**: parse `Full_Properties_Test.wsw`, run the engine, diff against a committed expected `.OUT`-equivalent result (generated once by running legacy WSPG, then locked in). Add new golden pairs as we get real files.
3. **Round-trip I/O tests**: parse → write → parse → identity on the AST for every fixture.
4. **Property tests** (fast-check): for each channel type, `pressure(D) > 0`, `WP(D)` monotone in `D`, `depthFromArea(area(D)) ≈ D`.
5. **Phase-III smoke tests**: verify a known supercritical-to-subcritical transition produces a hydraulic jump at roughly the right station.
6. **UI smoke**: one Playwright test per milestone that loads, builds a tiny network, runs the solver, and asserts the profile plot is non-empty.

## 9. Milestones

Each milestone ends with runnable demo + green tests. No "integration week" at the end.

| M | Goal | Deliverable |
|---|------|-------------|
| 0 | Scaffold + layout | Vite/TS/Tailwind app; empty panels; CI runs lint+test |
| 1 | Domain + fixtures | Types defined; sample network loads as a fixture; renders as JSON in the UI |
| 2 | `.wsw` parser | Load real `.wsw` files; parser covers SO/SH/R/JX/TS/WE/WX/BE/BX, CD types 1–4, Q, REM, T1–T3 |
| 3 | Section geometry + critical/normal depth | All four functions for types 1–4; vitest parity with hand calcs |
| 4 | Reach + transition engine (Phases I + II) | Straight pipe + rectangle channel runs end-to-end; single profile |
| 5 | Phase III (jumps) + wall/bridge + junction | Full element library; diagnostics surface |
| 6 | Network editor UI | Add/edit/delete elements, CD modal, property inspector, undo/redo |
| 7 | Profile plot + results grid | HGL/EGL/Dc/Dn rendered; results table; golden-file tests locked |
| 8 | `.wsw` writer + round-trip | Export back to `.wsw`; legacy WSPG can reopen |
| 9 | Irregular sections (types 5–6) | Point editor; pier config; covered-irregular round trips |
| 10 | Plan-view plot | Station/plan geometry; curve-angle visualization; super-elevation overlay |

v1 target = M0 → M8. Types 5–6 and plan view (M9–10) are "v1.1".

## 10. Open questions / assumptions

1. **Golden output source.** We'll need someone to run WSPG on the fixtures once to snapshot expected output. Without that, the engine is self-consistent but not verified against the reference. Plan for Kiran to supply these `.OUT` files as we hit each milestone.
2. **Station equations (`EQ`).** Rare in practice; deferred to M8+ unless real files need them sooner.
3. **Small-pipe mode (inches/cm + gpm/L-s).** Display-only; internal model stays canonical. Deferred to v1.1.
4. **DXF export.** Not in v1. Open question whether we replace it with SVG/PDF, or keep `.DXF` for CAD parity.
5. **Persistence.** v1 is file-based: open/save `.wsw` and a JSON side-car (`.wspgx.json`) for state the legacy format can't hold (remarks, view state, extra diagnostics). No cloud.
6. **Accessibility / keyboard use.** Important for engineering workflows. Folded into each milestone rather than deferred.

## 11. What we're doing next

The immediate next steps (tracked as tasks):
- Scaffold `app/` (Vite + React + TS + Tailwind + vitest) with the layout shell from the LA County WSPG manual.
- Land the domain types from the LA County WSPG manual and a fixture built from `Full_Properties_Test.wsw` so there's something to render.
- Verify scaffold builds green and tests run.

Everything beyond that follows the milestones in the LA County WSPG manual in order.
