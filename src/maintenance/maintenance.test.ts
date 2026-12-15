import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { MaintenanceProtocol, Measurement, Speaker } from '../types';
import {
  applyMeasurements,
  emptyProtocol,
  fitToRows,
  protocolFromPrevious,
  summarizeSpeakers,
} from './model';
import { checkTemplate, fillMaintenancePdf, readMaintenancePdf, winAnsiSafe } from './pdfForm';

const speaker = (id: number, name: string, location = ''): Speaker => ({
  id,
  projectId: 1,
  name,
  location,
  createdAt: '',
});
const measurement = (speakerId: number, status: Measurement['status']): Measurement => ({
  sessionId: 1,
  speakerId,
  status,
  frequencyHz: 19000,
  durationMs: 5000,
  timestamp: '',
  detected: status === 'pass',
  levelDbfs: -40,
  noiseFloorDbfs: -60,
  snrDb: 20,
  peakDbfs: -38,
  avgDbfs: -41,
  deviceInfo: '',
});

describe('Messergebnisse ins Protokoll', () => {
  const speakers = [speaker(1, 'LS-01', 'bei Lobby (A.03.02.01) · Plan A'), speaker(2, 'LS-02'), speaker(3, 'LS-03')];

  it('fasst zusammen und legt Mängel für Lautsprecher ohne Funktion an', () => {
    const summary = summarizeSpeakers(speakers, [measurement(1, 'fail'), measurement(2, 'pass')]);
    expect(summary).toMatchObject({ total: 3, tested: 2, pass: 1, fail: 1 });
    const p = applyMeasurements(emptyProtocol(), summary);
    expect(p.rows['2'].state).toBe('N');
    expect(p.rows['2'].comment).toContain('2/3');
    expect(p.defects).toHaveLength(1);
    expect(p.defects[0].speakerId).toBe(1);
    expect(p.defects[0].text).toContain('Lobby (A.03.02.01)');
    expect(p.defects[0].text).not.toContain('Plan A');
  });

  it('entfernt Mängel von inzwischen bestandenen Lautsprechern, eigene bleiben', () => {
    const first = applyMeasurements(emptyProtocol(), summarizeSpeakers(speakers, [measurement(1, 'fail')]));
    const withOwn = { ...first, defects: [...first.defects, { id: 'x', text: 'Sprechstelle defekt' }] };
    const again = applyMeasurements(withOwn, summarizeSpeakers(speakers, [measurement(1, 'pass')]));
    expect(again.rows['2'].state).toBe('J');
    expect(again.defects.map((d) => d.text)).toEqual(['Sprechstelle defekt']);
  });

  it('übernimmt Werte vom letzten Protokoll, aber nicht „behoben“ und keine Lautsprecher-Mängel', () => {
    const previous: MaintenanceProtocol = {
      ...emptyProtocol(new Date('2026-01-22T10:00:00')),
      rows: { '3': { state: 'N', comment: 'Tasten schwergängig', done: true } },
      defects: [
        { id: 'a', text: 'LS-01 ohne Funktion', speakerId: 1 },
        { id: 'b', text: 'Mixer defekt' },
      ],
      hints: ['Anlage veraltet'],
    };
    const next = protocolFromPrevious(previous, new Date('2027-01-20T10:00:00'));
    expect(next.rows['3']).toEqual({ state: 'N', comment: 'Tasten schwergängig', done: false });
    expect(next.defects.map((d) => [d.text, d.fromLast])).toEqual([['Mixer defekt', '22.01.2026']]);
    expect(next.hints).toEqual(['Anlage veraltet']);
    expect(next.date.startsWith('2027')).toBe(true);
  });

  it('kürzt Listen auf 6 Zeilen mit Hinweis in der letzten', () => {
    const items = ['1', '2', '3', '4', '5', '6', '7', '8'];
    expect(fitToRows(items, (rest) => `+${rest}`)).toEqual(['1', '2', '3', '4', '5', '+3']);
    expect(fitToRows(items.slice(0, 6), (rest) => `+${rest}`)).toHaveLength(6);
  });
});

/** Nachbau der Formularfelder (gleiche Namen, Optionsknöpfe J/N/NV nebeneinander). */
async function buildTemplate(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const form = doc.getForm();
  let y = 800;
  const text = (name: string) => {
    form.createTextField(name).addToPage(page, { x: 300, y: (y -= 12), width: 200, height: 10 });
  };
  const box = (name: string, x = 520) => {
    form.createCheckBox(name).addToPage(page, { x, y: (y -= 12), width: 8, height: 8 });
  };
  for (const n of ['ServiceYear', 'EquipmentNumber', 'SiteNameAndNumber', 'Street', 'PanelType', 'ExpertName', 'SignedDate']) text(n);
  for (const n of ['Maintenance', 'Service', 'Inspection']) box(n);
  for (let r = 1; r <= 18; r++) {
    const radio = form.createRadioGroup(`${r}TestedState`);
    y -= 12;
    // Absichtlich in anderer Reihenfolge angelegt: maßgeblich ist die Position.
    radio.addOptionToPage('2', page, { x: 262, y, width: 8, height: 8 });
    radio.addOptionToPage('0', page, { x: 213, y, width: 8, height: 8 });
    radio.addOptionToPage('1', page, { x: 237, y, width: 8, height: 8 });
    if (r !== 11) text(`${r}Comment`);
    box(`${r}Done`);
  }
  text('Battery');
  for (let i = 1; i <= 6; i++) {
    text(`L${i}Id`);
    text(`L${i}Description`);
    // Wie im Original: das linke Feld (unter „K“) heißt „Specialist“.
    box(`L${i}ResponsibleSpecialist`, 277);
    box(`L${i}ResponsibleCustomer`, 312);
    text(`H${i}Id`);
    text(`H${i}Description`);
  }
  const bytes = await doc.save();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('PDF-Formular', () => {
  it('erkennt die Vorlage', async () => {
    expect((await checkTemplate(await buildTemplate())).ok).toBe(true);
    const plain = await (await PDFDocument.create()).save();
    expect((await checkTemplate(plain.buffer as ArrayBuffer)).ok).toBe(false);
  });

  it('füllt aus und liest wieder zurück (J/N/NV und K/F nach Position)', async () => {
    const protocol: MaintenanceProtocol = {
      ...emptyProtocol(new Date('2027-01-20T10:00:00')),
      rows: { '2': { state: 'N', comment: '74/76 LS geprüft' }, '4': { state: 'NV' }, '5': { state: 'J', done: true } },
      battery: '2x 12 V',
      expertName: 'MUSTER, MAX',
    };
    const out = await fillMaintenancePdf(await buildTemplate(), {
      siteName: 'Hotel Test',
      header: { equipmentNumber: '61000000', street: 'Teststraße 1', panelType: 'Variodyn' },
      protocol,
      defects: [{ id: 'a', text: 'LS-01 ohne Funktion', responsibleSpecialist: true }],
      hints: ['Hinweis ≥ 1'],
    });
    const back = await readMaintenancePdf(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer);
    expect(back.siteName).toBe('Hotel Test');
    expect(back.header).toMatchObject({ equipmentNumber: '61000000', street: 'Teststraße 1', panelType: 'Variodyn' });
    expect(back.protocol.rows!['2']).toMatchObject({ state: 'N', comment: '74/76 LS geprüft' });
    expect(back.protocol.rows!['4'].state).toBe('NV');
    expect(back.protocol.rows!['5']).toMatchObject({ state: 'J', done: true });
    expect(back.protocol.rows!['1'].state).toBeUndefined();
    expect(back.protocol.battery).toBe('2x 12 V');
    expect(back.protocol.defects).toHaveLength(1);
    expect(back.protocol.defects![0]).toMatchObject({ responsibleSpecialist: true, responsibleCustomer: false });
    expect(back.protocol.hints).toEqual(['Hinweis >= 1']);
    expect(back.protocol.expertName).toBe('MUSTER, MAX');
  });

  it('ersetzt Zeichen außerhalb der Standardschrift', () => {
    expect(winAnsiSafe('Größe ≥ 3 → ok – „gut“')).toBe('Größe >= 3 ? ok – "gut"');
    expect(winAnsiSafe('a\nb')).toBe('a b');
    expect(winAnsiSafe('a\nb', true)).toBe('a\nb');
  });
});
