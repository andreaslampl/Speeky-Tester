import { describe, expect, it } from 'vitest';
import { escapeCsv } from './csv';

describe('escapeCsv', () => {
  it('lässt einfache Werte unverändert', () => {
    expect(escapeCsv('LS-001')).toBe('LS-001');
    expect(escapeCsv(42)).toBe('42');
    expect(escapeCsv(undefined)).toBe('');
  });

  it('quotet Strichpunkt (Trennzeichen), Komma, Anführungszeichen und Zeilenumbrüche', () => {
    expect(escapeCsv('a;b')).toBe('"a;b"');
    expect(escapeCsv('a,b')).toBe('"a,b"');
    expect(escapeCsv('sagt "hallo"')).toBe('"sagt ""hallo"""');
    expect(escapeCsv('Zeile1\nZeile2')).toBe('"Zeile1\nZeile2"');
    expect(escapeCsv('Zeile1\r\nZeile2')).toBe('"Zeile1\r\nZeile2"');
  });

  it('entschärft Formeln für Excel', () => {
    expect(escapeCsv('=SUMME(A1)')).toBe("'=SUMME(A1)");
    expect(escapeCsv('@cmd')).toBe("'@cmd");
    expect(escapeCsv('-LS-001')).toBe('-LS-001');
  });
});
