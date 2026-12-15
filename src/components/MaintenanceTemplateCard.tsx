import { useEffect, useState } from 'react';
import { getAppSettings, saveMaintenanceTemplate } from '../db';
import { useT } from '../i18n';

/** Vorlage für das Instandhaltungsprotokoll hochladen, ersetzen oder entfernen. */
export function MaintenanceTemplateCard({ onChange }: { onChange?: (hasTemplate: boolean) => void }) {
  const { t } = useT();
  const [name, setName] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void getAppSettings().then((s) => setName(s.maintenanceTemplate ? s.maintenanceTemplateName ?? 'PDF' : null));
  }, []);

  async function handleFile(file: File) {
    setBusy(true);
    setMessage('');
    try {
      const { checkTemplate } = await import('../maintenance/pdfForm');
      const check = await checkTemplate(await file.arrayBuffer());
      if (!check.ok) {
        setMessage(t('maintenance.templateInvalid'));
        return;
      }
      await saveMaintenanceTemplate(file, file.name);
      setName(file.name);
      setMessage(t('maintenance.templateSaved'));
      onChange?.(true);
    } catch (e) {
      setMessage(`${t('maintenance.templateInvalid')} (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    if (!confirm(t('maintenance.templateRemoveConfirm'))) return;
    await saveMaintenanceTemplate(null);
    setName(null);
    setMessage('');
    onChange?.(false);
  }

  return (
    <div className="card">
      <h2>{t('maintenance.templateHeading')}</h2>
      <p className="hint">{name ? t('maintenance.templateSet', { name }) : t('maintenance.noTemplateHint')}</p>
      <div className="form-group">
        <label>{t('maintenance.templateUpload')}</label>
        <input
          type="file"
          accept=".pdf,application/pdf"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void handleFile(file);
          }}
        />
      </div>
      {name && (
        <button type="button" className="btn btn-secondary" onClick={() => void handleRemove()}>
          {t('maintenance.templateRemove')}
        </button>
      )}
      {message && <p className="hint">{message}</p>}
    </div>
  );
}
