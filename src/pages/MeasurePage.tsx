import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  addMeasurement,
  getCalibration,
  getMeasurementsForSession,
  getPlansForProject,
  getSpeakersForSession,
} from '../db';
import {
  applySplCalibration,
  AudioAnalyzer,
  formatFrequencyBand,
  getDeviceInfo,
  isAbortError,
  isMicAccessError,
} from '../audio/analyzer';
import { useSession } from '../hooks/useSession';
import { localeFor, useT } from '../i18n';
import { NumericInput } from '../components/NumericInput';
import { PlanSnippet } from '../components/PlanSnippet';
import { nextSpeaker } from '../lib/nextSpeaker';
import { markerStateFor } from '../plans/exportPlan';
import type { LiveFrame, Measurement, MeasurementResult, Plan, Speaker } from '../types';

type Phase = 'select' | 'countdown' | 'measuring' | 'result';
type MeasureMode = 'list' | 'adhoc';

export function MeasurePage() {
  const { t } = useT();
  const { session, project } = useSession();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  /** Vom Plan aus gestartet → nach dem Speichern zurück zum Plan. */
  const fromPlan = searchParams.get('from') === 'plan';
  const analyzerRef = useRef<AudioAnalyzer | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** Sitzung, deren Standardparameter zuletzt übernommen wurden. */
  const paramsSessionRef = useRef<number | null>(null);
  const [mode, setMode] = useState<MeasureMode>(
    searchParams.get('mode') === 'adhoc' ? 'adhoc' : 'list',
  );
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [testedIds, setTestedIds] = useState<Set<number>>(new Set());
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [adhocLabel, setAdhocLabel] = useState('');
  const [adhocLocation, setAdhocLocation] = useState('');
  const [frequency, setFrequency] = useState(19000);
  const [frequencyTolerance, setFrequencyTolerance] = useState(50);
  const [duration, setDuration] = useState(5000);
  const [phase, setPhase] = useState<Phase>('select');
  const [countdown, setCountdown] = useState(3);
  const [live, setLive] = useState<LiveFrame | null>(null);
  const [result, setResult] = useState<MeasurementResult | null>(null);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!session?.id) return;
    const [allSpeakers, measurements, allPlans] = await Promise.all([
      getSpeakersForSession(session.id),
      getMeasurementsForSession(session.id),
      getPlansForProject(session.projectId),
    ]);
    setSpeakers(allSpeakers);
    setMeasurements(measurements);
    setPlans(allPlans);
    setTestedIds(
      new Set(
        measurements
          .filter((m) => m.speakerId != null)
          .map((m) => m.speakerId!),
      ),
    );
    // Standardparameter nur beim ersten Laden einer Sitzung übernehmen,
    // damit eigene Eingaben nicht bei jedem Neuladen verloren gehen.
    if (paramsSessionRef.current !== session.id) {
      paramsSessionRef.current = session.id;
      setFrequency(session.settings.defaultFrequency);
      setFrequencyTolerance(session.settings.frequencyToleranceHz);
      setDuration(session.settings.defaultDurationMs);
    }
    setSelectedId((prev) => {
      if (prev != null && allSpeakers.some((s) => s.id === prev)) return prev;
      const next = allSpeakers.find(
        (s) => !measurements.some((m) => m.speakerId === s.id),
      );
      return next?.id ?? allSpeakers[0]?.id ?? null;
    });
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (searchParams.get('mode') === 'adhoc') {
      setMode('adhoc');
    }
    const speakerParam = Number(searchParams.get('speaker'));
    if (speakerParam) {
      setMode('list');
      setSelectedId(speakerParam);
    }
  }, [searchParams]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      analyzerRef.current?.stop();
    };
  }, []);

  const selected = speakers.find((s) => s.id === selectedId);
  const canMeasure =
    session?.id &&
    (mode === 'adhoc' || (mode === 'list' && selectedId != null));

  async function startCountdown() {
    setError('');
    if (!canMeasure) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('countdown');
    setCountdown(3);
    for (let i = 3; i > 0; i--) {
      setCountdown(i);
      await new Promise((r) => setTimeout(r, 1000));
      if (controller.signal.aborted) return;
    }
    await runMeasurement(controller.signal);
  }

  function cancelMeasurement() {
    abortRef.current?.abort();
    analyzerRef.current?.stop();
    setLive(null);
    setPhase('select');
  }

  async function runMeasurement(signal: AbortSignal) {
    if (!session?.id || !canMeasure || signal.aborted) return;
    setPhase('measuring');
    setLive(null);
    setResult(null);
    try {
      if (!analyzerRef.current) {
        analyzerRef.current = new AudioAnalyzer();
      }
      const calibration = await getCalibration();
      const measurement = await analyzerRef.current.measure(
        frequency,
        duration,
        session.settings.passSnrThreshold,
        frequencyTolerance,
        setLive,
        signal,
      );
      const levelDbSpl = applySplCalibration(measurement.levelDbfs, calibration);
      setResult({ ...measurement, levelDbSpl });
      setPhase('result');
    } catch (e) {
      if (isAbortError(e)) return;
      setError(
        isMicAccessError(e) || !(e instanceof Error) ? t('measure.micError') : e.message,
      );
      setPhase('select');
    }
  }

  async function saveResult() {
    if (!result || !session?.id || !canMeasure) return;

    const base = {
      sessionId: session.id,
      frequencyHz: frequency,
      frequencyToleranceHz: frequencyTolerance,
      durationMs: duration,
      timestamp: new Date().toISOString(),
      detected: result.detected,
      levelDbfs: result.levelDbfs,
      noiseFloorDbfs: result.noiseFloorDbfs,
      snrDb: result.snrDb,
      peakDbfs: result.peakDbfs,
      avgDbfs: result.avgDbfs,
      levelDbSpl: result.levelDbSpl,
      status: result.status,
      notes: notes.trim() || undefined,
      deviceInfo: getDeviceInfo(),
    };

    if (mode === 'adhoc') {
      const label =
        adhocLabel.trim() ||
        t('measure.adhocDefaultLabel', {
          time: new Date().toLocaleTimeString(localeFor(), {
            hour: '2-digit',
            minute: '2-digit',
          }),
        });
      await addMeasurement({
        ...base,
        adhocLabel: label,
        adhocLocation: adhocLocation.trim() || undefined,
      });
      setAdhocLabel('');
      setAdhocLocation('');
    } else {
      await addMeasurement({
        ...base,
        speakerId: selectedId!,
      });
      // Nächsten ungeprüften Lautsprecher wählen – am Plan der nächstgelegene.
      const measuredId = selectedId!;
      const next = nextSpeaker(speakers, measuredId, new Set(testedIds).add(measuredId));
      if (fromPlan) {
        navigate(`/plan?speaker=${next?.id ?? measuredId}&measured=${measuredId}`);
        return;
      }
      if (next?.id) setSelectedId(next.id);
    }

    setNotes('');
    setResult(null);
    setPhase('select');
    await load();
  }

  if (!session) {
    return <p>{t('common.loadingSession')}</p>;
  }

  // Planausschnitt um den gewählten Lautsprecher (falls er auf einem Plan sitzt).
  const position = selected?.position;
  const snippetPlan = position ? plans.find((p) => p.id === position.planId) : undefined;
  const snippet =
    selected && position && snippetPlan ? (
      <PlanSnippet
        plan={snippetPlan}
        page={position.page}
        current={{
          id: selected.id!,
          x: position.x,
          y: position.y,
          label: selected.name,
          ...markerStateFor(selected, measurements),
        }}
        others={speakers
          .filter(
            (s) =>
              s.id !== selected.id &&
              s.position?.planId === position.planId &&
              s.position.page === position.page,
          )
          .map((s) => ({
            id: s.id!,
            x: s.position!.x,
            y: s.position!.y,
            label: s.name,
            ...markerStateFor(s, measurements),
          }))}
        onOpenPlan={() => navigate(`/plan?speaker=${selected.id}`)}
        onSelect={(id) => {
          if (phase === 'select' || phase === 'result') setSelectedId(id);
        }}
      />
    ) : null;

  return (
    <>
      {error && (
        <div className="card" style={{ borderColor: 'var(--danger)' }}>
          {error}
        </div>
      )}

      <div className="card">
        <p className="hint">
          {t('measure.activeSession')}: <strong>{project?.name}</strong> · {session.name}
        </p>
        <h2>{t('measure.mode')}</h2>
        <div className="btn-row">
          <button
            type="button"
            className={`btn ${mode === 'list' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setMode('list')}
            disabled={phase === 'measuring' || phase === 'countdown'}
          >
            {t('measure.fromList')}
          </button>
          <button
            type="button"
            className={`btn ${mode === 'adhoc' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setMode('adhoc')}
            disabled={phase === 'measuring' || phase === 'countdown'}
          >
            {t('measure.adhoc')}
          </button>
        </div>
        <p className="hint">
          {mode === 'adhoc' ? t('measure.adhocHint') : t('measure.listHint')}
        </p>
      </div>

      {mode === 'list' ? (
        <div className="card">
          <h2>{t('measure.chooseSpeaker')}</h2>
          {speakers.length === 0 ? (
            <div className="empty-state">
              <p>{t('measure.noSpeakers')}</p>
              <Link to="/speakers" className="btn btn-secondary">
                {t('measure.addSpeakers')}
              </Link>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setMode('adhoc')}
              >
                {t('measure.adhocInstead')}
              </button>
            </div>
          ) : (
            <>
              <div className="form-group">
                <select
                  value={selectedId ?? ''}
                  onChange={(e) => setSelectedId(Number(e.target.value))}
                  disabled={phase !== 'select' && phase !== 'result'}
                >
                  {speakers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} – {s.location}
                      {testedIds.has(s.id!) ? ' ✓' : ''}
                    </option>
                  ))}
                </select>
              </div>
              {selected && (
                <>
                  {selected.location && (
                    <p className="measure-location">{selected.location}</p>
                  )}
                  <p className="hint">
                    {selected.note || t('measure.noNote')} ·{' '}
                    {t('measure.progress', {
                      tested: testedIds.size,
                      total: speakers.length,
                    })}
                  </p>
                  {snippet}
                </>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="card">
          <h2>{t('measure.adhocTitle')}</h2>
          <div className="form-group">
            <label>{t('measure.labelOptional')}</label>
            <input
              placeholder={t('measure.labelPlaceholder')}
              value={adhocLabel}
              onChange={(e) => setAdhocLabel(e.target.value)}
              disabled={phase === 'measuring' || phase === 'countdown'}
            />
          </div>
          <div className="form-group">
            <label>{t('measure.locationOptional')}</label>
            <input
              placeholder={t('measure.locationPlaceholder')}
              value={adhocLocation}
              onChange={(e) => setAdhocLocation(e.target.value)}
              disabled={phase === 'measuring' || phase === 'countdown'}
            />
          </div>
          <p className="hint">{t('measure.adhocNote')}</p>
        </div>
      )}

      <div className="card">
        <h2>{t('measure.params')}</h2>
        <div className="form-group">
          <label>{t('measure.targetFreq')}</label>
          <NumericInput
            value={frequency}
            onChange={setFrequency}
            min={10000}
            max={24000}
            step={100}
            integer
            disabled={phase === 'measuring' || phase === 'countdown'}
          />
          <p className="hint">{t('measure.recommended')}</p>
        </div>
        <div className="form-group">
          <label>{t('measure.freqSpread')}</label>
          <NumericInput
            value={frequencyTolerance}
            onChange={setFrequencyTolerance}
            min={0}
            max={500}
            step={10}
            integer
            disabled={phase === 'measuring' || phase === 'countdown'}
          />
          <p className="hint">
            {t('measure.range', {
              band: formatFrequencyBand(frequency, frequencyTolerance),
            })}
          </p>
        </div>
        <div className="form-group">
          <label>{t('measure.duration')}</label>
          <NumericInput
            value={duration / 1000}
            onChange={(sec) => setDuration(sec * 1000)}
            min={2}
            max={30}
            integer
            disabled={phase === 'measuring' || phase === 'countdown'}
          />
        </div>
      </div>

      {phase === 'select' && canMeasure && (
        <div className="card">
          <p className="hint">{t('measure.prepareHint')}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void startCountdown()}
          >
            {t('measure.prepare')}
          </button>
        </div>
      )}

      {phase === 'countdown' && (
        <div className="card">
          <p style={{ textAlign: 'center' }}>{t('measure.startToneNow')}</p>
          <div className="countdown">{countdown}</div>
          <button type="button" className="btn btn-secondary" onClick={cancelMeasurement}>
            {t('common.cancel')}
          </button>
        </div>
      )}

      {phase === 'measuring' && !live && (
        <div className="card">
          <h2>{t('measure.running')}</h2>
          <button type="button" className="btn btn-secondary" onClick={cancelMeasurement}>
            {t('common.cancel')}
          </button>
        </div>
      )}

      {phase === 'measuring' && live && (
        <div className="card">
          <h2>{t('measure.running')}</h2>
          <div className="spectrum-bar">
            {live.spectrum.map((v, i) => (
              <span key={i} style={{ height: `${Math.max(2, v * 100)}%` }} />
            ))}
          </div>
          <div className="live-values">
            <div>
              <span>{t('measure.level')}</span>
              <strong>{live.levelDbfs.toFixed(1)}</strong>
            </div>
            <div>
              <span>{t('measure.snr')}</span>
              <strong>{live.snrDb.toFixed(1)}</strong>
            </div>
            <div>
              <span>{t('measure.noiseFloor')}</span>
              <strong>{live.noiseFloorDbfs.toFixed(1)}</strong>
            </div>
            <div>
              <span>{t('measure.detected')}</span>
              <strong>{live.detected ? t('common.yes') : t('common.no')}</strong>
            </div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={cancelMeasurement}>
            {t('common.cancel')}
          </button>
        </div>
      )}

      {phase === 'result' && result && (
        <div className="card">
          <div className={`result-box ${result.status}`}>
            <h2>{t(`status.${result.status}`)}</h2>
            <p>
              {t('measure.toneDetected', {
                yesno: result.detected ? t('common.yes') : t('common.no'),
              })}
            </p>
          </div>
          <div className="live-values">
            <div>
              <span>{t('measure.level')}</span>
              <strong>{result.levelDbfs.toFixed(1)}</strong>
            </div>
            <div>
              <span>{t('measure.snr')}</span>
              <strong>{result.snrDb.toFixed(1)}</strong>
            </div>
            <div>
              <span>{t('measure.peak')}</span>
              <strong>{result.peakDbfs.toFixed(1)}</strong>
            </div>
            <div>
              <span>{t('measure.mean')}</span>
              <strong>{result.avgDbfs.toFixed(1)}</strong>
            </div>
            {result.levelDbSpl !== undefined && (
              <div>
                <span>{t('measure.splEstimated')}</span>
                <strong>{result.levelDbSpl.toFixed(1)}</strong>
              </div>
            )}
          </div>
          <div className="form-group">
            <label>{t('measure.note')}</label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={() => void saveResult()}>
              {t('common.save')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setPhase('select');
                setResult(null);
              }}
            >
              {t('measure.discard')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
