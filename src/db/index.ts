import Dexie, { type EntityTable } from 'dexie';
import { fmtDateNow, tGlobal } from '../i18n';
import type {
  AppSettings,
  Calibration,
  Measurement,
  Plan,
  Project,
  Report,
  Speaker,
  SpeakerPosition,
  TestSession,
  MaintenanceHeader,
  MaintenanceProtocol,
} from '../types';

const DEFAULT_SETTINGS: AppSettings = {
  defaultFrequency: 19000,
  frequencyToleranceHz: 50,
  passSnrThreshold: 6,
  defaultDurationMs: 5000,
  theme: 'system',
};

const DEFAULT_SESSION_SETTINGS = {
  defaultFrequency: 19000,
  frequencyToleranceHz: 50,
  passSnrThreshold: 6,
  defaultDurationMs: 5000,
};

const ACTIVE_SESSION_KEY = 'activeSessionId';

class SpeekyDatabase extends Dexie {
  projects!: EntityTable<Project, 'id'>;
  speakers!: EntityTable<Speaker, 'id'>;
  sessions!: EntityTable<TestSession, 'id'>;
  measurements!: EntityTable<Measurement, 'id'>;
  plans!: EntityTable<Plan, 'id'>;
  reports!: EntityTable<Report, 'id'>;
  calibration!: EntityTable<Calibration, 'id'>;
  appSettings!: EntityTable<AppSettings, 'id'>;

  constructor() {
    super('speeky-tester');
    this.version(1).stores({
      speakers: '++id, name, location, createdAt',
      sessions: '++id, name, createdAt',
      measurements: '++id, sessionId, speakerId, [sessionId+speakerId], timestamp, status',
      calibration: '++id',
      appSettings: '++id',
    });
    // v2: Lautsprecher gehören zu genau einer Sitzung (sessionId).
    this.version(2)
      .stores({
        speakers: '++id, sessionId, name, location, createdAt, [sessionId+name]',
      })
      .upgrade(async (tx) => {
        const sessionsTable = tx.table('sessions');
        const sessions = await sessionsTable.toArray();
        const rawActive = localStorage.getItem(ACTIVE_SESSION_KEY);
        const activeId = rawActive ? Number(rawActive) : null;
        let targetId: number | undefined;
        if (activeId && sessions.some((s) => s.id === activeId)) {
          targetId = activeId;
        } else if (sessions.length > 0) {
          targetId = sessions[0].id;
        }
        if (targetId == null) {
          targetId = (await sessionsTable.add({
            name: tGlobal('sessions.migratedName', { date: fmtDateNow() }),
            createdAt: new Date().toISOString(),
            settings: { ...DEFAULT_SESSION_SETTINGS },
          })) as number;
        }
        await tx
          .table('speakers')
          .toCollection()
          .modify((s: { sessionId?: number }) => {
            if (s.sessionId == null) s.sessionId = targetId;
          });
      });
    // v3: neue Messlogik (echte dBFS). Alte Kalibrierungen passen nicht mehr.
    this.version(3)
      .stores({})
      .upgrade(async (tx) => {
        await tx.table('calibration').clear();
      });
    // v4: Projekte. Jede bisherige Sitzung wird ein eigenes Projekt mit genau
    // dieser einen Prüfung; ihre Lautsprecher wandern ins Projekt.
    // Dazu Pläne und gespeicherte Berichte.
    this.version(4)
      .stores({
        projects: '++id, name, createdAt',
        sessions: '++id, projectId, name, createdAt',
        speakers: '++id, projectId, sessionId, name, location, createdAt, [projectId+name]',
        plans: '++id, projectId, createdAt',
        reports: '++id, projectId, sessionId, createdAt',
      })
      .upgrade(async (tx) => {
        const sessions = (await tx.table('sessions').toArray()) as TestSession[];
        for (const session of sessions) {
          const projectId = (await tx.table('projects').add({
            name: session.name,
            site: session.site,
            createdAt: session.createdAt,
          })) as number;
          await tx.table('sessions').update(session.id!, { projectId });
          await tx
            .table('speakers')
            .where('sessionId')
            .equals(session.id!)
            .modify({ projectId });
        }
      });
  }
}

export const db = new SpeekyDatabase();

// ---------------------------------------------------------------- Settings

export async function getAppSettings(): Promise<AppSettings> {
  const existing = await db.appSettings.toCollection().first();
  if (existing) {
    return { ...DEFAULT_SETTINGS, ...existing, id: existing.id };
  }
  const id = await db.appSettings.add(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, id };
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
  if (settings.id) {
    // Zusammenführen: Seiten mit älterem Stand dürfen z. B. die Protokoll-Vorlage nicht löschen.
    const existing = await db.appSettings.get(settings.id);
    await db.appSettings.put({ ...existing, ...settings });
  } else {
    await db.appSettings.add(settings);
  }
}

/** Vorlage für das Instandhaltungsprotokoll speichern (oder mit `null` entfernen). */
export async function saveMaintenanceTemplate(file: Blob | null, name?: string): Promise<void> {
  const current = await getAppSettings();
  await db.appSettings.put({
    ...current,
    maintenanceTemplate: file ?? undefined,
    maintenanceTemplateName: file ? name : undefined,
  });
}

export async function getCalibration(): Promise<Calibration | undefined> {
  return db.calibration.toCollection().first();
}

export async function saveCalibration(calibration: Calibration): Promise<void> {
  if (calibration.id) {
    await db.calibration.put(calibration);
  } else {
    const existing = await getCalibration();
    if (existing?.id) {
      await db.calibration.put({ ...calibration, id: existing.id });
    } else {
      await db.calibration.add(calibration);
    }
  }
}

export async function clearCalibration(): Promise<void> {
  await db.calibration.clear();
}

// ---------------------------------------------------------------- Projects

export async function getAllProjects(): Promise<Project[]> {
  return db.projects.orderBy('createdAt').reverse().toArray();
}

export async function getProject(id: number): Promise<Project | undefined> {
  return db.projects.get(id);
}

/** Legt ein Projekt mit einer ersten Prüfung an. Gibt die ID der Prüfung zurück. */
/** Zufällige Kennung (crypto.randomUUID gibt es erst ab iOS 15.4). */
export function newUid(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createProject(
  name: string,
  site?: string,
  copySpeakersFromProjectId?: number,
): Promise<{ projectId: number; sessionId: number }> {
  const projectId = (await db.projects.add({
    name,
    site: site?.trim() || undefined,
    createdAt: new Date().toISOString(),
    uid: newUid(),
  })) as number;
  if (copySpeakersFromProjectId != null) {
    await copySpeakersToProject(copySpeakersFromProjectId, projectId);
  }
  const sessionId = await createSession(projectId);
  return { projectId, sessionId };
}

export async function updateProject(project: Project): Promise<void> {
  await db.projects.put(project);
}

/** Löscht ein Projekt mit allen Prüfungen, Messungen, Lautsprechern, Plänen und Berichten. */
export async function deleteProject(id: number): Promise<void> {
  await db.transaction(
    'rw',
    [db.projects, db.sessions, db.measurements, db.speakers, db.plans, db.reports],
    async () => {
      const sessionIds = (await db.sessions.where('projectId').equals(id).primaryKeys()) as number[];
      if (sessionIds.length > 0) {
        await db.measurements.where('sessionId').anyOf(sessionIds).delete();
      }
      await db.sessions.where('projectId').equals(id).delete();
      await db.speakers.where('projectId').equals(id).delete();
      await db.plans.where('projectId').equals(id).delete();
      await db.reports.where('projectId').equals(id).delete();
      await db.projects.delete(id);
    },
  );
}

// ---------------------------------------------------------------- Speakers

export async function getSpeakersForProject(projectId: number): Promise<Speaker[]> {
  const speakers = await db.speakers.where('projectId').equals(projectId).toArray();
  return speakers.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  );
}

/** Lautsprecher des Projekts, zu dem die Prüfung gehört. */
export async function getSpeakersForSession(sessionId: number): Promise<Speaker[]> {
  const session = await db.sessions.get(sessionId);
  return session ? getSpeakersForProject(session.projectId) : [];
}

export async function copySpeakersToProject(
  fromProjectId: number,
  toProjectId: number,
): Promise<number> {
  const speakers = await getSpeakersForProject(fromProjectId);
  if (speakers.length === 0) return 0;
  const now = new Date().toISOString();
  await db.speakers.bulkAdd(
    speakers.map((s) => ({
      projectId: toProjectId,
      name: s.name,
      location: s.location,
      note: s.note,
      createdAt: now,
    })),
  );
  return speakers.length;
}

export async function addSpeaker(speaker: Omit<Speaker, 'id'>): Promise<number> {
  return (await db.speakers.add(speaker)) as number;
}

export async function updateSpeaker(speaker: Speaker): Promise<void> {
  await db.speakers.put(speaker);
}

export async function setSpeakerPosition(
  id: number,
  position: SpeakerPosition | undefined,
): Promise<void> {
  await db.speakers.update(id, { position });
}

/** Löscht den Lautsprecher und seine Messungen. */
export async function deleteSpeaker(id: number): Promise<void> {
  await db.transaction('rw', db.speakers, db.measurements, async () => {
    await db.measurements.where('speakerId').equals(id).delete();
    await db.speakers.delete(id);
  });
}

// ---------------------------------------------------------------- Sessions (Prüfungen)

export async function getAllSessions(): Promise<TestSession[]> {
  return db.sessions.orderBy('createdAt').reverse().toArray();
}

export async function getSessionsForProject(projectId: number): Promise<TestSession[]> {
  const sessions = await db.sessions.where('projectId').equals(projectId).toArray();
  return sessions
    .map(withSessionDefaults)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function withSessionDefaults(session: TestSession): TestSession {
  return {
    ...session,
    settings: { ...DEFAULT_SESSION_SETTINGS, ...session.settings },
  };
}

export async function getSession(id: number): Promise<TestSession | undefined> {
  const session = await db.sessions.get(id);
  return session ? withSessionDefaults(session) : undefined;
}

/** Neue Prüfung in einem Projekt; Einstellungen werden aus den App-Defaults kopiert. */
export async function createSession(projectId: number, name?: string): Promise<number> {
  const settings = await getAppSettings();
  return (await db.sessions.add({
    projectId,
    name: name?.trim() || tGlobal('inspections.defaultName', { date: fmtDateNow() }),
    createdAt: new Date().toISOString(),
    settings: {
      defaultFrequency: settings.defaultFrequency,
      frequencyToleranceHz: settings.frequencyToleranceHz,
      passSnrThreshold: settings.passSnrThreshold,
      defaultDurationMs: settings.defaultDurationMs,
    },
  })) as number;
}

export async function updateSession(session: TestSession): Promise<void> {
  await db.sessions.put(session);
}

/** Löscht eine Prüfung mit ihren Messungen und Berichten (Lautsprecher bleiben im Projekt). */
/** Speichert nur das Instandhaltungsprotokoll der Prüfung (überschreibt nichts anderes). */
export async function saveSessionMaintenance(id: number, maintenance: MaintenanceProtocol): Promise<void> {
  await db.sessions.update(id, { maintenance });
}

export async function saveProjectMaintenance(id: number, maintenance: MaintenanceHeader): Promise<void> {
  await db.projects.update(id, { maintenance });
}

export async function deleteSession(id: number): Promise<void> {
  await db.transaction('rw', db.sessions, db.measurements, db.reports, async () => {
    await db.measurements.where('sessionId').equals(id).delete();
    await db.reports.where('sessionId').equals(id).delete();
    await db.sessions.delete(id);
  });
}

// ---------------------------------------------------------------- Measurements

export async function getMeasurementsForSession(
  sessionId: number,
): Promise<Measurement[]> {
  return db.measurements
    .where('sessionId')
    .equals(sessionId)
    .sortBy('timestamp');
}

export async function getMeasurementForSpeaker(
  sessionId: number,
  speakerId: number,
): Promise<Measurement | undefined> {
  return db.measurements
    .where('[sessionId+speakerId]')
    .equals([sessionId, speakerId])
    .first();
}

export async function addMeasurement(
  measurement: Omit<Measurement, 'id'>,
): Promise<number> {
  return db.transaction('rw', db.measurements, async () => {
    if (measurement.speakerId != null) {
      const existing = await getMeasurementForSpeaker(
        measurement.sessionId,
        measurement.speakerId,
      );
      if (existing?.id) {
        await db.measurements.put({ ...measurement, id: existing.id });
        return existing.id;
      }
    }
    return (await db.measurements.add(measurement)) as number;
  });
}

export async function updateMeasurement(measurement: Measurement): Promise<void> {
  await db.measurements.put(measurement);
}

export async function deleteMeasurement(id: number): Promise<void> {
  await db.measurements.delete(id);
}

// ---------------------------------------------------------------- Plans

export async function getPlansForProject(projectId: number): Promise<Plan[]> {
  return db.plans.where('projectId').equals(projectId).sortBy('createdAt');
}

export async function getPlan(id: number): Promise<Plan | undefined> {
  return db.plans.get(id);
}

export async function addPlan(plan: Omit<Plan, 'id'>): Promise<number> {
  return (await db.plans.add(plan)) as number;
}

/** Löscht den Plan; Lautsprecher bleiben, verlieren aber ihre Position darauf. */
export async function deletePlan(id: number): Promise<void> {
  await db.transaction('rw', db.plans, db.speakers, async () => {
    await db.speakers
      .filter((s) => s.position?.planId === id)
      .modify((s: Speaker) => {
        delete s.position;
      });
    await db.plans.delete(id);
  });
}

// ---------------------------------------------------------------- Reports

export async function addReport(report: Omit<Report, 'id'>): Promise<number> {
  return (await db.reports.add(report)) as number;
}

export async function getReportsForProject(projectId: number): Promise<Report[]> {
  const reports = await db.reports.where('projectId').equals(projectId).toArray();
  return reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteReport(id: number): Promise<void> {
  await db.reports.delete(id);
}

// ---------------------------------------------------------------- Active session

export async function getActiveSessionId(): Promise<number | null> {
  const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
  return raw ? Number(raw) : null;
}

export async function setActiveSessionId(id: number | null): Promise<void> {
  if (id === null) {
    localStorage.removeItem(ACTIVE_SESSION_KEY);
  } else {
    localStorage.setItem(ACTIVE_SESSION_KEY, String(id));
  }
}

/** Macht ein Projekt aktiv: neueste Prüfung wählen, bei Bedarf eine anlegen. */
export async function activateProject(projectId: number): Promise<number> {
  const sessions = await getSessionsForProject(projectId);
  const sessionId = sessions[0]?.id ?? (await createSession(projectId));
  await setActiveSessionId(sessionId);
  return sessionId;
}

export async function ensureDefaultSession(): Promise<TestSession> {
  const activeId = await getActiveSessionId();
  if (activeId) {
    const session = await getSession(activeId);
    if (session) return session;
  }
  const projects = await getAllProjects();
  if (projects.length > 0 && projects[0].id) {
    const id = await activateProject(projects[0].id);
    return (await getSession(id))!;
  }
  const { sessionId } = await createProject(
    tGlobal('projects.defaultName', { date: fmtDateNow() }),
  );
  await setActiveSessionId(sessionId);
  return (await getSession(sessionId))!;
}

export { DEFAULT_SESSION_SETTINGS };
