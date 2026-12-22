#!/usr/bin/env node
/**
 * radomed: starts the local daemon and writes ~/.radome/daemon.json (port + token, 0600).
 * If a live daemon already owns the info file, exits without starting a second one.
 */
import { spawnSync } from 'node:child_process';
import { spawn as ptySpawn } from 'node-pty';
import { join } from 'node:path';
import { SqliteEventStore } from './event-store.ts';
import { isAlive, radomeHome, readInfo, removeInfo, writeInfo } from './info.ts';
import type { PtyFactory } from './rpc-server.ts';
import { writeRadShim } from './terminal.ts';
import { startServer } from './ws-server.ts';

const VERSION = '1.1.2';
const existing = readInfo();
if (existing && existing.pid !== process.pid && isAlive(existing.pid)) {
  console.log(`radomed ya está en marcha (pid ${existing.pid}, puerto ${existing.port})`);
  process.exit(0);
}

/** Ends a shell and everything it started (a closed tab must not leave `rad` or a build running). */
const endTree = (pid: number) =>
  void spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });

const ptyFactory: PtyFactory = (o) => {
  const p = ptySpawn(o.shell, o.args, {
    name: 'xterm-256color',
    cols: o.cols,
    rows: o.rows,
    cwd: o.cwd,
    env: o.env,
    useConpty: true,
  });
  return {
    get pid() {
      return p.pid;
    },
    onData: (cb) => p.onData(cb),
    onExit: (cb) => p.onExit(cb),
    write: (d) => p.write(d),
    resize: (c, r) => p.resize(c, r),
    // With its processes gone, ConPTY has nothing left to wait for when node-pty closes it.
    kill: () => {
      endTree(p.pid);
      p.kill();
    },
  };
};

const home = radomeHome();
const store = new SqliteEventStore(join(home, 'radome.db'));
const binDir = writeRadShim(home);
const base = {
  version: VERSION,
  ptyFactory,
  endPty: endTree,
  home,
  store,
  binDir,
  onShutdown: () => void stop(),
};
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
/** Time the server has to close its clients and terminals before radomed leaves anyway. */
const STOP_GRACE_MS = 3000;

async function stop() {
  if (stopping) return;
  stopping = true;
  removeInfo(process.pid);
  // A client or a terminal that does not let go must not leave a radomed behind with no
  // connection file (nobody could reach it to stop it).
  setTimeout(() => {
    console.log(`radomed no cerró en ${STOP_GRACE_MS / 1000} s: sale igualmente`);
    process.exit(0);
  }, STOP_GRACE_MS).unref();
  try {
    await server.close();
  } catch (e) {
    console.log(`radomed: error al cerrar: ${(e as Error).message}`);
  }
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', () => removeInfo(process.pid));
