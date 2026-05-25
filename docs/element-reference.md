# Element Reference (distilled from the LA County WSPG manual (docs/wspg-LA-manual.pdf))

Quick-reference for the nine WSPG element types. See the LA County WSPG manual (docs/wspg-LA-manual.pdf — Program Data Requirements section and Appendix A) for full detail.

Every element has a **station** (monotonically increasing upstream) and **upstream-end invert elevation**. Length-bearing elements (R, TS, JX) derive length from adjacent station difference. Zero-length elements (SO, WE, WX, BE, BX, SH) share station/invert with the adjacent element.

## System Outlet (SO) — zero-length
- First element in every file. Station, invert, optional WS elev, CD + IDNO.
- If WS elev is blank or ≤ invert → critical depth control.
- If computed EGL > user WS, engine uses EGL (see Commonly Asked Q #1).

## Reach (R) — length-bearing
- Constant Q, slope, CD, Manning N over the reach.
- Curve angle *or* angle point (angle point is zero-length kink at u/s end, ≤15° recommended, covered channels only).
- Manholes counted; loss 0.05·Vh per manhole applied only under pressure flow.
- Intermediate points inserted so |ΔVh| ≤ 10%, up to 100 per reach.

## Junction (JX) — length-bearing, Thompson Delta-Y analysis
- Up to 2 lateral inflows. Lateral fields: Q, invert, angle (−90..+90), optional section.
- Lateral Q < 0 allowed (outflow/split) but no losses computed.
- Must have length ≥ lateral mouth width.
- Warnings if: lateral Q > u/s Q; CDs differ u/s vs d/s; irregular channel used.

## Transition Structure (TS) — length-bearing
- Gradual CD change from d/s to u/s. Contracting `HTS = 0.1·ΔVh` (up to 0.2·ΔVh if expanding; angle-adjusted if ∠ > 5.75° in regular channels; capped at 0.5·ΔVh).
- Typical use: approach to bridge, bell-mouth entry, natural channel sections.

## Wall Entrance (WE) — zero-length, sudden contraction
- Lower stage (u/s control): momentum balance with obstructed area.
- Upper stage under pressure: `Kc·|ΔVh|`, Kc default 0.5.
- U/S element must not have piers (use BX instead).

## Wall Exit (WX) — zero-length, sudden expansion
- Loss = `1.0·|ΔVh|`.
- D/S element must not have piers (use BE instead).

## Bridge Entrance (BE) — zero-length
- From no-pier (u/s) to piered (d/s). Same base width and side slopes both sides. Irregular sections must match. Usually followed by TS downstream.

## Bridge Exit (BX) — zero-length
- From piered (u/s) to no-pier (d/s). Same symmetry rules as BE. Usually preceded by TS.

## System Headworks (SH) — zero-length
- Last element. Carries starting Q and optional WS elev.
- If WS elev omitted or ≤ invert → critical depth control (or the depth energy-supports, whichever is greater).

## Channel types (CD IDNO table)

| Type | Description | Required fields |
|------|-------------|-----------------|
| 1 | Trapezoidal open (± piers) | base width, ZL, ZR, ICF? |
| 2 | Rectangular open (± piers) | base width, ICF? |
| 3 | Box / covered trapezoidal (± piers) | base width, height, ZL, ZR, ICF? |
| 4 | Pipe(s), parallel same size | diameter, count |
| 5 | Irregular open (± piers) | 3..35 (x,y) points, CCW from min-x |
| 6 | Irregular covered (± piers) | same; last point auto-connects to first |

- `ICF` (invert cross-fall): ≤0 inches (or cm), V-shaped bottom. Types 1–3 only.
- `ZL`, `ZR`: side slopes as horizontal/vertical. 0 = vertical wall.
- Pier config: count (≤10) + avg width.

## Limitations (Appendix D)

- Max 200 elements per file.
- Max 100 intermediate points per reach.
- Max critical depth 100 units.
- Friction slope ≥1 → warning.
- Irregular sections ≤ 35 (x,y) points.
- Open channel processing allowed up to 10 units above stated channel height; beyond that, error.
- Vertical drops in invert not accepted.
