import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useT } from '../i18n';
import { openPdf, renderPdfPage } from '../plans/pdf';
import { STATUS_CSS, type MarkerStatus } from '../plans/stamp';
import type { Plan } from '../types';

export interface ViewerMarker {
  id: number;
  x: number;
  y: number;
  label: string;
  status: MarkerStatus;
  date?: string;
}

interface Props {
  plan: Plan;
  page: number;
  markers: ViewerMarker[];
  selectedId?: number | null;
  /** Wenn gesetzt, setzt ein Tipp auf den Plan einen Punkt (Platzieren-Modus). `perPixel` = normalisierte Breite eines Bildschirmpixels. */
  onPlanClick?: (x: number, y: number, perPixel: number) => void;
  /** Vorschau-Punkte (z. B. gefundene Symbole), normalisiert. */
  previewPoints?: Array<{ x: number; y: number }>;
  /** Auf diesen Punkt zoomen und zentrieren; neuer `key` = erneut zentrieren. */
  focus?: { x: number; y: number; key: string };
  onMarkerClick?: (id: number) => void;
}

const ZOOM_STEPS = [1, 1.5, 2, 3, 4, 6, 8];

export function PlanViewer({ plan, page, markers, selectedId, onPlanClick, onMarkerClick, previewPoints, focus }: Props) {
  const { t } = useT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfRef = useRef<{ planId: number; doc: PDFDocumentProxy } | null>(null);
  const renderRef = useRef<{ seq: number; task?: { cancel: () => void } }>({ seq: 0 });
  const [containerWidth, setContainerWidth] = useState(0);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [pdfAspect, setPdfAspect] = useState<number | null>(null);
  const [error, setError] = useState('');
  const zoom = ZOOM_STEPS[zoomIndex];
  const width = Math.round(containerWidth * zoom);

  const svgUrl = useMemo(() => {
    if (plan.kind !== 'dxf' || !plan.svg) return null;
    return URL.createObjectURL(new Blob([plan.svg], { type: 'image/svg+xml' }));
  }, [plan]);
  useEffect(() => () => {
    if (svgUrl) URL.revokeObjectURL(svgUrl);
  }, [svgUrl]);

  const svgAspect = useMemo(() => {
    if (!plan.svg) return null;
    const vb = /viewBox="([^"]+)"/.exec(plan.svg)?.[1].split(/\s+/).map(Number);
    return vb ? vb[3] / vb[2] : 1;
  }, [plan]);
  const aspect = plan.kind === 'dxf' ? svgAspect ?? 1 : pdfAspect ?? 1.414;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setContainerWidth(el.clientWidth));
    observer.observe(el);
    setContainerWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  // PDF-Seite zeichnen: verzögert (schnelles Zoomen), unsichtbar in eine eigene
  // Leinwand, ältere Zeichenvorgänge werden abgebrochen. Nur das neueste Bild
  // wird in die sichtbare Leinwand übernommen.
  useEffect(() => {
    if (plan.kind !== 'pdf' || width <= 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const state = renderRef.current;
      state.task?.cancel();
      const seq = ++state.seq;
      try {
        if (pdfRef.current?.planId !== plan.id) {
          await pdfRef.current?.doc.loadingTask.destroy();
          pdfRef.current = { planId: plan.id!, doc: await openPdf(plan.file) };
        }
        if (cancelled || !pdfRef.current) return;
        const offscreen = document.createElement('canvas');
        const ratio = await renderPdfPage(pdfRef.current.doc, page, offscreen, width, (task) => {
          state.task = task;
        });
        const target = canvasRef.current;
        if (cancelled || seq !== state.seq || !target) return;
        target.width = offscreen.width;
        target.height = offscreen.height;
        target.getContext('2d')?.drawImage(offscreen, 0, 0);
        setPdfAspect(ratio);
        setError('');
      } catch (e) {
        const name = (e as { name?: string })?.name;
        if (!cancelled && seq === state.seq && name !== 'RenderingCancelledException') {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [plan, page, width]);

  useEffect(() => () => {
    void pdfRef.current?.doc.loadingTask.destroy();
    pdfRef.current = null;
  }, []);

  // Auf einen Lautsprecher springen: mindestens 300 % Zoom, dann zentrieren,
  // sobald Größe und Seitenverhältnis bekannt sind.
  const focusDone = useRef<string | null>(null);
  const focusZoomIndex = ZOOM_STEPS.indexOf(3);
  useEffect(() => {
    if (!focus || focusDone.current === focus.key) return;
    if (zoomIndex < focusZoomIndex) {
      setZoomIndex(focusZoomIndex);
      return;
    }
    const el = scrollRef.current;
    if (!el || width <= 0 || (plan.kind === 'pdf' && pdfAspect == null)) return;
    el.scrollLeft = focus.x * width - el.clientWidth / 2;
    el.scrollTop = focus.y * width * aspect - el.clientHeight / 2;
    focusDone.current = focus.key;
  }, [focus, zoomIndex, focusZoomIndex, width, aspect, plan.kind, pdfAspect]);

  function changeZoom(delta: number) {
    const el = scrollRef.current;
    const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, zoomIndex + delta));
    if (next === zoomIndex) return;
    // Mittelpunkt der Ansicht beibehalten.
    const factor = ZOOM_STEPS[next] / zoom;
    const cx = el ? (el.scrollLeft + el.clientWidth / 2) * factor : 0;
    const cy = el ? (el.scrollTop + el.clientHeight / 2) * factor : 0;
    setZoomIndex(next);
    requestAnimationFrame(() => {
      if (!el) return;
      el.scrollLeft = cx - el.clientWidth / 2;
      el.scrollTop = cy - el.clientHeight / 2;
    });
  }

  function handleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!onPlanClick) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) onPlanClick(x, y, 1 / rect.width);
  }

  return (
    <div className="plan-viewer">
      <div className="plan-toolbar">
        <button type="button" className="btn btn-secondary" onClick={() => changeZoom(-1)} disabled={zoomIndex === 0} aria-label={t('plan.zoomOut')}>
          −
        </button>
        <span className="plan-zoom">{Math.round(zoom * 100)} %</span>
        <button type="button" className="btn btn-secondary" onClick={() => changeZoom(1)} disabled={zoomIndex === ZOOM_STEPS.length - 1} aria-label={t('plan.zoomIn')}>
          +
        </button>
      </div>
      {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
      <div className="plan-scroll" ref={scrollRef}>
        <div
          className={`plan-canvas${onPlanClick ? ' placing' : ''}`}
          style={{ width, height: Math.round(width * aspect) }}
          onClick={handleClick}
        >
          {plan.kind === 'pdf' ? (
            <canvas ref={canvasRef} style={{ width: '100%', height: '100%' }} />
          ) : (
            svgUrl && <img src={svgUrl} alt={plan.name} draggable={false} />
          )}
          {previewPoints?.map((p, i) => (
            <span
              key={`preview-${i}`}
              className="plan-preview"
              style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
            />
          ))}
          {markers.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`plan-marker${m.id === selectedId ? ' selected' : ''}`}
              style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, ['--marker' as string]: STATUS_CSS[m.status] }}
              title={m.date ? `${m.label} · ${t('plan.checkedOn', { date: m.date })}` : m.label}
              onClick={(e) => {
                e.stopPropagation();
                onMarkerClick?.(m.id);
              }}
            >
              <span className="plan-marker-dot" />
              <span className="plan-marker-label">{m.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
