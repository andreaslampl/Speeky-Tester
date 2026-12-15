import type { MeasurementStatus } from '../types';
import { openPdf } from './pdf';

export type MarkerStatus = MeasurementStatus | 'untested';

export interface StampMarker {
  page: number;
  x: number;
  y: number;
  label: string;
  status: MarkerStatus;
  /** Prüfdatum als TT.MM.JJJJ – nur bei gemessenen Lautsprechern. */
  date?: string;
}

export interface StampTexts {
  /** z. B. „geprüft am {date}“ */
  checkedOn: (date: string) => string;
  legendTitle: string;
  status: Record<MarkerStatus, string>;
}

export const STATUS_COLORS: Record<MarkerStatus, [number, number, number]> = {
  pass: [0.13, 0.6, 0.25],
  fail: [0.85, 0.15, 0.15],
  inconclusive: [0.9, 0.55, 0.05],
  untested: [0.55, 0.55, 0.55],
};

export const STATUS_CSS: Record<MarkerStatus, string> = Object.fromEntries(
  Object.entries(STATUS_COLORS).map(([k, [r, g, b]]) => [
    k,
    `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`,
  ]),
) as Record<MarkerStatus, string>;

const LEGEND_ORDER: MarkerStatus[] = ['pass', 'fail', 'inconclusive', 'untested'];

export function markerText(marker: StampMarker, texts: StampTexts): string {
  return marker.date ? `${marker.label} · ${texts.checkedOn(marker.date)}` : marker.label;
}

/** Standard-PDF-Schriften kennen nur WinAnsi – andere Zeichen ersetzen statt abzustürzen. */
function winAnsiSafe(text: string): string {
  const extra = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
  return [...text]
    .map((ch) => (ch.charCodeAt(0) <= 0xff || extra.includes(ch) ? ch : '?'))
    .join('');
}

type Mat = [number, number, number, number, number, number];

function invert([a, b, c, d, e, f]: Mat): Mat {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/** Schreibt Markierungen und Prüfvermerk in das Original-PDF (Vektor bleibt erhalten). */
export async function stampPdfPlan(
  file: Blob,
  markers: StampMarker[],
  texts: StampTexts,
  legendSubtitle: string,
): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, concatTransformationMatrix } =
    await import('pdf-lib');
  const bytes = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const viewer = await openPdf(bytes);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const pages = pdfDoc.getPages();

  for (let index = 0; index < pages.length; index++) {
    const pageMarkers = markers.filter((m) => m.page === index + 1);
    const page = pages[index];
    const viewport = (await viewer.getPage(index + 1)).getViewport({ scale: 1 });
    const vw = viewport.width;
    const vh = viewport.height;
    // Anzeige-Koordinaten (x nach rechts, y nach oben, Ursprung unten links der
    // sichtbaren Seite) → PDF-Benutzerkoordinaten. Berücksichtigt /Rotate und MediaBox.
    const toUser = mul(invert(viewport.transform as Mat), [1, 0, 0, -1, 0, vh]);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...toUser));

    const fs = Math.min(24, Math.max(6, Math.min(vw, vh) / 100));
    const r = fs * 0.55;
    for (const m of pageMarkers) {
      const [cr, cg, cb] = STATUS_COLORS[m.status];
      const color = rgb(cr, cg, cb);
      const cx = m.x * vw;
      const cy = vh - m.y * vh;
      page.drawCircle({ x: cx, y: cy, size: r, color, borderColor: rgb(1, 1, 1), borderWidth: r * 0.25 });
      const text = winAnsiSafe(markerText(m, texts));
      const tw = font.widthOfTextAtSize(text, fs);
      // Vermerk unter den Punkt, damit die Original-Beschriftung im Plan lesbar bleibt.
      const tx = cx - r * 0.5;
      const ty = cy - r - fs * 1.35;
      page.drawRectangle({
        x: tx - fs * 0.2,
        y: ty - fs * 0.3,
        width: tw + fs * 0.4,
        height: fs * 1.25,
        color: rgb(1, 1, 1),
        opacity: 0.85,
        borderColor: color,
        borderWidth: fs * 0.06,
      });
      page.drawText(text, { x: tx, y: ty, size: fs, font, color: rgb(cr * 0.7, cg * 0.7, cb * 0.7) });
    }

    // Legende unten links.
    const lfs = fs * 0.9;
    const title = winAnsiSafe(texts.legendTitle);
    const subtitle = winAnsiSafe(legendSubtitle);
    const rows = LEGEND_ORDER.map((s) => winAnsiSafe(texts.status[s]));
    const width =
      Math.max(
        bold.widthOfTextAtSize(title, lfs),
        font.widthOfTextAtSize(subtitle, lfs),
        ...rows.map((t) => font.widthOfTextAtSize(t, lfs) + lfs * 1.6),
      ) + lfs * 1.2;
    const lineH = lfs * 1.45;
    const height = lineH * (rows.length + 2) + lfs * 0.6;
    const x0 = lfs;
    const y0 = lfs;
    page.drawRectangle({
      x: x0,
      y: y0,
      width,
      height,
      color: rgb(1, 1, 1),
      opacity: 0.92,
      borderColor: rgb(0.3, 0.3, 0.3),
      borderWidth: lfs * 0.06,
    });
    let y = y0 + height - lineH;
    page.drawText(title, { x: x0 + lfs * 0.6, y, size: lfs, font: bold });
    y -= lineH;
    page.drawText(subtitle, { x: x0 + lfs * 0.6, y, size: lfs, font });
    LEGEND_ORDER.forEach((status, i) => {
      y -= lineH;
      const [cr, cg, cb] = STATUS_COLORS[status];
      page.drawCircle({ x: x0 + lfs * 1.0, y: y + lfs * 0.35, size: lfs * 0.4, color: rgb(cr, cg, cb) });
      page.drawText(rows[i], { x: x0 + lfs * 1.8, y, size: lfs, font });
    });

    page.pushOperators(popGraphicsState());
  }
  await viewer.loadingTask.destroy();
  const out = await pdfDoc.save();
  return new Blob([out as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Ergänzt das Plan-SVG um Markierungen und Legende. */
export function stampSvg(
  svg: string,
  markers: StampMarker[],
  texts: StampTexts,
  legendSubtitle: string,
): string {
  const vb = /viewBox="([^"]+)"/.exec(svg)?.[1].split(/\s+/).map(Number) ?? [0, 0, 1000, 1000];
  const [, , w, h] = vb;
  const fs = Math.min(w, h) / 70;
  const r = fs * 0.55;
  const parts: string[] = [];
  for (const m of markers) {
    const color = STATUS_CSS[m.status];
    const cx = m.x * w;
    const cy = m.y * h;
    const text = escapeXml(markerText(m, texts));
    const approxWidth = markerText(m, texts).length * fs * 0.55;
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="#ffffff" stroke-width="${r * 0.25}"/>`,
      `<rect x="${cx - r * 0.7}" y="${cy + r + fs * 0.25}" width="${approxWidth + fs * 0.4}" height="${fs * 1.25}" fill="#ffffff" fill-opacity="0.85" stroke="${color}" stroke-width="${fs * 0.06}"/>`,
      `<text x="${cx - r * 0.5}" y="${cy + r + fs * 1.2}" font-size="${fs}" font-family="Helvetica, Arial, sans-serif" fill="${color}">${text}</text>`,
    );
  }
  const lfs = fs * 0.9;
  const lineH = lfs * 1.45;
  const rows = LEGEND_ORDER.map((s) => texts.status[s]);
  const lw =
    Math.max(texts.legendTitle.length, legendSubtitle.length, ...rows.map((t) => t.length + 3)) *
      lfs *
      0.56 +
    lfs;
  const lh = lineH * (rows.length + 2) + lfs * 0.6;
  const lx = lfs;
  const ly = h - lfs - lh;
  parts.push(
    `<rect x="${lx}" y="${ly}" width="${lw}" height="${lh}" fill="#ffffff" fill-opacity="0.92" stroke="#4d4d4d" stroke-width="${lfs * 0.06}"/>`,
    `<text x="${lx + lfs * 0.6}" y="${ly + lineH}" font-size="${lfs}" font-weight="bold" font-family="Helvetica, Arial, sans-serif">${escapeXml(texts.legendTitle)}</text>`,
    `<text x="${lx + lfs * 0.6}" y="${ly + lineH * 2}" font-size="${lfs}" font-family="Helvetica, Arial, sans-serif">${escapeXml(legendSubtitle)}</text>`,
    ...LEGEND_ORDER.map((s, i) => {
      const y = ly + lineH * (i + 3);
      return (
        `<circle cx="${lx + lfs}" cy="${y - lfs * 0.35}" r="${lfs * 0.4}" fill="${STATUS_CSS[s]}"/>` +
        `<text x="${lx + lfs * 1.8}" y="${y}" font-size="${lfs}" font-family="Helvetica, Arial, sans-serif">${escapeXml(rows[i])}</text>`
      );
    }),
  );
  return svg.replace(/<\/svg>\s*$/, `<g>${parts.join('')}</g></svg>`);
}

/** DXF-Plan (als SVG) mit Vermerk als Vektor-PDF. */
export async function stampDxfPlan(
  svg: string,
  markers: StampMarker[],
  texts: StampTexts,
  legendSubtitle: string,
): Promise<Blob> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
  const stamped = stampSvg(svg, markers, texts, legendSubtitle);
  const vb = /viewBox="([^"]+)"/.exec(stamped)?.[1].split(/\s+/).map(Number) ?? [0, 0, 1000, 1000];
  const ratio = vb[3] / vb[2];
  // A3-Format im passenden Seitenverhältnis (längste Seite 1190 pt).
  const pw = ratio <= 1 ? 1190 : 1190 / ratio;
  const ph = pw * ratio;
  const doc = new jsPDF({ orientation: pw >= ph ? 'landscape' : 'portrait', unit: 'pt', format: [pw, ph] });
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:10px;height:10px;overflow:hidden';
  host.innerHTML = stamped;
  document.body.appendChild(host);
  try {
    const el = host.querySelector('svg')!;
    await svg2pdf(el, doc, { x: 0, y: 0, width: pw, height: ph });
  } finally {
    host.remove();
  }
  return doc.output('blob');
}
