import { plain, type Mark, type Translate } from './activity.ts';
import { type Furniture, type Office, TILE } from './office.ts';
import type { Actor, OfficeScene } from './scene.ts';
import { type Ink, type Inks, type Pixels, SPRITE, skinPixels } from './skins.ts';

/**
 * The part of a 2D canvas the office draws with: a `CanvasRenderingContext2D` fits, and so does
 * a recorder in the tests. Declared here so clients without the DOM (the CLI) can import it.
 */
export interface Pen {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
}

export const FONT = '"IBM Plex Mono", ui-monospace, monospace';

export function drawPixels(
  pen: Pen,
  px: Pixels,
  inks: Inks,
  x: number,
  y: number,
  k = 1,
  mirror = false,
): void {
  px.forEach((row, j) =>
    row.forEach((ink, i) => {
      if (!ink) return;
      pen.fillStyle = inks[ink];
      pen.fillRect(x + (mirror ? row.length - 1 - i : i) * k, y + j * k, k, k);
    }),
  );
}

const rect = (pen: Pen, c: string, x: number, y: number, w: number, h: number) => {
  pen.fillStyle = c;
  pen.fillRect(x, y, w, h);
};

function label(pen: Pen, inks: Inks, text: string, x: number, y: number, ink: Ink = 'graphite'): void {
  pen.font = `600 6px ${FONT}`;
  pen.textAlign = 'center';
  pen.textBaseline = 'top';
  pen.fillStyle = inks[ink];
  pen.fillText(text, x, y);
}

function floor(pen: Pen, o: Office, inks: Inks): void {
  for (let y = 0; y < o.h; y++)
    for (let x = 0; x < o.w; x++) {
      const inside = x > o.testRoom.x - 1 && x < o.testRoom.x + o.testRoom.w && y > 0 && y < o.h - 1;
      rect(
        pen,
        inside ? inks.paper2 : (x + y) % 2 ? inks.paper : inks.paper2,
        x * TILE,
        y * TILE,
        TILE,
        TILE,
      );
    }
  const W = o.w * TILE;
  const H = o.h * TILE;
  // Walls seen slightly from above: the top one shows its face.
  rect(pen, inks.ash, 0, 0, W, TILE);
  rect(pen, inks.ink, 0, TILE - 2, W, 2);
  rect(pen, inks.rule, 0, 6, W, 1);
  rect(pen, inks.ink, 0, 0, W, 3);
  rect(pen, inks.ink, 0, 0, 4, H);
  rect(pen, inks.ink, W - 4, 0, 4, H);
  rect(pen, inks.ink, 0, H - 4, W, 4);
  rect(pen, inks.paper, o.door.x * TILE, H - 4, TILE, 4);
  rect(pen, inks.rule, o.door.x * TILE + 2, H - 10, TILE - 4, 5);
  // The glass wall of the test room: posts and a pale pane, open at its door.
  const gx = (o.testRoom.x - 1) * TILE + 6;
  for (let y = 1; y < o.h - 1; y++) {
    if (y === o.testDoor.y) continue;
    rect(pen, inks.rule, gx, y * TILE, 4, TILE);
    rect(pen, inks.ink, gx, y * TILE, 4, 2);
  }
}

function furniture(pen: Pen, f: Furniture, inks: Inks, t: Translate): void {
  const x = f.rect.x * TILE;
  const y = f.rect.y * TILE;
  const w = f.rect.w * TILE;
  if (f.kind === 'memory') {
    // Filing cabinet: three drawers with handles.
    rect(pen, inks.ink, x + 2, y - 8, w - 4, TILE + 6);
    rect(pen, inks.graphite, x + 4, y - 6, w - 8, TILE + 2);
    for (let i = 0; i < 3; i++) {
      rect(pen, inks.ink, x + 4, y - 6 + i * 6 + 5, w - 8, 1);
      rect(pen, inks.ash, x + w / 2 - 3, y - 6 + i * 6 + 2, 6, 2);
    }
  } else if (f.kind === 'plan') {
    // Whiteboard on legs, with boxes and arrows: the plan.
    rect(pen, inks.ink, x, y - 10, w, TILE + 2);
    rect(pen, inks.paper, x + 2, y - 8, w - 4, TILE - 2);
    for (let i = 0; i < 4; i++) {
      const bx = x + 6 + i * 18;
      rect(pen, inks.ink, bx, y - 4, 10, 1);
      rect(pen, inks.ink, bx, y + 1, 10, 1);
      rect(pen, inks.ink, bx, y - 4, 1, 6);
      rect(pen, inks.ink, bx + 9, y - 4, 1, 6);
      if (i < 3) rect(pen, inks.graphite, bx + 11, y - 2, 6, 1);
    }
    rect(pen, inks.ink, x + 4, y + TILE - 8, 2, 8);
    rect(pen, inks.ink, x + w - 6, y + TILE - 8, 2, 8);
  } else if (f.kind === 'docs') {
    // Bookshelf: two shelves of spines.
    rect(pen, inks.ink, x, y - 10, w, TILE + 8);
    for (let s = 0; s < 2; s++)
      for (let i = 0; i < (w - 6) / 4; i++) {
        const ink: Ink = (['ash', 'paper', 'graphite', 'rule'] as const)[(i * 3 + s) % 4]!;
        rect(pen, inks[ink], x + 3 + i * 4, y - 8 + s * 11 + (i % 3), 3, 9 - (i % 3));
      }
  } else {
    // Test rig: a bench with a scope showing a square wave, and a light.
    rect(pen, inks.ink, x, y - 4, w, TILE);
    rect(pen, inks.ash, x + 2, y - 2, w - 4, TILE - 6);
    rect(pen, inks.ink, x + 6, y - 10, 26, 14);
    rect(pen, inks.paper2, x + 8, y - 8, 22, 10);
    for (let i = 0; i < 5; i++) rect(pen, inks.ink, x + 9 + i * 4, y - 6 + (i % 2) * 5, 3, 1);
    rect(pen, inks.olive, x + w - 12, y - 6, 4, 4);
  }
  label(pen, inks, t(f.label), x + w / 2, y + TILE + 1);
}

const MARK: Record<Mark, [string, Ink]> = {
  think: ['…', 'ink'],
  wait: ['?', 'ink'],
  block: ['!', 'ink'],
  pause: ['II', 'graphite'],
  compact: ['≡', 'ink'],
  done: ['✓', 'olive'],
  fail: ['×', 'signal'],
};

function bubble(pen: Pen, inks: Inks, mark: Mark, x: number, y: number): void {
  const [glyph, ink] = MARK[mark];
  const solid = mark === 'block';
  rect(pen, inks.ink, x + 9, y - 9, 11, 10);
  rect(pen, solid ? inks.ink : inks.paper, x + 10, y - 8, 9, 8);
  rect(pen, inks.ink, x + 10, y + 1, 2, 2);
  pen.font = `700 7px ${FONT}`;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillStyle = solid ? inks.paper : inks[ink];
  pen.fillText(glyph, x + 14.5, y - 3.5);
}

function desk(pen: Pen, o: Office, i: number, inks: Inks, who: Actor | undefined, scene: OfficeScene): void {
  const d = o.desks[i]!;
  const x = d.rect.x * TILE;
  // The top hides the legs of whoever sits behind it, not the chest.
  const y = d.rect.y * TILE - 10;
  const w = d.rect.w * TILE;
  rect(pen, inks.ink, x, y, w, 12);
  rect(pen, inks.ash, x + 1, y + 1, w - 2, 9);
  rect(pen, inks.graphite, x + 1, y + 10, w - 2, 4);
  rect(pen, inks.ink, x + 2, y + 14, 2, 4);
  rect(pen, inks.ink, x + w - 4, y + 14, 2, 4);
  // Monitor on the right half, its screen towards the chair.
  const mx = x + TILE + 2;
  const on =
    !!who && who.activity.mark !== 'done' && who.activity.mark !== 'fail' && who.activity.mark !== 'pause';
  rect(pen, inks.ink, mx, y - 10, 13, 11);
  rect(pen, on ? inks.paper : inks.graphite, mx + 1, y - 9, 11, 8);
  if (on && who.activity.typing)
    for (let l = 0; l < 3; l++) rect(pen, inks.ink, mx + 2, y - 8 + l * 2, 3 + ((scene.tick + l * 3) % 7), 1);
  rect(pen, inks.ink, mx + 5, y + 1, 3, 2);
  // Finished: the screen goes dark with a small tick (a bubble each would crowd the room).
  if (who?.activity.mark === 'done') {
    rect(pen, inks.olive, mx + 4, y - 4, 1, 1);
    rect(pen, inks.olive, mx + 5, y - 3, 1, 1);
    rect(pen, inks.olive, mx + 6, y - 4, 1, 1);
    rect(pen, inks.olive, mx + 7, y - 5, 1, 1);
    rect(pen, inks.olive, mx + 8, y - 6, 1, 1);
  }
  if (who) label(pen, inks, shortName(who.id), x + w / 2, y + 21, 'ink');
}

export interface DrawOptions {
  selected?: string | undefined;
  /** For the furniture's labels (RNF-12). */
  t?: Translate | undefined;
}

/** Paint the whole office, in office pixels (scale the pen first for crisp pixels). */
export function drawOffice(pen: Pen, scene: OfficeScene, inks: Inks, opts: DrawOptions = {}): void {
  const o = scene.office;
  floor(pen, o, inks);
  for (const f of o.furniture) furniture(pen, f, inks, opts.t ?? plain);
  const byDesk = new Map([...scene.actors.values()].map((a) => [a.desk, a]));
  // Back to front: each desk row after the people sitting at it, people by the tile they are on.
  const items: { y: number; draw: () => void }[] = [
    ...o.desks.map((d, i) => ({
      y: d.rect.y + 0.5,
      draw: () => desk(pen, o, i, inks, byDesk.get(i), scene),
    })),
    ...[...scene.actors.values()].map((a) => ({
      y: a.at.y,
      draw: () => person(pen, a, top(scene, a), inks, a.id === opts.selected),
    })),
  ];
  for (const it of items.toSorted((a, b) => a.y - b.y)) it.draw();
  // Marks and the selected name go on top of everything.
  for (const a of scene.actors.values()) {
    const x = a.at.x * TILE;
    const y = top(scene, a);
    if (a.activity.mark && a.activity.mark !== 'done') bubble(pen, inks, a.activity.mark, x, y);
    if (a.id === opts.selected || !scene.seated(a)) {
      label(
        pen,
        inks,
        shortName(a.id),
        x + TILE / 2,
        scene.seated(a) ? y - 10 : y + TILE + 2,
        a.id === opts.selected ? 'navy' : 'ink',
      );
    }
  }
}

/** A name that fits under a desk: `data-integration-8` → `data-integ-8`. */
export function shortName(id: string, max = 12): string {
  if (id.length <= max) return id;
  const m = /^(.*?)(-\d+)$/.exec(id);
  return m ? `${m[1]!.slice(0, max - m[2]!.length)}${m[2]}` : `${id.slice(0, max - 1)}…`;
}

/** Where a sprite's top row goes: seated people sit a little higher, behind the desk. */
const top = (scene: OfficeScene, a: Actor) => a.at.y * TILE - (scene.seated(a) ? 6 : 2);

function person(pen: Pen, a: Actor, y: number, inks: Inks, selected: boolean): void {
  const x = a.at.x * TILE;
  drawPixels(pen, skinPixels(a.role, a.engine, a.frame), inks, x, y, 1, a.left);
  if (selected) {
    pen.strokeStyle = inks.navy;
    pen.lineWidth = 1;
    pen.strokeRect(x - 1.5, y - 1.5, SPRITE + 3, SPRITE + 3);
  }
}

/** Office size in pixels. */
export const officeSize = (o: Office): { w: number; h: number } => ({ w: o.w * TILE, h: o.h * TILE });
