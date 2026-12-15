/** Startet den Download eines Blobs im Browser. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Etwas warten: Safari bricht sonst gelegentlich den Download ab.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Dateiname-tauglicher Text (Umlaute bleiben erhalten). */
export function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9äöüÄÖÜß_-]+/g, '_').replace(/^_+|_+$/g, '') || 'export';
}

/** Datum als TT.MM.JJJJ (ohne Uhrzeit). */
export function formatDateDmy(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}
