import { useEffect, useMemo, useState } from 'react';
import { useT } from '../i18n';
import {
  assignAutoNames,
  DEFAULT_LABEL_PREFIX,
  findLabelPatterns,
  type PlanCandidate,
} from '../plans/detect';
import {
  analyzePlanFile,
  candidatesFor,
  importPlan,
  UnsupportedPlanError,
  type AnalyzedPlan,
  type ImportSummary,
} from '../plans/importPlan';
import { getSpeakersForProject } from '../db';

interface Props {
  projectId: number;
  onClose: () => void;
  onImported: (summary: ImportSummary) => void;
}

export function PlanImportModal({ projectId, onClose, onImported }: Props) {
  const { t } = useT();
  const [analyzed, setAnalyzed] = useState<AnalyzedPlan | null>(null);
  const [planName, setPlanName] = useState('');
  const [prefix, setPrefix] = useState(
    () => localStorage.getItem('planLabelPrefix') || DEFAULT_LABEL_PREFIX,
  );
  const [blocks, setBlocks] = useState<string[]>([]);
  /** null = Vorschlag übernehmen (Muster mit Präfix), sonst Auswahl des Benutzers. */
  const [shapeChoice, setShapeChoice] = useState<string[] | null>(null);
  const [candidates, setCandidates] = useState<PlanCandidate[]>([]);
  const [existingNames, setExistingNames] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void getSpeakersForProject(projectId).then((s) => setExistingNames(s.map((x) => x.name)));
  }, [projectId]);

  const patterns = useMemo(
    () => (analyzed?.texts ? findLabelPatterns(analyzed.texts, prefix).slice(0, 15) : []),
    [analyzed, prefix],
  );
  const shapes = useMemo(
    () => shapeChoice ?? patterns.filter((p) => p.suggested).map((p) => p.shape),
    [shapeChoice, patterns],
  );

  useEffect(() => {
    if (!analyzed) return;
    let cancelled = false;
    void candidatesFor(analyzed, prefix, blocks, shapes).then((c) => {
      if (!cancelled) setCandidates(c);
    });
    return () => {
      cancelled = true;
    };
  }, [analyzed, prefix, blocks, shapes]);

  async function handleFile(file: File) {
    setError('');
    setBusy(true);
    try {
      const result = await analyzePlanFile(file);
      setAnalyzed(result);
      setPlanName(result.name);
      setShapeChoice(null);
      if (result.dxf) {
        const { guessSpeakerBlocks } = await import('../plans/dxf');
        setBlocks(guessSpeakerBlocks(result.dxf.blockCounts.map((b) => b.name)));
      }
    } catch (e) {
      if (e instanceof UnsupportedPlanError) {
        setError(e.reason === 'dwg' ? t('planImport.dwgHint') : t('planImport.unsupported'));
      } else {
        setError(`${t('planImport.failed')}: ${e instanceof Error ? e.message : String(e)}`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleImport() {
    if (!analyzed) return;
    setBusy(true);
    setError('');
    try {
      const summary = await importPlan(projectId, analyzed, planName, candidates, prefix);
      localStorage.setItem('planLabelPrefix', prefix.split(',')[0].trim() || DEFAULT_LABEL_PREFIX);
      onImported(summary);
    } catch (e) {
      setError(`${t('planImport.failed')}: ${e instanceof Error ? e.message : String(e)}`);
      setBusy(false);
    }
  }

  const labeled = candidates.filter((c) => c.label).length;
  const unlabeled = candidates.length - labeled;
  const preview = assignAutoNames(candidates, existingNames, prefix).filter((c) => c.autoNamed);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{t('planImport.title')}</h2>
        {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}

        {!analyzed && (
          <div className="form-group">
            <label>{t('planImport.chooseFile')}</label>
            <input
              type="file"
              accept=".pdf,.dxf,.dwg,application/pdf"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
              }}
            />
            <p className="hint">{busy ? t('planImport.analyzing') : t('planImport.formats')}</p>
          </div>
        )}

        {analyzed && (
          <>
            <div className="form-group">
              <label>{t('planImport.planName')}</label>
              <input value={planName} onChange={(e) => setPlanName(e.target.value)} />
            </div>
            <div className="form-group">
              <label>{t('planImport.prefix')}</label>
              <input value={prefix} onChange={(e) => setPrefix(e.target.value)} />
              <p className="hint">{t('planImport.prefixHint')}</p>
            </div>

            {analyzed.dxf && analyzed.dxf.blockCounts.length > 0 && (
              <div className="form-group">
                <label>{t('planImport.blocks')}</label>
                <div className="block-list">
                  {analyzed.dxf.blockCounts.slice(0, 40).map((b) => (
                    <label key={b.name} className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={blocks.includes(b.name)}
                        onChange={(e) =>
                          setBlocks((prev) =>
                            e.target.checked ? [...prev, b.name] : prev.filter((x) => x !== b.name),
                          )
                        }
                      />
                      <span>
                        {b.name} <small>({b.count}×)</small>
                      </span>
                    </label>
                  ))}
                </div>
                <p className="hint">{t('planImport.blocksHint')}</p>
              </div>
            )}

            {analyzed.kind === 'pdf' && patterns.length > 0 && (
              <div className="form-group">
                <label>{t('planImport.patterns')}</label>
                <div className="block-list">
                  {patterns.map((p) => (
                    <label key={p.shape} className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={shapes.includes(p.shape)}
                        onChange={(e) =>
                          setShapeChoice(
                            e.target.checked ? [...shapes, p.shape] : shapes.filter((x) => x !== p.shape),
                          )
                        }
                      />
                      <span>
                        {t('planImport.patternExample', { example: p.example })} <small>({p.count}×)</small>
                      </span>
                    </label>
                  ))}
                </div>
                <p className="hint">{t('planImport.patternsHint')}</p>
              </div>
            )}

            <div className="card import-summary">
              <p>
                <strong>{t('planImport.found', { count: candidates.length })}</strong>
              </p>
              <p className="hint">
                {t('planImport.labeled', { count: labeled })}
                {unlabeled > 0 &&
                  ` · ${t('planImport.autoNumbered', {
                    count: unlabeled,
                    first: preview[0]?.label ?? '',
                    last: preview[preview.length - 1]?.label ?? '',
                  })}`}
              </p>
              {candidates.length === 0 && <p className="hint">{t('planImport.noneFound')}</p>}
              {analyzed.kind === 'pdf' && <p className="hint">{t('planImport.pdfTapHint')}</p>}
            </div>

            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void handleImport()}>
              {busy ? t('planImport.importing') : t('planImport.import')}
            </button>
          </>
        )}

        <button type="button" className="btn btn-secondary" onClick={onClose}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}
