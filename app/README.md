# WSPGX (app)

Modern web replacement for LA County's WSPG (Water Surface Pressure Gradient) analysis program.

See `../docs/PLAN.md` for the implementation plan and milestones.

## Quick start

```bash
cd app
npm install
npm run dev      # Vite dev server on http://localhost:5173
npm run test     # Vitest unit tests
npm run typecheck
npm run build
```

## Layout

```
src/
  ui/shell/              Top-level layout (grid, not tabs)
  ui/network-editor/     (empty — milestone 6)
  ui/profile-plot/       (empty — milestone 7)
  domain/                Types + fixtures
  io/                    .wsw parser + writer (milestone 2, 8)
  engine/                Hydraulic calculation engine (milestones 3–5)
  state/                 Zustand stores
```

Current milestone: **M0/M1 — scaffold + domain + fixture rendering**.
