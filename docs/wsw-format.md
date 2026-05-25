# `.wsw` File Format

Formatted ASCII, line-oriented. First two characters of each line = record type. Column positions matter (legacy tooling relies on fixed columns); the writer must preserve layout so WSPG can re-read the file.

## Record types

| Code | Purpose |
|------|---------|
| `T1` `T2` `T3` | Title lines (up to 3) |
| `SO` | System outlet (first element) |
| `R ` | Reach |
| `JX` | Junction |
| `TS` | Transition |
| `WE` | Wall entrance |
| `WX` | Wall exit |
| `BE` | Bridge entrance |
| `BX` | Bridge exit |
| `SH` | System headworks (last element) |
| `EQ` | Stationing equation |
| `REM` | Remark (ignored by solver, echoed in `.EDT`) |
| `CD` | Channel definition (follows `SH`) |
| `PTS` | Cross-section (x,y) points, for irregular channels |
| `Q ` | Profile flow factor (multiple = multiple profiles, up to 5) |

## Example: `Full_Properties_Test.wsw`

```
T1Full Properties Test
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
```

> Note: this sample is a **node/link-split variant** used by a test harness, not the canonical WSPG column layout. The parser handles it as dialect `node-link`; the canonical WSPG dialect will be added once real `.wsw` files are available.

### Grammar of the node/link variant

```
file        := line*
line        := title | comment | blank | node | link
title       := /^T[123](.*)$/                       # first 2 chars are code; rest is text
comment     := /^\s*#.*$/                           # ignored by parser
blank       := /^\s*$/
node        := /^\s*(SO|JX|SH|TS|WE|WX|BE|BX)\s+\d+\s+STATION\s+NUM\s+NUM_OR_DASH\s+NUM_OR_DASH\s*$/
link        := /^\s*STATION\s+STATION\s+WORD\s+NUM\s+NUM\s+REST$/
STATION     := /^-?\d+\+\d+(\.\d+)?$/               # e.g. 1+00.00 → 100.00 ft
NUM         := /^-?\d+(\.\d+)?$/
NUM_OR_DASH := NUM | /^-$/                          # `-` means null/absent
WORD        := Pipe | Box | Trap | Rect | Irreg …   # geometry keyword
REST        := free-form suffix (e.g. `3.0000 ft dia`, `5.0 x 3.0 ft`, …)
```

- Node fields (in order): element code, instance number, station, invert elevation, discharge, water surface elevation.
  - SO/JX/TS/WE/WX/BE/BX: discharge and ws-elev typically `-`.
  - SH: discharge required (system flow rate), ws-elev optional.
- Link fields (in order): upstream-node station, downstream-node station, geometry keyword, length, Manning's n, diameter-or-width-specifier.
- Links do not get their own element row in the `Project` output — their Manning's n attaches to the **length-bearing node at the link's upstream station**. When the upstream node is zero-length (SH, WE, WX, BE, BX), the parser materializes a synthetic **Reach** element at that station to carry n.
- Channel sections (`CD` / IDNO table) are inferred from the links: every unique (geometry, size) pair becomes one `ChannelSection`. The pipe diameter suffix `3.0000 ft dia` → `{ kind: 'pipe', diameter: 3.0, count: 1 }`.

### Worked example

Given:
```
  SO     1 0+00.00         100.00          -         -
  JX     2 1+00.00         103.00          -         -
  JX     3 2+00.00         105.00          -         -
  SH     4 3+00.00         110.00     1.0000         -

  1+00.00         0+00.00          Pipe         100.00       0.0130 3.0000 ft dia
  2+00.00         1+00.00          Pipe         100.00       0.0130 3.0000 ft dia
  3+00.00         2+00.00          Pipe         100.00       0.0130 3.0000 ft dia
```

Parser output elements (downstream → upstream):
1. `SO` @ sta 0, inv 100.00
2. `JX` @ sta 100, inv 103.00, n=0.013 (from link 100→0)
3. `JX` @ sta 200, inv 105.00, n=0.013 (from link 200→100)
4. `R ` @ sta 300, inv 110.00, n=0.013 (synthetic, from link 300→200 before zero-length SH)
5. `SH` @ sta 300, inv 110.00, Q=1.0

Single `ChannelSection`: `{ id: 1, kind: 'pipe', diameter: 3.0, count: 1 }`. All elements reference it.

## Canonical element line (from manual, generalized)

```
XX SSSSSSSSSSSS EEEEEEEEE NNNNN … type-specific fields …
```
Columns (approximate, from the manual's description):
- Cols 1–2: record code (`SO`, `R `, `JX`, `TS`, `WE`, `WX`, `BE`, `BX`, `SH`).
- Station field (typically station+offset form `sss+ss.ss` or decimal).
- Invert elevation (decimal).
- Section IDNO (integer).
- Remaining fields vary by element type: Manning N, curve angle, minor-loss factor (Kc for WE), lateral Q/invert/angle for JX, etc.

## `CD` / `PTS` lines

`CD` lines follow the `SH` line. Columns carry IDNO, channel type 1–6, and dimensions:
- Types 1–2: base width, (ZL, ZR), (ICF), piers.
- Type 3: base width, height, ZL, ZR, ICF, piers.
- Type 4: diameter, number of pipes.
- Types 5–6: referenced by one or more `PTS` lines with (x,y) coordinate pairs, first `PTS` line of a section carries the number of points (3–35).

## `Q` lines

Each `Q` line sets a profile multiplier. Multiple Q lines = multiple profiles (max 5). Profile 1 uses factor 1.0 by default.

## Parser strategy

- Accumulate parse errors; never throw.
- Flag unknown record codes but keep going.
- Preserve column layout in the writer for round-trip compatibility with legacy WSPG.
- See `src/io/wsw-parser.ts` and `src/io/wsw-writer.ts` once implemented; edit-phase error semantics in Appendix B of the manual.
