import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PositionedText } from './detect';
import { pathsFromOperatorList, type PageVectors } from './symbols';

type PdfJs = typeof import('pdfjs-dist');

let pdfjsPromise: Promise<PdfJs> | null = null;

/**
 * pdf.js erst bei Bedarf laden (groß) und den Worker konfigurieren.
 * „legacy“-Ausgabe: läuft auch in älterem iOS-Safari (die normale Ausgabe setzt
 * die neuesten Browser voraus).
 */
export function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= (async () => {
    const [lib, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs') as Promise<PdfJs>,
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ]);
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  })();
  return pdfjsPromise;
}

export async function openPdf(data: Blob | ArrayBuffer): Promise<PDFDocumentProxy> {
  const lib = await loadPdfJs();
  const buffer = data instanceof Blob ? await data.arrayBuffer() : data.slice(0);
  return lib.getDocument({ data: new Uint8Array(buffer) }).promise;
}

/** Größte Canvas-Fläche, die auch iOS Safari zuverlässig zeichnet. */
const MAX_CANVAS_PIXELS = 16_000_000;

/**
 * Zeichnet eine Seite in ein Canvas mit der gewünschten CSS-Breite.
 * Gibt das Seitenverhältnis (Höhe/Breite) zurück.
 */
export async function renderPdfPage(
  doc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  cssWidth: number,
  onTask?: (task: { cancel: () => void }) => void,
): Promise<number> {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const dpr = window.devicePixelRatio || 1;
  let scale = (cssWidth * dpr) / base.width;
  const pixels = base.width * base.height * scale * scale;
  if (pixels > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
  const viewport = page.getViewport({ scale });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const task = page.render({ canvas, viewport });
  onTask?.(task);
  await task.promise;
  return base.height / base.width;
}

/**
 * Zeichnet nur einen Ausschnitt einer Seite um den Punkt (cx, cy) (normalisiert).
 * `fraction` = sichtbarer Anteil der Seitenbreite. Die Leinwand ist so groß wie der
 * Ausschnitt – spart Speicher (wichtig auf dem iPhone).
 * Gibt die Seitengröße in CSS-Pixeln zurück, um Marker zu platzieren.
 */
export async function renderPdfWindow(
  doc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  cssWidth: number,
  cssHeight: number,
  cx: number,
  cy: number,
  fraction: number,
  onTask?: (task: { cancel: () => void }) => void,
): Promise<{ pageWidth: number; pageHeight: number }> {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const cssScale = cssWidth / (fraction * base.width);
  const scale = cssScale * dpr;
  const full = page.getViewport({ scale });
  const viewport = page.getViewport({
    scale,
    offsetX: (cssWidth * dpr) / 2 - cx * full.width,
    offsetY: (cssHeight * dpr) / 2 - cy * full.height,
  });
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  const task = page.render({ canvas, viewport });
  onTask?.(task);
  await task.promise;
  return { pageWidth: base.width * cssScale, pageHeight: base.height * cssScale };
}

interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/** Alle Textstücke mit normalisierter Position (Mitte, Ursprung oben links). */
export async function extractPdfTexts(doc: PDFDocumentProxy): Promise<PositionedText[]> {
  const out: PositionedText[] = [];
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    for (const raw of content.items) {
      const item = raw as PdfTextItem;
      if (!item.str?.trim() || !item.transform) continue;
      const [a, b, c, d, e, f] = item.transform;
      const ux = a / (Math.hypot(a, b) || 1);
      const uy = b / (Math.hypot(a, b) || 1);
      const vx = c / (Math.hypot(c, d) || 1);
      const vy = d / (Math.hypot(c, d) || 1);
      const h = item.height || Math.hypot(c, d);
      const toNorm = (px: number, py: number) => {
        const [x, y] = viewport.convertToViewportPoint(px, py);
        return { x: x / viewport.width, y: y / viewport.height };
      };
      const center = toNorm(e + (ux * item.width) / 2 + (vx * h) / 2, f + (uy * item.width) / 2 + (vy * h) / 2);
      const start = toNorm(e, f);
      const end = toNorm(e + ux * item.width, f + uy * item.width);
      out.push({
        page: pageNumber,
        text: item.str,
        x: center.x,
        y: center.y,
        left: Math.min(start.x, end.x),
        right: Math.max(start.x, end.x),
        size: h / Math.max(viewport.width, viewport.height),
      });
    }
  }
  return out;
}

/**
 * Vektordaten einer Seite für die Symbolsuche: alle Teilpfade mit Farbe,
 * in Seiteneinheiten der gedrehten Ansicht (Ursprung oben links).
 */
export async function extractPageVectors(doc: PDFDocumentProxy, pageNumber: number): Promise<PageVectors> {
  const lib = await loadPdfJs();
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const list = await page.getOperatorList();
  const paths = pathsFromOperatorList(list.fnArray, list.argsArray, lib.OPS, (x, y) => {
    const [vx, vy] = viewport.convertToViewportPoint(x, y);
    return [vx, vy];
  });
  return { width: viewport.width, height: viewport.height, paths };
}
