import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearCalibration,
  getAppSettings,
  getCalibration,
  saveAppSettings,
  saveCalibration,
} from '../db';
import { AudioAnalyzer, DETECTION_SNR_DB, isMicAccessError } from '../audio/analyzer';
import { MaintenanceTemplateCard } from '../components/MaintenanceTemplateCard';
import { NumericInput } from '../components/NumericInput';
import { fmtDateTime, LANGS, useT, type Lang } from '../i18n';
import { downloadBackup, restoreBackup } from '../lib/backup';
import {
  formatBytes,
  getStorageInfo,
  requestPersistentStorage,
  type StorageInfo,
} from '../lib/storage';
import { THEME_PREFERENCES, useTheme, type ThemePreference } from '../theme';
import type { AppSettings, Calibration } from '../types';

export function SettingsPage() {
  const { t, lang, setLang } = useT();
  const { preference, setPreference } = useTheme();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  const [refDbSpl, setRefDbSpl] = useState(94);
  const [measuring, setMeasuring] = useState(false);
  const [measuredDbfs, setMeasuredDbfs] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  const [calError, setCalError] = useState('');
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [backupMsg, setBackupMsg] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const analyzerRef = useRef<AudioAnalyzer | null>(null);

  const load = useCallback(async () => {
    const [s, c, info] = await Promise.all([getAppSettings(), getCalibration(), getStorageInfo()]);
    setSettings(s);
    setStorage(info);
    setCalibration(c ?? null);
    if (c) {
      setRefDbSpl(c.referenceDbSpl);
      setMeasuredDbfs(c.referenceDbfs);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      analyzerRef.current?.stop();
    };
  }, [load]);

  async function saveSettings() {
    if (!settings) return;
    await saveAppSettings(settings);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function runCalibrationMeasure() {
    setMeasuring(true);
    setCalError('');
    try {
      if (!analyzerRef.current) analyzerRef.current = new AudioAnalyzer();
      const freq = settings?.defaultFrequency ?? 19000;
      const tolerance = settings?.frequencyToleranceHz ?? 50;
      const result = await analyzerRef.current.measure(freq, 3000, 0, tolerance);
      if (result.snrDb < DETECTION_SNR_DB) {
        setMeasuredDbfs(null);
        setCalError(t('settings.calNoTone', { freq }));
        return;
      }
      setMeasuredDbfs(result.levelDbfs);
    } catch (e) {
      setCalError(
        isMicAccessError(e) || !(e instanceof Error) ? t('measure.micError') : e.message,
      );
    } finally {
      setMeasuring(false);
    }
  }

  async function saveCalibrationData() {
    if (measuredDbfs === null) return;
    const referenceDbSpl = refDbSpl;
    const data: Calibration = {
      referenceDbfs: measuredDbfs,
      referenceDbSpl,
      offsetDbSpl: referenceDbSpl - measuredDbfs,
      updatedAt: new Date().toISOString(),
    };
    await saveCalibration(data);
    setCalibration(data);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function handleBackup() {
    setBackupBusy(true);
    setBackupMsg('');
    try {
      await downloadBackup();
    } catch (e) {
      setBackupMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleRestore(file: File) {
    if (!confirm(t('backup.restoreConfirm'))) return;
    setBackupBusy(true);
    setBackupMsg('');
    try {
      await restoreBackup(file);
      setBackupMsg(t('backup.restored'));
      setTimeout(() => window.location.reload(), 1200);
    } catch (e) {
      setBackupMsg(`${t('backup.restoreFailed')}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBackupBusy(false);
    }
  }

  async function handlePersist() {
    await requestPersistentStorage();
    setStorage(await getStorageInfo());
  }

  async function removeCalibration() {
    await clearCalibration();
    setCalibration(null);
    setMeasuredDbfs(null);
  }

  if (!settings) return <p>{t('common.loading')}</p>;

  return (
    <>
      <div className="card">
        <h2>{t('settings.appearanceHeading')}</h2>
        <div className="form-group">
          <label>{t('settings.langLabel')}</label>
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value as Lang)}
          >
            {LANGS.map((option) => (
              <option key={option} value={option}>
                {t(`lang.${option}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label>{t('settings.themeLabel')}</label>
          <select
            value={preference}
            onChange={(e) => setPreference(e.target.value as ThemePreference)}
          >
            {THEME_PREFERENCES.map((option) => (
              <option key={option} value={option}>
                {t(`settings.theme.${option}`)}
              </option>
            ))}
          </select>
          <p className="hint">{t('settings.themeHint')}</p>
        </div>
      </div>

      <div className="card">
        <h2>{t('settings.defaults')}</h2>
        <div className="form-group">
          <label>{t('settings.defaultFreq')}</label>
          <NumericInput
            value={settings.defaultFrequency}
            onChange={(defaultFrequency) =>
              setSettings({ ...settings, defaultFrequency })
            }
            min={10000}
            max={24000}
            step={100}
            integer
          />
        </div>
        <div className="form-group">
          <label>{t('settings.defaultSpread')}</label>
          <NumericInput
            value={settings.frequencyToleranceHz}
            onChange={(frequencyToleranceHz) =>
              setSettings({ ...settings, frequencyToleranceHz })
            }
            min={0}
            max={500}
            step={10}
            integer
          />
          <p className="hint">{t('settings.spreadHint')}</p>
        </div>
        <div className="form-group">
          <label>{t('settings.passSnr')}</label>
          <NumericInput
            value={settings.passSnrThreshold}
            onChange={(passSnrThreshold) =>
              setSettings({ ...settings, passSnrThreshold })
            }
            min={0}
            max={30}
            step={1}
            integer
          />
        </div>
        <div className="form-group">
          <label>{t('settings.defaultDuration')}</label>
          <NumericInput
            value={settings.defaultDurationMs / 1000}
            onChange={(sec) =>
              setSettings({ ...settings, defaultDurationMs: sec * 1000 })
            }
            min={2}
            max={30}
            integer
          />
        </div>
        <button type="button" className="btn btn-primary" onClick={() => void saveSettings()}>
          {t('settings.saveSettings')}
        </button>
        {saved && <p className="hint" style={{ color: 'var(--success)' }}>{t('settings.saved')}</p>}
      </div>

      <div className="card">
        <h2>{t('settings.splTitle')}</h2>
        <p className="hint">{t('settings.splHint')}</p>
        <div className="form-group">
          <label>{t('settings.refLevel')}</label>
          <NumericInput
            value={refDbSpl}
            onChange={setRefDbSpl}
            min={40}
            max={140}
            step={1}
            integer
          />
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={measuring}
          onClick={() => void runCalibrationMeasure()}
        >
          {measuring ? t('settings.measuring') : t('settings.startRef')}
        </button>
        {calError && <p style={{ color: 'var(--danger)' }}>{calError}</p>}
        {measuredDbfs !== null && (
          <p>{t('settings.measuredRef', { value: measuredDbfs.toFixed(1) })}</p>
        )}
        {calibration && (
          <p className="hint">
            {t('settings.calActiveSince', {
              date: fmtDateTime(calibration.updatedAt),
              offset: calibration.offsetDbSpl.toFixed(1),
            })}
          </p>
        )}
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={measuredDbfs === null}
            onClick={() => void saveCalibrationData()}
          >
            {t('settings.saveCal')}
          </button>
          {calibration && (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void removeCalibration()}
            >
              {t('settings.deleteCal')}
            </button>
          )}
        </div>
      </div>

      <MaintenanceTemplateCard />

      <div className="card">
        <h2>{t('backup.heading')}</h2>
        <p className="hint">{t('backup.hint')}</p>
        {storage?.supported && (
          <p className="hint" style={{ color: storage.persisted ? 'var(--success)' : 'var(--warning)' }}>
            {storage.persisted ? t('storage.persisted') : t('storage.notPersisted')}
            {storage.usageBytes != null && ` · ${t('storage.usage', { size: formatBytes(storage.usageBytes) })}`}
          </p>
        )}
        {storage?.supported && !storage.persisted && (
          <button type="button" className="btn btn-secondary" onClick={() => void handlePersist()}>
            {t('storage.request')}
          </button>
        )}
        <button type="button" className="btn btn-primary" disabled={backupBusy} onClick={() => void handleBackup()}>
          {t('backup.download')}
        </button>
        <div className="form-group">
          <label>{t('backup.restore')}</label>
          <input
            type="file"
            accept=".json,application/json"
            disabled={backupBusy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleRestore(file);
            }}
          />
          <p className="hint">{t('backup.restoreHint')}</p>
        </div>
        {backupMsg && <p className="hint">{backupMsg}</p>}
      </div>

      <div className="card">
        <h2>{t('settings.deviceNotes')}</h2>
        <ul className="hint" style={{ paddingLeft: '1.2rem' }}>
          <li>{t('settings.note1')}</li>
          <li>{t('settings.note2')}</li>
          <li>{t('settings.note3')}</li>
          <li>{t('settings.note4')}</li>
        </ul>
      </div>
    </>
  );
}
