import {
  getMeasurementsForSession,
  getProject,
  getSession,
  getSpeakersForProject,
} from '../db';
import { tGlobal } from '../i18n';
import { formatDateDmy } from '../lib/download';
import { reportFilename, storeAndDownload } from '../lib/reports';
import type { Measurement, Plan, Report, Speaker } from '../types';
import {
  stampDxfPlan,
  stampPdfPlan,
  type MarkerStatus,
  type StampMarker,
  type StampTexts,
} from './stamp';

export function stampTexts(): StampTexts {
  return {
    checkedOn: (date) => tGlobal('plan.checkedOn', { date }),
    legendTitle: tGlobal('plan.legendTitle'),
    status: {
      pass: tGlobal('status.pass'),
      fail: tGlobal('status.fail'),
      inconclusive: tGlobal('status.inconclusive'),
      untested: tGlobal('plan.untested'),
    },
  };
}

/** Status und Prüfdatum je Lautsprecher in einer Prüfung. */
export function markerStateFor(
  speaker: Speaker,
  measurements: Measurement[],
): { status: MarkerStatus; date?: string } {
  const m = measurements.find((x) => x.speakerId === speaker.id);
  return m ? { status: m.status, date: formatDateDmy(m.timestamp) } : { status: 'untested' };
}

export function markersForPlan(
  plan: Plan,
  speakers: Speaker[],
  measurements: Measurement[],
): StampMarker[] {
  return speakers
    .filter((s) => s.position?.planId === plan.id)
    .map((s) => ({
      page: s.position!.page,
      x: s.position!.x,
      y: s.position!.y,
      label: s.name,
      ...markerStateFor(s, measurements),
    }));
}

/** Plan mit Prüfvermerk als PDF (ohne Speichern). */
export async function buildStampedPlan(
  plan: Plan,
  speakers: Speaker[],
  measurements: Measurement[],
  subtitle: string,
): Promise<Blob> {
  const markers = markersForPlan(plan, speakers, measurements);
  return plan.kind === 'pdf'
    ? stampPdfPlan(plan.file, markers, stampTexts(), subtitle)
    : stampDxfPlan(plan.svg ?? '', markers, stampTexts(), subtitle);
}

/** Plan mit Prüfvermerk erzeugen, im Projekt speichern und herunterladen. */
export async function createPlanReport(plan: Plan, sessionId: number): Promise<Report> {
  const session = await getSession(sessionId);
  if (!session) throw new Error(tGlobal('export.sessionNotFound'));
  const [project, speakers, measurements] = await Promise.all([
    getProject(session.projectId),
    getSpeakersForProject(session.projectId),
    getMeasurementsForSession(sessionId),
  ]);
  const blob = await buildStampedPlan(plan, speakers, measurements, `${project?.name ?? ''} · ${session.name}`);
  return storeAndDownload({
    kind: 'plan',
    blob,
    filename: reportFilename('plan', project?.name ?? '', session.name, plan.name),
    sessionId,
    projectId: session.projectId,
  });
}
