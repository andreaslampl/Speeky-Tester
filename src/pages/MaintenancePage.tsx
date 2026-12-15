import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  getAppSettings,
  getMeasurementsForSession,
  getPlansForProject,
  getSessionsForProject,
  getSpeakersForProject,
  saveProjectMaintenance,
  saveSessionMaintenance,
} from '../db';
import { MaintenanceTemplateCard } from '../components/MaintenanceTemplateCard';
import { useSession } from '../hooks/useSession';
import { useT } from '../i18n';
import {
  applyMeasurements,
  FORM_LIST_ROWS,
  isResolvedDefect,
  MAINTENANCE_ROWS,
  newId,
  protocolFromPrevious,
  SPEAKER_ROW,
  summarizeSpeakers,
  type SpeakerSummary,
} from '../maintenance/model';
import type {
  CheckState,
  MaintenanceDefect,
  MaintenanceHeader,
  MaintenanceProtocol,
  MaintenanceRow,
} from '../types';

const STATES: CheckState[] = ['J', 'N', 'NV'];
const HEADER_KEYS: (keyof MaintenanceHeader)[] = [
  'equipmentNumber',
  'contractNumber',
  'siteNumber',
  'siteName2',
  'street',
  'city',
  'contactName',
  'phone',
  'mail',
  'panelType',
];

/** Speichert verzögert, damit nicht jeder Tastendruck in die Datenbank geht. */
function useAutosave<T>(value: T | null, save: (v: T) => Promise<void>): void {
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(() => {
    if (value == null) return;
    const timer = setTimeout(() => void saveRef.current(value), 400);
    return () => clearTimeout(timer);
  }, [value]);
}

function toDateInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function MaintenancePage() {
  const { t } = useT();
  const { session, project } = useSession();
  const [protocol, setProtocol] = useState<MaintenanceProtocol | null>(null);
  const [header, setHeader] = useState<MaintenanceHeader | null>(null);
  const [summary, setSummary] = useState<SpeakerSummary | null>(null);
  const [planNames, setPlanNames] = useState<string[]>([]);
  const [hasTemplate, setHasTemplate] = useState<boolean | null>(null);
  const [message, setMessage] = useState('');
  const [importMessage, setImportMessage] = useState('');
  const [appliedMessage, setAppliedMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!session?.id || !project?.id) return;
    const [speakers, measurements, sessions, settings, plans] = await Promise.all([
      getSpeakersForProject(project.id),
      getMeasurementsForSession(session.id),
      getSessionsForProject(project.id),
      getAppSettings(),
      getPlansForProject(project.id),
    ]);
    const sum = summarizeSpeakers(speakers, measurements);
    const names = plans.map((p) => p.name);
    setSummary(sum);
    setPlanNames(names);
    setHasTemplate(!!settings.maintenanceTemplate);
    setHeader(project.maintenance ?? {});
    const current = sessions.find((s) => s.id === session.id)?.maintenance;
    if (current) {
      setProtocol(current);
      return;
    }
    // Neues Protokoll: Werte der letzten Prüfung mit Protokoll + aktuelle Messergebnisse.
    const previous = sessions
      .filter((s) => s.id !== session.id && s.maintenance)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.maintenance;
    const fresh = applyMeasurements(protocolFromPrevious(previous), sum, names);
    if (!fresh.expertName && settings.expertName) fresh.expertName = settings.expertName;
    setProtocol(fresh);
  }, [session?.id, project]);

  useEffect(() => {
    void load();
  }, [load]);

  useAutosave(protocol, async (p) => {
    if (session?.id) await saveSessionMaintenance(session.id, p);
  });
  useAutosave(header, async (h) => {
    if (project?.id) await saveProjectMaintenance(project.id, h);
  });

  const update = useCallback((patch: Partial<MaintenanceProtocol>) => {
    setProtocol((p) => (p ? { ...p, ...patch } : p));
  }, []);
  const updateRow = useCallback((key: string, patch: Partial<MaintenanceRow>) => {
    setProtocol((p) => (p ? { ...p, rows: { ...p.rows, [key]: { ...p.rows[key], ...patch } } } : p));
  }, []);
  const updateDefect = useCallback((id: string, patch: Partial<MaintenanceDefect>) => {
    setProtocol((p) => (p ? { ...p, defects: p.defects.map((d) => (d.id === id ? { ...d, ...patch } : d)) } : p));
  }, []);

  function handleApplyMeasurements() {
    if (!protocol || !summary) return;
    setProtocol(applyMeasurements(protocol, summary, planNames));
    setAppliedMessage(t('maintenance.applied', { tested: summary.tested, total: summary.total, fail: summary.fail }));
  }

  async function handleImportOld(file: File) {
    if (!protocol) return;
    setImportMessage('');
    try {
      const { readMaintenancePdf } = await import('../maintenance/pdfForm');
      const old = await readMaintenancePdf(await file.arrayBuffer());
      setHeader((h) => ({ ...h, ...old.header }));
      const imported = old.protocol;
      const merged: MaintenanceProtocol = {
        ...protocol,
        measures: imported.measures ?? protocol.measures,
        rows: { ...imported.rows },
        battery: imported.battery,
        ah: imported.ah,
        hints: imported.hints ?? [],
        poweredOff: imported.poweredOff,
        nextBatteryChange: imported.nextBatteryChange,
        expertName: imported.expertName ?? protocol.expertName,
        customerName: imported.customerName,
        // Alte Mängel als „aus letztem Protokoll“, Lautsprecher-Mängel aus den Messungen behalten.
        defects: [
          ...protocol.defects.filter((d) => d.speakerId != null),
          ...(imported.defects ?? []).filter((d) => !isResolvedDefect(d.text)),
        ],
      };
      // „Behoben“ gilt nur für den damaligen Termin.
      for (const row of Object.values(merged.rows)) row.done = false;
      setProtocol(summary ? applyMeasurements(merged, summary, planNames) : merged);
      setImportMessage(t('maintenance.imported'));
    } catch (e) {
      setImportMessage(`${t('maintenance.importFailed')}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function handleCreate() {
    if (!session?.id || !protocol) return;
    setBusy(true);
    setMessage(t('maintenance.creating'));
    try {
      // Erst sicher speichern, dann aus der Datenbank erzeugen.
      await saveSessionMaintenance(session.id, protocol);
      if (project?.id && header) await saveProjectMaintenance(project.id, header);
      const { createMaintenanceReport } = await import('../maintenance/report');
      await createMaintenanceReport(session.id);
      setMessage(t('maintenance.created'));
    } catch (e) {
      setMessage(`${t('maintenance.failed')}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  const defectCount = useMemo(() => protocol?.defects.filter((d) => d.text.trim()).length ?? 0, [protocol]);

  if (!session || !project || !protocol || !header) return <p>{t('common.loading')}</p>;

  return (
    <>
      <div className="card">
        <h2>{t('maintenance.title')}</h2>
        <p className="hint">{t('maintenance.intro', { name: session.name })}</p>
        <div className="form-group">
          <label>{t('maintenance.importOld')}</label>
          <input
            type="file"
            accept=".pdf,application/pdf"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleImportOld(file);
            }}
          />
          <p className="hint">{t('maintenance.importOldHint')}</p>
        </div>
        {importMessage && <p className="hint mt-message">{importMessage}</p>}
      </div>

      {hasTemplate === false && <MaintenanceTemplateCard onChange={setHasTemplate} />}

      <div className="card">
        <h2>{t('maintenance.headerHeading')}</h2>
        <p className="hint">{t('maintenance.headerHint')}</p>
        <div className="form-group">
          <label>{t('maintenance.siteName')}</label>
          <input type="text" value={project.name} disabled />
        </div>
        <div className="mt-grid">
          {HEADER_KEYS.map((key) => (
            <div className="form-group" key={key}>
              <label>{t(`maintenance.${key}`)}</label>
              <input
                type={key === 'mail' ? 'email' : key === 'phone' ? 'tel' : 'text'}
                value={header[key] ?? ''}
                onChange={(e) => setHeader({ ...header, [key]: e.target.value })}
              />
            </div>
          ))}
        </div>
        <label className="mt-check-label">{t('maintenance.measuresHeading')}</label>
        <div className="mt-checks">
          {(['maintenance', 'service', 'inspection'] as const).map((m) => (
            <label key={m} className="mt-check">
              <input
                type="checkbox"
                checked={protocol.measures[m]}
                onChange={(e) => update({ measures: { ...protocol.measures, [m]: e.target.checked } })}
              />
              {t(`maintenance.measure${m[0].toUpperCase()}${m.slice(1)}`)}
            </label>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>{t('maintenance.activitiesHeading')}</h2>
        <p className="hint">{t('maintenance.activitiesHint')}</p>
        {MAINTENANCE_ROWS.map((def) => {
          const row = protocol.rows[def.key] ?? {};
          return (
            <div className="mt-row" key={def.key}>
              <div className="mt-row-head">
                {def.kind === 'free' ? (
                  <input
                    type="text"
                    placeholder={t('maintenance.freeActivity')}
                    value={row.activity ?? ''}
                    onChange={(e) => updateRow(def.key, { activity: e.target.value })}
                  />
                ) : (
                  <strong>{t(def.label)}</strong>
                )}
                {def.key === SPEAKER_ROW && <span className="badge badge-pending">{t('maintenance.fromMeasurement')}</span>}
              </div>
              <div className="mt-row-body">
                <div className="mt-seg" role="radiogroup">
                  {STATES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={row.state === s}
                      title={t(`maintenance.stateTitle.${s}`)}
                      className={`mt-seg-btn mt-seg-${s}${row.state === s ? ' active' : ''}`}
                      onClick={() => updateRow(def.key, { state: row.state === s ? undefined : s })}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                {def.kind === 'battery' ? (
                  <div className="mt-battery">
                    <input
                      type="text"
                      placeholder={t('maintenance.battery')}
                      value={protocol.battery ?? ''}
                      onChange={(e) => update({ battery: e.target.value })}
                    />
                    <input
                      type="text"
                      placeholder={t('maintenance.ah')}
                      value={protocol.ah ?? ''}
                      onChange={(e) => update({ ah: e.target.value })}
                    />
                  </div>
                ) : (
                  <input
                    type="text"
                    className="mt-comment"
                    placeholder={t('maintenance.comment')}
                    value={row.comment ?? ''}
                    onChange={(e) => updateRow(def.key, { comment: e.target.value })}
                  />
                )}
              </div>
              <div className="mt-flags">
                {(['customer', 'specialist', 'done'] as const).map((f) => (
                  <label key={f} className="mt-check">
                    <input
                      type="checkbox"
                      checked={!!row[f]}
                      onChange={(e) => updateRow(def.key, { [f]: e.target.checked })}
                    />
                    {t(`maintenance.${f}`)}
                  </label>
                ))}
              </div>
            </div>
          );
        })}
        <button type="button" className="btn btn-secondary" onClick={handleApplyMeasurements}>
          {t('maintenance.applyMeasurements')}
        </button>
        {appliedMessage && <p className="hint mt-message">{appliedMessage}</p>}
      </div>

      <div className="card">
        <h2>{t('maintenance.defectsHeading')}</h2>
        <p className="hint">{t('maintenance.defectsHint')}</p>
        {protocol.defects.length === 0 && <p className="hint">{t('maintenance.noDefects')}</p>}
        {protocol.defects.map((d, i) => (
          <div className={`mt-defect${i >= FORM_LIST_ROWS - 1 && defectCount > FORM_LIST_ROWS ? ' mt-defect--overflow' : ''}`} key={d.id}>
            <div className="mt-defect-head">
              <strong>{String(i + 1).padStart(2, '0')}</strong>
              {d.speakerId != null && <span className="badge badge-fail">{t('maintenance.fromMeasurement')}</span>}
              <button
                type="button"
                className="btn btn-secondary mt-small-btn"
                onClick={() => update({ defects: protocol.defects.filter((x) => x.id !== d.id) })}
              >
                {t('maintenance.remove')}
              </button>
            </div>
            <textarea
              rows={2}
              placeholder={t('maintenance.defectText')}
              value={d.text}
              onChange={(e) => updateDefect(d.id, { text: e.target.value })}
            />
            <div className="mt-flags">
              {(
                [
                  ['responsibleCustomer', 'respCustomer'],
                  ['responsibleSpecialist', 'respSpecialist'],
                  ['executionMaintenance', 'execMaintenance'],
                  ['executionDirectLabor', 'execDirect'],
                ] as const
              ).map(([field, label]) => (
                <label key={field} className="mt-check">
                  <input
                    type="checkbox"
                    checked={!!d[field]}
                    onChange={(e) => updateDefect(d.id, { [field]: e.target.checked })}
                  />
                  {t(`maintenance.${label}`)}
                </label>
              ))}
            </div>
            <input
              type="text"
              placeholder={t('maintenance.fromLast')}
              value={d.fromLast ?? ''}
              onChange={(e) => updateDefect(d.id, { fromLast: e.target.value })}
            />
          </div>
        ))}
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => update({ defects: [...protocol.defects, { id: newId(), text: '', responsibleSpecialist: true }] })}
        >
          {t('maintenance.addDefect')}
        </button>
      </div>

      <div className="card">
        <h2>{t('maintenance.hintsHeading')}</h2>
        {protocol.hints.map((h, i) => (
          <div className="mt-hint" key={i}>
            <strong>{String(i + 1).padStart(2, '0')}</strong>
            <textarea
              rows={2}
              value={h}
              onChange={(e) => update({ hints: protocol.hints.map((x, j) => (j === i ? e.target.value : x)) })}
            />
            <button
              type="button"
              className="btn btn-secondary mt-small-btn"
              onClick={() => update({ hints: protocol.hints.filter((_, j) => j !== i) })}
            >
              {t('maintenance.remove')}
            </button>
          </div>
        ))}
        <button type="button" className="btn btn-secondary" onClick={() => update({ hints: [...protocol.hints, ''] })}>
          {t('maintenance.addHint')}
        </button>
      </div>

      <div className="card">
        <h2>{t('maintenance.closingHeading')}</h2>
        <label className="mt-check-label">{t('maintenance.offer')}</label>
        <div className="mt-checks">
          {(
            [
              ['yes', 'offerYes'],
              ['no', 'offerNo'],
              [undefined, 'offerNone'],
            ] as const
          ).map(([value, label]) => (
            <label key={label} className="mt-check">
              <input type="radio" name="offer" checked={protocol.offer === value} onChange={() => update({ offer: value })} />
              {t(`maintenance.${label}`)}
            </label>
          ))}
        </div>
        <div className="form-group">
          <label>{t('maintenance.poweredOff')}</label>
          <input type="text" value={protocol.poweredOff ?? ''} onChange={(e) => update({ poweredOff: e.target.value })} />
        </div>
        <div className="form-group">
          <label>{t('maintenance.nextBattery')}</label>
          <input
            type="text"
            value={protocol.nextBatteryChange ?? ''}
            onChange={(e) => update({ nextBatteryChange: e.target.value })}
          />
        </div>
        <div className="mt-grid">
          <div className="form-group">
            <label>{t('maintenance.expertName')}</label>
            <input type="text" value={protocol.expertName ?? ''} onChange={(e) => update({ expertName: e.target.value })} />
          </div>
          <div className="form-group">
            <label>{t('maintenance.customerName')}</label>
            <input
              type="text"
              value={protocol.customerName ?? ''}
              onChange={(e) => update({ customerName: e.target.value })}
            />
          </div>
          <div className="form-group">
            <label>{t('maintenance.date')}</label>
            <input
              type="date"
              value={toDateInput(protocol.date)}
              onChange={(e) => {
                if (e.target.value) update({ date: new Date(`${e.target.value}T12:00:00`).toISOString() });
              }}
            />
          </div>
        </div>
        <p className="hint">{t('maintenance.signHint')}</p>
      </div>

      <div className="card">
        <h2>{t('maintenance.appendixHeading')}</h2>
        <label className="mt-check">
          <input
            type="checkbox"
            checked={protocol.appendMeasurements}
            onChange={(e) => update({ appendMeasurements: e.target.checked })}
          />
          {t('maintenance.appendMeasurements')}
        </label>
        <label className="mt-check">
          <input type="checkbox" checked={protocol.appendPlans} onChange={(e) => update({ appendPlans: e.target.checked })} />
          {t('maintenance.appendPlans')}
        </label>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !hasTemplate}
          onClick={() => void handleCreate()}
        >
          {busy ? t('maintenance.creating') : t('maintenance.create')}
        </button>
        {!hasTemplate && (
          <p className="hint">
            {t('maintenance.noTemplate')} <Link to="/settings">{t('nav.settings')}</Link>
          </p>
        )}
        {message && <p className="hint mt-message">{message}</p>}
      </div>
    </>
  );
}
