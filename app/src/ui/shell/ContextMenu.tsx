/**
 * Minimal context menu used by element markers in the Profile and Plan
 * views. Floats at the cursor position; closes on outside-click, Escape,
 * or after any item is selected. Styled to match the rest of the panel
 * chrome (white background, surface-200 border, small text).
 *
 * No portal — rendered as a sibling of the canvas into a higher z-index
 * div. The container that mounts <ContextMenu> needs to be the offset
 * parent of the absolute position; in practice we mount it inside the
 * shell container so position:fixed with clientX/Y works regardless of
 * page scroll.
 */

import { useEffect, useRef } from 'react';

export interface ContextMenuItem {
  /** Visible label. */
  label: string;
  /** Optional short hint shown right-aligned (e.g. a keyboard shortcut). */
  hint?: string;
  /** Tooltip on hover. */
  title?: string;
  /** When true, render as a destructive (red) action. */
  destructive?: boolean;
  /** When true, disabled (greyed out, no-op on click). */
  disabled?: boolean;
  /** Action invoked when the user picks this item. */
  onSelect: () => void;
}

export interface ContextMenuProps {
  /** Screen-space cursor coords where the menu should appear. */
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (evt: PointerEvent) => {
      if (!ref.current) return;
      if (ref.current.contains(evt.target as Node)) return;
      onClose();
    };
    const onKey = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') onClose();
    };
    // Capture phase so we catch the outside click before any other handler
    // re-selects something.
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      // Position via the document viewport — the menu lives at fixed
      // coords so scroll containers don't shift it.
      style={{ position: 'fixed', left: x, top: y, zIndex: 1000 }}
      className="min-w-[140px] bg-white border border-surface-200 rounded shadow-lg py-1 text-xs"
      role="menu"
    >
      {items.map((item, i) => (
        <button
          key={i}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => {
            if (item.disabled) return;
            item.onSelect();
            onClose();
          }}
          title={item.title}
          className={[
            'w-full text-left px-3 py-1 flex items-center justify-between gap-3',
            item.disabled
              ? 'text-surface-300 cursor-not-allowed'
              : item.destructive
                ? 'hover:bg-red-50 text-red-700'
                : 'hover:bg-surface-100 text-surface-900',
          ].join(' ')}
        >
          <span>{item.label}</span>
          {item.hint && <span className="text-[10px] text-surface-500">{item.hint}</span>}
        </button>
      ))}
    </div>
  );
}
