/** Erzeugt eine kleine DXF-Datei für Tests und Beispiele. */
export interface FixtureInsert {
  x: number;
  y: number;
  block?: string;
  attrib?: string;
}

export function buildDxf(options: {
  inserts: FixtureInsert[];
  texts?: Array<{ x: number; y: number; text: string; height?: number }>;
  walls?: Array<[number, number, number, number]>;
}): string {
  const out: string[] = [];
  const g = (code: number, value: string | number) => out.push(String(code), String(value));
  g(0, 'SECTION');
  g(2, 'BLOCKS');
  for (const name of ['LS_SYMBOL', 'TUER']) {
    g(0, 'BLOCK'); g(8, '0'); g(2, name); g(70, 0); g(10, 0); g(20, 0); g(30, 0); g(3, name);
    g(0, 'CIRCLE'); g(8, '0'); g(10, 0); g(20, 0); g(30, 0); g(40, name === 'TUER' ? 400 : 150);
    g(0, 'ENDBLK'); g(8, '0');
  }
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'ENTITIES');
  for (const [x1, y1, x2, y2] of options.walls ?? []) {
    g(0, 'LINE'); g(8, 'WAENDE'); g(10, x1); g(20, y1); g(30, 0); g(11, x2); g(21, y2); g(31, 0);
  }
  for (const ins of options.inserts) {
    g(0, 'INSERT'); g(8, 'ELEKTRO');
    if (ins.attrib) g(66, 1);
    g(2, ins.block ?? 'LS_SYMBOL'); g(10, ins.x); g(20, ins.y); g(30, 0);
    if (ins.attrib) {
      g(0, 'ATTRIB'); g(8, 'ELEKTRO'); g(10, ins.x + 200); g(20, ins.y); g(30, 0);
      g(40, 150); g(1, ins.attrib); g(2, 'NR'); g(70, 0);
      g(0, 'SEQEND'); g(8, 'ELEKTRO');
    }
  }
  for (const t of options.texts ?? []) {
    g(0, 'TEXT'); g(8, 'TEXT'); g(10, t.x); g(20, t.y); g(30, 0); g(40, t.height ?? 150); g(1, t.text);
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return out.join('\n') + '\n';
}
