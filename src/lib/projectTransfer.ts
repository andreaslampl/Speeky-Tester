import {
  db,
  getMeasurementsForSession,
  getPlansForProject,
  getProject,
  getSessionsForProject,
  getSpeakersForProject,
} from '../db';
import type { Measurement, Plan, Project, Speaker, TestSession } from '../types';
import { formatDateDmy, safeFilename } from './download';

/**
 * Ein Projekt als Datei weitergeben (z. B. per Mail/Teams an einen Kollegen):
 * Projekt mit Lautsprechern, Plänen, Prüfungen und Messungen. Gespeicherte Berichte
 * bleiben weg (die fertigen PDFs gibt es ohnehin). Beim Import entsteht ein neues
 * Projekt – vorhandene Daten bleiben unberührt (anders als beim Wiederherstellen der Sicherung).
 */
export const PROJECT_FILE_TYPE = 'speeky-tester/project';
export const PROJECT_FILE_VERSION = 1;

interface EncodedBlob {
  type: string;
  data: string;
}

type Stored<T> = Omit<T, 'file'> & { file?: EncodedBlob };

export interface ProjectFile {
  type: typeof PROJECT_FILE_TYPE;
  version: number;
  exportedAt: string;
  project: Project;
  speakers: Speaker[];
  plans: Stored<Plan>[];
  sessions: TestSession[];
  measurements: Measurement[];
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBlob(data: string, type: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function exportProject(projectId: number): Promise<ProjectFile> {
  const project = await getProject(projectId);
  if (!project) throw new Error('Project not found');
  const [speakers, plans, sessions] = await Promise.all([
    getSpeakersForProject(projectId),
    getPlansForProject(projectId),
    getSessionsForProject(projectId),
  ]);
  const measurements = (await Promise.all(sessions.map((s) => getMeasurementsForSession(s.id!)))).flat();
  return {
    type: PROJECT_FILE_TYPE,
    version: PROJECT_FILE_VERSION,
    exportedAt: new Date().toISOString(),
    project,
    speakers,
    plans: await Promise.all(
      plans.map(async (p) => ({
        ...p,
        file: { type: p.file.type || (p.kind === 'pdf' ? 'application/pdf' : 'application/dxf'), data: await blobToBase64(p.file) },
      })),
    ),
    sessions,
    measurements,
  };
}

export function projectFilename(project: Project): string {
  return `${safeFilename(project.name)}_Projekt_${safeFilename(formatDateDmy(new Date()))}.json`;
}

export async function buildProjectFile(projectId: number): Promise<File> {
  const data = await exportProject(projectId);
  return new File([JSON.stringify(data)], projectFilename(data.project), { type: 'application/json' });
}

export function parseProjectFile(text: string): ProjectFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('invalid');
  }
  const file = data as Partial<ProjectFile>;
  if (file?.type !== PROJECT_FILE_TYPE || !file.project || !Array.isArray(file.speakers)) {
    throw new Error('invalid');
  }
  if ((file.version ?? 0) > PROJECT_FILE_VERSION) throw new Error('newer');
  return {
    ...file,
    plans: file.plans ?? [],
    sessions: file.sessions ?? [],
    measurements: file.measurements ?? [],
  } as ProjectFile;
}

/** Name für das importierte Projekt – bei Gleichheit mit „(2)“, „(3)“ … */
export function uniqueProjectName(name: string, existing: string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  if (!taken.has(name.trim().toLowerCase())) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** Legt das Projekt neu an (neue IDs, alle Verweise umgeschrieben). Gibt die neue Projekt-ID zurück. */
export async function importProject(file: ProjectFile): Promise<{ projectId: number; name: string }> {
  return db.transaction('rw', [db.projects, db.speakers, db.plans, db.sessions, db.measurements], async () => {
    const names = (await db.projects.toArray()).map((p) => p.name);
    const name = uniqueProjectName(file.project.name, names);
    const { id: _oldProjectId, ...project } = file.project;
    void _oldProjectId;
    const projectId = (await db.projects.add({ ...project, name })) as number;

    const planIds = new Map<number, number>();
    for (const { id, file: encoded, ...plan } of file.plans) {
      const blob = encoded ? base64ToBlob(encoded.data, encoded.type) : new Blob([]);
      const newId = (await db.plans.add({ ...plan, projectId, file: blob } as Plan)) as number;
      if (id != null) planIds.set(id, newId);
    }

    const speakerIds = new Map<number, number>();
    for (const { id, sessionId: _legacy, position, ...speaker } of file.speakers) {
      void _legacy;
      const planId = position ? planIds.get(position.planId) : undefined;
      const newId = (await db.speakers.add({
        ...speaker,
        projectId,
        position: position && planId != null ? { ...position, planId } : undefined,
      })) as number;
      if (id != null) speakerIds.set(id, newId);
    }

    const sessionIds = new Map<number, number>();
    for (const { id, ...session } of file.sessions) {
      const maintenance = session.maintenance && {
        ...session.maintenance,
        defects: session.maintenance.defects.map((d) => ({
          ...d,
          speakerId: d.speakerId != null ? speakerIds.get(d.speakerId) : undefined,
        })),
      };
      const newId = (await db.sessions.add({ ...session, projectId, maintenance })) as number;
      if (id != null) sessionIds.set(id, newId);
    }

    for (const { id: _old, ...m } of file.measurements) {
      void _old;
      const sessionId = sessionIds.get(m.sessionId);
      if (sessionId == null) continue;
      const speakerId = m.speakerId != null ? speakerIds.get(m.speakerId) : undefined;
      // Messung eines Lautsprechers, der nicht mitkam: überspringen statt verwaist anzulegen.
      if (m.speakerId != null && speakerId == null) continue;
      await db.measurements.add({ ...m, sessionId, speakerId });
    }
    return { projectId, name };
  });
}

/** Am Handy direkt teilen (Mail, Teams …), sonst herunterladen. */
export async function shareOrDownload(file: File, download: (blob: Blob, name: string) => void): Promise<'shared' | 'downloaded'> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  // Nur auf Touch-Geräten teilen – am PC ist eine Datei im Download-Ordner praktischer.
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (touch && nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: file.name });
      return 'shared';
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return 'shared';
    }
  }
  download(file, file.name);
  return 'downloaded';
}
