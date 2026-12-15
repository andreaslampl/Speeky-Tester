import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  deletePlan,
  getMeasurementsForSession,
  getPlansForProject,
  getSpeakersForProject,
  setSpeakerPosition,
  updateSpeaker,
} from '../db';
import { useSession } from '../hooks/useSession';
import { useT } from '../i18n';
import { PlanImportModal } from '../components/PlanImportModal';
import { PlanViewer, type ViewerMarker } from '../components/PlanViewer';
import { DEFAULT_LABEL_PREFIX } from '../plans/detect';
import { createPlanReport, markerStateFor } from '../plans/exportPlan';
import { addSpeakerOnPlan, addSpeakersOnPlan, type ImportSummary } from '../plans/importPlan';
import { extractPageVectors, openPdf } from '../plans/pdf';
import { findSimilarSymbols, unclaimedMatches, type PageVectors } from '../plans/symbols';
import type { Measurement, Plan, Speaker } from '../types';

type PlaceMode =
  | { kind: 'off' }
  | { kind: 'new' }
  | { kind: 'symbols' }
  | { kind: 'existing'; speakerId: number };

interface SymbolFind {
  /** Plan und Seite, zu denen das Ergebnis gehört. */
  key: string;
  all: Array<{ x: number; y: number }>;
  fresh: Array<{ x: number; y: number }>;
}

/** Wie genau man ein Symbol treffen muss (Bildschirmpixel). */
const SYMBOL_TAP_PX = 14;
/** Bis zu diesem Abstand (pt) gilt ein Symbol als „hat schon einen Lautsprecher“ (Beschriftung steht daneben). */
const LABEL_TO_SYMBOL_PT = 12;

const PREFIX_KEY = 'planLabelPrefix';

const viewKey = (projectId: number) => `planView:${projectId}`;

function readSavedView(projectId: number): { planId: number; page: number } | null {
  try {
    const v = JSON.parse(localStorage.getItem(viewKey(projectId)) ?? 'null');
    return v && typeof v.planId === 'number' ? { planId: v.planId, page: Number(v.page) || 1 } : null;
  } catch {
    return null;
  }
}

export function PlanPage() {
  const { t } = useT();
  const navigate = useNavigate();
  const { session, project } = useSession();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planId, setPlanId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [placeMode, setPlaceMode] = useState<PlaceMode>({ kind: 'off' });
  const [showImport, setShowImport] = useState(false);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [prefix] = useState(() => localStorage.getItem(PREFIX_KEY) || DEFAULT_LABEL_PREFIX);
  const [symbolFind, setSymbolFind] = useState<SymbolFind | null>(null);
  const [symbolMessage, setSymbolMessage] = useState('');
  const [symbolBusy, setSymbolBusy] = useState(false);
  const vectorsRef = useRef<{ key: string; data: PageVectors } | null>(null);
  // ?speaker=ID springt zu einem Lautsprecher; ?measured=ID kommt vom Messen zurück.
  const [searchParams] = useSearchParams();
  const [focus, setFocus] = useState<{ x: number; y: number; key: string } | undefined>();
  const [measuredBanner, setMeasuredBanner] = useState<number | null>(null);
  const handledParams = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!project?.id || !session?.id) return;
    const [p, s, m] = await Promise.all([
      getPlansForProject(project.id),
      getSpeakersForProject(project.id),
      getMeasurementsForSession(session.id),
    ]);
    setPlans(p);
    setSpeakers(s);
    setMeasurements(m);
    setPlanId((prev) => {
      if (prev != null && p.some((x) => x.id === prev)) return prev;
      // Zuletzt angesehenen Plan dieses Projekts wieder öffnen.
      const saved = readSavedView(project.id!);
      const savedPlan = saved && p.find((x) => x.id === saved.planId);
      if (savedPlan) {
        setPage(Math.min(Math.max(1, saved.page), savedPlan.pageCount || 1));
        return savedPlan.id!;
      }
      return p[0]?.id ?? null;
    });
  }, [project?.id, session?.id]);

  useEffect(() => {
    if (project?.id == null || planId == null) return;
    localStorage.setItem(viewKey(project.id), JSON.stringify({ planId, page }));
  }, [project?.id, planId, page]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const key = searchParams.toString();
    const speakerId = Number(searchParams.get('speaker'));
    if (!speakerId || handledParams.current === key) return;
    const target = speakers.find((s) => s.id === speakerId);
    if (!target) return;
    handledParams.current = key;
    setSelectedId(speakerId);
    setMeasuredBanner(Number(searchParams.get('measured')) || null);
    if (target.position) {
      setPlanId(target.position.planId);
      setPage(target.position.page);
      setFocus({ x: target.position.x, y: target.position.y, key });
    }
  }, [searchParams, speakers]);

  const plan = plans.find((p) => p.id === planId) ?? null;
  const currentFind = symbolFind?.key === `${plan?.id}:${page}` ? symbolFind : null;
  const selected = speakers.find((s) => s.id === selectedId) ?? null;
  const unplaced = speakers.filter((s) => !s.position);

  const markers: ViewerMarker[] = plan
    ? speakers
        .filter((s) => s.position?.planId === plan.id && s.position?.page === page)
        .map((s) => ({
          id: s.id!,
          x: s.position!.x,
          y: s.position!.y,
          label: s.name,
          ...markerStateFor(s, measurements),
        }))
    : [];

  async function pageVectors(target: Plan, pageNumber: number): Promise<PageVectors> {
    const key = `${target.id}:${pageNumber}`;
    if (vectorsRef.current?.key === key) return vectorsRef.current.data;
    const doc = await openPdf(target.file);
    try {
      const data = await extractPageVectors(doc, pageNumber);
      vectorsRef.current = { key, data };
      return data;
    } finally {
      await doc.loadingTask.destroy();
    }
  }

  async function handleSymbolTap(x: number, y: number, perPixel: number) {
    if (!plan || plan.kind !== 'pdf') return;
    setSymbolBusy(true);
    setSymbolMessage('');
    try {
      const vectors = await pageVectors(plan, page);
      const radius = SYMBOL_TAP_PX * perPixel * vectors.width;
      const result = findSimilarSymbols(vectors, x * vectors.width, y * vectors.height, radius);
      if (!result) {
        setSymbolMessage(t('plan.symbolsNone'));
        return;
      }
      const size =
        Math.max(result.template.x1 - result.template.x0, result.template.y1 - result.template.y0) /
        vectors.width;
      const near = Math.max(size * 1.5, 0.004);
      const key = `${plan.id}:${page}`;
      // Weitere Beispiele (andere Symbolvarianten) ergänzen die bisherigen Treffer.
      const previous = symbolFind?.key === key ? symbolFind : { all: [], fresh: [] };
      const isNew = (p: { x: number; y: number }, list: Array<{ x: number; y: number }>) =>
        !list.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < near);
      const found = result.matches.map((m) => ({ x: m.x / vectors.width, y: m.y / vectors.height }));
      const all = [...previous.all, ...found.filter((p) => isNew(p, previous.all))];
      // Symbole, an denen schon ein Lautsprecher sitzt (z. B. aus der Beschriftung), nicht doppelt anlegen.
      const scale = vectors.width;
      const fresh = unclaimedMatches(
        all.map((p) => ({ x: p.x * scale, y: p.y * vectors.height })),
        markers.map((m) => ({ x: m.x * scale, y: m.y * vectors.height })),
        LABEL_TO_SYMBOL_PT,
      ).map((i) => all[i]);
      setSymbolFind({ key, all, fresh });
    } catch (e) {
      setSymbolMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setSymbolBusy(false);
    }
  }

  async function addFoundSymbols() {
    if (!plan || !project?.id || !currentFind) return;
    const count = await addSpeakersOnPlan(project.id, plan, page, currentFind.fresh, prefix);
    setSymbolFind(null);
    setSymbolMessage(t('plan.symbolsAdded', { count }));
    await load();
  }

  function setMode(next: PlaceMode) {
    setPlaceMode(next);
    setSymbolFind(null);
    setSymbolMessage('');
  }

  async function handlePlanClick(x: number, y: number, perPixel: number) {
    if (!plan || !project?.id) return;
    if (placeMode.kind === 'symbols') {
      await handleSymbolTap(x, y, perPixel);
      return;
    }
    if (placeMode.kind === 'new') {
      const id = await addSpeakerOnPlan(project.id, plan, page, x, y, prefix);
      setSelectedId(id);
    } else if (placeMode.kind === 'existing') {
      await setSpeakerPosition(placeMode.speakerId, { planId: plan.id!, page, x, y });
      setSelectedId(placeMode.speakerId);
      setPlaceMode({ kind: 'off' });
    }
    await load();
  }

  async function handleExport() {
    if (!plan || !session?.id) return;
    setExporting(true);
    setError('');
    try {
      await createPlanReport(plan, session.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('export.failed'));
    } finally {
      setExporting(false);
    }
  }

  async function handleDeletePlan() {
    if (!plan?.id || !confirm(t('plan.deleteConfirm', { name: plan.name }))) return;
    await deletePlan(plan.id);
    setPlanId(null);
    setSelectedId(null);
    await load();
  }

  async function renameSelected(name: string) {
    if (!selected || !name.trim()) return;
    await updateSpeaker({ ...selected, name: name.trim() });
    await load();
  }

  if (!session || !project) return <p>{t('common.loadingSession')}</p>;

  const selectedState = selected ? markerStateFor(selected, measurements) : null;

  return (
    <>
      <div className="card">
        <h2>{t('plan.title', { name: project.name })}</h2>
        <p className="hint">{t('plan.inspectionHint', { name: session.name })}</p>
        {plans.length > 1 && (
          <div className="form-group">
            <label>{t('plan.choosePlan')}</label>
            <select
              value={planId ?? ''}
              onChange={(e) => {
                setPlanId(Number(e.target.value));
                setPage(1);
                setSelectedId(null);
              }}
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {plan && plan.pageCount > 1 && (
          <div className="form-group">
            <label>{t('plan.page')}</label>
            <select value={page} onChange={(e) => setPage(Number(e.target.value))}>
              {Array.from({ length: plan.pageCount }, (_, i) => (
                <option key={i} value={i + 1}>
                  {t('plan.pageShort', { page: i + 1 })}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="btn-row">
          <button type="button" className="btn btn-secondary" onClick={() => setShowImport(true)}>
            {t('plan.import')}
          </button>
          {plan && (
            <button type="button" className="btn btn-primary" disabled={exporting} onClick={() => void handleExport()}>
              {exporting ? t('plan.exporting') : t('plan.export')}
            </button>
          )}
        </div>
        {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
      </div>

      {measuredBanner != null && (() => {
        const measured = speakers.find((s) => s.id === measuredBanner);
        if (!measured) return null;
        const state = markerStateFor(measured, measurements);
        const hasNext = selectedId != null && selectedId !== measuredBanner;
        return (
          <div className={`card result-banner ${state.status}`}>
            <p>
              <strong>
                {t('plan.measuredSaved', { name: measured.name, status: t(`status.${state.status}`) })}
              </strong>
            </p>
            <p className="hint">
              {hasNext
                ? t('plan.nextNearby', { name: selected?.name ?? '' })
                : t('plan.allDone')}
            </p>
            <button type="button" className="btn btn-secondary" onClick={() => setMeasuredBanner(null)}>
              {t('importModal.close')}
            </button>
          </div>
        );
      })()}

      {summary && (
        <div className="card import-summary">
          <p>
            <strong>{t('plan.importDone')}</strong>
          </p>
          <p className="hint">
            {t('plan.importSummary', {
              created: summary.created,
              auto: summary.autoNamed,
              linked: summary.linked,
              placed: summary.alreadyPlaced,
            })}
          </p>
          <button type="button" className="btn btn-secondary" onClick={() => setSummary(null)}>
            {t('importModal.close')}
          </button>
        </div>
      )}

      {!plan ? (
        <div className="card empty-state">
          <p>{t('plan.empty')}</p>
          <button type="button" className="btn btn-primary" onClick={() => setShowImport(true)}>
            {t('plan.import')}
          </button>
        </div>
      ) : (
        <div className="card">
          <div className="btn-row">
            <button
              type="button"
              className={`btn ${placeMode.kind === 'new' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setMode(placeMode.kind === 'new' ? { kind: 'off' } : { kind: 'new' })}
            >
              {placeMode.kind === 'new' ? t('plan.placingDone') : t('plan.addOnPlan')}
            </button>
            {plan.kind === 'pdf' && (
              <button
                type="button"
                className={`btn ${placeMode.kind === 'symbols' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setMode(placeMode.kind === 'symbols' ? { kind: 'off' } : { kind: 'symbols' })}
              >
                {placeMode.kind === 'symbols' ? t('plan.findSymbolsStop') : t('plan.findSymbols')}
              </button>
            )}
          </div>
          {unplaced.length > 0 && (
            <div className="form-group">
              <label>{t('plan.placeExisting', { count: unplaced.length })}</label>
              <select
                value={placeMode.kind === 'existing' ? placeMode.speakerId : ''}
                onChange={(e) =>
                  setMode(
                    e.target.value ? { kind: 'existing', speakerId: Number(e.target.value) } : { kind: 'off' },
                  )
                }
              >
                <option value="">{t('plan.placeExistingNone')}</option>
                {unplaced.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.location ? ` – ${s.location}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          {placeMode.kind !== 'off' && (
            <p className="hint place-hint">
              {placeMode.kind === 'new'
                ? t('plan.tapToAdd', { prefix })
                : placeMode.kind === 'symbols'
                  ? t('plan.tapSymbol')
                  : t('plan.tapToPlace')}
            </p>
          )}
          {placeMode.kind === 'symbols' && (symbolBusy || symbolMessage || currentFind) && (
            <div className="import-summary">
              {symbolBusy && <p className="hint">{t('plan.symbolsSearching')}</p>}
              {symbolMessage && <p className="hint">{symbolMessage}</p>}
              {currentFind && (
                <>
                  <p>
                    <strong>
                      {t('plan.symbolsFound', {
                        count: currentFind.all.length,
                        known: currentFind.all.length - currentFind.fresh.length,
                      })}
                    </strong>
                  </p>
                  <p className="hint">{t('plan.symbolsMore')}</p>
                  {currentFind.fresh.length > 0 ? (
                    <button type="button" className="btn btn-primary" onClick={() => void addFoundSymbols()}>
                      {t('plan.symbolsAdd', { count: currentFind.fresh.length })}
                    </button>
                  ) : (
                    <p className="hint">{t('plan.symbolsNothingNew')}</p>
                  )}
                  <button type="button" className="btn btn-secondary" onClick={() => setSymbolFind(null)}>
                    {t('plan.symbolsDiscard')}
                  </button>
                </>
              )}
            </div>
          )}
          <PlanViewer
            plan={plan}
            page={page}
            markers={markers}
            selectedId={selectedId}
            focus={focus}
            onPlanClick={placeMode.kind === 'off' ? undefined : (x, y, perPixel) => void handlePlanClick(x, y, perPixel)}
            previewPoints={placeMode.kind === 'symbols' ? currentFind?.fresh : undefined}
            onMarkerClick={setSelectedId}
          />
          <p className="hint">
            {t('plan.markerCount', { count: markers.length })} · {t('plan.legendInline')}
          </p>
        </div>
      )}

      {selected && selectedState && (
        <div className="card">
          <h3>{selected.name}</h3>
          <p className="hint">
            {selected.location || t('common.noLocation')} ·{' '}
            {selectedState.date
              ? `${t(`status.${selectedState.status}`)} · ${t('plan.checkedOn', { date: selectedState.date })}`
              : t('plan.untested')}
          </p>
          <div className="form-group">
            <label>{t('speakers.nameId')}</label>
            <input
              key={selected.id}
              defaultValue={selected.name}
              onBlur={(e) => {
                if (e.target.value.trim() && e.target.value.trim() !== selected.name) void renameSelected(e.target.value);
              }}
            />
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={() => navigate(`/measure?speaker=${selected.id}&from=plan`)}>
              {t('plan.measureThis')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setMode({ kind: 'existing', speakerId: selected.id! })}
            >
              {t('plan.move')}
            </button>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={async () => {
              await setSpeakerPosition(selected.id!, undefined);
              setSelectedId(null);
              await load();
            }}
          >
            {t('plan.removeFromPlan')}
          </button>
        </div>
      )}

      {plan && (
        <button type="button" className="btn btn-danger" onClick={() => void handleDeletePlan()}>
          {t('plan.delete')}
        </button>
      )}

      {showImport && (
        <PlanImportModal
          projectId={project.id!}
          onClose={() => setShowImport(false)}
          onImported={async (s) => {
            setShowImport(false);
            setSummary(s);
            setPlanId(s.planId);
            setPage(1);
            await load();
          }}
        />
      )}
    </>
  );
}
