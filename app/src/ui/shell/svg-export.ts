/**
 * Browser-side SVG → PNG export.
 *
 * Pipeline:
 *   1. Clone the live SVG and inline any computed styles we care about
 *      (Tailwind utility classes don't survive SVG-to-data-URL serialisation
 *      because the CSS lives in a separate stylesheet).
 *   2. Serialise the cloned SVG via XMLSerializer.
 *   3. Wrap it in a Blob → object URL → load into an Image.
 *   4. Draw the image onto an HTMLCanvasElement at the requested pixel ratio.
 *   5. Read back as a PNG data URL → trigger an anchor click to download.
 *
 * The pixel-ratio parameter (default 2) gives crisp output when the user has
 * a Retina-class display or wants to drop the image into a 1.5×–2× density
 * report layout.
 */

const XMLNS = 'http://www.w3.org/2000/svg';

export interface ExportOptions {
  /** Pixel-ratio multiplier on the SVG's intrinsic size. */
  pixelRatio?: number;
  /** Background colour painted before drawing the SVG. Default white. */
  background?: string;
  /** Filename for the download; appended with `.png`. */
  filename: string;
}

/**
 * Export an SVGSVGElement as a PNG download. Returns a Promise that
 * resolves when the download has been initiated, or rejects if the
 * browser refuses the rasterisation step (typically CORS-tainted images).
 */
export async function exportSvgAsPng(
  svg: SVGSVGElement,
  opts: ExportOptions,
): Promise<void> {
  const pixelRatio = Math.max(1, opts.pixelRatio ?? 2);
  const background = opts.background ?? '#ffffff';

  // 1) Clone + inline styles. We snapshot the most-impactful computed
  //    style properties on every text/line/etc. so the rasterised image
  //    matches what's on screen even though Tailwind classes won't apply.
  const clone = svg.cloneNode(true) as SVGSVGElement;
  inlineComputedStyles(svg, clone);
  // Make sure xmlns is set explicitly — some browsers need it on the root.
  clone.setAttribute('xmlns', XMLNS);

  // 2) Serialise.
  const serialised = new XMLSerializer().serializeToString(clone);
  // Add the XML declaration so picky parsers don't choke.
  const xml = '<?xml version="1.0" standalone="no"?>\n' + serialised;
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  // 3) Probe intrinsic size.
  const rect = svg.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const cw = Math.round(w * pixelRatio);
  const ch = Math.round(h * pixelRatio);

  try {
    const img = await loadImage(url);
    // 4) Rasterise.
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not acquire a 2D canvas context.');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    // 5) Trigger the download.
    const dataUrl = canvas.toDataURL('image/png');
    triggerDownload(dataUrl, opts.filename + '.png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Rasterise a live SVG to a PNG data URL (no download). Same pipeline as
 * exportSvgAsPng minus the final anchor click — used by the print report
 * to embed the profile plot as an <img>.
 */
export async function svgToPngDataUrl(
  svg: SVGSVGElement,
  pixelRatio = 2,
  background = '#ffffff',
): Promise<string> {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  inlineComputedStyles(svg, clone);
  clone.setAttribute('xmlns', XMLNS);
  const serialised = new XMLSerializer().serializeToString(clone);
  const xml = '<?xml version="1.0" standalone="no"?>\n' + serialised;
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const rect = svg.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const cw = Math.round(w * pixelRatio);
  const ch = Math.round(h * pixelRatio);
  try {
    const img = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not acquire a 2D canvas context.');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Walk the cloned SVG tree and copy critical computed styles onto each
 * element as inline `style` attributes. Without this, Tailwind utility
 * classes (which live in a separate stylesheet) get dropped during
 * serialisation and the rasterised image looks "wrong" — black text on
 * black, no fills, etc.
 */
function inlineComputedStyles(live: SVGSVGElement, clone: SVGSVGElement): void {
  // Properties worth inlining for SVG output. Keep this list short — every
  // attribute we copy adds bytes to the serialised output.
  const PROPS = [
    'fill',
    'stroke',
    'stroke-width',
    'stroke-dasharray',
    'stroke-linecap',
    'stroke-linejoin',
    'opacity',
    'font-family',
    'font-size',
    'font-weight',
    'text-anchor',
    'dominant-baseline',
  ];

  const liveNodes = live.querySelectorAll('*');
  const cloneNodes = clone.querySelectorAll('*');
  for (let i = 0; i < liveNodes.length && i < cloneNodes.length; i++) {
    const liveNode = liveNodes[i] as Element;
    const cloneNode = cloneNodes[i] as Element;
    const computed = window.getComputedStyle(liveNode);
    let style = '';
    for (const prop of PROPS) {
      const v = computed.getPropertyValue(prop);
      if (v && v !== 'none' && v !== 'normal' && v !== '') {
        style += `${prop}:${v};`;
      }
    }
    if (style) {
      const existing = cloneNode.getAttribute('style') ?? '';
      cloneNode.setAttribute('style', existing + style);
    }
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load SVG image — possible CORS taint.'));
    img.src = url;
  });
}

function triggerDownload(dataUrl: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/** Slugify a project title for use as a filename. */
export function filenameSlug(title: string, fallback = 'wspgx'): string {
  const trimmed = title.trim();
  if (!trimmed) return fallback;
  return trimmed.replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '') || fallback;
}
