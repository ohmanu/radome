/**
 * Entry point of radome-memory, started by the engine CLI as a stdio MCP server:
 *
 *   node main.ts --home ~/.radome --agent analyst-1 --session s-1 --dir <proyecto> --tools search,read_section
 *
 * stdout carries only MCP messages; diagnostics go to stderr.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { MethodName, MethodParams, MethodResult, RpcError } from '@radome/protocol';
import WebSocket from 'ws';
import { handle, parseArgs, type Backend } from './server.ts';

const opts = parseArgs(process.argv.slice(2));
const home = opts.home ?? process.env['RADOME_HOME'] ?? join(homedir(), '.radome');

let ws: Promise<WebSocket> | undefined;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

/** One connection to radomed for the life of the agent, opened on the first call. */
function connection(): Promise<WebSocket> {
  ws ??= new Promise((resolve, reject) => {
    let info: { port: number; token: string };
    try {
      info = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8')) as { port: number; token: string };
    } catch {
      ws = undefined;
      reject(new Error('radomed no está en marcha'));
      return;
    }
    const sock = new WebSocket(`ws://127.0.0.1:${info.port}`);
    sock.once('error', (e) => {
      ws = undefined;
      reject(new Error(`radomed no responde: ${e.message}`));
    });
    sock.on('close', () => {
      ws = undefined;
      for (const p of pending.values()) p.reject(new Error('conexión con radomed cerrada'));
      pending.clear();
    });
    sock.on('message', (raw) => {
      const m = JSON.parse(raw.toString()) as { id?: number; result?: unknown; error?: RpcError };
      const p = m.id === undefined ? undefined : pending.get(m.id);
      if (!p) return;
      pending.delete(m.id!);
      if (m.error) p.reject(new Error(m.error.message));
      else p.resolve(m.result);
    });
    sock.once('open', () => {
      // Started for an agent, it shows that agent's credential, never the person's token.
      const token = opts.agent ? (opts.credential ?? '') : info.token;
      send(sock, 'daemon.hello', { token, client: 'radome-memory' }).then(
        () => resolve(sock),
        (e: Error) => reject(e),
      );
    });
  });
  return ws;
}

function send(sock: WebSocket, method: string, params: unknown): Promise<unknown> {
  seq += 1;
  const id = seq;
  sock.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

const backend: Backend = async <M extends MethodName>(method: M, params: MethodParams<M>) =>
  (await send(await connection(), method, params)) as MethodResult<M>;

const ctx = { backend, tools: opts.tools, agentRunId: opts.agent, sessionId: opts.session, dir: opts.dir };

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let msg: Parameters<typeof handle>[1];
  try {
    msg = JSON.parse(line) as Parameters<typeof handle>[1];
  } catch {
    process.stdout.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON no válido' } })}\n`,
    );
    return;
  }
  void handle(ctx, msg).then((out) => {
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  });
});
process.stdin.on('end', () => process.exit(0));
