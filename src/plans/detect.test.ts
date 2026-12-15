import { describe, expect, it } from 'vitest';
import {
  assignAutoNames,
  dedupeCandidates,
  findLabels,
  highestNumber,
  labelKey,
  labelsFromTexts,
  findLabelPatterns,
  labelsFromPatterns,
  textShape,
  numberDigits,
  sortReadingOrder,
  type PlanCandidate,
} from './detect';

describe('findLabels', () => {
  it('findet typische Schreibweisen', () => {
    expect(findLabels('LS-01', 'LS')).toEqual(['LS-01']);
    expect(findLabels('Decke LS 12a links', 'LS')).toEqual(['LS 12a']);
    expect(findLabels('ls_3, LS.4', 'LS')).toEqual(['ls_3', 'LS.4']);
  });
  it('ignoriert Wörter, die nur so anfangen', () => {
    expect(findLabels('LSV-3 FLS-2 LS-', 'LS')).toEqual([]);
  });
  it('unterstützt mehrere Präfixe', () => {
    expect(findLabels('LSP-2 und SPK 7', 'LS, LSP, SPK')).toEqual(['LSP-2', 'SPK 7']);
  });
});

describe('labelKey', () => {
  it('behandelt Schreibvarianten gleich', () => {
    expect(labelKey('LS-01')).toBe(labelKey('ls 1'));
    expect(labelKey('LS_001')).toBe('LS1');
    expect(labelKey('LS-1a')).toBe('LS1A');
    expect(labelKey('Foyer links')).toBe('FOYER LINKS');
  });
});

describe('assignAutoNames', () => {
  it('nummeriert fehlende in Lesereihenfolge nach der höchsten Nummer weiter', () => {
    const c: PlanCandidate[] = [
      { page: 1, x: 0.9, y: 0.1, source: 'manual' },
      { label: 'LS-004', page: 1, x: 0.5, y: 0.5, source: 'text' },
      { page: 1, x: 0.1, y: 0.1, source: 'manual' },
      { page: 1, x: 0.1, y: 0.8, source: 'manual' },
    ];
    const result = assignAutoNames(c, ['LS-002'], 'LS');
    expect(result.map((r) => r.label)).toEqual(['LS-006', 'LS-004', 'LS-005', 'LS-007']);
    expect(result.map((r) => r.autoNamed)).toEqual([true, false, true, true]);
  });
  it('überspringt bereits vergebene Namen', () => {
    const result = assignAutoNames(
      [{ page: 1, x: 0, y: 0, source: 'manual' }],
      ['LS-001', 'Foyer'],
      'LS',
    );
    expect(result[0].label).toBe('LS-002');
  });
  it('übernimmt die Stellenzahl der vorhandenen Bezeichnungen', () => {
    const result = assignAutoNames(
      [{ page: 1, x: 0, y: 0, source: 'manual' }],
      ['LS-01', 'LS 02', 'LS-10'],
      'LS',
    );
    expect(result[0].label).toBe('LS-11');
    expect(numberDigits([], 'LS')).toBe(3);
  });
  it('highestNumber erkennt das Präfix ohne Rücksicht auf Groß-/Kleinschreibung', () => {
    expect(highestNumber(['ls-9', 'LS 12', 'X-99'], 'LS')).toBe(12);
  });
});

describe('Hilfsfunktionen', () => {
  it('sortReadingOrder fasst Zeilen zusammen', () => {
    const items = [
      { page: 1, x: 0.8, y: 0.105, id: 'b' },
      { page: 1, x: 0.2, y: 0.1, id: 'a' },
      { page: 1, x: 0.1, y: 0.5, id: 'c' },
      { page: 2, x: 0.1, y: 0.0, id: 'd' },
    ];
    expect(sortReadingOrder(items).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('dedupeCandidates entfernt doppelte Bezeichnungen und Positionen', () => {
    const c: PlanCandidate[] = [
      { label: 'LS-1', page: 1, x: 0.1, y: 0.1, source: 'text' },
      { label: 'LS-01', page: 1, x: 0.5, y: 0.5, source: 'text' },
      { page: 1, x: 0.1001, y: 0.1, source: 'manual' },
      { page: 2, x: 0.1, y: 0.1, source: 'manual' },
    ];
    expect(dedupeCandidates(c)).toHaveLength(2);
  });
  it('labelsFromTexts setzt aufgeteilte PDF-Texte zusammen', () => {
    const found = labelsFromTexts(
      [
        { page: 1, text: 'LS-', x: 0.1, y: 0.2, left: 0.09, right: 0.11 },
        { page: 1, text: '07', x: 0.115, y: 0.2, left: 0.111, right: 0.12 },
        { page: 1, text: 'LS-08', x: 0.5, y: 0.5 },
      ],
      'LS',
    );
    expect(found.map((f) => f.label).sort()).toEqual(['LS-07', 'LS-08']);
  });
});

describe('Beschriftungs-Muster', () => {
  const texts = [
    { page: 1, x: 0.1, y: 0.1, text: 'B a /E - 1 /E A /LS/4/1/13' },
    { page: 1, x: 0.2, y: 0.1, text: 'B a /E - 1 /E A /LS/4/13/1' },
    { page: 1, x: 0.3, y: 0.1, text: 'Ba/E-1/EA/LS/3/2/2' },
    { page: 1, x: 0.4, y: 0.1, text: 'DD HKLS' },
    { page: 1, x: 0.5, y: 0.1, text: 'DD HKLS' },
    { page: 1, x: 0.6, y: 0.1, text: '29' },
    { page: 1, x: 0.7, y: 0.1, text: '30' },
    { page: 1, x: 0.8, y: 0.1, text: 'E-1' },
    { page: 1, x: 0.9, y: 0.1, text: 'E-1' },
    { page: 1, x: 0.1, y: 0.2, text: 'KK21-10611' },
    { page: 1, x: 0.2, y: 0.2, text: 'KK21-10612' },
  ];

  it('textShape ersetzt Nummern und entfernt Leerraum', () => {
    expect(textShape('B a /E - 1 /E A /LS/4/1/13')).toBe('Ba/E-#/EA/LS/#/#/#');
  });

  it('schlägt Muster mit Präfix vor, ignoriert reine Zahlen und Wiederholungen ohne Nummernwechsel', () => {
    const patterns = findLabelPatterns(texts, 'LS');
    expect(patterns[0]).toMatchObject({ shape: 'Ba/E-#/EA/LS/#/#/#', count: 3, suggested: true });
    expect(patterns.map((p) => p.shape)).toEqual(['Ba/E-#/EA/LS/#/#/#', 'KK#-#']);
    expect(patterns[1].suggested).toBe(false);
  });

  it('übernimmt Bezeichnungen ohne Leerzeichen-Artefakte', () => {
    const found = labelsFromPatterns(texts, ['Ba/E-#/EA/LS/#/#/#']);
    expect(found.map((c) => c.label)).toEqual([
      'Ba/E-1/EA/LS/4/1/13',
      'Ba/E-1/EA/LS/4/13/1',
      'Ba/E-1/EA/LS/3/2/2',
    ]);
  });

  it('labelKey macht zusammengesetzte Bezeichnungen vergleichbar', () => {
    expect(labelKey('B a /E - 1 /E A /LS/4/01/13')).toBe(labelKey('Ba/E-1/EA/LS/4/1/13'));
    expect(labelKey('Ba/E-1/EA/LS/4/1/13')).not.toBe(labelKey('Ba/E-1/EA/LS/4/13/1'));
  });
});

describe('Auto-Nummerierung neben zusammengesetzten Namen', () => {
  it('ignoriert LS3.6.11 und Ba/E-1/EA/LS/4/1/13 beim Weiterzählen', () => {
    const [c] = assignAutoNames(
      [{ page: 1, x: 0, y: 0, source: 'manual' }],
      ['LS3.6.11', 'Ba/E-1/EA/LS/4/1/13'],
      'LS',
    );
    expect(c.label).toBe('LS-001');
  });
});
