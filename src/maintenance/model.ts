import { tGlobal } from '../i18n';
import type {
  MaintenanceDefect,
  MaintenanceProtocol,
  MaintenanceRow,
  Measurement,
  Speaker,
} from '../types';

/**
 * Zeilen „Durchgeführte Tätigkeiten“ in der Reihenfolge des Formulars.
 * `key` ist die Nummer der Formularfelder (`2TestedState`, `2Comment` …).
 * Zeile 11 hat statt einer Bemerkung die Felder Akku und Ah, 17/18 sind frei benennbar.
 */
export const MAINTENANCE_ROWS: { key: string; label: string; kind?: 'battery' | 'free' }[] = [
  { key: '1', label: 'maintenance.row.1' },
  { key: '2', label: 'maintenance.row.2' },
  { key: '3', label: 'maintenance.row.3' },
  { key: '4', label: 'maintenance.row.4' },
  { key: '5', label: 'maintenance.row.5' },
  { key: '6', label: 'maintenance.row.6' },
  { key: '7', label: 'maintenance.row.7' },
  { key: '8', label: 'maintenance.row.8' },
  { key: '9', label: 'maintenance.row.9' },
  { key: '10', label: 'maintenance.row.10' },
  { key: '11', label: 'maintenance.row.11', kind: 'battery' },
  { key: '12', label: 'maintenance.row.12' },
  { key: '13', label: 'maintenance.row.13' },
  { key: '14', label: 'maintenance.row.14' },
  { key: '15', label: 'maintenance.row.15' },
  { key: '16', label: 'maintenance.row.16' },
  { key: '17', label: 'maintenance.row.free', kind: 'free' },
  { key: '18', label: 'maintenance.row.free', kind: 'free' },
];

/** Zeile „Lautsprecher / Lautsprecherkreise“ – wird aus den Messungen gefüllt. */
export const SPEAKER_ROW = '2';

/** So viele Zeilen haben Mängel- und Hinweisliste im Formular. */
export const FORM_LIST_ROWS = 6;

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function emptyProtocol(date = new Date()): MaintenanceProtocol {
  return {
    date: date.toISOString(),
    measures: { maintenance: false, service: true, inspection: false },
    rows: {},
    defects: [],
    hints: [],
    appendMeasurements: true,
    appendPlans: false,
  };
}

/**
 * Neues Protokoll mit den Werten des letzten als Vorschlag: Ankreuzungen, Bemerkungen,
 * Akku, Hinweise, Namen. Offene Mängel (ohne Lautsprecher-Bezug) werden als
 * „Mangel aus letztem Protokoll“ übernommen, Lautsprecher-Mängel kommen neu aus den Messungen.
 */
export function protocolFromPrevious(
  previous: MaintenanceProtocol | undefined,
  date = new Date(),
): MaintenanceProtocol {
  const fresh = emptyProtocol(date);
  if (!previous) return fresh;
  const rows: Record<string, MaintenanceRow> = {};
  for (const [key, row] of Object.entries(previous.rows)) {
    // „Behoben“ gilt nur für den damaligen Termin.
    rows[key] = { ...row, done: false };
  }
  const lastDate = formatShortDate(previous.date);
  return {
    ...fresh,
    measures: { ...previous.measures },
    rows,
    battery: previous.battery,
    ah: previous.ah,
    hints: [...previous.hints],
    poweredOff: previous.poweredOff,
    nextBatteryChange: previous.nextBatteryChange,
    expertName: previous.expertName,
    customerName: previous.customerName,
    appendMeasurements: previous.appendMeasurements,
    appendPlans: previous.appendPlans,
    defects: previous.defects
      .filter((d) => d.speakerId == null && d.text.trim() && !isResolvedDefect(d.text))
      .map((d) => ({ ...d, id: newId(), fromLast: d.fromLast || lastDate })),
  };
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export interface SpeakerSummary {
  total: number;
  tested: number;
  pass: number;
  fail: number;
  inconclusive: number;
  failed: Speaker[];
}

/** Ergebnis der Lautsprecher-Prüfung (nur Listen-Messungen, keine Ad-hoc). */
export function summarizeSpeakers(speakers: Speaker[], measurements: Measurement[]): SpeakerSummary {
  const bySpeaker = new Map<number, Measurement>();
  for (const m of measurements) {
    if (m.speakerId != null) bySpeaker.set(m.speakerId, m);
  }
  const summary: SpeakerSummary = { total: speakers.length, tested: 0, pass: 0, fail: 0, inconclusive: 0, failed: [] };
  for (const s of speakers) {
    const m = s.id != null ? bySpeaker.get(s.id) : undefined;
    if (!m) continue;
    summary.tested++;
    if (m.status === 'pass') summary.pass++;
    else if (m.status === 'fail') {
      summary.fail++;
      summary.failed.push(s);
    } else summary.inconclusive++;
  }
  return summary;
}

/**
 * „Lobby (A.03.02.01)“ aus „bei Lobby (A.03.02.01) · Plan“. Steht nur der Planname da
 * (kein Raum gefunden), gibt es keinen Ort. Selbst eingetragene Standorte bleiben.
 */
export function shortPlace(location: string, planNames: string[] = []): string {
  const first = location.split(' · ')[0].trim();
  const near = tGlobal('plan.near', { place: '' }).trim();
  if (near && first.startsWith(near)) return first.slice(near.length).trim();
  if (planNames.some((name) => name && first.startsWith(name))) return '';
  return first;
}

export function speakerDefectText(speaker: Speaker, planNames: string[] = []): string {
  const place = speaker.location ? shortPlace(speaker.location, planNames) : '';
  return place
    ? tGlobal('maintenance.speakerDefectAt', { name: speaker.name, place })
    : tGlobal('maintenance.speakerDefect', { name: speaker.name });
}

export function speakerRowComment(summary: SpeakerSummary): string {
  if (summary.total === 0) return '';
  const parts = [tGlobal('maintenance.lsTested', { tested: summary.tested, total: summary.total })];
  if (summary.fail > 0) parts.push(tGlobal('maintenance.lsFailed', { count: summary.fail }));
  if (summary.inconclusive > 0) parts.push(tGlobal('maintenance.lsUnclear', { count: summary.inconclusive }));
  return parts.join(', ');
}

/**
 * Überträgt die Messergebnisse ins Protokoll: Zeile „Lautsprecher“ (J/N + Zusammenfassung)
 * und je Lautsprecher ohne Funktion ein Mangel. Mängel von Lautsprechern, die inzwischen
 * bestanden haben, fallen weg; von Hand angelegte Mängel bleiben unverändert.
 */
export function applyMeasurements(
  protocol: MaintenanceProtocol,
  summary: SpeakerSummary,
  planNames: string[] = [],
): MaintenanceProtocol {
  const row = { ...(protocol.rows[SPEAKER_ROW] ?? {}) };
  if (summary.tested > 0) {
    row.state = summary.fail > 0 ? 'N' : 'J';
    row.comment = speakerRowComment(summary);
  }
  const failedIds = new Set(summary.failed.map((s) => s.id));
  const kept = protocol.defects.filter((d) => d.speakerId == null || failedIds.has(d.speakerId));
  const known = new Set(kept.map((d) => d.speakerId));
  const added: MaintenanceDefect[] = summary.failed
    .filter((s) => !known.has(s.id))
    .map((s) => ({ id: newId(), text: speakerDefectText(s, planNames), speakerId: s.id, responsibleSpecialist: true }));
  return {
    ...protocol,
    rows: { ...protocol.rows, [SPEAKER_ROW]: row },
    defects: [...kept, ...added],
  };
}

/**
 * Das Formular hat nur 6 Zeilen. Bei mehr Einträgen zeigt die letzte Zeile,
 * wie viele weitere es gibt (siehe Anlage).
 */
/** Im alten Protokoll schon als behoben vermerkte Mängel sind nicht mehr offen. */
export function isResolvedDefect(text: string): boolean {
  return /\b(behoben|erledigt|fixed|resolved)\b/i.test(text);
}

export function fitToRows<T>(items: T[], overflow: (rest: number) => T, rows = FORM_LIST_ROWS): T[] {
  if (items.length <= rows) return items;
  return [...items.slice(0, rows - 1), overflow(items.length - (rows - 1))];
}
