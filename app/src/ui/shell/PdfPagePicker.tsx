import { useEffect, useState } from 'react';
import { type PdfHandle, rasterisePdfThumb } from './pdf-loader';

/**
 * Modal thumbnail picker for choosing which page of a multi-page PDF to
 * import as the plan-view backdrop. Replaces the old window.prompt page
 * chooser. Renders a low-res thumbnail of every page into a clickable
 * grid; clicking a page calls onPick with its 0-based index.
 */
export function PdfPagePicker({
  handle,
  fileName,
  onPick,
  onCancel,
}: {
  handle: PdfHandle;
  fileName: string;
  onPick: (pageIndex: number) => void;
  onCancel: () => void;
}) {
  const [thumbs, setThumbs] = useState<(string | null)[]>(
    () => Array.from({ length: handle.pageCount }, () => null),
  );

  // Render thumbnails sequentially so a big PDF doesn't spike memory.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (let i = 0; i < handle.pageCount; i++) {
        try {
          const url = await rasterisePdfThumb(handle, i, 160);
          if (cancelled) return;
          setThumbs((prev) => {
            const next = prev.slice();
            next[i] = url;
            return next;
          });
        } catch {
          // Leave the slot null (renders a placeholder).
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [handle]);

  // Close on Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/40"
      onClick={onCancel}
    >
      <div
        className="bg-white rounded-lg shadow-xl max-w-3xl w-[90vw] max-h-[80vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-surface-200 flex items-center justify-between">
          <div className="text-sm font-semibold text-surface-900">
            Choose a page to import
            <span className="ml-2 font-normal text-surface-700">
              {fileName} · {handle.pageCount} pages
            </span>
          </div>
          <button
            onClick={onCancel}
            className="text-surface-500 hover:text-surface-900 text-lg leading-none"
            title="Cancel"
          >
            ×
          </button>
        </div>
        <div className="p-4 overflow-auto grid grid-cols-3 sm:grid-cols-4 gap-3">
          {thumbs.map((url, i) => (
            <button
              key={i}
              onClick={() => onPick(i)}
              className="group flex flex-col items-center gap-1 rounded border border-surface-200 hover:border-accent-500 hover:ring-1 hover:ring-accent-500 p-2 bg-surface-50"
              title={`Import page ${i + 1}`}
            >
              <div className="w-full h-32 flex items-center justify-center bg-white border border-surface-100 overflow-hidden">
                {url ? (
                  <img src={url} alt={`Page ${i + 1}`} className="max-w-full max-h-full object-contain" />
                ) : (
                  <span className="text-[10px] text-surface-400">rendering…</span>
                )}
              </div>
              <span className="text-xs text-surface-700 group-hover:text-accent-700">
                Page {i + 1}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
