import { describe, expect, it } from 'vitest';
import {
  clusterPaths,
  findSimilarSymbols,
  isSimilar,
  pathsFromOperatorList,
  unclaimedMatches,
  type OpCodes,
  type PathBox,
} from './symbols';

const BLUE = '#0000ff';
const GREY = '#bababa';

/** Ein Symbol aus zwei Teilen (Lautsprecher + „i“) an Position x,y; optional um 90° gedreht. */
function symbol(x: number, y: number, rotated = false, color = BLUE): PathBox[] {
  const parts = [
    { dx: 0, dy: 0, w: 2, h: 4 },
    { dx: 2.4, dy: 0.5, w: 1.2, h: 3 },
  ];
  return parts.map(({ dx, dy, w, h }) =>
    rotated
      ? { color, x0: x + dy, y0: y + dx, x1: x + dy + h, y1: y + dx + w }
      : { color, x0: x + dx, y0: y + dy, x1: x + dx + w, y1: y + dy + h },
  );
}

const wall: PathBox = { color: GREY, x0: 0, y0: 50, x1: 500, y1: 51 };
const otherSymbol: PathBox = { color: BLUE, x0: 300, y0: 300, x1: 309, y1: 301 };

describe('clusterPaths', () => {
  it('fasst nahe Teile gleicher Farbe zu einem Symbol zusammen', () => {
    const clusters = clusterPaths([...symbol(10, 10), ...symbol(100, 10), wall], BLUE);
    expect(clusters).toHaveLength(2);
    expect(clusters[0].parts).toBe(2);
  });

  it('ignoriert große Teile (Wände, Rahmen)', () => {
    const big: PathBox = { color: BLUE, x0: 0, y0: 0, x1: 200, y1: 200 };
    expect(clusterPaths([big, ...symbol(10, 10)], BLUE)).toHaveLength(1);
  });
});

describe('findSimilarSymbols', () => {
  const paths = [
    ...symbol(10, 10),
    ...symbol(100, 20),
    ...symbol(200, 80, true),
    ...symbol(150, 150, false, '#ff0000'),
    otherSymbol,
    wall,
  ];
  const vectors = { width: 612, height: 792, paths };

  it('findet alle gleichen Symbole – auch gedrehte, nicht andersfarbige oder andere Formen', () => {
    const result = findSimilarSymbols(vectors, 11, 12, 2);
    expect(result).not.toBeNull();
    expect(result!.matches).toHaveLength(3);
    const xs = result!.matches.map((m) => Math.round(m.x)).sort((a, b) => a - b);
    expect(xs).toEqual([12, 102, 202]);
  });

  it('liefert null, wenn kein Symbol getroffen wurde', () => {
    expect(findSimilarSymbols(vectors, 400, 600, 2)).toBeNull();
  });

  it('isSimilar vergleicht Größe mit Toleranz', () => {
    const [a] = clusterPaths(symbol(0, 0), BLUE);
    const [b] = clusterPaths(symbol(0, 0, true), BLUE);
    expect(isSimilar(b, a)).toBe(true);
    expect(isSimilar({ ...a, x1: a.x1 * 3 }, a)).toBe(false);
  });
});

describe('pathsFromOperatorList', () => {
  const ops: OpCodes = {
    save: 10,
    restore: 11,
    transform: 12,
    constructPath: 91,
    paintFormXObjectBegin: 74,
    paintFormXObjectEnd: 75,
    setStrokeRGBColor: 58,
    setFillRGBColor: 59,
    fill: 22,
    eoFill: 23,
    endPath: 28,
  };

  it('teilt einen Sammelpfad an jedem moveTo und wendet Transformation und Farbe an', () => {
    // Zwei Striche in einem Pfad: (0,0)-(1,0) und (10,10)-(10,12), verschoben um (100, 200).
    const data = new Float32Array([0, 0, 0, 1, 1, 0, 0, 10, 10, 1, 10, 12]);
    const fnArray = [ops.save, ops.transform, ops.setStrokeRGBColor, ops.constructPath, ops.restore];
    const argsArray = [null, [1, 0, 0, 1, 100, 200], ['#0000ff'], [20, [data], null], null];
    const paths = pathsFromOperatorList(fnArray, argsArray, ops, (x, y) => [x, y]);
    expect(paths).toHaveLength(2);
    expect(paths[0]).toEqual({ color: '#0000ff', x0: 100, y0: 200, x1: 101, y1: 200 });
    expect(paths[1]).toMatchObject({ x0: 110, y0: 210, x1: 110, y1: 212 });
  });

  it('nimmt für Flächen die Füllfarbe', () => {
    const data = new Float32Array([0, 0, 0, 1, 2, 2]);
    const paths = pathsFromOperatorList(
      [ops.setFillRGBColor, ops.constructPath],
      [['#ff0000'], [ops.fill, [data], null]],
      ops,
      (x, y) => [x, y],
    );
    expect(paths[0].color).toBe('#ff0000');
  });
});

describe('unclaimedMatches', () => {
  it('ordnet jedem vorhandenen Lautsprecher nur das nächste Symbol zu', () => {
    const matches = [
      { x: 0, y: 0 },
      { x: 8, y: 0 },
      { x: 100, y: 100 },
    ];
    // Beschriftung 5 pt neben dem ersten Symbol: das zweite (8 pt entfernt) bleibt neu.
    expect(unclaimedMatches(matches, [{ x: -5, y: 0 }], 12)).toEqual([1, 2]);
    expect(unclaimedMatches(matches, [], 12)).toEqual([0, 1, 2]);
  });
});
