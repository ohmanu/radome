import type { Engine } from '@radome/protocol';
import {
  ADAPTERS,
  killTree,
  launchCommand,
  realFs,
  realSpawn,
  type Env,
  type FsLike,
  type SpawnFn,
} from './launch.ts';
import type { RunRequest, Signal } from './types.ts';

/** A running engine process. Signals arrive through `onSignal`; exactly one ends in done/error, unless stopped. */
export interface AgentProcess {
  readonly pid: number | undefined;
  /** Kill it. No final signal follows: the caller decides what the stop means. */
  stop(): void;
  readonly finished: Promise<void>;
}

export interface LaunchOptions {
  engine: Engine;
  /** Path of the engine's CLI (from `detectEngines`). */
  path: string;
  request: RunRequest;
  env: Env;
  onSignal: (s: Signal) => void;
}

export type Launcher = (o: LaunchOptions) => AgentProcess;

export interface LauncherDeps {
  spawn?: SpawnFn;
  fs?: FsLike;
  kill?: (pid: number) => void;
}

/** Runs the official CLI and turns its JSONL into signals. */
export function processLauncher(deps: LauncherDeps = {}): Launcher {
  const spawnFn = deps.spawn ?? realSpawn;
  const fs = deps.fs ?? realFs;
  const kill = deps.kill ?? killTree;
  return (o) => {
    const adapter = ADAPTERS[o.engine];
    const parser = adapter.parser(o.request);
    const [cmd, pre] = launchCommand(o.path, fs);
    const child = spawnFn(cmd, [...pre, ...adapter.args(o.request)], {
      cwd: o.request.cwd,
      env: o.env,
      ...(adapter.promptOnStdin ? { stdin: true } : {}),
    });
    if (adapter.promptOnStdin) {
      child.stdin?.on('error', () => undefined); // a process that dies early: its exit says why
      child.stdin?.end(o.request.prompt);
    }
    let stopped = false;
    let ended = false;
    let buf = '';
    let stderr = '';
    const emit = (signals: Signal[]) => {
      for (const s of signals) {
        if (ended || stopped) return;
        if (s.kind === 'done' || s.kind === 'error') ended = true;
        o.onSignal(s);
      }
    };
    const feed = (line: string) => {
      const t = line.trim();
      if (!t) return;
      try {
        emit(parser.line(JSON.parse(t)));
      } catch {
        /* not JSON: banners, warnings */
      }
    };
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      lines.forEach(feed);
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8000);
    });
    const finished = new Promise<void>((resolveDone) => {
      let closed = false;
      const finish = (code: number | null, err?: Error) => {
        if (closed) return;
        closed = true;
        feed(buf);
        buf = '';
        if (err) emit([{ kind: 'error', message: err.message }]);
        emit(parser.end(code, stderr, (p) => fs.read(p)));
        resolveDone();
      };
      child.on('error', (e) => finish(null, e));
      child.on('close', (code) => finish(code));
    });
    return {
      pid: child.pid,
      stop() {
        if (stopped || ended) return;
        stopped = true;
        if (child.pid) kill(child.pid);
        else child.kill();
      },
      finished,
    };
  };
}
