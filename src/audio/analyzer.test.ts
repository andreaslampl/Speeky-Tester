import { describe, expect, it } from 'vitest';
import {
  analyzeSpectrum,
  buildSpectrumView,
  classifyResult,
  isDetected,
  powerMeanDb,
  SpectrumAverager,
} from './analyzer';

const SAMPLE_RATE = 48000;
const BINS = 4096; // fftSize 8192
const BIN_HZ = SAMPLE_RATE / 2 / BINS;

/** Deterministischer Zufall, damit Tests reproduzierbar sind. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Rauschspektrum: Leistung exponentialverteilt um `noiseDb` (wie echtes FFT-Rauschen). */
function noiseSpectrum(noiseDb: number, seed = 1): Float32Array {
  const rand = rng(seed);
  const out = new Float32Array(BINS);
  for (let i = 0; i < BINS; i++) {
    const power = -Math.log(1 - rand()) * 10 ** (noiseDb / 10);
    out[i] = 10 * Math.log10(power);
  }
  return out;
}

/** Fügt einen Sinus hinzu (Leakage auf ±2 Bins wie beim Blackman-Fenster). */
function addTone(spectrum: Float32Array, frequencyHz: number, levelDb: number) {
  const center = Math.round(frequencyHz / BIN_HZ);
  const shape = [-12, -6, 0, -6, -12];
  shape.forEach((rel, k) => {
    const i = center + k - 2;
    const sum = 10 ** (spectrum[i] / 10) + 10 ** ((levelDb + rel) / 10);
    spectrum[i] = 10 * Math.log10(sum);
  });
  return spectrum;
}

function averaged(make: (seed: number) => Float32Array, frames = 60) {
  const avg = new SpectrumAverager();
  for (let f = 0; f < frames; f++) avg.add(make(f + 1));
  return avg.average();
}

describe('analyzeSpectrum', () => {
  it('misst den Tonpegel in echten dBFS', () => {
    const spec = addTone(noiseSpectrum(-110), 19000, -40);
    const a = analyzeSpectrum(spec, SAMPLE_RATE, 19000, 50);
    expect(a.levelDbfs).toBeCloseTo(-40, 0);
    expect(a.noiseFloorDbfs).toBeGreaterThan(-115);
    expect(a.noiseFloorDbfs).toBeLessThan(-105);
    expect(a.snrDb).toBeGreaterThan(60);
    expect(Math.abs(a.peakFrequencyHz - 19000)).toBeLessThan(BIN_HZ);
    expect(isDetected(a)).toBe(true);
  });

  it('Pegel hängt nicht von der Toleranz ab', () => {
    const spec = addTone(noiseSpectrum(-110), 19000, -50);
    const narrow = analyzeSpectrum(spec, SAMPLE_RATE, 19000, 20);
    const wide = analyzeSpectrum(spec, SAMPLE_RATE, 19000, 400);
    expect(wide.levelDbfs).toBeCloseTo(narrow.levelDbfs, 5);
  });

  it('findet einen Ton, der innerhalb der Toleranz verschoben ist', () => {
    const spec = addTone(noiseSpectrum(-110), 19040, -50);
    const a = analyzeSpectrum(spec, SAMPLE_RATE, 19000, 50);
    expect(a.levelDbfs).toBeCloseTo(-50, 0);
    expect(Math.abs(a.peakFrequencyHz - 19040)).toBeLessThan(BIN_HZ);
  });

  it('erkennt im gemittelten reinen Rauschen keinen Ton', () => {
    const spec = averaged((seed) => noiseSpectrum(-100, seed));
    const a = analyzeSpectrum(spec, SAMPLE_RATE, 19000, 50);
    expect(Math.abs(a.noiseFloorDbfs - -100)).toBeLessThan(2);
    expect(a.snrDb).toBeLessThan(3);
    expect(isDetected(a)).toBe(false);
    expect(classifyResult(a, 6)).toBe('inconclusive');
  });

  it('erkennt einen schwachen Ton nach Mittelung', () => {
    const spec = averaged((seed) => addTone(noiseSpectrum(-100, seed), 19000, -88));
    const a = analyzeSpectrum(spec, SAMPLE_RATE, 19000, 50);
    expect(a.snrDb).toBeGreaterThan(9);
    expect(classifyResult(a, 6)).toBe('pass');
  });

  it('Ton über der Nyquist-Frequenz → inconclusive', () => {
    const spec = noiseSpectrum(-100);
    const a = analyzeSpectrum(spec, 44100, 22000, 100);
    expect(a.outOfRange).toBe(true);
    expect(isDetected(a)).toBe(false);
    expect(classifyResult(a, 6)).toBe('inconclusive');
  });

  it('verkraftet -Infinity (digitale Stille)', () => {
    const spec = new Float32Array(BINS).fill(-Infinity);
    const a = analyzeSpectrum(spec, SAMPLE_RATE, 19000, 50);
    expect(Number.isFinite(a.levelDbfs)).toBe(true);
    expect(a.snrDb).toBe(0);
    expect(classifyResult(a, 6)).toBe('inconclusive');
  });
});

describe('classifyResult', () => {
  const base = {
    levelDbfs: -60,
    noiseFloorDbfs: -70,
    peakFrequencyHz: 19000,
    outOfRange: false,
  };
  it('pass, wenn erkannt und über der Schwelle', () => {
    expect(classifyResult({ ...base, snrDb: 10 }, 6)).toBe('pass');
  });
  it('fail, wenn erkannt aber unter der Pass-Schwelle', () => {
    expect(classifyResult({ ...base, snrDb: 8 }, 12)).toBe('fail');
  });
  it('fail, wenn knapp nicht erkannt', () => {
    expect(classifyResult({ ...base, snrDb: 4 }, 6)).toBe('fail');
  });
  it('inconclusive, wenn nichts im Band ist', () => {
    expect(classifyResult({ ...base, snrDb: 1 }, 6)).toBe('inconclusive');
  });
});

describe('Hilfsfunktionen', () => {
  it('powerMeanDb mittelt über Leistung', () => {
    expect(powerMeanDb([-10, -10])).toBeCloseTo(-10, 5);
    expect(powerMeanDb([0, -100])).toBeCloseTo(-3.01, 1);
  });

  it('Spektrum-Ansicht zeigt den Ton und bleibt in 0..1', () => {
    const spec = addTone(noiseSpectrum(-110), 19000, -30);
    const view = buildSpectrumView(spec, SAMPLE_RATE, 19000);
    expect(view.length).toBeGreaterThan(0);
    expect(Math.max(...view)).toBeGreaterThan(0.8);
    expect(view.every((v) => v >= 0 && v <= 1)).toBe(true);
  });
});
