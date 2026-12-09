#!/usr/bin/env node
/**
 * radomed: starts the local daemon and writes ~/.radome/daemon.json (port + token, 0600).
 * If a live daemon already owns the info file, exits without starting a second one.
 */
import { spawn as ptySpawn } from 'node-pty';
import { join } from 'node:path';
import { SqliteEventStore } from './event-store.ts';
import { isAlive, radomeHome, readInfo, removeInfo, writeInfo } from './info.ts';
import type { PtyFactory } from './rpc-server.ts';
import { writeRadShim } from './terminal.ts';
import { startServer } from './ws-server.ts';

const VERSION = '0.1.0';
const existing = readInfo();
if (existing && existing.pid !== process.pid && isAlive(existing.pid)) {
  console.log(`radomed ya está en marcha (pid ${existing.pid}, puerto ${existing.port})`);
  process.exit(0);
}

const ptyFactory: PtyFactory = (o) =>
  ptySpawn(o.shell, o.args, {
    name: 'xterm-256color',
    cols: o.cols,
    rows: o.rows,
    cwd: o.cwd,
    env: o.env,
    useConpty: true,
  });

const home = radomeHome();
const store = new SqliteEventStore(join(home, 'radome.db'));
const binDir = writeRadShim(home);
const base = { version: VERSION, ptyFactory, home, store, binDir, onShutdown: () => void stop() };
const preferred = Number(process.env['RADOME_DAEMON_PORT'] ?? 47321);
const server = await startServer({ ...base, port: preferred }).catch((e: NodeJS.ErrnoException) => {
  if (e.code !== 'EADDRINUSE') throw e;
  return startServer({ ...base, port: 0 });
});
writeInfo({
  port: server.port,
  token: server.token,
  pid: process.pid,
  version: VERSION,
  startedAt: new Date().toISOString(),
});
console.log(`radomed ${VERSION} · ws://127.0.0.1:${server.port} · pid ${process.pid}`);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  removeInfo(process.pid);
  await server.close();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', () => removeInfo(process.pid));
