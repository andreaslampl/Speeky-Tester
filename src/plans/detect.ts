/**
 * Erkennung von Lautsprecher-Bezeichnungen auf Plänen und automatische
 * Nummerierung. Reine Funktionen – ohne Browser-APIs, daher gut testbar.
 */

/** Ein möglicher Lautsprecher auf dem Plan (Koordinaten normalisiert 0..1, oben links). */
export interface PlanCandidate {
  label?: string;
  page: number;
  x: number;
  y: number;
  source: 'text' | 'block' | 'manual';
}

export const DEFAULT_LABEL_PREFIX = 'LS';

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Regex für Bezeichnungen wie „LS-01“, „LS 12a“, „ls_3“.
 * Mehrere Präfixe mit Komma trennbar: „LS, LSP, SPK“.
 */
export function buildLabelRegex(prefixes: string): RegExp {
  const list = prefixes
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex);
  const alt = list.length > 0 ? list.join('|') : escapeRegex(DEFAULT_LABEL_PREFIX);
  return new RegExp(
    `(?:^|[^A-Za-z0-9])((?:${alt})\\s*[-_.]?\\s*\\d{1,4}[A-Za-z]?)(?![A-Za-z0-9])`,
    'gi',
  );
}

/** Alle Bezeichnungen in einem Text, Leerraum vereinheitlicht. */
export function findLabels(text: string, prefixes: string): string[] {
  const re = buildLabelRegex(prefixes);
  const out: string[] = [];
  for (const m of text.matchAll(re)) {
    out.push(m[1].replace(/\s+/g, ' ').trim());
  }
  return out;
}

/**
 * Vergleichsschlüssel: „LS-01“, „ls 1“ und „LS_001“ sind derselbe Lautsprecher.
 * Für Namen ohne Nummer: nur Großschreibung und Leerraum vereinheitlicht.
 */
export function labelKey(label: string): string {
  const m = /^([A-Za-zÄÖÜäöüß]+)\s*[-_.]?\s*0*(\d+)([A-Za-z]?)$/.exec(label.trim());
  if (m) return `${m[1].toUpperCase()}${m[2]}${m[3].toUpperCase()}`;
  if (!/\d/.test(label)) return label.trim().replace(/\s+/g, ' ').toUpperCase();
  // Zusammengesetzte Bezeichnungen (z. B. „Ba/E-1/EA/LS/4/1/13“): Leerraum weg, Nummern ohne führende Nullen.
  return compactLabel(label)
    .replace(/\d+/g, (n) => String(Number(n)))
    .toUpperCase();
}

/** Entfernt jeden Leerraum – PDFs aus CAD-Programmen setzen oft Leerzeichen zwischen die Zeichen („B a /E - 1“). */
export function compactLabel(text: string): string {
  return text.replace(/\s+/g, '');
}

/** Aufbau einer Beschriftung: Ziffernfolgen werden zu „#“ („Ba/E-1/EA/LS/4/1/13“ → „Ba/E-#/EA/LS/#/#/#“). */
export function textShape(text: string): string {
  return compactLabel(text).replace(/\d+/g, '#');
}

/** Ein wiederkehrender Beschriftungs-Aufbau auf dem Plan. */
export interface LabelPattern {
  shape: string;
  example: string;
  count: number;
  /** Enthält das Präfix (z. B. „LS“) – wird vorausgewählt. */
  suggested: boolean;
}

const MAX_PATTERN_LENGTH = 40;

/**
 * Sucht Beschriftungen, die mehrfach mit gleichem Aufbau, aber anderen
 * Nummern vorkommen – typische Geräte-Bezeichnungen. Muster mit dem
 * Präfix zuerst, dann nach Häufigkeit.
 */
export function findLabelPatterns(texts: PositionedText[], prefixes: string): LabelPattern[] {
  const prefixList = prefixes
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map(escapeRegex);
  const prefixRe = new RegExp(
    `(?:^|[^A-Za-z])(?:${prefixList.join('|') || DEFAULT_LABEL_PREFIX})(?=[-_./]?\\d)`,
    'i',
  );
  const groups = new Map<string, { values: Set<string>; count: number; example: string }>();
  for (const t of texts) {
    const compact = compactLabel(t.text);
    if (compact.length < 2 || compact.length > MAX_PATTERN_LENGTH || !/\d/.test(compact)) continue;
    const shape = textShape(t.text);
    const g = groups.get(shape) ?? { values: new Set<string>(), count: 0, example: compact };
    g.values.add(compact);
    g.count++;
    groups.set(shape, g);
  }
  const patterns: LabelPattern[] = [];
  for (const [shape, g] of groups) {
    if (g.values.size < 2) continue;
    // Reine Zahlen oder Maße (Raumnummern, Höhen) sind keine Bezeichnungen – nur ohne Präfix aussortieren.
    const suggested = prefixRe.test(g.example);
    if (!suggested && !/[A-Za-zÄÖÜäöü]/.test(shape)) continue;
    patterns.push({ shape, example: g.example, count: g.count, suggested });
  }
  return patterns.sort(
    (a, b) => Number(b.suggested) - Number(a.suggested) || b.count - a.count,
  );
}

/** Kandidaten aus allen Texten mit einem der gewählten Muster. */
export function labelsFromPatterns(texts: PositionedText[], shapes: string[]): PlanCandidate[] {
  if (shapes.length === 0) return [];
  const wanted = new Set(shapes);
  return texts
    .filter((t) => wanted.has(textShape(t.text)))
    .map((t) => ({ label: compactLabel(t.text), page: t.page, x: t.x, y: t.y, source: 'text' as const }));
}

/** Nur einfache Namen wie „LS-007“ zählen – nicht „LS3.6.11“ oder „Ba/E-1/EA/LS/4/1/13“. */
function autoNumberRegex(prefix: string): RegExp {
  return new RegExp(`^${escapeRegex(prefix.trim())}\\s*[-_]?\\s*(\\d+)[A-Za-z]?$`, 'i');
}

/** Höchste vorhandene Nummer für das Präfix (z. B. LS-007 → 7). */
export function highestNumber(names: string[], prefix: string): number {
  const re = autoNumberRegex(prefix);
  let max = 0;
  for (const name of names) {
    const m = re.exec(name.trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

/** Übliche Stellenzahl der vorhandenen Nummern (LS-01 → 2), sonst 3. */
export function numberDigits(names: string[], prefix: string): number {
  const re = autoNumberRegex(prefix);
  const counts = new Map<number, number>();
  for (const name of names) {
    const m = re.exec(name.trim());
    if (m) counts.set(m[1].length, (counts.get(m[1].length) ?? 0) + 1);
  }
  let best = 3;
  let bestCount = 0;
  for (const [digits, count] of counts) {
    if (count > bestCount || (count === bestCount && digits > best)) {
      best = digits;
      bestCount = count;
    }
  }
  return best;
}

export function formatAutoName(prefix: string, n: number, digits = 3): string {
  return `${prefix.trim() || DEFAULT_LABEL_PREFIX}-${String(n).padStart(digits, '0')}`;
}

/** Sortierung wie beim Lesen: Seite, dann Zeilen von oben nach unten, dann links nach rechts. */
export function sortReadingOrder<T extends { page: number; x: number; y: number }>(
  items: T[],
  rowTolerance = 0.02,
): T[] {
  const sorted = [...items].sort((a, b) => a.page - b.page || a.y - b.y);
  const rows: T[][] = [];
  for (const item of sorted) {
    const row = rows[rows.length - 1];
    if (row && row[0].page === item.page && item.y - row[0].y <= rowTolerance) {
      row.push(item);
    } else {
      rows.push([item]);
    }
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}

/**
 * Entfernt doppelte Kandidaten: gleiche Bezeichnung (erste gewinnt)
 * oder praktisch gleiche Position auf derselben Seite.
 */
export function dedupeCandidates(
  candidates: PlanCandidate[],
  minDistance = 0.004,
): PlanCandidate[] {
  const seen = new Set<string>();
  const kept: PlanCandidate[] = [];
  for (const c of candidates) {
    if (c.label) {
      const key = labelKey(c.label);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const tooClose = kept.some(
      (k) => k.page === c.page && Math.hypot(k.x - c.x, k.y - c.y) < minDistance,
    );
    if (tooClose) continue;
    kept.push(c);
  }
  return kept;
}

/**
 * Vergibt Namen für Kandidaten ohne Bezeichnung: in Lesereihenfolge,
 * fortlaufend nach der höchsten vorhandenen Nummer, ohne Kollisionen.
 */
export function assignAutoNames(
  candidates: PlanCandidate[],
  existingNames: string[],
  prefix: string,
): Array<PlanCandidate & { label: string; autoNamed: boolean }> {
  const allNames = [
    ...existingNames,
    ...candidates.flatMap((c) => (c.label ? [c.label] : [])),
  ];
  const used = new Set(allNames.map(labelKey));
  let n = highestNumber(allNames, prefix);
  const digits = numberDigits(allNames, prefix);
  const unnamed = new Set(sortReadingOrder(candidates.filter((c) => !c.label)));
  const names = new Map<PlanCandidate, string>();
  for (const c of unnamed) {
    let name: string;
    do {
      n += 1;
      name = formatAutoName(prefix, n, digits);
    } while (used.has(labelKey(name)));
    used.add(labelKey(name));
    names.set(c, name);
  }
  return candidates.map((c) =>
    c.label
      ? { ...c, label: c.label, autoNamed: false }
      : { ...c, label: names.get(c)!, autoNamed: true },
  );
}

/** Kurze Texte, die auf derselben Zeile direkt nebeneinander stehen, zusammenführen (PDF teilt „LS-“ und „01“ oft auf). */
export interface PositionedText {
  page: number;
  text: string;
  x: number;
  y: number;
  /** Linker/rechter Rand des Textes (normalisiert), für das Zusammenführen. */
  left?: number;
  right?: number;
  /** Schrifthöhe relativ zur Seite (nur PDF) – größere Texte sind eher Raumnamen. */
  size?: number;
}

/** Findet Bezeichnungen in positionierten Texten, inkl. aufgeteilter Paare. */
export function labelsFromTexts(
  texts: PositionedText[],
  prefixes: string,
): PlanCandidate[] {
  const out: PlanCandidate[] = [];
  const used = new Set<number>();
  texts.forEach((t, i) => {
    for (const label of findLabels(t.text, prefixes)) {
      out.push({ label, page: t.page, x: t.x, y: t.y, source: 'text' });
      used.add(i);
    }
  });
  for (let i = 0; i < texts.length - 1; i++) {
    if (used.has(i) || used.has(i + 1)) continue;
    const a = texts[i];
    const b = texts[i + 1];
    if (a.page !== b.page || Math.abs(a.y - b.y) > 0.006) continue;
    const gap = (b.left ?? b.x) - (a.right ?? a.x);
    if (gap < -0.002 || gap > 0.01) continue;
    const joined = `${a.text}${b.text}`;
    const labels = findLabels(joined, prefixes);
    if (labels.length === 1) {
      out.push({
        label: labels[0],
        page: a.page,
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
        source: 'text',
      });
      used.add(i);
      used.add(i + 1);
    }
  }
  return out;
}
