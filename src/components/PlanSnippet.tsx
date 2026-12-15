import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useT } from '../i18n';
import { openPdf, renderPdfWindow } from '../plans/pdf';
import { STATUS_CSS, type MarkerStatus } from '../plans/stamp';
import type { Plan } from '../types';

export interface SnippetMarker {
  id: number;
  x: number;
  y: number;
  label: string;
  status: MarkerStatus;
}

interface Props {
  plan: Plan;
  page: number;
  /** Der aktuelle Lautsprecher – Mitte des Ausschnitts. */
  current: SnippetMarker;
  /** Übrige Lautsprecher auf dieser Seite. */
  others: SnippetMarker[];
  onOpenPlan: () => void;
  onSelect?: (id: number) => void;
}

/** Sichtbarer Anteil der Seitenbreite je Zoomstufe. */
const WINDOWS = [0.6, 0.3, 0.15, 0.07];
const HEIGHT = 230;

/**
 * Planausschnitt rund um den Lautsprecher, der gerade gemessen wird –
 * damit man weiß, wo man steht. Zeichnet nur den Ausschnitt (sparsam auf dem iPhone).
 */
export function PlanSnippet({ plan, page, current, others, onOpenPlan, onSelect }: Props) {
  const { t } = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfRef = useRef<{ planId: number; doc: PDFDocumentProxy } | null>(null);
  const taskRef = useRef<{ seq: number; task?: { cancel: () => void } }>({ seq: 0 });
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pageSize, setPageSize] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState('');
  const fraction = WINDOWS[zoom];

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  // DXF: SVG als Bild, Seitenverhältnis aus der viewBox.
  const svgUrl = useMemo(() => {
    if (plan.kind !== 'dxf' || !plan.svg) return null;
    return URL.createObjectURL(new Blob([plan.svg], { type: 'image/svg+xml' }));
  }, [plan]);
  useEffect(() => () => {
    if (svgUrl) URL.revokeObjectURL(svgUrl);
  }, [svgUrl]);
  const svgAspect = useMemo(() => {
    const vb = plan.svg && /viewBox="([^"]+)"/.exec(plan.svg)?.[1].split(/\s+/).map(Number);
    return vb ? vb[3] / vb[2] : 1;
  }, [plan]);

  useEffect(() => {
    if (plan.kind !== 'pdf' || width <= 0) return;
    let cancelled = false;
    const state = taskRef.current;
    const timer = setTimeout(async () => {
      state.task?.cancel();
      const seq = ++state.seq;
      try {
        if (pdfRef.current?.planId !== plan.id) {
          await pdfRef.current?.doc.loadingTask.destroy();
          pdfRef.current = { planId: plan.id!, doc: await openPdf(plan.file) };
        }
        const canvas = canvasRef.current;
        if (cancelled || !canvas || !pdfRef.current) return;
        const size = await renderPdfWindow(
          pdfRef.current.doc,
          page,
          canvas,
          width,
          HEIGHT,
          current.x,
          current.y,
          fraction,
          (task) => {
            state.task = task;
          },
        );
        if (!cancelled && seq === state.seq) {
          setPageSize({ w: size.pageWidth, h: size.pageHeight });
          setError('');
        }
      } catch (e) {
        const name = (e as { name?: string })?.name;
        if (!cancelled && seq === state.seq && name !== 'RenderingCancelledException') {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [plan, page, current.x, current.y, fraction, width]);

  useEffect(() => () => {
    void pdfRef.current?.doc.loadingTask.destroy();
    pdfRef.current = null;
  }, []);

  // Seitengröße in CSS-Pixeln: PDF aus dem Zeichnen, DXF aus der viewBox.
  const pageW = plan.kind === 'dxf' ? width / fraction : pageSize?.w ?? 0;
  const pageH = plan.kind === 'dxf' ? pageW * svgAspect : pageSize?.h ?? 0;
  const toScreen = (m: { x: number; y: number }) => ({
    left: (m.x - current.x) * pageW + width / 2,
    top: (m.y - current.y) * pageH + HEIGHT / 2,
  });
  const visibleOthers = others.filter((m) => {
    const p = toScreen(m);
    return p.left > -20 && p.left < width + 20 && p.top > -20 && p.top < HEIGHT + 20;
  });

  return (
    <div className="plan-snippet">
      <div
        ref={boxRef}
        className="plan-snippet-box"
        style={{ height: HEIGHT }}
        onClick={onOpenPlan}
        role="button"
        aria-label={t('measure.openPlan')}
      >
        {plan.kind === 'pdf' ? (
          <canvas ref={canvasRef} style={{ width: '100%', height: HEIGHT }} />
        ) : (
          svgUrl &&
          width > 0 && (
            <img
              src={svgUrl}
              alt={plan.name}
              draggable={false}
              style={{
                position: 'absolute',
                width: pageW,
                height: pageH,
                left: width / 2 - current.x * pageW,
                top: HEIGHT / 2 - current.y * pageH,
                maxWidth: 'none',
              }}
            />
          )
        )}
        {pageW > 0 &&
          visibleOthers.map((m) => (
            <button
              key={m.id}
              type="button"
              className="plan-marker plan-marker--small"
              style={{ ...toScreen(m), ['--marker' as string]: STATUS_CSS[m.status] }}
              title={m.label}
              onClick={(e) => {
                e.stopPropagation();
                onSelect?.(m.id);
              }}
            >
              <span className="plan-marker-dot" />
            </button>
          ))}
        <span
          className="plan-snippet-current"
          style={{ left: width / 2, top: HEIGHT / 2, ['--marker' as string]: STATUS_CSS[current.status] }}
        />
        <span className="plan-snippet-label" style={{ left: width / 2, top: HEIGHT / 2 }}>
          {current.label}
        </span>
      </div>
      {error && <p style={{ color: 'var(--danger)' }}>{error}</p>}
      <div className="plan-toolbar">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={zoom === 0}
          onClick={() => setZoom((z) => Math.max(0, z - 1))}
          aria-label={t('plan.zoomOut')}
        >
          −
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={zoom === WINDOWS.length - 1}
          onClick={() => setZoom((z) => Math.min(WINDOWS.length - 1, z + 1))}
          aria-label={t('plan.zoomIn')}
        >
          +
        </button>
        <button type="button" className="btn btn-secondary plan-snippet-open" onClick={onOpenPlan}>
          {t('measure.openPlan')}
        </button>
      </div>
    </div>
  );
}
