import { useCallback, useEffect, useState } from 'react';
import { deleteReport, getReportsForProject } from '../db';
import { fmtDateTime, useT } from '../i18n';
import { downloadBlob } from '../lib/download';
import type { Report, TestSession } from '../types';

interface Props {
  projectId: number;
  /** Nur Berichte dieser Prüfung zeigen. */
  sessionId?: number;
  sessions?: TestSession[];
  /** Ändert sich, wenn neu geladen werden soll (z. B. nach einem Export). */
  reloadKey?: number;
}

export function ReportsList({ projectId, sessionId, sessions, reloadKey }: Props) {
  const { t } = useT();
  const [reports, setReports] = useState<Report[]>([]);

  const load = useCallback(async () => {
    const all = await getReportsForProject(projectId);
    setReports(sessionId != null ? all.filter((r) => r.sessionId === sessionId) : all);
  }, [projectId, sessionId]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  async function handleDelete(report: Report) {
    if (!confirm(t('reports.deleteConfirm', { name: report.filename }))) return;
    await deleteReport(report.id!);
    await load();
  }

  if (reports.length === 0) return <p className="hint">{t('reports.empty')}</p>;

  return (
    <>
      {reports.map((r) => {
        const session = sessions?.find((s) => s.id === r.sessionId);
        return (
          <div key={r.id} className="list-item">
            <div className="list-item-info">
              <strong>{t(`reports.kind.${r.kind}`)}</strong>
              <small>{r.filename}</small>
              <small>
                {fmtDateTime(r.createdAt)}
                {session && sessionId == null ? ` · ${session.name}` : ''}
              </small>
            </div>
            <div className="btn-row btn-row--inline">
              <button type="button" className="btn btn-secondary" onClick={() => downloadBlob(r.blob, r.filename)}>
                {t('reports.download')}
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void handleDelete(r)}>
                ✕
              </button>
            </div>
          </div>
        );
      })}
    </>
  );
}
