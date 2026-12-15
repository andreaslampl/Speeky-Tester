import type { Speaker } from '../types';

/**
 * Nächster ungeprüfter Lautsprecher für eine natürliche Runde durchs Gebäude:
 * 1. auf derselben Planseite der nächstgelegene,
 * 2. sonst auf demselben Plan (nächste Seite zuerst),
 * 3. sonst in Listenreihenfolge nach dem aktuellen, dann von vorne.
 */
export function nextSpeaker(
  speakers: Speaker[],
  currentId: number | null | undefined,
  tested: Set<number>,
): Speaker | undefined {
  const open = speakers.filter((s) => s.id != null && s.id !== currentId && !tested.has(s.id));
  if (open.length === 0) return undefined;
  const current = speakers.find((s) => s.id === currentId);
  const pos = current?.position;
  if (pos) {
    const samePage = open.filter(
      (s) => s.position?.planId === pos.planId && s.position.page === pos.page,
    );
    if (samePage.length > 0) {
      return samePage.reduce((best, s) =>
        distance(s, pos) < distance(best, pos) ? s : best,
      );
    }
    const samePlan = open
      .filter((s) => s.position?.planId === pos.planId)
      .sort((a, b) => pageDistance(a, pos.page) - pageDistance(b, pos.page));
    if (samePlan.length > 0) return samePlan[0];
  }
  const idx = speakers.findIndex((s) => s.id === currentId);
  const ordered = idx >= 0 ? [...speakers.slice(idx + 1), ...speakers.slice(0, idx)] : speakers;
  return ordered.find((s) => open.includes(s));
}

function distance(s: Speaker, p: { x: number; y: number }): number {
  return Math.hypot(s.position!.x - p.x, s.position!.y - p.y);
}

function pageDistance(s: Speaker, page: number): number {
  const p = s.position!.page;
  // Folgeseiten vor vorherigen Seiten.
  return p >= page ? p - page : 1000 + page - p;
}
