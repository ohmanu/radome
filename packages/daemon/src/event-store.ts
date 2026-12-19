import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RadEvent, type StoredEvent } from '@radome/protocol';

/** Append-only domain event log. Every view (sessions, agents, tasks) is a projection of it. */
export interface EventStore {
  append(e: RadEvent): StoredEvent;
  list(since?: number, limit?: number): StoredEvent[];
  /** The last `n` events, oldest first, and how many there are in all. */
  tail(n: number): { events: StoredEvent[]; total: number };
  close(): void;
}

/** SQLite event store (node:sqlite, WAL). `:memory:` for tests. */
export class SqliteEventStore implements EventStore {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;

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
    `);
  }

  append(e: RadEvent): StoredEvent {
    const event = RadEvent.parse(e);
    const ts = this.now().toISOString();
    const { seq: _s, ts: _t, ...payload } = event;
    const sessionId = ('sessionId' in payload ? payload.sessionId : null) ?? null;
    const r = this.db
      .prepare('insert into events(ts, type, session_id, payload) values (?, ?, ?, ?)')
      .run(ts, payload.type, sessionId, JSON.stringify(payload));
    return { ...payload, seq: Number(r.lastInsertRowid), ts } as StoredEvent;
  }

  list(since = 0, limit = 1_000_000): StoredEvent[] {
    const rows = this.db
      .prepare('select seq, ts, payload from events where seq > ? order by seq limit ?')
      .all(since, limit) as { seq: number; ts: string; payload: string }[];
    return rows.map((r) => ({ ...(JSON.parse(r.payload) as RadEvent), seq: r.seq, ts: r.ts }) as StoredEvent);
  }

  tail(n: number): { events: StoredEvent[]; total: number } {
    const total = Number((this.db.prepare('select count(*) n from events').get() as { n: number }).n);
    const rows = this.db
      .prepare('select seq, ts, payload from (select * from events order by seq desc limit ?) order by seq')
      .all(n) as { seq: number; ts: string; payload: string }[];
    return {
      events: rows.map(
        (r) => ({ ...(JSON.parse(r.payload) as RadEvent), seq: r.seq, ts: r.ts }) as StoredEvent,
      ),
      total,
    };
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }
}
