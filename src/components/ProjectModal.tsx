import { useState } from 'react';
import { createProject, setActiveSessionId, updateProject } from '../db';
import { fmtDateNow, useT } from '../i18n';
import type { Project } from '../types';

interface Props {
  /** Bestehendes Projekt bearbeiten – sonst neues anlegen. */
  project?: Project;
  projects: Project[];
  onClose: () => void;
  onSaved: () => void;
}

export function ProjectModal({ project, projects, onClose, onSaved }: Props) {
  const { t } = useT();
  const [name, setName] = useState(project?.name ?? '');
  const [site, setSite] = useState(project?.site ?? '');
  const [copyFromId, setCopyFromId] = useState<number | ''>('');
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    setSaving(true);
    try {
      if (project?.id) {
        await updateProject({
          ...project,
          name: name.trim() || project.name,
          site: site.trim() || undefined,
        });
      } else {
        const { sessionId } = await createProject(
          name.trim() || t('projects.defaultName', { date: fmtDateNow() }),
          site,
          copyFromId === '' ? undefined : copyFromId,
        );
        await setActiveSessionId(sessionId);
      }
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{project ? t('projects.editTitle') : t('projects.createTitle')}</h2>
        <div className="form-group">
          <label>{t('projects.nameLabel')}</label>
          <input
            placeholder={t('projects.namePlaceholder')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </div>
        <div className="form-group">
          <label>{t('sessions.siteLabel')}</label>
          <input
            placeholder={t('sessions.sitePlaceholder')}
            value={site}
            onChange={(e) => setSite(e.target.value)}
          />
        </div>
        {!project && projects.length > 0 && (
          <div className="form-group">
            <label>{t('projects.copyFrom')}</label>
            <select
              value={copyFromId}
              onChange={(e) => setCopyFromId(e.target.value ? Number(e.target.value) : '')}
            >
              <option value="">{t('sessions.copyNone')}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <p className="hint">{t('projects.copyHint')}</p>
          </div>
        )}
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void handleSave()}>
          {project ? t('common.save') : saving ? t('sessions.creating') : t('projects.create')}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}
