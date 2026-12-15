import type { PDFDocument, PDFForm, PDFRadioGroup } from 'pdf-lib';
import { PDFName, PDFRef, PDFSignature } from 'pdf-lib';
import type { CheckState, MaintenanceHeader, MaintenanceProtocol, MaintenanceRow } from '../types';
import { FORM_LIST_ROWS, MAINTENANCE_ROWS, newId } from './model';

/**
 * Feldnamen des Formulars „Instandhaltungsprotokoll für Beschallungsanlagen V2.2023“.
 * Geprüft-Felder sind Optionsfelder mit drei Knöpfen (J, N, NV von links nach rechts).
 */
const HEADER_FIELDS: Record<keyof MaintenanceHeader, string> = {
  equipmentNumber: 'EquipmentNumber',
  contractNumber: 'ContractNumber',
  siteNumber: 'SiteNumber',
  siteName2: 'SiteNameAndNumber1',
  street: 'Street',
  city: 'PostalCodeAndCity',
  contactName: 'ContactName',
  phone: 'Phone',
  mail: 'Mail',
  panelType: 'PanelType',
};
const STATES: CheckState[] = ['J', 'N', 'NV'];
/** Felder, an denen eine passende Vorlage erkannt wird. */
const SIGNATURE_FIELDS = ['EquipmentNumber', '2TestedState', '2Comment', 'L1Description', 'H1Description', 'ExpertName'];

export interface FillInput {
  siteName: string;
  header: MaintenanceHeader;
  protocol: MaintenanceProtocol;
  /** Fertig aufbereitete Mängel und Hinweise (max. 6, siehe fitToRows). */
  defects: MaintenanceProtocol['defects'];
  hints: string[];
  /** Weitere PDFs, die als Anlage angehängt werden. */
  appendices?: ArrayBuffer[];
}

/** Ersetzt Zeichen, die die Standardschrift (WinAnsi) nicht kennt. */
export function winAnsiSafe(text: string, multiline = false): string {
  const replaced = text
    .replace(/[‘’‚]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/\r\n?/g, '\n');
  const cleaned = Array.from(replaced)
    .map((ch) => {
      const c = ch.codePointAt(0)!;
      if (ch === '\n') return multiline ? ch : ' ';
      if (c >= 0x20 && c <= 0x7e) return ch;
      if (c >= 0xa0 && c <= 0xff) return ch;
      if ('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.includes(ch)) return ch;
      return '?';
    })
    .join('');
  return cleaned;
}

function setText(form: PDFForm, name: string, value: string | undefined, multiline = false): void {
  try {
    form.getTextField(name).setText(winAnsiSafe(value ?? '', multiline) || undefined);
  } catch {
    // Feld fehlt in dieser Vorlage – überspringen.
  }
}

function getText(form: PDFForm, name: string): string | undefined {
  try {
    return form.getTextField(name).getText()?.trim() || undefined;
  } catch {
    return undefined;
  }
}

function setCheck(form: PDFForm, name: string, value: boolean | undefined): void {
  try {
    const box = form.getCheckBox(name);
    if (value) box.check();
    else box.uncheck();
  } catch {
    // Feld fehlt.
  }
}

function getCheck(form: PDFForm, name: string): boolean {
  try {
    return form.getCheckBox(name).isChecked();
  } catch {
    return false;
  }
}

/** Werte der Optionsknöpfe von links nach rechts. */
function radioValuesByX(radio: PDFRadioGroup): string[] {
  return radio.acroField
    .getWidgets()
    .map((w) => ({ value: w.getOnValue()?.decodeText(), x: w.getRectangle().x }))
    .filter((w): w is { value: string; x: number } => !!w.value)
    .sort((a, b) => a.x - b.x)
    .map((w) => w.value);
}

function setRadio(form: PDFForm, name: string, index: number | undefined): void {
  try {
    const radio = form.getRadioGroup(name);
    const values = radioValuesByX(radio);
    if (index == null || index < 0 || index >= values.length) radio.clear();
    else radio.select(values[index]);
  } catch {
    // Feld fehlt.
  }
}

function getRadio(form: PDFForm, name: string): number | undefined {
  try {
    const radio = form.getRadioGroup(name);
    const selected = radio.getSelected();
    if (!selected) return undefined;
    const index = radioValuesByX(radio).indexOf(selected);
    return index >= 0 ? index : undefined;
  } catch {
    return undefined;
  }
}

function fieldX(form: PDFForm, name: string): number {
  try {
    return form.getField(name).acroField.getWidgets()[0]?.getRectangle().x ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Die Spalten „zuständig K / F“ heißen im Formular verkehrt herum
 * (das linke Feld „…ResponsibleSpecialist“ steht unter K). Daher nach Position:
 * links = Kunde, rechts = Fachfirma.
 */
function responsibleFields(form: PDFForm, i: number): { customer: string; specialist: string } {
  const a = `L${i}ResponsibleSpecialist`;
  const b = `L${i}ResponsibleCustomer`;
  return fieldX(form, a) <= fieldX(form, b) ? { customer: a, specialist: b } : { customer: b, specialist: a };
}

/** Entfernt alte Unterschriften (Wert und Aussehen), damit sie nicht ins neue Protokoll wandern. */
function clearSignatures(doc: PDFDocument, form: PDFForm): void {
  const drop = (obj: unknown) => {
    if (obj instanceof PDFRef) doc.context.delete(obj);
  };
  for (const field of form.getFields()) {
    if (!(field instanceof PDFSignature)) continue;
    const dict = field.acroField.dict;
    drop(dict.get(PDFName.of('V')));
    dict.delete(PDFName.of('V'));
    for (const widget of field.acroField.getWidgets()) {
      const ap = widget.dict.lookup(PDFName.of('AP'));
      if (ap && 'get' in ap) drop((ap as { get: (k: PDFName) => unknown }).get(PDFName.of('N')));
      widget.dict.delete(PDFName.of('AP'));
    }
  }
}

const two = (n: number) => String(n).padStart(2, '0');

function formatDmy(iso: string): string {
  const d = new Date(iso);
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`;
}

async function loadForm(bytes: ArrayBuffer): Promise<{ doc: PDFDocument; form: PDFForm }> {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return { doc, form: doc.getForm() };
}

/** Prüft, ob die Datei ein passendes Formular ist. */
export async function checkTemplate(bytes: ArrayBuffer): Promise<{ ok: boolean; found: number }> {
  const { form } = await loadForm(bytes);
  const names = new Set(form.getFields().map((f) => f.getName()));
  const found = SIGNATURE_FIELDS.filter((n) => names.has(n)).length;
  return { ok: found >= SIGNATURE_FIELDS.length - 1, found };
}

/**
 * Füllt die Vorlage aus. Alle bekannten Felder werden gesetzt oder geleert – daher
 * taugt auch ein altes, ausgefülltes Protokoll als Vorlage. Unterschriftsfelder bleiben leer.
 */
export async function fillMaintenancePdf(template: ArrayBuffer, input: FillInput): Promise<Uint8Array> {
  const { doc, form } = await loadForm(template);
  const { header, protocol } = input;

  setText(form, 'ServiceYear', String(new Date(protocol.date).getFullYear()));
  setText(form, 'SiteNameAndNumber', input.siteName);
  for (const [key, field] of Object.entries(HEADER_FIELDS)) {
    setText(form, field, header[key as keyof MaintenanceHeader]);
  }
  setCheck(form, 'Maintenance', protocol.measures.maintenance);
  setCheck(form, 'Service', protocol.measures.service);
  setCheck(form, 'Inspection', protocol.measures.inspection);

  for (const def of MAINTENANCE_ROWS) {
    const row: MaintenanceRow = protocol.rows[def.key] ?? {};
    setRadio(form, `${def.key}TestedState`, row.state ? STATES.indexOf(row.state) : undefined);
    if (def.kind !== 'battery') setText(form, `${def.key}Comment`, row.comment);
    setCheck(form, `${def.key}ExecutionModeCustomer`, row.customer);
    setCheck(form, `${def.key}ExecutionModeSpecialist`, row.specialist);
    setCheck(form, `${def.key}Done`, row.done);
  }
  setText(form, 'Battery', protocol.battery);
  setText(form, 'Ah', protocol.ah);
  setText(form, '1Activity', protocol.rows['17']?.activity);
  setText(form, '2Activity', protocol.rows['18']?.activity);

  for (let i = 1; i <= FORM_LIST_ROWS; i++) {
    const d = input.defects[i - 1];
    setText(form, `L${i}Id`, d ? two(i) : '');
    setText(form, `L${i}Description`, d?.text, true);
    const resp = responsibleFields(form, i);
    setCheck(form, resp.customer, d?.responsibleCustomer);
    setCheck(form, resp.specialist, d?.responsibleSpecialist);
    setCheck(form, `L${i}ExecutionMaintenance`, d?.executionMaintenance);
    setCheck(form, `L${i}ExecutionDirectLabor`, d?.executionDirectLabor);
    setText(form, `L${i}LackFromLastProtocol`, d?.fromLast, true);

    const h = input.hints[i - 1];
    setText(form, `H${i}Id`, h ? two(i) : '');
    setText(form, `H${i}Description`, h, true);
  }

  setRadio(form, 'Offer', protocol.offer === 'yes' ? 0 : protocol.offer === 'no' ? 1 : undefined);
  setText(form, 'PoweredOff', protocol.poweredOff);
  setText(form, 'change battery', protocol.nextBatteryChange);
  setText(form, 'ExpertName', protocol.expertName);
  setText(form, 'CustomerPersonName', protocol.customerName);
  setText(form, 'SignedDate', formatDmy(protocol.date));
  clearSignatures(doc, form);

  if (input.appendices?.length) {
    const { PDFDocument } = await import('pdf-lib');
    for (const bytes of input.appendices) {
      const extra = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const pages = await doc.copyPages(extra, extra.getPageIndices());
      for (const p of pages) doc.addPage(p);
    }
  }
  return doc.save();
}

/** Liest ein ausgefülltes Protokoll (z. B. vom Vorjahr) zurück, um die Werte zu übernehmen. */
export async function readMaintenancePdf(
  bytes: ArrayBuffer,
): Promise<{ siteName?: string; header: MaintenanceHeader; protocol: Partial<MaintenanceProtocol> }> {
  const { form } = await loadForm(bytes);
  const header: MaintenanceHeader = {};
  for (const [key, field] of Object.entries(HEADER_FIELDS)) {
    const value = getText(form, field);
    if (value) header[key as keyof MaintenanceHeader] = value;
  }
  const rows: Record<string, MaintenanceRow> = {};
  for (const def of MAINTENANCE_ROWS) {
    const index = getRadio(form, `${def.key}TestedState`);
    const row: MaintenanceRow = {
      state: index != null ? STATES[index] : undefined,
      comment: def.kind === 'battery' ? undefined : getText(form, `${def.key}Comment`),
      customer: getCheck(form, `${def.key}ExecutionModeCustomer`),
      specialist: getCheck(form, `${def.key}ExecutionModeSpecialist`),
      done: getCheck(form, `${def.key}Done`),
    };
    if (def.kind === 'free') {
      row.activity = getText(form, def.key === '17' ? '1Activity' : '2Activity');
      // Leere freie Zeilen sind in alten Formularen oft trotzdem angekreuzt.
      if (!row.activity && !row.comment) row.state = undefined;
    }
    rows[def.key] = row;
  }
  const signed = getText(form, 'SignedDate');
  const defects: MaintenanceProtocol['defects'] = [];
  const hints: string[] = [];
  for (let i = 1; i <= FORM_LIST_ROWS; i++) {
    const text = getText(form, `L${i}Description`);
    if (text) {
      const resp = responsibleFields(form, i);
      defects.push({
        id: newId(),
        text,
        responsibleSpecialist: getCheck(form, resp.specialist),
        responsibleCustomer: getCheck(form, resp.customer),
        executionMaintenance: getCheck(form, `L${i}ExecutionMaintenance`),
        executionDirectLabor: getCheck(form, `L${i}ExecutionDirectLabor`),
        fromLast: getText(form, `L${i}LackFromLastProtocol`) ?? signed,
      });
    }
    const hint = getText(form, `H${i}Description`);
    if (hint) hints.push(hint);
  }
  const offer = getRadio(form, 'Offer');
  return {
    siteName: getText(form, 'SiteNameAndNumber'),
    header,
    protocol: {
      measures: {
        maintenance: getCheck(form, 'Maintenance'),
        service: getCheck(form, 'Service'),
        inspection: getCheck(form, 'Inspection'),
      },
      rows,
      battery: getText(form, 'Battery'),
      ah: getText(form, 'Ah'),
      defects,
      hints,
      offer: offer === 0 ? 'yes' : offer === 1 ? 'no' : undefined,
      poweredOff: getText(form, 'PoweredOff'),
      nextBatteryChange: getText(form, 'change battery'),
      expertName: getText(form, 'ExpertName'),
      customerName: getText(form, 'CustomerPersonName'),
    },
  };
}
