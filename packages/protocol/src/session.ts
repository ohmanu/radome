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
