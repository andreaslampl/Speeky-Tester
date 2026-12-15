import { addReport } from '../db';
import { tGlobal } from '../i18n';
import type { Report, ReportKind } from '../types';
import { downloadBlob, safeFilename } from './download';

export type TableReportKind = Exclude<ReportKind, 'plan' | 'maintenance'>;

const EXTENSIONS: Record<ReportKind, string> = {
  pdf: 'pdf',
  docx: 'docx',
  xlsx: 'xlsx',
  csv: 'csv',
  plan: 'pdf',
  maintenance: 'pdf',
};

export function reportFilename(
  kind: ReportKind,
  projectName: string,
  sessionName: string,
  extra?: string,
): string {
  const parts = [projectName, sessionName, extra ?? tGlobal('export.filenameSuffix')];
  return `${parts.map(safeFilename).join('_')}.${EXTENSIONS[kind]}`;
}

/**
 * Erzeugt einen Tabellen-Bericht der Prüfung, speichert ihn im Projekt
 * und lädt ihn herunter. Die Export-Bibliotheken werden erst hier geladen.
 */
export async function createTableReport(
  kind: TableReportKind,
  sessionId: number,
): Promise<Report> {
  const { buildExportData } = await import('../export/buildExportData');
  const data = await buildExportData(sessionId);
  let blob: Blob;
  if (kind === 'pdf') {
    blob = (await import('../export/pdf')).buildPdf(data);
  } else if (kind === 'docx') {
    blob = await (await import('../export/docx')).buildDocx(data);
  } else if (kind === 'xlsx') {
    blob = (await import('../export/xlsx')).buildXlsx(data);
  } else {
    blob = (await import('../export/csv')).buildCsvBlob(data);
  }
  return storeAndDownload({
    kind,
    blob,
    filename: reportFilename(kind, data.projectName, data.sessionName),
    sessionId,
    projectId: data.projectId,
  });
}

export async function storeAndDownload(input: {
  kind: ReportKind;
  blob: Blob;
  filename: string;
  sessionId: number;
  projectId: number;
}): Promise<Report> {
  const report: Omit<Report, 'id'> = { ...input, createdAt: new Date().toISOString() };
  const id = await addReport(report);
  downloadBlob(input.blob, input.filename);
  return { ...report, id };
}
