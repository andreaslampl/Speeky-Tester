import {
  addPlan,
  addSpeaker,
  getSpeakersForProject,
  setSpeakerPosition,
} from '../db';
import { tGlobal } from '../i18n';
import type { Plan, Speaker } from '../types';
import {
  assignAutoNames,
  dedupeCandidates,
  labelKey,
  labelsFromPatterns,
  labelsFromTexts,
  type PlanCandidate,
  type PositionedText,
} from './detect';
import type { DxfPlan } from './dxf';
import { nearestPlaceName } from './rooms';
import { extractPdfTexts, openPdf } from './pdf';

export class UnsupportedPlanError extends Error {
  readonly reason: 'dwg' | 'format';
  constructor(reason: 'dwg' | 'format') {
    super(reason);
    this.reason = reason;
  }
}

export interface AnalyzedPlan {
  kind: Plan['kind'];
  name: string;
  file: Blob;
  pageCount: number;
  /** PDF: Textstücke mit Position. */
  texts?: PositionedText[];
  /** DXF: geparster Plan. */
  dxf?: DxfPlan;
}

function baseName(filename: string): string {
  return filename.replace(/\.[^.]+$/, '');
}

/** Liest eine Plan-Datei ein (PDF oder DXF). DWG wird mit Hinweis abgelehnt. */
export async function analyzePlanFile(file: File): Promise<AnalyzedPlan> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'dwg') throw new UnsupportedPlanError('dwg');
  if (ext === 'pdf') {
    const doc = await openPdf(file);
    try {
      return {
        kind: 'pdf',
        name: baseName(file.name),
        file,
        pageCount: doc.numPages,
        texts: await extractPdfTexts(doc),
      };
    } finally {
      await doc.loadingTask.destroy();
    }
  }
  if (ext === 'dxf') {
    const { parseDxfPlan } = await import('./dxf');
    const dxf = parseDxfPlan(await file.text());
    return { kind: 'dxf', name: baseName(file.name), file, pageCount: 1, dxf };
  }
  throw new UnsupportedPlanError('format');
}

export async function candidatesFor(
  plan: AnalyzedPlan,
  prefixes: string,
  selectedBlocks: string[],
  selectedShapes: string[] = [],
): Promise<PlanCandidate[]> {
  if (plan.dxf) {
    const { dxfCandidates } = await import('./dxf');
    return dxfCandidates(plan.dxf, selectedBlocks, prefixes);
  }
  const texts = plan.texts ?? [];
  return dedupeCandidates([
    ...labelsFromPatterns(texts, selectedShapes),
    ...labelsFromTexts(texts, prefixes),
  ]);
}

export interface ImportSummary {
  planId: number;
  created: number;
  linked: number;
  autoNamed: number;
  alreadyPlaced: number;
}

export function planLocation(
  planName: string,
  page: number,
  pageCount: number,
  place?: string,
): string {
  const planPart = pageCount > 1 ? `${planName} · ${tGlobal('plan.pageShort', { page })}` : planName;
  return place ? `${tGlobal('plan.near', { place })} · ${planPart}` : planPart;
}

/** Texte eines Plans (für Ortsnamen), je Plan zwischengespeichert. */
const textCache = new Map<number, Promise<PositionedText[]>>();

export function planTexts(plan: Plan): Promise<PositionedText[]> {
  if (plan.id == null) return Promise.resolve([]);
  let cached = textCache.get(plan.id);
  if (!cached) {
    cached = (async () => {
      if (plan.kind === 'dxf') {
        const { parseDxfPlan } = await import('./dxf');
        return parseDxfPlan(await plan.file.text()).texts.map((t) => ({ ...t, page: 1 }));
      }
      const doc = await openPdf(plan.file);
      try {
        return await extractPdfTexts(doc);
      } finally {
        await doc.loadingTask.destroy();
      }
    })().catch(() => []);
    textCache.set(plan.id, cached);
  }
  return cached;
}

/** Erkennt Lautsprecher-Bezeichnungen, damit sie nicht als Ortsname gelten. */
function labelMatcher(names: string[]): (text: string) => boolean {
  const keys = new Set(names.map(labelKey));
  return (text) => keys.has(labelKey(text)) || /\bLS\b|\/LS\//i.test(text);
}

/**
 * Speichert den Plan und übernimmt die Kandidaten:
 * vorhandene Lautsprecher (gleiche Bezeichnung) bekommen ihre Position,
 * neue werden angelegt, unbeschriftete automatisch nummeriert.
 */
export async function importPlan(
  projectId: number,
  analyzed: AnalyzedPlan,
  planName: string,
  candidates: PlanCandidate[],
  prefix: string,
): Promise<ImportSummary> {
  const name = planName.trim() || analyzed.name;
  const planId = await addPlan({
    projectId,
    name,
    kind: analyzed.kind,
    file: analyzed.file,
    svg: analyzed.dxf?.svg,
    pageCount: analyzed.pageCount,
    createdAt: new Date().toISOString(),
  });
  const existing = await getSpeakersForProject(projectId);
  const byKey = new Map<string, Speaker>(existing.map((s) => [labelKey(s.name), s]));
  const named = assignAutoNames(candidates, existing.map((s) => s.name), prefix);
  const summary: ImportSummary = { planId, created: 0, linked: 0, autoNamed: 0, alreadyPlaced: 0 };
  const now = new Date().toISOString();
  const texts: PositionedText[] =
    analyzed.texts ?? analyzed.dxf?.texts.map((t) => ({ ...t, page: 1 })) ?? [];
  const isLabel = labelMatcher([...existing.map((s) => s.name), ...named.map((c) => c.label)]);
  for (const c of named) {
    const position = { planId, page: c.page, x: c.x, y: c.y };
    const match = byKey.get(labelKey(c.label));
    if (match?.id != null) {
      if (match.position) {
        summary.alreadyPlaced++;
      } else {
        await setSpeakerPosition(match.id, position);
        summary.linked++;
      }
      continue;
    }
    await addSpeaker({
      projectId,
      name: c.label,
      location: planLocation(
        name,
        c.page,
        analyzed.pageCount,
        nearestPlaceName(texts, c.page, c.x, c.y, isLabel),
      ),
      position,
      createdAt: now,
    });
    summary.created++;
    if (c.autoNamed) summary.autoNamed++;
  }
  return summary;
}

/** Mehrere neue Lautsprecher an Positionen (z. B. gefundene Symbole) – in Lesereihenfolge nummeriert. */
export async function addSpeakersOnPlan(
  projectId: number,
  plan: Plan,
  page: number,
  points: Array<{ x: number; y: number }>,
  prefix: string,
): Promise<number> {
  const existing = await getSpeakersForProject(projectId);
  const named = assignAutoNames(
    points.map((p) => ({ page, x: p.x, y: p.y, source: 'manual' as const })),
    existing.map((s) => s.name),
    prefix,
  );
  const now = new Date().toISOString();
  const texts = await planTexts(plan);
  const isLabel = labelMatcher([...existing.map((s) => s.name), ...named.map((c) => c.label)]);
  for (const c of named) {
    await addSpeaker({
      projectId,
      name: c.label,
      location: planLocation(plan.name, page, plan.pageCount, nearestPlaceName(texts, page, c.x, c.y, isLabel)),
      position: { planId: plan.id!, page, x: c.x, y: c.y },
      createdAt: now,
    });
  }
  return named.length;
}

/** Neuer Lautsprecher per Antippen am Plan – automatisch nummeriert. */
export async function addSpeakerOnPlan(
  projectId: number,
  plan: Plan,
  page: number,
  x: number,
  y: number,
  prefix: string,
): Promise<number> {
  const existing = await getSpeakersForProject(projectId);
  const [named] = assignAutoNames(
    [{ page, x, y, source: 'manual' }],
    existing.map((s) => s.name),
    prefix,
  );
  const texts = await planTexts(plan);
  const isLabel = labelMatcher([...existing.map((s) => s.name), named.label]);
  return addSpeaker({
    projectId,
    name: named.label,
    location: planLocation(plan.name, page, plan.pageCount, nearestPlaceName(texts, page, x, y, isLabel)),
    position: { planId: plan.id!, page, x, y },
    createdAt: new Date().toISOString(),
  });
}
