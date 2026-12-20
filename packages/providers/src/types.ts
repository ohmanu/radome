import type { Engine, EngineInfo, TokenUsage } from '@radome/protocol';

/** What every engine's output is normalised to. The daemon turns signals into `agent.*` events. */
export type Signal =
  | { kind: 'session'; id: string; model?: string }
  | { kind: 'thinking' }
  | { kind: 'tool'; tool: string; target?: string | undefined }
  | { kind: 'text'; text: string }
  | { kind: 'context'; used: number; window: number; estimated: boolean }
  | { kind: 'usage'; usage: TokenUsage }
  | { kind: 'limit'; window: string; utilization: number; resetsAt?: string }
  | { kind: 'done' }
  | { kind: 'error'; message: string };

/** A local MCP server given to the agent (radome-memory, F4) and the tools it may call. */
export interface McpServer {
  name: string;
  command: string;
  args: string[];
  tools: string[];
}

export interface RunRequest {
  prompt: string;
  cwd: string;
  model?: string | undefined;
  /** Engine session to continue (`--resume`). */
  resume?: string | undefined;
  /** Allow file edits. Read-only otherwise. */
  write: boolean;
  /** Where the engine may write a usage report (Copilot). */
  usageFile: string;
  /** RADOME's MCP server, the only one the agent gets. */
  mcp?: McpServer | undefined;
}

/** Turns one run's JSONL into signals. Stateful: one per run. */
export interface Parser {
  line(obj: unknown): Signal[];
  /** The process ended: final signals (usage files, a missing result, the exit code). */
  end(exitCode: number | null, stderr: string, read: (path: string) => string | undefined): Signal[];
}

export interface AuthProbe {
  args: string[];
  parse(out: string, exitCode: number): Pick<EngineInfo, 'auth' | 'authDetail'>;
}

/** One official CLI. Adapters only build arguments and read output: they never touch credentials. */
export interface EngineAdapter {
  id: Engine;
  label: string;
  /** Name on PATH. */
  command: string;
  /** Where the official installer puts it when it is not on PATH. */
  alt: (env: Record<string, string | undefined>) => string[];
  install: string;
  login: string[];
  auth?: AuthProbe;
  args(r: RunRequest): string[];
  /**
   * The prompt goes on stdin, not in `args`: on Windows a command line cannot pass ~32 k
   * characters, and a reviewer's prompt carries a whole diff.
   */
  promptOnStdin?: boolean;
  parser(r: RunRequest): Parser;
}

export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
export const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** A tool target short enough for one line, relative to the run folder when it is inside it. */
export function shortTarget(target: string | undefined, cwd: string): string | undefined {
  if (!target) return undefined;
  let t = target.replace(/\s+/g, ' ').trim();
  const base = cwd.replace(/[\\/]+$/, '');
  if (base && t.toLowerCase().startsWith(base.toLowerCase()))
    t = t.slice(base.length).replace(/^[\\/]/, '') || '.';
  return t.length > 80 ? `${t.slice(0, 77)}…` : t;
}
