import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  activateProject,
  createSession,
  deleteSession,
  getAllProjects,
  getMeasurementsForSession,
  getSessionsForProject,
  getSpeakersForProject,
  setActiveSessionId,
} from '../db';
import { useSession } from '../hooks/useSession';
import { fmtDateTime, useT } from '../i18n';
import type { ProjectCounts, ProjectFile } from '../lib/projectTransfer';
import { downloadBlob, formatDateDmy } from '../lib/download';
import { downloadBackup } from '../lib/backup';
import { getStorageInfo } from '../lib/storage';
import { ProjectModal } from '../components/ProjectModal';
import { ProjectSwitchModal } from '../components/ProjectSwitchModal';
import { ReportsList } from '../components/ReportsList';
import type { Project, TestSession } from '../types';

interface InspectionStats {
  tested: number;
  pass: number;
  fail: number;
  adhoc: number;
}

export function DashboardPage() {
  const { t } = useT();
  const { session, project, refresh } = useSession();
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<TestSession[]>([]);
  const [stats, setStats] = useState<Record<number, InspectionStats>>({});
  const [speakerCount, setSpeakerCount] = useState(0);
  const [persisted, setPersisted] = useState(true);
  const [modal, setModal] = useState<'none' | 'new' | 'edit' | 'switch'>('none');
  const [transferMsg, setTransferMsg] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [sameProject, setSameProject] = useState<{
    data: ProjectFile;
    targetId: number;
    name: string;
    here: ProjectCounts;
    file: ProjectCounts;
  } | null>(null);

  const load = useCallback(async () => {
    setProjects(await getAllProjects());
    if (!project?.id) return;
    const [list, speakers] = await Promise.all([
      getSessionsForProject(project.id),
      getSpeakersForProject(project.id),
    ]);
    setSessions(list);
    setSpeakerCount(speakers.length);
    const entries = await Promise.all(
      list.map(async (s) => {
        const m = await getMeasurementsForSession(s.id!);
        const listM = m.filter((x) => x.speakerId != null);
        return [
          s.id!,
          {
            tested: new Set(listM.map((x) => x.speakerId)).size,
            pass: listM.filter((x) => x.status === 'pass').length,
            fail: listM.filter((x) => x.status === 'fail').length,
            adhoc: m.length - listM.length,
          },
        ] as const;
      }),
    );
    setStats(Object.fromEntries(entries));
    setPersisted((await getStorageInfo()).persisted);
  }, [project?.id]);

  useEffect(() => {
    void load();
  }, [load, session?.id]);

  async function changed() {
    await refresh();
    await load();
  }

  async function shareProject() {
    if (!project?.id) return;
    setTransferBusy(true);
    setTransferMsg(t('projects.exporting'));
    try {
      const { buildProjectFile, shareOrDownload } = await import('../lib/projectTransfer');
      const file = await buildProjectFile(project.id);
      await shareOrDownload(file, downloadBlob);
      setTransferMsg(t('projects.exported', { name: file.name }));
    } catch (e) {
      setTransferMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setTransferBusy(false);
    }
  }

  async function importProjectFile(file: File) {
    setTransferBusy(true);
    setTransferMsg(t('projects.importing'));
    try {
      const { importProject, parseProjectFile, findSameProject, countProject, countFile } = await import(
        '../lib/projectTransfer'
      );
      let data;
      try {
        data = parseProjectFile(await file.text());
      } catch (e) {
        setTransferMsg(t((e as Error).message === 'newer' ? 'projects.importNewer' : 'projects.importInvalid'));
        return;
      }
      const same = await findSameProject(data);
      if (same?.id != null) {
        setSameProject({
          data,
          targetId: same.id,
          name: same.name,
          here: await countProject(same.id),
          file: countFile(data),
        });
        setTransferMsg('');
        return;
      }
      const result = await importProject(data);
      await activateProject(result.projectId);
      await changed();
      setTransferMsg(t('projects.imported', { name: result.name }));
    } catch (e) {
      setTransferMsg(`${t('projects.importFailed')}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTransferBusy(false);
    }
  }

  async function resolveSameProject(choice: 'update' | 'copy' | 'cancel') {
    const pending = sameProject;
    setSameProject(null);
    if (!pending || choice === 'cancel') return;
    setTransferBusy(true);
    setTransferMsg(t('projects.importing'));
    try {
      const { importProject, replaceProject } = await import('../lib/projectTransfer');
      const result =
        choice === 'update' ? await replaceProject(pending.data, pending.targetId) : await importProject(pending.data, true);
      await activateProject(result.projectId);
      await changed();
      setTransferMsg(t(choice === 'update' ? 'projects.updated' : 'projects.imported', { name: result.name }));
    } catch (e) {
      setTransferMsg(`${t('projects.importFailed')}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTransferBusy(false);
    }
  }

  async function startInspection() {
    if (!project?.id) return;
    const id = await createSession(project.id);
    await setActiveSessionId(id);
    await changed();
  }

  async function removeInspection(s: TestSession) {
    if (!confirm(t('inspections.deleteConfirm', { name: s.name }))) return;
    await deleteSession(s.id!);
    if (s.id === session?.id) await setActiveSessionId(null);
    await changed();
  }

  if (!session || !project) return <p>{t('common.loadingSession')}</p>;
  const active = stats[session.id!];

  return (
    <>
      <div className="card">
        <h2>{project.name}</h2>
        {project.site && <p className="hint">{project.site}</p>}
        <p className="hint">{t('projects.speakerCount', { count: speakerCount })}</p>
        <div className="btn-row">
          <button type="button" className="btn btn-secondary" onClick={() => setModal('switch')}>
            {t('projects.switchButton', { count: projects.length })}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setModal('new')}>
            {t('projects.newButton')}
          </button>
        </div>
        <button type="button" className="btn btn-secondary" onClick={() => setModal('edit')}>
          {t('projects.editButton')}
        </button>
        <div className="btn-row">
          <button type="button" className="btn btn-secondary" disabled={transferBusy} onClick={() => void shareProject()}>
            {t('projects.shareButton')}
          </button>
          <label className={`btn btn-secondary${transferBusy ? ' disabled' : ''}`}>
            {t('projects.importButton')}
            <input
              type="file"
              accept=".json,application/json"
              hidden
              disabled={transferBusy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importProjectFile(file);
              }}
            />
          </label>
        </div>
        <p className="hint">{transferMsg || t('projects.transferHint')}</p>
      </div>

      {sameProject && (
        <div className="card warning-card">
          <h3>{t('projects.sameTitle')}</h3>
          <p>{t('projects.sameText', { name: sameProject.name, date: fmtDateTime(sameProject.data.exportedAt) })}</p>
          <p className="hint">
            {t('projects.sameCounts', {
              here: t('projects.countsLine', { ...sameProject.here }),
              file: t('projects.countsLine', { ...sameProject.file }),
            })}
          </p>
          {sameProject.file.measurements < sameProject.here.measurements && <p>{t('projects.sameFewer')}</p>}
          <button type="button" className="btn btn-primary" onClick={() => void resolveSameProject('update')}>
            {t('projects.updateButton')}
          </button>
          <div className="btn-row">
            <button type="button" className="btn btn-secondary" onClick={() => void resolveSameProject('copy')}>
              {t('projects.copyButton')}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void resolveSameProject('cancel')}>
              {t('projects.cancelImport')}
            </button>
          </div>
        </div>
      )}

      {!persisted && (
        <div className="card warning-card">
          <h3>{t('storage.warnTitle')}</h3>
          <p className="hint">{t('storage.warnText')}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void downloadBackup()}>
            {t('backup.download')}
          </button>
        </div>
      )}

      <div className="card">
        <h2>{t('inspections.heading')}</h2>
        {sessions.map((s) => {
          const st = stats[s.id!];
          const isActive = s.id === session.id;
          return (
            <div key={s.id} className={`list-item${isActive ? ' list-item--active' : ''}`}>
              <div className="list-item-info">
                <strong>
                  {s.name}
                  {isActive ? ` (${t('common.active')})` : ''}
                </strong>
                <small>
                  {formatDateDmy(s.createdAt)}
                  {st &&
                    ` · ${t('inspections.stats', { tested: st.tested, total: speakerCount, pass: st.pass, fail: st.fail })}`}
                </small>
              </div>
              <div className="btn-row btn-row--inline">
                {!isActive && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={async () => {
                      await setActiveSessionId(s.id!);
                      await changed();
                    }}
                  >
                    {t('inspections.open')}
                  </button>
                )}
                <button type="button" className="btn btn-danger" onClick={() => void removeInspection(s)}>
                  ✕
                </button>
              </div>
            </div>
          );
        })}
        <button type="button" className="btn btn-primary" onClick={() => void startInspection()}>
          {t('inspections.new')}
        </button>
        <p className="hint">{t('inspections.newHint')}</p>
      </div>

      <div className="card">
        <h2>{t('dashboard.progress')}</h2>
        <div className="stat-grid">
          <div className="stat">
            <strong>
              {active?.tested ?? 0}/{speakerCount}
            </strong>
            <span>{t('dashboard.list')}</span>
          </div>
          <div className="stat">
            <strong>{active?.pass ?? 0}</strong>
            <span>{t('dashboard.passed')}</span>
          </div>
          <div className="stat">
            <strong>{active?.fail ?? 0}</strong>
            <span>{t('dashboard.failed')}</span>
          </div>
        </div>
        <p className="hint" style={{ marginTop: '0.5rem' }}>
          {t('dashboard.adhocCount', { count: active?.adhoc ?? 0 })}
        </p>
      </div>

      <Link to="/measure" className="btn btn-primary">
        {t('dashboard.measureList')}
      </Link>
      <Link to="/plan" className="btn btn-secondary">
        {t('dashboard.openPlan')}
      </Link>
      <Link to="/measure?mode=adhoc" className="btn btn-secondary">
        {t('dashboard.measureAdhoc')}
      </Link>

      <div className="card">
        <h2>{t('reports.heading')}</h2>
        <p className="hint">{t('reports.hint')}</p>
        <ReportsList projectId={project.id!} sessions={sessions} />
      </div>

      {modal === 'new' && <ProjectModal projects={projects} onClose={() => setModal('none')} onSaved={() => void changed()} />}
      {modal === 'edit' && (
        <ProjectModal project={project} projects={projects} onClose={() => setModal('none')} onSaved={() => void changed()} />
      )}
      {modal === 'switch' && (
        <ProjectSwitchModal
          projects={projects}
          activeProjectId={project.id}
          onClose={() => setModal('none')}
          onChanged={() => void changed()}
        />
      )}
    </>
  );
}
