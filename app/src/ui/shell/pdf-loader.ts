/**
 * PDF → raster backdrop loader.
 *
 * Two-step API so callers can probe the page count BEFORE picking which
 * page to render — important for multi-page site plans where the user
 * needs to choose:
 *
 *   const handle = await openPdf(file);
 *   if (handle.pageCount > 1) { /* prompt user, e.g. via window.prompt *\/ }
 *   const raster = await rasterisePdfPage(handle, pageIndex);
 *
 * pdfjs-dist is dynamically imported so the main bundle stays light;
 * users who never touch a PDF don't pay for it.
 *
 * Once rendered, the raster is just a normal image — the existing
 * PlanBackdrop pipeline handles it like any other PNG/JPEG. We don't
 * need pdf.js loaded at runtime to display a previously imported PDF
 * backdrop, only at IMPORT time.
 *
 * Render resolution: 2× the page's CSS pixel size, capped at 4096 px on
 * either axis to keep memory bounded.
 */

const RENDER_SCALE = 2;
const MAX_PIXEL_DIMENSION = 4096;

export interface PdfHandle {
  /** Underlying pdfjs document. Treat as opaque. */
  doc: unknown;
  pageCount: number;
}

export interface RasterisedPdfPage {
  /** PNG data URL of the rendered page. */
  dataUrl: string;
  /** Final raster pixel dimensions. */
  pixelWidth: number;
  pixelHeight: number;
  /** Page index that was rendered (0-based). */
  pageIndex: number;
  /** Total pages in the source PDF. */
  pageCount: number;
}

/**
 * Open a PDF and return a handle exposing the page count. Doesn't render
 * anything yet — call `rasterisePdfPage` with the chosen page once the
 * caller knows which one to import.
 */
export async function openPdf(file: File | ArrayBuffer): Promise<PdfHandle> {
  // Dynamic import keeps pdf.js out of the main bundle until needed.
  const pdfjs = await import('pdfjs-dist');
  // Vite resolves the `?url` suffix to a hashed asset URL at build time.
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl as string;

  const data = file instanceof File ? await file.arrayBuffer() : file;
  const doc = await pdfjs.getDocument({ data }).promise;
  return { doc, pageCount: doc.numPages };
}

/**
 * Render a specific page of a PDF (already opened via `openPdf`) into a
 * PNG data URL. The caller picks the page; we always render at the scale
 * documented above.
 */
export async function rasterisePdfPage(
  handle: PdfHandle,
  pageIndex: number,
): Promise<RasterisedPdfPage> {
  const doc = handle.doc as { getPage: (n: number) => Promise<unknown>; numPages: number };
  const pageNum = Math.max(1, Math.min(pageIndex + 1, doc.numPages));
  const page = (await doc.getPage(pageNum)) as {
    getViewport: (opts: { scale: number }) => { width: number; height: number };
    render: (opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown; canvas: HTMLCanvasElement }) => { promise: Promise<void> };
  };

  let viewport = page.getViewport({ scale: RENDER_SCALE });
  const longest = Math.max(viewport.width, viewport.height);
  if (longest > MAX_PIXEL_DIMENSION) {
    const factor = MAX_PIXEL_DIMENSION / longest;
    viewport = page.getViewport({ scale: RENDER_SCALE * factor });
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire a 2D canvas context for PDF rendering.');

  // White background — PDFs sometimes have transparent backgrounds for
  // overlay layers, which look terrible behind a translucent plan view.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  const dataUrl = canvas.toDataURL('image/png');
  return {
    dataUrl,
    pixelWidth: canvas.width,
    pixelHeight: canvas.height,
    pageIndex: pageNum - 1,
    pageCount: doc.numPages,
  };
}

/**
 * Render a small thumbnail of a page for the visual page picker. Renders at
 * whatever scale fits the page's longest side into maxPx (default 160), so
 * a multi-page PDF can show a clickable grid cheaply.
 */
export async function rasterisePdfThumb(
  handle: PdfHandle,
  pageIndex: number,
  maxPx = 160,
): Promise<string> {
  const doc = handle.doc as { getPage: (n: number) => Promise<unknown>; numPages: number };
  const pageNum = Math.max(1, Math.min(pageIndex + 1, doc.numPages));
  const page = (await doc.getPage(pageNum)) as {
    getViewport: (opts: { scale: number }) => { width: number; height: number };
    render: (opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown; canvas: HTMLCanvasElement }) => { promise: Promise<void> };
  };
  const base = page.getViewport({ scale: 1 });
  const scale = maxPx / Math.max(base.width, base.height);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire a 2D canvas context for PDF thumbnail.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  return canvas.toDataURL('image/png');
}

/** True if the file looks like a PDF based on its name or MIME type. */
export function isPdf(file: File): boolean {
  if (file.type === 'application/pdf') return true;
  return /\.pdf$/i.test(file.name);
}
