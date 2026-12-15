import DxfParser from 'dxf-parser';
import {
  dedupeCandidates,
  findLabels,
  labelKey,
  type PlanCandidate,
} from './detect';

/**
 * DXF → SVG für die Plan-Anzeige, plus Rohdaten für die Lautsprecher-Erkennung.
 * Unterstützt: LINE, (LW)POLYLINE inkl. Bögen, CIRCLE, ARC, ELLIPSE, SPLINE
 * (angenähert), SOLID, TEXT, MTEXT, INSERT (verschachtelt), DIMENSION.
 * Schraffuren und Bilder werden nicht dargestellt.
 */

type Matrix = [number, number, number, number, number, number];
interface Pt {
  x: number;
  y: number;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const MAX_BLOCK_DEPTH = 8;

function mul(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function apply(m: Matrix, p: Pt): Pt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

function translate(x: number, y: number): Matrix {
  return [1, 0, 0, 1, x, y];
}

function rotate(rad: number): Matrix {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, s, -s, c, 0, 0];
}

function scale(sx: number, sy: number): Matrix {
  return [sx, 0, 0, sy, 0, 0];
}

function matrixScale(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
}

function matrixAngle(m: Matrix): number {
  return Math.atan2(m[1], m[0]);
}

function arcPoints(c: Pt, r: number, start: number, end: number): Pt[] {
  let sweep = end - start;
  while (sweep <= 0) sweep += Math.PI * 2;
  const n = Math.min(96, Math.max(8, Math.ceil((sweep / (Math.PI * 2)) * 64)));
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = start + (sweep * i) / n;
    pts.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
  }
  return pts;
}

/** Punkte für ein Polylinien-Segment mit Ausbuchtung (bulge). */
function bulgePoints(p1: Pt, p2: Pt, bulge: number): Pt[] {
  const theta = 4 * Math.atan(bulge);
  const chord = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (chord === 0 || Math.abs(theta) < 1e-9) return [p2];
  const r = chord / (2 * Math.sin(theta / 2));
  const mx = (p1.x + p2.x) / 2;
  const my = (p1.y + p2.y) / 2;
  const d = r * Math.cos(theta / 2);
  const nx = -(p2.y - p1.y) / chord;
  const ny = (p2.x - p1.x) / chord;
  const c = { x: mx + nx * d, y: my + ny * d };
  const a1 = Math.atan2(p1.y - c.y, p1.x - c.x);
  const n = Math.min(48, Math.max(4, Math.ceil(Math.abs(theta) / (Math.PI / 24))));
  const pts: Pt[] = [];
  for (let i = 1; i <= n; i++) {
    const a = a1 + (theta * i) / n;
    pts.push({ x: c.x + Math.abs(r) * Math.cos(a), y: c.y + Math.abs(r) * Math.sin(a) });
  }
  pts[pts.length - 1] = p2;
  return pts;
}

/** MTEXT-Formatierungscodes entfernen. */
export function cleanMText(text: string): string {
  return text
    .replace(/\\P/g, '\n')
    .replace(/\\~/g, ' ')
    .replace(/\\[ACcFfHhQqTtWw][^;]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\S([^;]*);/g, '$1')
    .replace(/[{}]/g, '')
    .trim();
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface TextItem {
  text: string;
  p: Pt;
  height: number;
  angle: number;
  anchor: 'start' | 'middle' | 'end';
}

export interface DxfInsert {
  block: string;
  x: number;
  y: number;
  attribs: string[];
}

export interface DxfText {
  text: string;
  x: number;
  y: number;
}

export interface DxfPlan {
  svg: string;
  width: number;
  height: number;
  inserts: DxfInsert[];
  texts: DxfText[];
  blockCounts: Array<{ name: string; count: number }>;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- dxf-parser liefert lose typisierte Objekte */

/** Liest ATTRIB-Werte direkt aus dem DXF-Text (dxf-parser ignoriert sie), je INSERT in Dateireihenfolge. */
export function readInsertAttributes(content: string): string[][] {
  const lines = content.split(/\r?\n/);
  const result: string[][] = [];
  let inEntities = false;
  let current: string[] | null = null;
  let inAttrib = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const value = lines[i + 1].trim();
    if (code === '2' && lines[i - 2]?.trim() === '0' && lines[i - 1]?.trim() === 'SECTION') {
      inEntities = value === 'ENTITIES';
      continue;
    }
    if (!inEntities) continue;
    if (code === '0') {
      inAttrib = false;
      if (value === 'INSERT') {
        current = [];
        result.push(current);
      } else if (value === 'ATTRIB') {
        inAttrib = true;
      } else if (value === 'SEQEND') {
        current = null;
      } else if (value === 'ENDSEC') {
        inEntities = false;
      }
    } else if (inAttrib && code === '1' && current) {
      current.push(value);
    }
  }
  return result;
}

export function parseDxfPlan(content: string): DxfPlan {
  const parser = new DxfParser();
  const dxf = parser.parseSync(content) as any;
  if (!dxf) throw new Error('DXF could not be parsed');
  const blocks: Record<string, any> = dxf.blocks ?? {};
  const layers: Record<string, any> = dxf.tables?.layer?.layers ?? {};

  const polylines: Pt[][] = [];
  const texts: TextItem[] = [];

  function hidden(entity: any): boolean {
    const layer = layers[entity.layer];
    return !!layer && (layer.visible === false || layer.frozen === true);
  }

  function addText(
    m: Matrix,
    raw: string,
    p: Pt,
    height: number,
    rotationDeg: number,
    anchor: TextItem['anchor'],
  ) {
    const text = raw.trim();
    if (!text) return;
    texts.push({
      text,
      p: apply(m, p),
      height: height * matrixScale(m),
      angle: (rotationDeg * Math.PI) / 180 + matrixAngle(m),
      anchor,
    });
  }

  function draw(entity: any, m: Matrix, depth: number) {
    if (hidden(entity)) return;
    const tf = (pts: Pt[]) => pts.map((p) => apply(m, p));
    switch (entity.type) {
      case 'LINE':
        if (entity.vertices?.length >= 2) polylines.push(tf(entity.vertices));
        break;
      case 'LWPOLYLINE':
      case 'POLYLINE': {
        const v: any[] = entity.vertices ?? [];
        if (v.length < 2) break;
        const closed = !!entity.shape;
        const pts: Pt[] = [{ x: v[0].x, y: v[0].y }];
        const count = closed ? v.length : v.length - 1;
        for (let i = 0; i < count; i++) {
          const a = v[i];
          const b = v[(i + 1) % v.length];
          if (a.bulge) pts.push(...bulgePoints(a, b, a.bulge));
          else pts.push({ x: b.x, y: b.y });
        }
        polylines.push(tf(pts));
        break;
      }
      case 'CIRCLE':
        polylines.push(tf(arcPoints(entity.center, entity.radius, 0, Math.PI * 2)));
        break;
      case 'ARC':
        polylines.push(
          tf(arcPoints(entity.center, entity.radius, entity.startAngle, entity.endAngle)),
        );
        break;
      case 'ELLIPSE': {
        const c = entity.center;
        const maj = entity.majorAxisEndPoint;
        const ratio = entity.axisRatio ?? 1;
        const minor = { x: -maj.y * ratio, y: maj.x * ratio };
        const start = entity.startAngle ?? 0;
        let end = entity.endAngle ?? Math.PI * 2;
        if (end <= start) end += Math.PI * 2;
        const n = 64;
        const pts: Pt[] = [];
        for (let i = 0; i <= n; i++) {
          const t = start + ((end - start) * i) / n;
          pts.push({
            x: c.x + maj.x * Math.cos(t) + minor.x * Math.sin(t),
            y: c.y + maj.y * Math.cos(t) + minor.y * Math.sin(t),
          });
        }
        polylines.push(tf(pts));
        break;
      }
      case 'SPLINE': {
        const pts = entity.fitPoints?.length >= 2 ? entity.fitPoints : entity.controlPoints;
        if (pts?.length >= 2) polylines.push(tf(pts));
        break;
      }
      case 'SOLID':
      case '3DFACE': {
        const pts: Pt[] = (entity.points ?? entity.vertices ?? []).slice(0, 4);
        if (pts.length >= 3) {
          // SOLID-Reihenfolge ist 1-2-4-3.
          const ordered = pts.length === 4 ? [pts[0], pts[1], pts[3], pts[2]] : pts;
          polylines.push(tf([...ordered, ordered[0]]));
        }
        break;
      }
      case 'TEXT': {
        const aligned = (entity.halign ?? 0) > 0 || (entity.valign ?? 0) > 0;
        const p = aligned && entity.endPoint ? entity.endPoint : entity.startPoint;
        if (!p) break;
        const h = entity.halign ?? 0;
        const anchor = h === 1 || h === 4 ? 'middle' : h === 2 ? 'end' : 'start';
        addText(m, String(entity.text ?? ''), p, entity.textHeight ?? 1, entity.rotation ?? 0, anchor);
        break;
      }
      case 'MTEXT': {
        if (!entity.position) break;
        const rot =
          entity.rotation ??
          (entity.directionVector
            ? (Math.atan2(entity.directionVector.y, entity.directionVector.x) * 180) / Math.PI
            : 0);
        const col = ((entity.attachmentPoint ?? 1) - 1) % 3;
        const anchor = col === 1 ? 'middle' : col === 2 ? 'end' : 'start';
        const lines = cleanMText(String(entity.text ?? '')).split('\n');
        const h = entity.height ?? 1;
        lines.forEach((line, i) => {
          addText(m, line, { x: entity.position.x, y: entity.position.y - h * 1.4 * (i + 1) + h }, h, rot, anchor);
        });
        break;
      }
      case 'INSERT': {
        if (depth >= MAX_BLOCK_DEPTH) break;
        const block = blocks[entity.name];
        if (!block?.entities) break;
        const base = block.position ?? { x: 0, y: 0 };
        const local = mul(
          translate(entity.position?.x ?? 0, entity.position?.y ?? 0),
          mul(
            rotate(((entity.rotation ?? 0) * Math.PI) / 180),
            mul(scale(entity.xScale ?? 1, entity.yScale ?? 1), translate(-base.x, -base.y)),
          ),
        );
        const mm = mul(m, local);
        for (const child of block.entities) draw(child, mm, depth + 1);
        break;
      }
      case 'DIMENSION': {
        const block = entity.block ? blocks[entity.block] : undefined;
        if (block?.entities && depth < MAX_BLOCK_DEPTH) {
          for (const child of block.entities) draw(child, m, depth + 1);
        }
        break;
      }
      default:
        break;
    }
  }

  const modelEntities: any[] = (dxf.entities ?? []).filter((e: any) => !e.inPaperSpace);
  for (const e of modelEntities) draw(e, IDENTITY, 0);

  // Ausdehnung robust bestimmen: einzelne weit entfernte Objekte (häufig in CAD)
  // sollen den Plan nicht winzig machen.
  const xs: number[] = [];
  const ys: number[] = [];
  for (const line of polylines) for (const p of line) { xs.push(p.x); ys.push(p.y); }
  for (const t of texts) { xs.push(t.p.x); ys.push(t.p.y); }
  if (xs.length === 0) throw new Error('DXF contains no drawable entities');
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const q = (arr: number[], f: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(f * (arr.length - 1))))];
  const trim = xs.length > 200 ? 0.002 : 0;
  let minX = q(xs, trim);
  let maxX = q(xs, 1 - trim);
  let minY = q(ys, trim);
  let maxY = q(ys, 1 - trim);
  const padX = (maxX - minX || 1) * 0.02;
  const padY = (maxY - minY || 1) * 0.02;
  minX -= padX;
  maxX += padX;
  minY -= padY;
  maxY += padY;
  const width = maxX - minX;
  const height = maxY - minY;
  const toSvg = (p: Pt): Pt => ({ x: p.x - minX, y: maxY - p.y });
  const r = (n: number) => Math.round(n * 100) / 100;

  const stroke = Math.max(width, height) / 2500;
  const paths = polylines.map((line) => {
    const pts = line.map(toSvg);
    return `M${pts.map((p) => `${r(p.x)} ${r(p.y)}`).join('L')}`;
  });
  const textEls = texts.map((t) => {
    const p = toSvg(t.p);
    const deg = r((-t.angle * 180) / Math.PI);
    const rot = deg !== 0 ? ` transform="rotate(${deg} ${r(p.x)} ${r(p.y)})"` : '';
    const anchor = t.anchor !== 'start' ? ` text-anchor="${t.anchor}"` : '';
    return `<text x="${r(p.x)}" y="${r(p.y)}" font-size="${r(t.height)}"${anchor}${rot}>${escapeXml(t.text)}</text>`;
  });
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r(width)} ${r(height)}" width="${r(width)}" height="${r(height)}">` +
    `<rect width="100%" height="100%" fill="#ffffff"/>` +
    `<path d="${paths.join('')}" fill="none" stroke="#222222" stroke-width="${r(stroke) || stroke}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<g fill="#222222" font-family="Helvetica, Arial, sans-serif">${textEls.join('')}</g>` +
    `</svg>`;

  const norm = (p: Pt) => {
    const s = toSvg(p);
    return { x: s.x / width, y: s.y / height };
  };

  // Erkennungsdaten: nur Objekte direkt im Modellbereich.
  const attribs = readInsertAttributes(content);
  const allInserts: any[] = (dxf.entities ?? []).filter((e: any) => e.type === 'INSERT');
  const inserts: DxfInsert[] = [];
  const counts = new Map<string, number>();
  allInserts.forEach((e, i) => {
    if (e.inPaperSpace || hidden(e) || !e.position) return;
    inserts.push({ block: e.name, ...norm(e.position), attribs: attribs[i] ?? [] });
    counts.set(e.name, (counts.get(e.name) ?? 0) + 1);
  });
  const topTexts: DxfText[] = [];
  for (const e of modelEntities) {
    if (hidden(e)) continue;
    if (e.type === 'TEXT' && e.startPoint) {
      topTexts.push({ text: String(e.text ?? ''), ...norm(e.startPoint) });
    } else if (e.type === 'MTEXT' && e.position) {
      topTexts.push({ text: cleanMText(String(e.text ?? '')), ...norm(e.position) });
    }
  }

  return {
    svg,
    width,
    height,
    inserts,
    texts: topTexts,
    blockCounts: [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

/* eslint-enable @typescript-eslint/no-explicit-any */

/** Vorschlag, welche Blöcke Lautsprecher sind (anhand des Blocknamens). */
export function guessSpeakerBlocks(blockNames: string[]): string[] {
  return blockNames.filter((n) => /(^|[^a-z])(ls|lsp)([^a-z]|$)|lautspr|speaker|spk|loudsp/i.test(n));
}

/**
 * Kandidaten aus einem DXF-Plan:
 * - Mit gewählten Symbol-Blöcken: jedes Symbol ist ein Lautsprecher. Bezeichnung aus
 *   dem Block-Attribut, sonst aus der nächsten passenden Beschriftung, sonst leer (→ Auto-Nummer).
 * - Ohne Blöcke: jede passende Beschriftung ist ein Lautsprecher.
 */
export function dxfCandidates(
  plan: Pick<DxfPlan, 'inserts' | 'texts'>,
  selectedBlocks: string[],
  prefixes: string,
  labelRadius = 0.03,
): PlanCandidate[] {
  const labels = plan.texts.flatMap((t) =>
    findLabels(t.text, prefixes).map((label) => ({ label, x: t.x, y: t.y })),
  );
  const selected = new Set(selectedBlocks);
  const symbols = plan.inserts.filter((i) => selected.has(i.block));
  if (symbols.length === 0) {
    return dedupeCandidates(
      labels.map((l) => ({ ...l, page: 1, source: 'text' as const })),
    );
  }
  const usedLabels = new Set<string>();
  const result: PlanCandidate[] = [];
  const withoutAttrib: DxfInsert[] = [];
  for (const s of symbols) {
    const fromAttrib = s.attribs.flatMap((a) => findLabels(a, prefixes))[0];
    if (fromAttrib && !usedLabels.has(labelKey(fromAttrib))) {
      usedLabels.add(labelKey(fromAttrib));
      result.push({ label: fromAttrib, page: 1, x: s.x, y: s.y, source: 'block' });
    } else {
      withoutAttrib.push(s);
    }
  }
  // Nächste Beschriftung zuordnen – kürzeste Abstände zuerst, jede nur einmal.
  const pairs: Array<{ s: DxfInsert; label: string; d: number }> = [];
  for (const s of withoutAttrib) {
    for (const l of labels) {
      const d = Math.hypot(s.x - l.x, s.y - l.y);
      if (d <= labelRadius) pairs.push({ s, label: l.label, d });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const assigned = new Map<DxfInsert, string>();
  for (const p of pairs) {
    if (assigned.has(p.s) || usedLabels.has(labelKey(p.label))) continue;
    assigned.set(p.s, p.label);
    usedLabels.add(labelKey(p.label));
  }
  for (const s of withoutAttrib) {
    result.push({ label: assigned.get(s), page: 1, x: s.x, y: s.y, source: 'block' });
  }
  return dedupeCandidates(result);
}
