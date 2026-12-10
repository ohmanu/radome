import { z } from 'zod';

/**
 * Views are the tabs of a session (análisis técnico §5, M0): terminals and the app's own
 * modules. They belong to the session in the daemon, so they survive restarts and
 * `rad open` can add one from any terminal.
 */
export const ViewKind = z.enum(['terminal', 'agents', 'tasks', 'git', 'mr', 'docs', 'memory', 'config']);
export type ViewKind = z.infer<typeof ViewKind>;

export interface ViewSpec {
  /** Tab label. */
  title: string;
  /** Phase that brings the view; `ready` views can be opened today. */
  phase: string;
  ready: boolean;
  /** Only one per session (native views); terminals can repeat. */
  single: boolean;
  summary: string;
}

export const VIEW_CATALOG: Record<ViewKind, ViewSpec> = {
  terminal: { title: 'TERMINAL', phase: 'F1', ready: true, single: false, summary: 'Terminal de la sesión' },
  agents: {
    title: 'AGENTES',
    phase: 'F3',
    ready: true,
    single: true,
    summary: 'Agentes de la sesión con su contexto',
  },
  tasks: {
    title: 'TAREAS',
    phase: 'F5',
    ready: true,
    single: true,
    summary: 'Issues y tareas locales: rama, sesión y análisis',
  },
  git: { title: 'GIT', phase: 'F5', ready: true, single: true, summary: 'Grafo de ramas, worktrees y MR' },
  mr: { title: 'MR', phase: 'F5', ready: true, single: true, summary: 'Crear y validar la merge request' },
  docs: { title: 'DOCS', phase: 'F7', ready: false, single: true, summary: 'Documentación del proyecto' },
  memory: { title: 'MEMORIA', phase: 'F4', ready: true, single: true, summary: 'Memoria compartida' },
  config: {
    title: 'CONFIG',
    phase: 'una fase posterior',
    ready: false,
    single: true,
    summary: 'Configuración del proyecto',
  },
};

export const ViewId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);

export const SessionView = z.object({
  id: ViewId,
  kind: ViewKind,
  title: z.string().min(1).max(32),
  /** Terminal views opened with `rad open <app>` run this command instead of a bare shell. */
  command: z.array(z.string()).min(1).optional(),
});
export type SessionView = z.infer<typeof SessionView>;

/** Every session starts with one terminal. */
export const DEFAULT_VIEW: SessionView = { id: 'terminal', kind: 'terminal', title: 'TERMINAL' };
