import type { Spot } from './activity.ts';

/**
 * The office floor plan, in 16 px tiles seen from above. Desks in rows of four; along the top
 * wall the filing cabinet (memory), the whiteboard (plan) and the bookshelf (docs); on the
 * right, behind a glass wall, the test room (verification). It grows a row of desks at a time.
 */
export const TILE = 16;
export const DESKS_PER_ROW = 4;
export const MAX_ROWS = 4;
export const CAPACITY = DESKS_PER_ROW * MAX_ROWS;

export interface P {
  x: number;
  y: number;
}
export interface Rect extends P {
  w: number;
  h: number;
}
export type FurnitureKind = Exclude<Spot, 'desk'>;
export interface Furniture {
  kind: FurnitureKind;
  rect: Rect;
  label: string;
  /** Tiles where agents stand to use it, the first one first. */
  spots: P[];
}
export interface Desk {
  rect: Rect;
  seat: P;
}
export interface Office {
  w: number;
  h: number;
  /** `blocked[y][x]`: walls, furniture and desks; seats and the floor are walkable. */
  blocked: boolean[][];
  furniture: Furniture[];
  desks: Desk[];
  door: P;
  /** Inside of the test room, and the gap in its glass wall. */
  testRoom: Rect;
  testDoor: P;
}

const W = 24;
const GLASS_X = 16;

export const rowsFor = (n: number): number => Math.min(MAX_ROWS, Math.max(2, Math.ceil(n / DESKS_PER_ROW)));

export function layout(rows: number): Office {
  const h = 5 + rows * 3 + 2;
  const blocked = Array.from({ length: h }, (_, y) =>
    Array.from({ length: W }, (_, x) => x === 0 || y === 0 || x === W - 1 || y === h - 1),
  );
  const door = { x: 8, y: h - 1 };
  blocked[door.y]![door.x] = false;
  const testDoor = { x: GLASS_X, y: h - 3 };
  for (let y = 1; y < h - 1; y++) if (y !== testDoor.y) blocked[y]![GLASS_X] = true;

  const block = (r: Rect) => {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) blocked[y]![x] = true;
  };
  const piece = (kind: FurnitureKind, label: string, rect: Rect): Furniture => {
    block(rect);
    // One tile out, so the label under the furniture stays readable.
    const below = rect.y + rect.h + 1;
    const mid = rect.x + Math.floor(rect.w / 2);
    const spots = [mid, mid - 1, mid + 1, mid - 2, mid + 2]
      .filter((x) => x > 0 && x !== GLASS_X && x < W - 1)
      .map((x) => ({ x, y: below }));
    return { kind, label, rect, spots };
  };
  const furniture = [
    piece('memory', 'MEMORIA', { x: 1, y: 1, w: 2, h: 1 }),
    piece('plan', 'PLAN', { x: 6, y: 1, w: 5, h: 1 }),
    piece('docs', 'DOCS', { x: 12, y: 1, w: 3, h: 1 }),
    piece('tests', 'PRUEBAS', { x: 18, y: 1, w: 4, h: 1 }),
  ];
  const desks: Desk[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < DESKS_PER_ROW; c++) {
      const x = 1 + c * 4;
      const y = 5 + r * 3;
      const rect = { x, y: y + 1, w: 2, h: 1 };
      block(rect);
      desks.push({ rect, seat: { x, y } });
    }
  return {
    w: W,
    h,
    blocked,
    furniture,
    desks,
    door,
    testRoom: { x: GLASS_X + 1, y: 1, w: W - GLASS_X - 2, h: h - 2 },
    testDoor,
  };
}

/** Shortest 4-connected path from `from` to `to`, both excluded and included respectively. */
export function findPath(o: Pick<Office, 'w' | 'h' | 'blocked'>, from: P, to: P): P[] {
  if (from.x === to.x && from.y === to.y) return [];
  const key = (p: P) => p.y * o.w + p.x;
  const prev = new Map<number, number>([[key(from), -1]]);
  const queue: P[] = [from];
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i]!;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const n = { x: p.x + dx, y: p.y + dy };
      if (n.x < 0 || n.y < 0 || n.x >= o.w || n.y >= o.h || prev.has(key(n))) continue;
      const goal = n.x === to.x && n.y === to.y;
      if (o.blocked[n.y]![n.x] && !goal) continue;
      prev.set(key(n), key(p));
      if (goal) {
        const path: P[] = [];
        for (let k = key(n); k !== key(from); k = prev.get(k)!)
          path.unshift({ x: k % o.w, y: Math.floor(k / o.w) });
        return path;
      }
      queue.push(n);
    }
  }
  return [];
}
