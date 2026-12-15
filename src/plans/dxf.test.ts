import { describe, expect, it } from 'vitest';
import { assignAutoNames } from './detect';
import { cleanMText, dxfCandidates, guessSpeakerBlocks, parseDxfPlan, readInsertAttributes } from './dxf';
import { buildDxf } from './testing/dxfFixture';

const sample = buildDxf({
  walls: [
    [0, 0, 20000, 0],
    [20000, 0, 20000, 10000],
    [20000, 10000, 0, 10000],
    [0, 10000, 0, 0],
  ],
  inserts: [
    { x: 2000, y: 8000, attrib: 'LS-07' },
    { x: 6000, y: 8000 },
    { x: 10000, y: 8000 },
    { x: 14000, y: 2000 },
    { x: 5000, y: 5000, block: 'TUER' },
  ],
  texts: [
    { x: 6200, y: 8100, text: 'LS-03' },
    { x: 1000, y: 1000, text: 'Raum 1.01' },
  ],
});

describe('parseDxfPlan', () => {
  const plan = parseDxfPlan(sample);

  it('erzeugt ein SVG mit der Planausdehnung', () => {
    expect(plan.svg.startsWith('<svg')).toBe(true);
    expect(plan.svg).toContain('LS-03');
    expect(plan.width).toBeGreaterThan(20000);
    expect(plan.height).toBeGreaterThan(10000);
  });

  it('zählt Blöcke und liest Attribute', () => {
    expect(plan.blockCounts).toEqual([
      { name: 'LS_SYMBOL', count: 4 },
      { name: 'TUER', count: 1 },
    ]);
    expect(plan.inserts[0].attribs).toEqual(['LS-07']);
    expect(plan.inserts[1].attribs).toEqual([]);
  });

  it('normalisiert Positionen mit Ursprung oben links', () => {
    const first = plan.inserts[0];
    expect(first.x).toBeGreaterThan(0.05);
    expect(first.x).toBeLessThan(0.15);
    expect(first.y).toBeLessThan(0.3); // y=8000 von 10000 → oben
  });

  it('Symbole: Attribut, nächste Beschriftung, sonst Auto-Nummer', () => {
    const c = dxfCandidates(plan, ['LS_SYMBOL'], 'LS');
    expect(c).toHaveLength(4);
    const named = assignAutoNames(c, [], 'LS');
    expect(named.map((n) => n.label)).toEqual(['LS-07', 'LS-03', 'LS-08', 'LS-09']);
  });

  it('ohne Symbol-Auswahl zählen nur Beschriftungen', () => {
    const c = dxfCandidates(plan, [], 'LS');
    expect(c.map((x) => x.label)).toEqual(['LS-03']);
  });
});

describe('DXF-Hilfen', () => {
  it('readInsertAttributes ordnet Attribute dem richtigen INSERT zu', () => {
    expect(readInsertAttributes(sample).map((a) => a.length)).toEqual([1, 0, 0, 0, 0]);
  });
  it('cleanMText entfernt Formatierung', () => {
    expect(cleanMText('{\\fArial|b1;LS-01}\\PDecke')).toBe('LS-01\nDecke');
  });
  it('guessSpeakerBlocks erkennt typische Blocknamen', () => {
    expect(guessSpeakerBlocks(['LS_SYMBOL', 'TUER', 'Lautsprecher-Decke', 'FLS'])).toEqual([
      'LS_SYMBOL',
      'Lautsprecher-Decke',
    ]);
  });
});
