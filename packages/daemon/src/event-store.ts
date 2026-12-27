import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { RadEvent, type StoredEvent } from '@radome/protocol';

/** Append-only domain event log. Every view (sessions, agents, tasks) is a projection of it. */
export interface EventStore {
  append(e: RadEvent): StoredEvent;
  /** The log in order. It reads and parses all of it: at start or on demand, never per refresh. */
  list(since?: number, limit?: number): StoredEvent[];
  /** Only the events of these types, in order. */
  ofTypes(types: readonly StoredEvent['type'][]): StoredEvent[];
  /** The last `n` events, oldest first, and how many there are in all. */
  tail(n: number): { events: StoredEvent[]; total: number };
  close(): void;
}

interface Row {
  seq: number;
  ts: string;
  payload: string;
}
const stored = (r: Row): StoredEvent =>
  ({ ...(JSON.parse(r.payload) as RadEvent), seq: r.seq, ts: r.ts }) as StoredEvent;

/**
 * What the MEMORY view logged each time it listed the facts, every 400 ms while it was open (until
 * 1.1.0): a recall of nobody, about nothing, that found nothing. No projection reads them.
 */
const LEFTOVERS = `type = 'memory.query'
  and json_extract(payload, '$.tool') = 'recall'
  and json_extract(payload, '$.query') = ''
  and json_extract(payload, '$.agentRunId') is null
  and json_array_length(payload, '$.hits') = 0`;

/** SQLite event store (node:sqlite, WAL). `:memory:` for tests. */
export class SqliteEventStore implements EventStore {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;
  private readonly insert: StatementSync;
  private readonly page: StatementSync;

  constructor(path: string, now: () => Date = () => new Date()) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.now = now;
    this.db.exec(`
      pragma journal_mode = wal;
      pragma synchronous = normal;
      create table if not exists events (
        seq integer primary key autoincrement,
        ts text not null,
        type text not null,
        session_id text,
        payload text not null
      );
      create index if not exists events_session on events(session_id, seq);
      create index if not exists events_type on events(type, seq);
    `);
    this.cleanOnce(path);
    this.insert = this.db.prepare('insert into events(ts, type, session_id, payload) values (?, ?, ?, ?)');
    this.page = this.db.prepare('select seq, ts, payload from events where seq > ? order by seq limit ?');
  }

  /**
   * The one exception to append-only (ADR-0024): drop the leftovers once per database, after
   * copying it whole next to it. If anything fails the log stays as it was, and it is tried again
   * at the next start.
   */
  private cleanOnce(path: string): void {
    const version = (this.db.prepare('pragma user_version').get() as { user_version: number }).user_version;
    if (version >= 1) return;
    let open = false;
    let copy: string | undefined;
    try {
      const { n } = this.db.prepare(`select count(*) n from events where ${LEFTOVERS}`).get() as {
        n: number;
      };
      if (n && path !== ':memory:') {
        const stamp = this.now().toISOString().slice(0, 19).replaceAll(':', '-');
        copy = join(dirname(path), `radome-antes-de-limpiar-${stamp}.db`);
        // Under another name until it is whole: a copy cut short never passes for a good one.
        const partial = `${copy}.partial`;
        rmSync(partial, { force: true });
        this.db.prepare('vacuum into ?').run(partial);
        renameSync(partial, copy);
      }
      this.db.exec('begin immediate');
      open = true;
      if (n) this.db.exec(`delete from events where ${LEFTOVERS}`);
      this.db.exec('pragma user_version = 1; commit');
      open = false;
      if (copy) console.log(`registro de eventos: ${n} restos retirados; copia en ${copy}`);
      copy = undefined;
      if (n) this.db.exec('vacuum; pragma wal_checkpoint(truncate)');
    } catch (e) {
      if (open) this.db.exec('rollback');
      // Nothing was removed, so the copy is of no use: do not leave one more at every start.
      if (copy) rmSync(copy, { force: true });
      console.error(`registro de eventos: limpieza incompleta (${(e as Error).message})`);
    }
  }

  append(e: RadEvent): StoredEvent {
    const event = RadEvent.parse(e);
    const ts = this.now().toISOString();
    const { seq: _s, ts: _t, ...payload } = event;
    const sessionId = ('sessionId' in payload ? payload.sessionId : null) ?? null;
    const r = this.insert.run(ts, payload.type, sessionId, JSON.stringify(payload));
    return { ...payload, seq: Number(r.lastInsertRowid), ts } as StoredEvent;
  }

  list(since = 0, limit = 1_000_000): StoredEvent[] {
    return (this.page.all(since, limit) as unknown as Row[]).map(stored);
  }

  ofTypes(types: readonly StoredEvent['type'][]): StoredEvent[] {
    const rows = this.db
      .prepare(
        `select seq, ts, payload from events where type in (${types.map(() => '?').join(', ')}) order by seq`,
      )
      .all(...types) as unknown as Row[];
    return rows.map(stored);
  }

  tail(n: number): { events: StoredEvent[]; total: number } {
    const total = Number((this.db.prepare('select count(*) n from events').get() as { n: number }).n);
    const rows = this.db
      .prepare('select seq, ts, payload from (select * from events order by seq desc limit ?) order by seq')
      .all(n) as unknown as Row[];
    return { events: rows.map(stored), total };
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }
}
