import type { LiveFrame, MeasurementResult, MeasurementStatus } from '../types';

const FFT_SIZE = 8192;
export const DEFAULT_FREQUENCY_TOLERANCE_HZ = 50;

/** Ab diesem Abstand Peak ↔ Rauschboden gilt der Ton als erkannt. */
export const DETECTION_SNR_DB = 6;
/** Unterhalb dieses Abstands ist im Band gar nichts zu sehen (→ inconclusive). */
export const INCONCLUSIVE_SNR_DB = 3;
/** Untergrenze für dB-Werte (getFloatFrequencyData liefert bei Stille -Infinity). */
export const SILENCE_DB = -160;

/**
 * getFloatFrequencyData normiert mit 1/N, nutzt ein Blackman-Fenster
 * (kohärente Verstärkung ≈ 0,42) und liefert nur eine Spektrumseite.
 * Diese Korrektur macht aus dem Bin-Pegel den Pegel eines Sinus in dBFS
 * (Vollaussteuerung ≈ 0 dBFS). Der SNR bleibt davon unberührt.
 */
export const SINE_CORRECTION_DB = 20 * Math.log10(2 / 0.42);

/** Lücke zwischen Zielband und Rauschbereich (Fenster-Leakage des Tons). */
const NOISE_GAP_BINS = 4;
/** Mindestbreite des Rauschbereichs je Seite. */
const NOISE_MIN_WIDTH_BINS = 16;
/** Ausschnitt um die Zielfrequenz für die Live-Anzeige. */
const SPECTRUM_VIEW_HZ = 2000;
const SPECTRUM_BARS = 64;
const SPECTRUM_MIN_DB = -120;
const SPECTRUM_MAX_DB = -10;

export interface SpectrumAnalysis {
  /** Pegel des stärksten Bins im Zielband (dBFS). */
  levelDbfs: number;
  /** Median der Bins neben dem Zielband (dBFS). */
  noiseFloorDbfs: number;
  snrDb: number;
  /** Frequenz des stärksten Bins im Zielband. */
  peakFrequencyHz: number;
  /** Zielband liegt (teilweise) oberhalb der Nyquist-Frequenz des Geräts. */
  outOfRange: boolean;
}

function clampDb(db: number): number {
  return Number.isFinite(db) ? Math.max(db, SILENCE_DB) : SILENCE_DB;
}

function median(values: number[]): number {
  if (values.length === 0) return SILENCE_DB;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Analysiert ein Spektrum in dB (wie von AnalyserNode.getFloatFrequencyData).
 * `spectrumDb.length` ist die Anzahl der Bins (= fftSize / 2).
 */
export function analyzeSpectrum(
  spectrumDb: ArrayLike<number>,
  sampleRate: number,
  frequencyHz: number,
  frequencyToleranceHz: number,
): SpectrumAnalysis {
  const binCount = spectrumDb.length;
  const nyquist = sampleRate / 2;
  const binHz = nyquist / binCount;
  const lowHz = Math.max(0, frequencyHz - frequencyToleranceHz);
  const highHz = frequencyHz + frequencyToleranceHz;
  const outOfRange = highHz >= nyquist;

  const start = Math.max(1, Math.floor(lowHz / binHz));
  const end = Math.min(binCount - 1, Math.ceil(highHz / binHz));
  if (start > end) {
    return {
      levelDbfs: SILENCE_DB,
      noiseFloorDbfs: SILENCE_DB,
      snrDb: 0,
      peakFrequencyHz: frequencyHz,
      outOfRange: true,
    };
  }

  let peakIndex = start;
  let peakDb = clampDb(spectrumDb[start]);
  for (let i = start + 1; i <= end; i++) {
    const db = clampDb(spectrumDb[i]);
    if (db > peakDb) {
      peakDb = db;
      peakIndex = i;
    }
  }

  const width = Math.max(NOISE_MIN_WIDTH_BINS, end - start + 1);
  const noise: number[] = [];
  const leftEnd = start - NOISE_GAP_BINS - 1;
  for (let i = Math.max(1, leftEnd - width + 1); i <= leftEnd; i++) {
    noise.push(clampDb(spectrumDb[i]));
  }
  const rightStart = end + NOISE_GAP_BINS + 1;
  for (let i = rightStart; i <= Math.min(binCount - 1, rightStart + width - 1); i++) {
    noise.push(clampDb(spectrumDb[i]));
  }
  const noiseFloorDbfs = median(noise);

  return {
    levelDbfs: peakDb,
    noiseFloorDbfs,
    snrDb: peakDb - noiseFloorDbfs,
    peakFrequencyHz: peakIndex * binHz,
    outOfRange,
  };
}

export function isDetected(analysis: SpectrumAnalysis): boolean {
  return !analysis.outOfRange && analysis.snrDb >= DETECTION_SNR_DB;
}

export function classifyResult(
  analysis: SpectrumAnalysis,
  passSnrThreshold: number,
): MeasurementStatus {
  if (analysis.outOfRange) return 'inconclusive';
  const detected = isDetected(analysis);
  if (detected && analysis.snrDb >= passSnrThreshold) return 'pass';
  if (!detected && analysis.snrDb < INCONCLUSIVE_SNR_DB) return 'inconclusive';
  return 'fail';
}

/** Mittelt mehrere Spektren über die Leistung (nicht über dB-Werte). */
export class SpectrumAverager {
  private sum: Float64Array | null = null;
  private count = 0;

  add(spectrumDb: ArrayLike<number>): void {
    if (!this.sum || this.sum.length !== spectrumDb.length) {
      this.sum = new Float64Array(spectrumDb.length);
      this.count = 0;
    }
    for (let i = 0; i < spectrumDb.length; i++) {
      this.sum[i] += 10 ** (clampDb(spectrumDb[i]) / 10);
    }
    this.count++;
  }

  get frames(): number {
    return this.count;
  }

  average(): Float64Array {
    const out = new Float64Array(this.sum?.length ?? 0);
    if (!this.sum || this.count === 0) return out;
    for (let i = 0; i < out.length; i++) {
      out[i] = clampDb(10 * Math.log10(this.sum[i] / this.count));
    }
    return out;
  }
}

/** Mittelwert von dB-Werten über die Leistung. */
export function powerMeanDb(values: number[]): number {
  if (values.length === 0) return SILENCE_DB;
  const mean =
    values.reduce((s, db) => s + 10 ** (clampDb(db) / 10), 0) / values.length;
  return clampDb(10 * Math.log10(mean));
}

/** Ausschnitt um die Zielfrequenz, Max-Pooling, normalisiert auf 0..1. */
export function buildSpectrumView(
  spectrumDb: ArrayLike<number>,
  sampleRate: number,
  frequencyHz: number,
): number[] {
  const binCount = spectrumDb.length;
  const binHz = sampleRate / 2 / binCount;
  const first = Math.max(1, Math.floor((frequencyHz - SPECTRUM_VIEW_HZ) / binHz));
  const last = Math.min(binCount - 1, Math.ceil((frequencyHz + SPECTRUM_VIEW_HZ) / binHz));
  const total = last - first + 1;
  if (total <= 0) return [];
  const bars = Math.min(SPECTRUM_BARS, total);
  const out: number[] = [];
  for (let b = 0; b < bars; b++) {
    const from = first + Math.floor((b * total) / bars);
    const to = first + Math.floor(((b + 1) * total) / bars) - 1;
    let max = SILENCE_DB;
    for (let i = from; i <= Math.max(from, to); i++) {
      max = Math.max(max, clampDb(spectrumDb[i]));
    }
    const norm = (max - SPECTRUM_MIN_DB) / (SPECTRUM_MAX_DB - SPECTRUM_MIN_DB);
    out.push(Math.min(1, Math.max(0, norm)));
  }
  return out;
}

export function formatFrequencyBand(
  frequencyHz: number,
  toleranceHz: number,
): string {
  return `${frequencyHz} Hz ±${toleranceHz} Hz`;
}

function abortError(): DOMException {
  return new DOMException('Measurement aborted', 'AbortError');
}

export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError';
}

/** Mikrofon verweigert oder nicht vorhanden (Meldung des Browsers ist nicht übersetzt). */
export function isMicAccessError(e: unknown): boolean {
  return (
    e instanceof DOMException &&
    ['NotAllowedError', 'NotFoundError', 'SecurityError', 'NotReadableError'].includes(e.name)
  );
}

export class AudioAnalyzer {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private dataArray: Float32Array<ArrayBuffer> | null = null;

  async start(): Promise<void> {
    if (this.context) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    try {
      this.stream = stream;
      this.context = new AudioContext();
      // iOS/Safari startet den Kontext nach einem await oft "suspended".
      if (this.context.state === 'suspended') {
        await this.context.resume();
      }
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = FFT_SIZE;
      this.analyser.smoothingTimeConstant = 0.3;
      this.dataArray = new Float32Array(this.analyser.frequencyBinCount);
      this.source = this.context.createMediaStreamSource(stream);
      this.source.connect(this.analyser);
    } catch (e) {
      this.stop();
      throw e;
    }
  }

  stop(): void {
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.context?.close();
    this.context = null;
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.dataArray = null;
  }

  private readSpectrum(): { data: Float32Array; sampleRate: number } | null {
    if (!this.analyser || !this.dataArray || !this.context) return null;
    this.analyser.getFloatFrequencyData(this.dataArray);
    for (let i = 0; i < this.dataArray.length; i++) {
      this.dataArray[i] += SINE_CORRECTION_DB;
    }
    return { data: this.dataArray, sampleRate: this.context.sampleRate };
  }

  analyzeFrame(
    frequencyHz: number,
    frequencyToleranceHz: number = DEFAULT_FREQUENCY_TOLERANCE_HZ,
  ): LiveFrame {
    const spectrum = this.readSpectrum();
    if (!spectrum) {
      return {
        levelDbfs: SILENCE_DB,
        noiseFloorDbfs: SILENCE_DB,
        snrDb: 0,
        detected: false,
        spectrum: [],
      };
    }
    const analysis = analyzeSpectrum(
      spectrum.data,
      spectrum.sampleRate,
      frequencyHz,
      frequencyToleranceHz,
    );
    return {
      levelDbfs: analysis.levelDbfs,
      noiseFloorDbfs: analysis.noiseFloorDbfs,
      snrDb: analysis.snrDb,
      detected: isDetected(analysis),
      spectrum: buildSpectrumView(spectrum.data, spectrum.sampleRate, frequencyHz),
    };
  }

  /**
   * Misst über `durationMs`. Das Ergebnis wird aus dem über die Leistung
   * gemittelten Spektrum berechnet – das glättet Rauschen deutlich stärker
   * als ein Mittelwert einzelner Frames.
   */
  async measure(
    frequencyHz: number,
    durationMs: number,
    passSnrThreshold: number,
    frequencyToleranceHz: number = DEFAULT_FREQUENCY_TOLERANCE_HZ,
    onFrame?: (frame: LiveFrame) => void,
    signal?: AbortSignal,
  ): Promise<MeasurementResult> {
    if (signal?.aborted) throw abortError();
    await this.start();
    if (signal?.aborted) {
      this.stop();
      throw abortError();
    }
    const averager = new SpectrumAverager();
    const frameLevels: number[] = [];
    let sampleRate = this.context?.sampleRate ?? 48000;
    const startTime = performance.now();
    while (performance.now() - startTime < durationMs) {
      if (signal?.aborted) {
        this.stop();
        throw abortError();
      }
      const spectrum = this.readSpectrum();
      if (!spectrum) throw abortError();
      sampleRate = spectrum.sampleRate;
      averager.add(spectrum.data);
      const frame = this.analyzeFrame(frequencyHz, frequencyToleranceHz);
      frameLevels.push(frame.levelDbfs);
      onFrame?.(frame);
      await new Promise((r) => setTimeout(r, 50));
    }
    if (averager.frames === 0) {
      return {
        detected: false,
        levelDbfs: SILENCE_DB,
        noiseFloorDbfs: SILENCE_DB,
        snrDb: 0,
        peakDbfs: SILENCE_DB,
        avgDbfs: SILENCE_DB,
        status: 'inconclusive',
      };
    }
    const analysis = analyzeSpectrum(
      averager.average(),
      sampleRate,
      frequencyHz,
      frequencyToleranceHz,
    );
    return {
      detected: isDetected(analysis),
      levelDbfs: analysis.levelDbfs,
      noiseFloorDbfs: analysis.noiseFloorDbfs,
      snrDb: analysis.snrDb,
      peakDbfs: Math.max(...frameLevels),
      avgDbfs: powerMeanDb(frameLevels),
      status: classifyResult(analysis, passSnrThreshold),
    };
  }
}

export function applySplCalibration(
  levelDbfs: number,
  calibration?: { offsetDbSpl: number; referenceDbfs: number; referenceDbSpl: number },
): number | undefined {
  if (!calibration) return undefined;
  const offset = calibration.referenceDbSpl - calibration.referenceDbfs;
  return levelDbfs + offset;
}

export function getDeviceInfo(): string {
  return navigator.userAgent;
}
