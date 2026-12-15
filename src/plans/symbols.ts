/**
 * Symbolsuche in PDF-Plänen: Aus den Vektordaten (Linien, Flächen) einer Seite
 * werden gleichfarbige Teile zu Symbolen gruppiert. Tippt man ein Symbol an,
 * werden alle ähnlichen (Farbe, Größe, Anzahl Teile – auch um 90° gedreht)
 * gefunden. Reine Funktionen ohne pdf.js, daher testbar.
 *
 * Koordinaten: Seiteneinheiten (pt) der gedrehten Ansicht, Ursprung oben links.
 */

/** Begrenzungsrechteck eines einzelnen Teilpfads. */
export interface PathBox {
  color: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Ein gefundenes Symbol (mehrere nahe beieinander liegende Teilpfade). */
export interface SymbolCluster {
  color: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  parts: number;
}

export interface PageVectors {
  width: number;
  height: number;
  paths: PathBox[];
}

/** Die pdf.js-Operatoren, die für die Auswertung nötig sind. */
export interface OpCodes {
  save: number;
  restore: number;
  transform: number;
  constructPath: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
  setStrokeRGBColor: number;
  setFillRGBColor: number;
  fill: number;
  eoFill: number;
  endPath: number;
}

type Matrix = [number, number, number, number, number, number];

function multiply(m: Matrix, n: number[]): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/** Pfad-Befehle im pdf.js-Pfadformat (DrawOPS). */
const MOVE_TO = 0;
const LINE_TO = 1;
const CURVE_TO = 2;
const QUAD_TO = 3;
const CLOSE_PATH = 4;

/**
 * Wertet eine pdf.js-Operatorliste aus: jeder Teilpfad (ab „moveTo“) wird
 * ein eigenes Rechteck in Ansichtskoordinaten. CAD-Programme fassen oft
 * hunderte Symbole zu einem einzigen Pfad zusammen – deshalb die Teilung.
 */
export function pathsFromOperatorList(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  ops: OpCodes,
  toView: (x: number, y: number) => [number, number],
): PathBox[] {
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  let stroke = '#000000';
  let fill = '#000000';
  const stack: Array<[Matrix, string, string]> = [];
  const out: PathBox[] = [];

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] as unknown[];
    if (fn === ops.save || fn === ops.paintFormXObjectBegin) {
      stack.push([ctm, stroke, fill]);
      if (fn === ops.paintFormXObjectBegin && Array.isArray(args?.[0])) {
        ctm = multiply(ctm, args[0] as number[]);
      }
    } else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) {
      const prev = stack.pop();
      if (prev) [ctm, stroke, fill] = prev;
    } else if (fn === ops.transform) {
      ctm = multiply(ctm, args as number[]);
    } else if (fn === ops.setStrokeRGBColor) {
      stroke = String(args[0]);
    } else if (fn === ops.setFillRGBColor) {
      fill = String(args[0]);
    } else if (fn === ops.constructPath) {
      const paintOp = args[0] as number;
      if (paintOp === ops.endPath) continue;
      const raw = args[1] as unknown;
      const data = (Array.isArray(raw) ? raw[0] : raw) as ArrayLike<number> | undefined;
      if (!data || typeof data.length !== 'number') continue;
      const color = paintOp === ops.fill || paintOp === ops.eoFill ? fill : stroke;
      let current: PathBox | null = null;
      const start = () => {
        current = { color, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        out.push(current);
      };
      const add = (x: number, y: number) => {
        if (!current) start();
        const px = ctm[0] * x + ctm[2] * y + ctm[4];
        const py = ctm[1] * x + ctm[3] * y + ctm[5];
        const [vx, vy] = toView(px, py);
        const c = current!;
        c.x0 = Math.min(c.x0, vx);
        c.x1 = Math.max(c.x1, vx);
        c.y0 = Math.min(c.y0, vy);
        c.y1 = Math.max(c.y1, vy);
      };
      for (let k = 0; k < data.length; ) {
        const code = data[k++];
        if (code === MOVE_TO) {
          start();
          add(data[k], data[k + 1]);
          k += 2;
        } else if (code === LINE_TO) {
          add(data[k], data[k + 1]);
          k += 2;
        } else if (code === CURVE_TO) {
          add(data[k], data[k + 1]);
          add(data[k + 2], data[k + 3]);
          add(data[k + 4], data[k + 5]);
          k += 6;
        } else if (code === QUAD_TO) {
          add(data[k], data[k + 1]);
          add(data[k + 2], data[k + 3]);
          k += 4;
        } else if (code === CLOSE_PATH) {
          // nichts
        } else {
          break; // unbekanntes Format – Rest dieses Pfads überspringen
        }
      }
    }
  }
  return out.filter((p) => Number.isFinite(p.x0));
}

export interface SymbolOptions {
  /** Abstand, bis zu dem Teile zu einem Symbol gehören (pt). */
  gap?: number;
  /** Größere Teile (Wände, Rahmen, Leitungen) werden ignoriert (pt). */
  maxPartSize?: number;
  /** Erlaubte Abweichung der Größe (0.3 = ±30 %). */
  sizeTolerance?: number;
  /** Ein Symbol wird nie größer – verhindert, dass gestrichelte Leitungen alles verketten (pt). */
  maxSymbolSize?: number;
}

const DEFAULTS: Required<SymbolOptions> = {
  gap: 0.6,
  maxPartSize: 15,
  sizeTolerance: 0.3,
  maxSymbolSize: 10,
};

/** Gruppiert alle kleinen Teilpfade einer Farbe zu Symbolen. */
export function clusterPaths(paths: PathBox[], color: string, options: SymbolOptions = {}): SymbolCluster[] {
  const { gap, maxPartSize, maxSymbolSize } = { ...DEFAULTS, ...options };
  const parts = paths.filter(
    (p) => p.color === color && p.x1 - p.x0 <= maxPartSize && p.y1 - p.y0 <= maxPartSize,
  );
  const parent = parts.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  // Begrenzungsrechteck je Gruppe, damit Gruppen nicht über maxSymbolSize wachsen.
  const box = parts.map((p) => ({ x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1 }));
  const union = (i: number, j: number) => {
    const a = find(i);
    const b = find(j);
    if (a === b) return;
    const merged = {
      x0: Math.min(box[a].x0, box[b].x0),
      y0: Math.min(box[a].y0, box[b].y0),
      x1: Math.max(box[a].x1, box[b].x1),
      y1: Math.max(box[a].y1, box[b].y1),
    };
    if (merged.x1 - merged.x0 > maxSymbolSize || merged.y1 - merged.y0 > maxSymbolSize) return;
    parent[a] = b;
    box[b] = merged;
  };
  // Zuerst die engsten Nachbarn verbinden: so wachsen Symbole aus ihren eigenen Teilen,
  // bevor angrenzende Striche (Leitungen) andocken.
  const pairs: Array<[number, number, number]> = [];
  const order = parts.map((_, i) => i).sort((a, b) => parts[a].x0 - parts[b].x0);
  for (let a = 0; a < order.length; a++) {
    const p = parts[order[a]];
    for (let b = a + 1; b < order.length; b++) {
      const q = parts[order[b]];
      if (q.x0 > p.x1 + gap) break;
      if (q.y0 <= p.y1 + gap && p.y0 <= q.y1 + gap) {
        const dx = Math.max(0, q.x0 - p.x1, p.x0 - q.x1);
        const dy = Math.max(0, q.y0 - p.y1, p.y0 - q.y1);
        pairs.push([order[a], order[b], Math.hypot(dx, dy)]);
      }
    }
  }
  pairs.sort((x, y) => x[2] - y[2]);
  for (const [i, j] of pairs) union(i, j);
  const clusters = new Map<number, SymbolCluster>();
  parts.forEach((p, i) => {
    const root = find(i);
    const c = clusters.get(root) ?? { color, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, parts: 0 };
    c.x0 = Math.min(c.x0, p.x0);
    c.y0 = Math.min(c.y0, p.y0);
    c.x1 = Math.max(c.x1, p.x1);
    c.y1 = Math.max(c.y1, p.y1);
    c.parts++;
    clusters.set(root, c);
  });
  return [...clusters.values()];
}

function contains(c: { x0: number; y0: number; x1: number; y1: number }, x: number, y: number, pad: number) {
  return x >= c.x0 - pad && x <= c.x1 + pad && y >= c.y0 - pad && y <= c.y1 + pad;
}

function distance(c: SymbolCluster, x: number, y: number): number {
  const dx = Math.max(c.x0 - x, 0, x - c.x1);
  const dy = Math.max(c.y0 - y, 0, y - c.y1);
  return Math.hypot(dx, dy);
}

/** Ähnlich = gleiche Farbe, Größe ±Toleranz (auch um 90° gedreht), ähnliche Anzahl Teile. */
export function isSimilar(a: SymbolCluster, template: SymbolCluster, tolerance = DEFAULTS.sizeTolerance): boolean {
  if (a.color !== template.color) return false;
  const w = a.x1 - a.x0;
  const h = a.y1 - a.y0;
  const tw = Math.max(template.x1 - template.x0, 0.2);
  const th = Math.max(template.y1 - template.y0, 0.2);
  const near = (v: number, ref: number) => Math.abs(v - ref) <= Math.max(ref * tolerance, 0.3);
  const sameSize = (near(w, tw) && near(h, th)) || (near(w, th) && near(h, tw));
  const partsOk = Math.abs(a.parts - template.parts) <= Math.max(2, Math.round(template.parts * 0.4));
  return sameSize && partsOk;
}

export interface SymbolSearchResult {
  template: SymbolCluster;
  /** Mittelpunkte aller ähnlichen Symbole (inkl. des angetippten), Seiteneinheiten. */
  matches: Array<{ x: number; y: number }>;
}

/**
 * Sucht das Symbol an der angetippten Stelle und alle ähnlichen auf der Seite.
 * `tapRadius` in Seiteneinheiten – wie genau man treffen muss.
 */
export function findSimilarSymbols(
  vectors: PageVectors,
  x: number,
  y: number,
  tapRadius: number,
  options: SymbolOptions = {},
): SymbolSearchResult | null {
  const opts = { ...DEFAULTS, ...options };
  const small = vectors.paths.filter(
    (p) => p.x1 - p.x0 <= opts.maxPartSize && p.y1 - p.y0 <= opts.maxPartSize && contains(p, x, y, tapRadius),
  );
  if (small.length === 0) return null;
  // Jede Farbe in der Nähe prüfen; farbige Teile haben Vorrang vor Grau/Schwarz
  // (Grundriss und Beschriftungen sind meist grau, Geräte-Symbole farbig).
  const colors = [...new Set(small.map((p) => p.color))];
  let best: { score: number; color: string; template: SymbolCluster; clusters: SymbolCluster[] } | null = null;
  for (const color of colors) {
    const clusters = clusterPaths(vectors.paths, color, opts);
    const penalty = isGrey(color) ? tapRadius * 2 : 0;
    for (const c of clusters) {
      const d = distance(c, x, y);
      if (d > tapRadius) continue;
      // Bei Gleichstand die Gruppe, deren Mitte näher liegt (eine Leitung kann durch das Symbol laufen).
      const score = d + Math.hypot((c.x0 + c.x1) / 2 - x, (c.y0 + c.y1) / 2 - y) * 0.5 + penalty;
      if (!best || score < best.score) best = { score, color, template: c, clusters };
    }
  }
  if (!best) return null;
  const { template, clusters } = best;
  const matches = clusters
    .filter((c) => isSimilar(c, template, opts.sizeTolerance))
    .map((c) => ({ x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 }));
  return { template, matches };
}

/**
 * Welche gefundenen Symbole gehören schon zu einem Lautsprecher? Jeder vorhandene
 * Punkt bekommt höchstens ein Symbol – das nächstgelegene innerhalb `maxDistance`.
 * So steht die Beschriftung etwas neben dem Symbol, ohne dass Nachbarn verloren gehen.
 * Gibt die Indizes der nicht zugeordneten (neuen) Symbole zurück.
 */
export function unclaimedMatches(
  matches: Array<{ x: number; y: number }>,
  existing: Array<{ x: number; y: number }>,
  maxDistance: number,
): number[] {
  const pairs: Array<[number, number, number]> = [];
  existing.forEach((e, ei) =>
    matches.forEach((m, mi) => {
      const d = Math.hypot(e.x - m.x, e.y - m.y);
      if (d <= maxDistance) pairs.push([ei, mi, d]);
    }),
  );
  pairs.sort((a, b) => a[2] - b[2]);
  const usedExisting = new Set<number>();
  const claimed = new Set<number>();
  for (const [ei, mi] of pairs) {
    if (usedExisting.has(ei) || claimed.has(mi)) continue;
    usedExisting.add(ei);
    claimed.add(mi);
  }
  return matches.map((_, i) => i).filter((i) => !claimed.has(i));
}

/** Grau, Schwarz oder Weiß (#rrggbb mit fast gleichen Anteilen). */
export function isGrey(color: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return false;
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16));
  return Math.max(r, g, b) - Math.min(r, g, b) < 24;
}
