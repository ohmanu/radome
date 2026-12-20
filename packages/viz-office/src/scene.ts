import type { AgentRun, Engine, Role } from '@radome/protocol';
import { FINISHED_STATES } from '@radome/protocol';
import { type Activity, activityOf } from './activity.ts';
import { CAPACITY, DESKS_PER_ROW, type Office, type P, findPath, layout, rowsFor } from './office.ts';
import type { Frame } from './skins.ts';

export interface Actor {
  id: string;
  role: Role;
  engine: Engine;
  desk: number;
  /** Tile it stands on now. */
  at: P;
  /** Tiles still to walk, one per step. */
  path: P[];
  /** What it is doing now (where it walks to); `want` is what its state asks for. */
  activity: Activity;
  want: Activity;
  /** Step until which it stays at the furniture it reached, so short visits can be seen. */
  hold: number;
  frame: Frame;
  /** Walking left draws the sprite mirrored. */
  left: boolean;
}

/** Steps an agent stays at a piece of furniture after reaching it. */
export const DWELL = 8;

const working = (a: AgentRun) => a.state !== 'paused' && !FINISHED_STATES.includes(a.state);

/**
 * The office as it is now: who sits at which desk, who walks where. `sync` takes the agents
 * (from the daemon's events); `step` moves everyone one tile (or straight there, with
 * `instant`: paused animation and `prefers-reduced-motion`). Pure, so it is tested without a
 * canvas.
 */
export class OfficeScene {
  office: Office = layout(2);
  readonly actors = new Map<string, Actor>();
  /** Agents left out because every desk is taken (the busiest and newest stay in). */
  overflow = 0;
  tick = 0;
  private synced = false;

  sync(agents: readonly AgentRun[]): void {
    const present = agents
      .filter((a) => a.state !== 'stopped')
      .toSorted((a, b) => Number(working(b)) - Number(working(a)) || b.startedAt.localeCompare(a.startedAt));
    const shown = present.slice(0, CAPACITY);
    this.overflow = present.length - shown.length;
    const ids = new Set(shown.map((a) => a.id));
    for (const id of this.actors.keys()) if (!ids.has(id)) this.actors.delete(id);

    const rows = rowsFor(Math.max(shown.length, ...[...this.actors.values()].map((a) => a.desk + 1)));
    if (rows * DESKS_PER_ROW !== this.office.desks.length) this.office = layout(rows);
    const taken = new Set([...this.actors.values()].map((a) => a.desk));

    // Oldest first, so a desk belongs to whoever arrived first.
    for (const a of shown.toSorted((x, y) => x.startedAt.localeCompare(y.startedAt))) {
      const want = activityOf(a);
      const actor = this.actors.get(a.id);
      if (actor) {
        actor.want = want;
        actor.engine = a.engine;
        continue;
      }
      let desk = 0;
      while (taken.has(desk)) desk++;
      taken.add(desk);
      const seat = this.office.desks[desk]!.seat;
      // On the first look everyone is already in place; later arrivals come in by the door.
      const enters = this.synced && !FINISHED_STATES.includes(a.state);
      const fresh: Actor = {
        id: a.id,
        role: a.role,
        engine: a.engine,
        desk,
        at: enters ? { ...this.office.door } : { ...seat },
        path: [],
        activity: { ...want, spot: 'desk' },
        want,
        hold: 0,
        frame: 'sit',
        left: false,
      };
      this.actors.set(a.id, fresh);
      if (enters) fresh.path = findPath(this.office, fresh.at, seat);
    }
    this.synced = true;
  }

  /** The tile an actor's activity takes it to. Agents at the same furniture stand side by side. */
  target(actor: Actor, activity: Activity = actor.activity): P {
    if (activity.spot === 'desk') return this.office.desks[actor.desk]!.seat;
    const f = this.office.furniture.find((x) => x.kind === activity.spot)!;
    const there = [...this.actors.values()]
      .filter((a) => a === actor || a.activity.spot === activity.spot)
      .map((a) => a.id)
      .sort();
    const slot = there.indexOf(actor.id);
    return f.spots[slot % f.spots.length]!;
  }

  step(instant = false): void {
    this.tick++;
    for (const a of this.actors.values()) {
      const arrived = a.path.length === 0;
      const free = a.activity.spot === 'desk' || (arrived && this.tick >= a.hold);
      if (a.want.spot !== a.activity.spot && free) {
        a.activity = a.want;
        a.path = findPath(this.office, a.at, this.target(a));
      } else if (a.want.spot === a.activity.spot) a.activity = a.want;

      if (a.path.length) {
        const next = instant ? a.path.at(-1)! : a.path[0]!;
        a.path = instant ? [] : a.path.slice(1);
        if (next.x !== a.at.x) a.left = next.x < a.at.x;
        a.at = next;
        if (!a.path.length && a.activity.spot !== 'desk') a.hold = this.tick + DWELL;
      }
      a.frame = a.path.length
        ? this.tick % 2
          ? 'walk1'
          : 'walk2'
        : this.seated(a)
          ? a.activity.typing && !instant && this.tick % 2
            ? 'type'
            : 'sit'
          : 'stand';
    }
  }

  seated(a: Actor): boolean {
    const seat = this.office.desks[a.desk]!.seat;
    return a.path.length === 0 && a.at.x === seat.x && a.at.y === seat.y;
  }

  /** The actor drawn at a point (in office pixels), the frontmost first. */
  actorAt(px: number, py: number, tile = 16): Actor | undefined {
    return [...this.actors.values()]
      .toSorted((a, b) => b.at.y - a.at.y)
      .find(
        (a) =>
          px >= a.at.x * tile &&
          px < (a.at.x + 1) * tile &&
          py >= a.at.y * tile - 4 &&
          py < (a.at.y + 1) * tile,
      );
  }
}
