import {
  db,
  newUid,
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
 * Projekt – oder, wenn dasselbe Projekt (gleiche `uid`) schon da ist und der Nutzer es
 * so wählt, wird dessen Inhalt durch den Stand aus der Datei ersetzt (PC → Handy → PC).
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
  if (!project.uid) {
    // Ältere Projekte bekommen ihre Kennung beim ersten Weitergeben.
    project.uid = newUid();
    await db.projects.update(projectId, { uid: project.uid });
  }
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

/** Dasselbe Projekt auf diesem Gerät (gleiche Kennung), falls vorhanden. */
export async function findSameProject(file: ProjectFile): Promise<Project | undefined> {
  const uid = file.project.uid;
  const all = await db.projects.toArray();
  if (uid) return all.find((p) => p.uid === uid);
  // Datei ohne Kennung (älterer Stand): gleiche Anlagezeit + gleicher Name.
  return all.find((p) => !p.uid && p.createdAt === file.project.createdAt && p.name === file.project.name);
}

export interface ProjectCounts {
  speakers: number;
  plans: number;
  sessions: number;
  measurements: number;
}

export function countFile(file: ProjectFile): ProjectCounts {
  return {
    speakers: file.speakers.length,
    plans: file.plans.length,
    sessions: file.sessions.length,
    measurements: file.measurements.length,
  };
}

export async function countProject(projectId: number): Promise<ProjectCounts> {
  const sessions = await getSessionsForProject(projectId);
  const measurements = await db.measurements.where('sessionId').anyOf(sessions.map((s) => s.id!)).count();
  return {
    speakers: await db.speakers.where('projectId').equals(projectId).count(),
    plans: await db.plans.where('projectId').equals(projectId).count(),
    sessions: sessions.length,
    measurements,
  };
}

/** Pläne, Lautsprecher, Prüfungen und Messungen aus der Datei in ein Projekt schreiben (neue IDs). */
async function insertContents(file: ProjectFile, projectId: number): Promise<Map<number, number>> {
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
  return sessionIds;
}

const CONTENT_TABLES = () => [db.projects, db.speakers, db.plans, db.sessions, db.measurements, db.reports];

/**
 * Legt das Projekt neu an (neue IDs, alle Verweise umgeschrieben). `asCopy`: eigene Kennung,
 * damit Original und Kopie später nicht verwechselt werden.
 */
export async function importProject(file: ProjectFile, asCopy = false): Promise<{ projectId: number; name: string }> {
  return db.transaction('rw', CONTENT_TABLES(), async () => {
    const names = (await db.projects.toArray()).map((p) => p.name);
    const name = uniqueProjectName(file.project.name, names);
    const { id: _oldProjectId, ...project } = file.project;
    void _oldProjectId;
    const uid = asCopy || !project.uid ? newUid() : project.uid;
    const projectId = (await db.projects.add({ ...project, name, uid })) as number;
    await insertContents(file, projectId);
    return { projectId, name };
  });
}

/**
 * Ersetzt Lautsprecher, Pläne, Prüfungen und Messungen eines vorhandenen Projekts durch den
 * Stand aus der Datei. Projekt-ID und gespeicherte Berichte bleiben; Berichte werden der
 * passenden Prüfung (gleiche Anlagezeit) zugeordnet, sonst der neuesten.
 */
export async function replaceProject(file: ProjectFile, targetId: number): Promise<{ projectId: number; name: string }> {
  return db.transaction('rw', CONTENT_TABLES(), async () => {
    const target = await db.projects.get(targetId);
    if (!target) throw new Error('Project not found');
    const oldSessions = await db.sessions.where('projectId').equals(targetId).toArray();
    const oldSessionIds = oldSessions.map((s) => s.id!);

    await db.measurements.where('sessionId').anyOf(oldSessionIds).delete();
    await db.sessions.where('projectId').equals(targetId).delete();
    await db.speakers.where('projectId').equals(targetId).delete();
    await db.plans.where('projectId').equals(targetId).delete();

    const { id: _oldProjectId, ...project } = file.project;
    void _oldProjectId;
    await db.projects.put({ ...project, id: targetId, uid: target.uid ?? project.uid ?? newUid() });
    const sessionIds = await insertContents(file, targetId);

    const byCreated = new Map<string, number>();
    for (const s of file.sessions) {
      const id = s.id != null ? sessionIds.get(s.id) : undefined;
      if (id != null) byCreated.set(s.createdAt, id);
    }
    const newest = [...file.sessions]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((s) => (s.id != null ? sessionIds.get(s.id) : undefined))
      .find((id) => id != null);
    const oldCreated = new Map(oldSessions.map((s) => [s.id!, s.createdAt]));
    const reports = await db.reports.where('projectId').equals(targetId).toArray();
    for (const r of reports) {
      const created = oldCreated.get(r.sessionId);
      const sessionId = (created ? byCreated.get(created) : undefined) ?? newest;
      if (sessionId != null && sessionId !== r.sessionId) await db.reports.update(r.id!, { sessionId });
    }
    return { projectId: targetId, name: project.name };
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
