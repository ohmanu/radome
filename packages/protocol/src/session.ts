import { z } from 'zod';
import { SessionTask } from './git.ts';
import { SessionView } from './view.ts';

/** Session ids are slugs: stable, typeable, usable as env values and folder names. */
export const SessionId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);

export const SessionState = z.enum(['open', 'closed']);
export type SessionState = z.infer<typeof SessionState>;

export const Session = z.object({
  id: SessionId,
  name: z.string().min(1).max(64),
  cwd: z.string(),
  state: SessionState,
  /** Tabs of the session, in order; terminals and native views. */
  views: z.array(SessionView),
  activeView: z.string().optional(),
  /** The task this session works on (`rad task pick`, `rad branch new`). */
  task: SessionTask.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Session = z.infer<typeof Session>;

export const PtyInfo = z.object({
  id: z.string(),
  sessionId: z.string().optional(),
  /** The session view (tab) the terminal belongs to. */
  viewId: z.string().optional(),
  shell: z.string(),
  pid: z.number().int(),
  cols: z.number().int(),
  rows: z.number().int(),
});
export type PtyInfo = z.infer<typeof PtyInfo>;

export const DoctorCheck = z.object({
  id: z.string(),
  label: z.string(),
  status: z.enum(['ok', 'warn', 'fail']),
  detail: z.string(),
  required: z.boolean(),
});
export type DoctorCheck = z.infer<typeof DoctorCheck>;

/** `rad doctor --export` (RNF-10). Everything in it can be shared: see `redaction`. */
export const DiagnosticBundle = z.object({
  format: z.literal('radome-diagnostico/1'),
  createdAt: z.string(),
  radome: z.object({
    version: z.string(),
    uptimeMs: z.number(),
    sessions: z.number(),
    agentsRunning: z.number(),
    clients: z.number(),
    gui: z.boolean(),
  }),
  system: z.object({
    platform: z.string(),
    release: z.string(),
    arch: z.string(),
    node: z.string(),
    cpus: z.number(),
    memoryGb: z.number(),
  }),
  checks: z.array(DoctorCheck),
  memory: z
    .object({
      files: z.number(),
      sections: z.number(),
      embedded: z.number(),
      vectors: z.string(),
    })
    .optional(),
  events: z.object({
    total: z.number(),
    /** Count per type over the last events. */
    byType: z.record(z.string(), z.number()),
    last: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))),
  }),
  /** The end of `~/.radome/daemon.log`, redacted. */
  log: z.array(z.string()),
  redaction: z.object({
    rules: z.array(z.string()),
    /** Event fields left out (prompts, messages, paths…). */
    droppedFields: z.array(z.string()),
  }),
});
export type DiagnosticBundle = z.infer<typeof DiagnosticBundle>;
