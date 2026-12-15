import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  addSpeaker,
  deleteSpeaker,
  getSpeakersForProject,
  updateSpeaker,
} from '../db';
import { useSession } from '../hooks/useSession';
import { useT } from '../i18n';
import type { Speaker } from '../types';
import { ImportModal } from '../components/ImportModal';

export function SpeakersPage() {
  const { t } = useT();
  const { project } = useSession();
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editing, setEditing] = useState<Speaker | null>(null);
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    setSpeakers(project?.id ? await getSpeakersForProject(project.id) : []);
  }, [project?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  function resetForm() {
    setName('');
    setLocation('');
    setNote('');
    setEditing(null);
    setShowForm(false);
  }

  function startEdit(speaker: Speaker) {
    setEditing(speaker);
    setName(speaker.name);
    setLocation(speaker.location);
    setNote(speaker.note ?? '');
    setShowForm(true);
  }

  async function handleSave() {
    if (!name.trim() || !project?.id) return;
    if (editing?.id) {
      await updateSpeaker({
        ...editing,
        name: name.trim(),
        location: location.trim(),
        note: note.trim() || undefined,
      });
    } else {
      await addSpeaker({
        projectId: project.id,
        name: name.trim(),
        location: location.trim(),
        note: note.trim() || undefined,
        createdAt: new Date().toISOString(),
      });
    }
    resetForm();
    await load();
  }

  async function handleCopy(speaker: Speaker) {
    if (!project?.id) return;
    const suffix = t('speakers.copySuffix');
    const re = new RegExp(`\\s*\\(${suffix}(?:\\s*\\d+)?\\)\\s*$`);
    const baseName = speaker.name.replace(re, '');
    const existingNames = speakers
      .map((s) => s.name)
      .filter((n) => n.startsWith(baseName));
    let copyName = `${baseName} (${suffix})`;
    if (existingNames.includes(copyName)) {
      let i = 2;
      while (existingNames.includes(`${baseName} (${suffix} ${i})`)) i++;
      copyName = `${baseName} (${suffix} ${i})`;
    }
    await addSpeaker({
      projectId: project.id,
      name: copyName,
      location: speaker.location,
      note: speaker.note,
      createdAt: new Date().toISOString(),
    });
    await load();
  }

  async function handleDelete(id: number) {
    if (!confirm(t('speakers.deleteConfirm'))) return;
    await deleteSpeaker(id);
    await load();
  }

  if (!project) return <p>{t('common.loadingSession')}</p>;

  const q = query.trim().toLowerCase();
  const visible = speakers.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || s.location.toLowerCase().includes(q),
  );

  return (
    <>
      <div className="card">
        <h2>{project.name}</h2>
        {project.site && <p className="hint">{project.site}</p>}
        <p className="hint">{t('speakers.projectHint')}</p>
      </div>

      <div className="btn-row">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            resetForm();
            setShowForm(true);
          }}
        >
          {t('speakers.add')}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setShowImport(true)}
        >
          {t('speakers.import')}
        </button>
      </div>
      <Link to="/plan" className="btn btn-secondary">
        {t('speakers.fromPlan')}
      </Link>

      {showForm && (
        <div className="card">
          <h2>{editing ? t('speakers.editTitle') : t('speakers.newTitle')}</h2>
          <div className="form-group">
            <label>{t('speakers.nameId')}</label>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="form-group">
            <label>{t('speakers.location')}</label>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label>{t('speakers.note')}</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={() => void handleSave()}>
              {t('common.save')}
            </button>
            <button type="button" className="btn btn-secondary" onClick={resetForm}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="card">
        <h2>{t('speakers.list', { count: speakers.length })}</h2>
        {speakers.length > 8 && (
          <div className="form-group">
            <input
              placeholder={t('speakers.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        )}
        {speakers.length === 0 ? (
          <div className="empty-state">{t('speakers.empty')}</div>
        ) : (
          visible.map((s) => (
            <div key={s.id} className="list-item">
              <div className="list-item-info">
                <strong>
                  {s.name}
                  {s.position && (
                    <span className="badge badge-pending" style={{ marginLeft: '0.4rem' }}>
                      {t('speakers.onPlan')}
                    </span>
                  )}
                </strong>
                <small>{s.location}</small>
                {s.note && <small>{s.note}</small>}
              </div>
              <div className="btn-row btn-row--icons">
                <button
                  type="button"
                  className="btn btn-secondary"
                  title={t('speakers.copyTitle')}
                  aria-label={t('speakers.copyTitle')}
                  onClick={() => void handleCopy(s)}
                >
                  ⧉
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  title={t('common.edit')}
                  onClick={() => startEdit(s)}
                >
                  ✎
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  title={t('common.delete')}
                  onClick={() => void handleDelete(s.id!)}
                >
                  ✕
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {showImport && (
        <ImportModal
          projectId={project.id!}
          onClose={() => setShowImport(false)}
          onImported={() => {
            setShowImport(false);
            void load();
          }}
        />
      )}
    </>
  );
}
