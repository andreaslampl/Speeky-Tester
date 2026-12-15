import { describe, expect, it } from 'vitest';
import type { Speaker } from '../types';
import { nextSpeaker } from './nextSpeaker';

function sp(id: number, pos?: [number, number, number, number]): Speaker {
  return {
    id,
    projectId: 1,
    name: `LS-${id}`,
    location: '',
    createdAt: '',
    position: pos ? { planId: pos[0], page: pos[1], x: pos[2], y: pos[3] } : undefined,
  };
}

describe('nextSpeaker', () => {
  const speakers = [
    sp(1, [1, 1, 0.1, 0.1]),
    sp(2, [1, 1, 0.9, 0.9]),
    sp(3, [1, 1, 0.15, 0.12]),
    sp(4, [1, 2, 0.5, 0.5]),
    sp(5),
  ];

  it('wählt den nächstgelegenen auf derselben Seite statt den nächsten in der Liste', () => {
    expect(nextSpeaker(speakers, 1, new Set())?.id).toBe(3);
  });

  it('geht auf die nächste Seite, wenn die aktuelle fertig ist', () => {
    expect(nextSpeaker(speakers, 1, new Set([2, 3]))?.id).toBe(4);
  });

  it('ohne Plan-Position: Listenreihenfolge mit Umlauf', () => {
    expect(nextSpeaker(speakers, 5, new Set([2, 3, 4]))?.id).toBe(1);
  });

  it('alles geprüft → undefined', () => {
    expect(nextSpeaker(speakers, 1, new Set([2, 3, 4, 5]))).toBeUndefined();
  });
});
