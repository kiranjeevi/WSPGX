/**
 * Snap-to-grid helpers shared between the Plan and Profile views.
 *
 * The user can configure spacing globally and toggle snapping on/off in
 * the canvas tab strip. Holding Shift during a drop bypasses snapping for
 * that drag, so users can fine-tune positions without disabling the toggle.
 */

export interface SnapConfig {
  enabled: boolean;
  spacing: number;
}

/**
 * Round `v` to the nearest multiple of `spacing` when snapping is enabled
 * and the user isn't holding Shift to override. Otherwise return `v`
 * unchanged (rounded to two decimals to match the existing drop precision).
 */
export function applySnap(
  v: number,
  cfg: SnapConfig,
  shiftBypass: boolean,
): number {
  if (!cfg.enabled || shiftBypass || cfg.spacing <= 0) {
    return Math.round(v * 100) / 100;
  }
  const step = cfg.spacing;
  return Math.round(v / step) * step;
}
