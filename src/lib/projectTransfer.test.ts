import { describe, expect, it } from 'vitest';
import { base64ToBlob, blobToBase64, parseProjectFile, PROJECT_FILE_TYPE, uniqueProjectName } from './projectTransfer';

describe('Projekt weitergeben', () => {
  it('kodiert Dateien verlustfrei (auch große)', async () => {
    const bytes = new Uint8Array(200_000).map((_, i) => (i * 37) % 256);
    const encoded = await blobToBase64(new Blob([bytes]));
    const back = new Uint8Array(await base64ToBlob(encoded, 'application/pdf').arrayBuffer());
    expect(back).toEqual(bytes);
  });

  it('vergibt bei gleichem Namen (2), (3) …', () => {
    expect(uniqueProjectName('Hotel', ['Schule'])).toBe('Hotel');
    expect(uniqueProjectName('Hotel', ['hotel'])).toBe('Hotel (2)');
    expect(uniqueProjectName('Hotel', ['Hotel', 'Hotel (2)'])).toBe('Hotel (3)');
  });

  it('erkennt fremde und neuere Dateien', () => {
    expect(() => parseProjectFile('kein json')).toThrow('invalid');
    expect(() => parseProjectFile(JSON.stringify({ formatName: 'dexie' }))).toThrow('invalid');
    const base = { type: PROJECT_FILE_TYPE, project: { name: 'A', createdAt: '' }, speakers: [] };
    expect(() => parseProjectFile(JSON.stringify({ ...base, version: 99 }))).toThrow('newer');
    expect(parseProjectFile(JSON.stringify({ ...base, version: 1 })).plans).toEqual([]);
  });
});
