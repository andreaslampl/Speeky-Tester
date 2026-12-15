import {
  getAppSettings,
  getMeasurementsForSession,
  getPlansForProject,
  getProject,
  getSession,
  getSpeakersForProject,
  saveAppSettings,
} from '../db';
import { tGlobal } from '../i18n';
import { formatDateDmy, safeFilename } from '../lib/download';
import { storeAndDownload } from '../lib/reports';
import type { MaintenanceDefect, Report } from '../types';
import { fitToRows, newId } from './model';

/**
 * Füllt die hinterlegte Vorlage mit Projekt-Kopfdaten und dem Protokoll der Prüfung,
 * hängt auf Wunsch Messprotokoll und Pläne mit Prüfvermerk an, speichert den Bericht
 * im Projekt und lädt ihn herunter.
 */
export async function createMaintenanceReport(sessionId: number): Promise<Report> {
  const session = await getSession(sessionId);
  if (!session?.maintenance) throw new Error(tGlobal('export.sessionNotFound'));
  const settings = await getAppSettings();
  if (!settings.maintenanceTemplate) throw new Error(tGlobal('maintenance.noTemplate'));
  const project = await getProject(session.projectId);
  const protocol = session.maintenance;

  const appendices: ArrayBuffer[] = [];
  if (protocol.appendMeasurements) {
    const [{ buildExportData }, { buildPdf }] = await Promise.all([
      import('../export/buildExportData'),
      import('../export/pdf'),
    ]);
    appendices.push(await buildPdf(await buildExportData(sessionId)).arrayBuffer());
  }
  if (protocol.appendPlans) {
    const [{ buildStampedPlan }, plans, speakers, measurements] = await Promise.all([
      import('../plans/exportPlan'),
      getPlansForProject(session.projectId),
      getSpeakersForProject(session.projectId),
      getMeasurementsForSession(sessionId),
    ]);
    const subtitle = `${project?.name ?? ''} · ${session.name}`;
    for (const plan of plans) {
      const blob = await buildStampedPlan(plan, speakers, measurements, subtitle);
      appendices.push(await blob.arrayBuffer());
    }
  }

  const overflowNote = (rest: number, key: string): string => tGlobal(key, { count: rest });
  const defects = fitToRows<MaintenanceDefect>(
    protocol.defects.filter((d) => d.text.trim()),
    (rest) => ({ id: newId(), text: overflowNote(rest, 'maintenance.moreDefects') }),
  );
  const hints = fitToRows(
    protocol.hints.filter((h) => h.trim()),
    (rest) => overflowNote(rest, 'maintenance.moreHints'),
  );

  const { fillMaintenancePdf } = await import('./pdfForm');
  const bytes = await fillMaintenancePdf(await settings.maintenanceTemplate.arrayBuffer(), {
    siteName: project?.name ?? '',
    header: project?.maintenance ?? {},
    protocol,
    defects,
    hints,
    appendices,
  });

  if (protocol.expertName && protocol.expertName !== settings.expertName) {
    await saveAppSettings({ ...settings, expertName: protocol.expertName });
  }

  const date = formatDateDmy(protocol.date);
  const filename = `${[tGlobal('maintenance.filename'), project?.name ?? '', date]
    .map(safeFilename)
    .join('_')}.pdf`;
  return storeAndDownload({
    kind: 'maintenance',
    blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }),
    filename,
    sessionId,
    projectId: session.projectId,
  });
}
