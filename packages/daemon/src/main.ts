#!/usr/bin/env node
/**
 * radomed: starts the local daemon and writes ~/.radome/daemon.json (port + token, 0600).
 * If a live daemon already owns the info file, exits without starting a second one.
 */
import { spawn as ptySpawn } from 'node-pty';
import { isAlive, readInfo, removeInfo, writeInfo } from './info.ts';
import type { PtyFactory } from './rpc-server.ts';
import { startServer } from './ws-server.ts';

const VERSION = '0.0.0';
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

const preferred = Number(process.env['RADOME_DAEMON_PORT'] ?? 47321);
const server = await startServer({ port: preferred, version: VERSION, ptyFactory }).catch(
  (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') throw e;
    return startServer({ port: 0, version: VERSION, ptyFactory });
  },
);
writeInfo({
  port: server.port,
  token: server.token,
  pid: process.pid,
  version: VERSION,
  startedAt: new Date().toISOString(),
});
console.log(`radomed ${VERSION} · ws://127.0.0.1:${server.port} · pid ${process.pid}`);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  removeInfo(process.pid);
  await server.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', () => removeInfo(process.pid));
