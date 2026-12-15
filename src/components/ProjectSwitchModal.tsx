import { useEffect, useState } from 'react';
import { activateProject, deleteProject, getSessionsForProject } from '../db';
import { useT } from '../i18n';
import { formatDateDmy } from '../lib/download';
import type { Project } from '../types';

interface Props {
  projects: Project[];
  activeProjectId?: number;
  onClose: () => void;
  onChanged: () => void;
}

export function ProjectSwitchModal({ projects, activeProjectId, onClose, onChanged }: Props) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const [lastDates, setLastDates] = useState<Record<number, string>>({});

  useEffect(() => {
    void Promise.all(
      projects.map(async (p) => {
        const sessions = await getSessionsForProject(p.id!);
        return [p.id!, sessions[0]?.createdAt] as const;
      }),
    ).then((entries) => {
      const map: Record<number, string> = {};
      for (const [id, date] of entries) if (date) map[id] = formatDateDmy(date);
      setLastDates(map);
    });
  }, [projects]);

  const q = query.trim().toLowerCase();
  const visible = projects.filter(
    (p) => !q || p.name.toLowerCase().includes(q) || (p.site ?? '').toLowerCase().includes(q),
  );

  async function handleOpen(id: number) {
    await activateProject(id);
    onChanged();
    onClose();
  }

  async function handleDelete(project: Project) {
    if (!confirm(t('projects.deleteConfirm', { name: project.name }))) return;
    await deleteProject(project.id!);
    onChanged();
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{t('projects.switchTitle')}</h2>
        {projects.length > 5 && (
          <div className="form-group">
            <input placeholder={t('projects.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        )}
        {visible.map((p) => (
          <div key={p.id} className="list-item">
            <div className="list-item-info">
              <strong>
                {p.name}
                {p.id === activeProjectId ? ` (${t('common.active')})` : ''}
              </strong>
              {p.site && <small>{p.site}</small>}
              {lastDates[p.id!] && <small>{t('projects.lastInspection', { date: lastDates[p.id!] })}</small>}
            </div>
            <div className="btn-row btn-row--inline">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={p.id === activeProjectId}
                onClick={() => void handleOpen(p.id!)}
              >
                {t('projects.open')}
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void handleDelete(p)}>
                ✕
              </button>
            </div>
          </div>
        ))}
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          {t('importModal.close')}
        </button>
      </div>
    </div>
  );
}
