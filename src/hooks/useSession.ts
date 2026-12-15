import { useCallback, useEffect, useState } from 'react';
import { ensureDefaultSession, getProject, setActiveSessionId } from '../db';
import type { Project, TestSession } from '../types';

/** Aktive Prüfung und das Projekt, zu dem sie gehört. */
export function useSession() {
  const [session, setSession] = useState<TestSession | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    const s = await ensureDefaultSession();
    const p = await getProject(s.projectId);
    setSession(s);
    setProject(p ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const switchSession = useCallback(async (id: number) => {
    await setActiveSessionId(id);
    await refresh();
  }, [refresh]);

  return {
    session,
    project,
    loading,
    refresh,
    switchSession,
    activeSessionId: session?.id,
  };
}
