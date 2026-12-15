/**
 * Orientierung: der nächstgelegene Raum- oder Bereichsname aus dem Plan
 * (z. B. „Foyer Gästeaufzug“, „K21“, „Villa 4“) als Standort eines Lautsprechers.
 * Reine Funktionen, testbar.
 */
import type { PositionedText } from './detect';

/**
 * CAD-PDFs zerlegen Wörter oft mit Leerzeichen („F oyer“, „B eachcl ub“).
 * Kurze Bruchstücke (1–2 Buchstaben) werden mit dem Nachbarn verbunden,
 * wenn das Wort kleingeschrieben weitergeht.
 */
export function cleanPdfSpacing(text: string): string {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (const token of tokens) {
    const prev = out[out.length - 1];
    const startsLower = /^[a-zäöüß]/.test(token);
    if (
      prev !== undefined &&
      startsLower &&
      (/^[A-Za-zÄÖÜäöüß]{1,2}$/.test(prev) || /^[a-zäöüß]{1,2}$/.test(token))
    ) {
      out[out.length - 1] = prev + token;
    } else {
      out.push(token);
    }
  }
  return out.join(' ');
}

/** Sieht der Text wie ein Raum-/Bereichsname aus (mind. 2 Buchstaben, überwiegend Text)? */
export function isPlaceText(text: string): boolean {
  const clean = cleanPdfSpacing(text);
  if (clean.length < 2 || clean.length > 40) return false;
  const letters = (clean.match(/[A-Za-zÄÖÜäöüß]/g) ?? []).length;
  const visible = clean.replace(/\s+/g, '').length;
  if (letters < 2 || letters / visible < 0.5) return false;
  // Plankopf, Maße und Einheiten sind keine Orte.
  if (/:\s*$|^\+?-?\d|m²|m2$|^\d+[.,]\d+m$/i.test(clean)) return false;
  // Teile von Bezeichnungen wie „Ba/E-1/EA/LS/…“ (Schrägstrich + Ziffer) sind keine Orte.
  if (/\//.test(clean) && /\d/.test(clean)) return false;
  return true;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const AREA_RE = /^\d+(?:[.,]\d+)?m(?:2|²)$/i;
const ROOM_NUMBER_RE = /^[A-Z]{1,3}\.?\d{1,3}(?:\.\d{1,3}){1,4}(?:[-/]\d{1,3})?$/i;

/** Ein Raumstempel aus dem Architektenplan: Name, Raumnummer, Mittelpunkt. */
export interface RoomStamp {
  page: number;
  x: number;
  y: number;
  name: string;
  number?: string;
}

/**
 * Findet Raumstempel: Jede Flächenangabe („148.20m2“) mit den Texten direkt daneben
 * (Raumnummer, Name, Bodenbelag). Der Name ist der Text neben der Raumnummer –
 * ohne Nummer der vom Flächenwert am weitesten entfernte (der Belag steht meist direkt daneben).
 */
export function findRoomStamps(texts: PositionedText[], radius = 0.02): RoomStamp[] {
  const stamps: RoomStamp[] = [];
  for (const area of texts) {
    if (!AREA_RE.test(area.text.replace(/\s+/g, ''))) continue;
    const group = texts.filter(
      (t) => t !== area && t.page === area.page && Math.hypot(t.x - area.x, t.y - area.y) <= radius,
    );
    const number = group
      .filter((t) => ROOM_NUMBER_RE.test(t.text.replace(/\s+/g, '')))
      .sort((a, b) => Math.hypot(a.x - area.x, a.y - area.y) - Math.hypot(b.x - area.x, b.y - area.y))[0];
    const places = group.filter(
      (t) => isPlaceText(t.text) && !AREA_RE.test(t.text.replace(/\s+/g, '')),
    );
    if (places.length === 0) continue;
    const ref = number ?? area;
    const pick = places.reduce((best, t) => {
      const d = Math.hypot(t.x - ref.x, t.y - ref.y);
      const bd = Math.hypot(best.x - ref.x, best.y - ref.y);
      return number ? (d < bd ? t : best) : d > bd ? t : best;
    });
    stamps.push({
      page: area.page,
      x: area.x,
      y: area.y,
      name: cleanPdfSpacing(pick.text),
      number: number?.text.replace(/\s+/g, ''),
    });
  }
  return stamps;
}

const stampCache = new WeakMap<PositionedText[], RoomStamp[]>();

/** „Lobby (A.03.02.01)“ */
export function formatRoom(stamp: RoomStamp): string {
  return stamp.number ? `${stamp.name} (${stamp.number})` : stamp.name;
}

/**
 * Nächster Ortsname zu einem Punkt (normalisierte Koordinaten). Größere Schrift
 * zählt als näher – Raumnamen stehen meist größer als Anmerkungen.
 * `isLabel` schließt Lautsprecher-Bezeichnungen aus.
 */
export function nearestPlaceName(
  texts: PositionedText[],
  page: number,
  x: number,
  y: number,
  isLabel: (text: string) => boolean = () => false,
  maxDistance = 0.12,
): string | undefined {
  // Bevorzugt: nächster Raumstempel (Name + Raumnummer).
  let all = stampCache.get(texts);
  if (!all) {
    all = findRoomStamps(texts);
    stampCache.set(texts, all);
  }
  const stamps = all.filter((r) => r.page === page);
  let nearestStamp: RoomStamp | undefined;
  let stampDistance = Infinity;
  for (const r of stamps) {
    const d = Math.hypot(r.x - x, r.y - y);
    if (d < stampDistance) {
      stampDistance = d;
      nearestStamp = r;
    }
  }
  if (nearestStamp && stampDistance <= maxDistance) return formatRoom(nearestStamp);

  const candidates = texts.filter((t) => t.page === page && isPlaceText(t.text) && !isLabel(t.text));
  if (candidates.length === 0) return undefined;
  const typical = median(candidates.map((t) => t.size ?? 0).filter((s) => s > 0)) || 1;
  let best: { score: number; text: string } | null = null;
  for (const t of candidates) {
    const d = Math.hypot(t.x - x, t.y - y);
    if (d > maxDistance) continue;
    const weight = Math.sqrt(Math.max(0.25, Math.min(4, (t.size ?? typical) / typical)));
    const score = d / weight;
    if (!best || score < best.score) best = { score, text: t.text };
  }
  return best ? cleanPdfSpacing(best.text) : undefined;
}
