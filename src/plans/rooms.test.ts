import { describe, expect, it } from 'vitest';
import { cleanPdfSpacing, findRoomStamps, isPlaceText, nearestPlaceName } from './rooms';

describe('cleanPdfSpacing', () => {
  it('fügt zerlegte Wörter zusammen', () => {
    expect(cleanPdfSpacing('F oyer Gästeaufzug')).toBe('Foyer Gästeaufzug');
    expect(cleanPdfSpacing('B eachcl ub')).toBe('Beachclub');
    expect(cleanPdfSpacing('in Blende')).toBe('in Blende');
    expect(cleanPdfSpacing('Villa 4')).toBe('Villa 4');
  });
});

describe('isPlaceText', () => {
  it('erkennt Orte, nicht Maße oder Plankopf', () => {
    expect(isPlaceText('Klasse 1.01')).toBe(true);
    expect(isPlaceText('WC Damen')).toBe(true);
    // Kurze Codes wie Achsbeschriftungen (A1, G1) sind keine Orte.
    expect(isPlaceText('G1')).toBe(false);
    expect(isPlaceText('+2.40m')).toBe(false);
    expect(isPlaceText('Maßstab:')).toBe(false);
    expect(isPlaceText('115.10m2')).toBe(false);
    expect(isPlaceText('29')).toBe(false);
  });
});

describe('nearestPlaceName', () => {
  const texts = [
    { page: 1, x: 0.2, y: 0.2, text: 'F oyer', size: 0.004 },
    { page: 1, x: 0.6, y: 0.2, text: 'Küche', size: 0.004 },
    { page: 1, x: 0.21, y: 0.21, text: 'Ba/E-1/EA/LS/4/1/13', size: 0.002 },
    { page: 2, x: 0.2, y: 0.2, text: 'Keller', size: 0.004 },
  ];
  const isLabel = (t: string) => t.includes('/LS/');

  it('liefert den nächsten Ortsnamen auf derselben Seite, ohne Lautsprecher-Bezeichnungen', () => {
    expect(nearestPlaceName(texts, 1, 0.22, 0.22, isLabel)).toBe('Foyer');
    expect(nearestPlaceName(texts, 1, 0.55, 0.25, isLabel)).toBe('Küche');
    expect(nearestPlaceName(texts, 2, 0.2, 0.25, isLabel)).toBe('Keller');
  });

  it('nichts in der Nähe → undefined', () => {
    expect(nearestPlaceName(texts, 1, 0.9, 0.9, isLabel)).toBeUndefined();
  });
});

describe('Raumstempel', () => {
  // Aufbau wie im echten Plan: Nummer, Name, Belag, Fläche – je ~0.004 auseinander.
  const stamp = [
    { page: 1, x: 0.5, y: 0.5, text: '148.20m2' },
    { page: 1, x: 0.5036, y: 0.5, text: 'Naturstein' },
    { page: 1, x: 0.507, y: 0.5, text: 'Lobby' },
    { page: 1, x: 0.51, y: 0.5, text: 'A.03.02.01' },
  ];

  it('nimmt den Namen neben der Raumnummer, nicht den Bodenbelag', () => {
    expect(findRoomStamps(stamp)).toEqual([
      { page: 1, x: 0.5, y: 0.5, name: 'Lobby', number: 'A.03.02.01' },
    ]);
  });

  it('nearestPlaceName bevorzugt den Raumstempel', () => {
    const texts = [...stamp, { page: 1, x: 0.56, y: 0.5, text: 'Teppich' }];
    expect(nearestPlaceName(texts, 1, 0.57, 0.5)).toBe('Lobby (A.03.02.01)');
  });
});
