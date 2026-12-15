import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addReport, createProject, db, getProject } from '../db';
import {
  countProject,
  exportProject,
  findSameProject,
  importProject,
  replaceProject,
  type ProjectFile,
} from './projectTransfer';
import type { Measurement } from '../types';

const settings = { frequencyHz: 19000, toleranceHz: 50, passSnrThreshold: 6, durationMs: 5000 };

function measurement(sessionId: number, speakerId: number): Measurement {
  return {
    sessionId,
    speakerId,
    timestamp: new Date().toISOString(),
    status: 'pass',
    settings,
  } as unknown as Measurement;
}

/** Datei wie über JSON weitergegeben (Blobs als base64). */
async function roundTrip(projectId: number): Promise<ProjectFile> {
  return JSON.parse(JSON.stringify(await exportProject(projectId))) as ProjectFile;
}

describe('Projekt PC → Handy → PC', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('erkennt das Projekt wieder und übernimmt die neuen Messungen', async () => {
    // PC: Projekt mit Plan und zwei Lautsprechern
    const { projectId: pc, sessionId: pcSession } = await createProject('Hotel');
    const planId = (await db.plans.add({
      projectId: pc,
      name: 'EG',
      kind: 'pdf',
      file: new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' }),
      pageCount: 1,
      createdAt: new Date().toISOString(),
    } as never)) as number;
    for (const name of ['LS-01', 'LS-02']) {
      await db.speakers.add({
        projectId: pc,
        name,
        location: '',
        createdAt: new Date().toISOString(),
        position: { planId, page: 1, x: 0.5, y: 0.5 },
      } as never);
    }
    await addReport({ projectId: pc, sessionId: pcSession, kind: 'pdf', filename: 'a.pdf', blob: new Blob(['x']), createdAt: '' } as never);

    // Handy: importieren und messen
    const toPhone = await roundTrip(pc);
    // anderes Gerät: leere Datenbank
    await Promise.all(db.tables.map((t) => t.clear()));
    const { projectId: phone } = await importProject(toPhone);
    const phoneSession = (await db.sessions.where('projectId').equals(phone).first())!.id!;
    const phoneSpeakers = await db.speakers.where('projectId').equals(phone).toArray();
    for (const s of phoneSpeakers) await db.measurements.add(measurement(phoneSession, s.id!));
    const back = await roundTrip(phone);

    // zurück am PC: wieder der Ausgangsstand
    await Promise.all(db.tables.map((t) => t.clear()));
    const { projectId: pc2 } = await importProject(toPhone);
    const firstSession = (await db.sessions.where('projectId').equals(pc2).first())!.id!;
    await addReport({ projectId: pc2, sessionId: firstSession, kind: 'pdf', filename: 'a.pdf', blob: new Blob(['x']), createdAt: '' } as never);

    const same = await findSameProject(back);
    expect(same?.id).toBe(pc2);
    expect((await countProject(pc2)).measurements).toBe(0);

    await replaceProject(back, pc2);
    const counts = await countProject(pc2);
    expect(counts).toEqual({ speakers: 2, plans: 1, sessions: 1, measurements: 2 });
    expect(await db.projects.count()).toBe(1);

    // Positionen zeigen auf den neuen Plan, Messungen auf die neuen Lautsprecher
    const plan = (await db.plans.where('projectId').equals(pc2).first())!;
    const speakers = await db.speakers.where('projectId').equals(pc2).toArray();
    expect(speakers.every((s) => s.position?.planId === plan.id)).toBe(true);
    const session = (await db.sessions.where('projectId').equals(pc2).first())!;
    const ms = await db.measurements.where('sessionId').equals(session.id!).toArray();
    expect(new Set(ms.map((m) => m.speakerId))).toEqual(new Set(speakers.map((s) => s.id)));
    expect(new Uint8Array(await plan.file.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    // Bericht bleibt und hängt an der passenden Prüfung
    const reports = await db.reports.where('projectId').equals(pc2).toArray();
    expect(reports).toHaveLength(1);
    expect(reports[0].sessionId).toBe(session.id);
    expect((await getProject(pc2))?.uid).toBe(back.project.uid);
  });

  it('Kopie bekommt eine eigene Kennung', async () => {
    const { projectId } = await createProject('Schule');
    const file = await roundTrip(projectId);
    const copy = await importProject(file, true);
    expect(copy.name).toBe('Schule (2)');
    expect((await getProject(copy.projectId))?.uid).not.toBe(file.project.uid);
    expect((await findSameProject(file))?.id).toBe(projectId);
  });
});
