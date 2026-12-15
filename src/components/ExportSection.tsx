import { useEffect, useState } from 'react';
import { getPlansForProject } from '../db';
import { useSession } from '../hooks/useSession';
import { useT } from '../i18n';
import { createTableReport, type TableReportKind } from '../lib/reports';
import { createPlanReport } from '../plans/exportPlan';
import type { Plan } from '../types';
import { ReportsList } from './ReportsList';

const TABLE_KINDS: Array<{ kind: TableReportKind; key: string; busyKey: string }> = [
  { kind: 'pdf', key: 'export.asPdf', busyKey: 'export.creatingPdf' },
  { kind: 'docx', key: 'export.asWord', busyKey: 'export.creatingWord' },
  { kind: 'xlsx', key: 'export.asExcel', busyKey: 'export.creatingExcel' },
  { kind: 'csv', key: 'export.asCsv', busyKey: 'export.creatingCsv' },
];

export function ExportSection() {
  const { t } = useT();
  const { session, project } = useSession();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (project?.id) void getPlansForProject(project.id).then(setPlans);
  }, [project?.id]);

  async function run(key: string, task: () => Promise<unknown>) {
    setError('');
    setLoading(key);
    try {
      await task();
      setReloadKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('export.failed'));
    } finally {
      setLoading('');
    }
  }

  if (!session?.id || !project?.id) return null;
  const sessionId = session.id;

  return (
    <>
      <div className="card">
        <h2>{t('protocol.exportHeading')}</h2>
        <p className="hint">{t('export.hint')}</p>
        {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
        {TABLE_KINDS.map(({ kind, key, busyKey }, i) => (
          <button
            key={kind}
            type="button"
            className={`btn ${i === 0 ? 'btn-primary' : 'btn-secondary'}`}
            disabled={!!loading}
            onClick={() => void run(kind, () => createTableReport(kind, sessionId))}
          >
            {loading === kind ? t(busyKey) : t(key)}
          </button>
        ))}
        {plans.map((plan) => (
          <button
            key={plan.id}
            type="button"
            className="btn btn-secondary"
            disabled={!!loading}
            onClick={() =>
              void run(`plan-${plan.id}`, () => createPlanReport(plan, sessionId))
            }
          >
            {loading === `plan-${plan.id}` ? t('plan.exporting') : t('export.asPlan', { name: plan.name })}
          </button>
        ))}
      </div>
      <div className="card">
        <h2>{t('reports.sessionHeading')}</h2>
        <ReportsList projectId={project.id} sessionId={sessionId} reloadKey={reloadKey} />
      </div>
    </>
  );
}
