import { db, setActiveSessionId } from '../db';
import { downloadBlob, formatDateDmy } from './download';

const BACKUP_PREFIX = 'Speeky-Tester_Sicherung';

/** Exportiert die komplette Datenbank (inkl. Pläne und Berichte) als Datei. */
export async function downloadBackup(): Promise<void> {
  const { exportDB } = await import('dexie-export-import');
  const blob = await exportDB(db, { prettyJson: false });
  const date = formatDateDmy(new Date()).split('.').reverse().join('-');
  downloadBlob(blob, `${BACKUP_PREFIX}_${date}.json`);
}

/** Ersetzt alle Daten durch den Inhalt einer Sicherungsdatei. */
export async function restoreBackup(file: File): Promise<void> {
  const { importInto } = await import('dexie-export-import');
  await importInto(db, file, {
    clearTablesBeforeImport: true,
    acceptVersionDiff: true,
    acceptNameDiff: false,
    acceptMissingTables: true,
  });
  await setActiveSessionId(null);
}
