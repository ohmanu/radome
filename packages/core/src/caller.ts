import type { MethodName } from '@radome/protocol';

/**
 * Who is on the other end of a connection to radomed (RNF-06, RNF-07). A person holds the
 * token in `~/.radome/daemon.json`; an agent holds the credential RADOME gave its run, and is
 * known by it, not by what it says about itself.
 */
export type Caller = { kind: 'person' } | { kind: 'agent'; agentRunId: string };

/**
 * What an agent may ask radomed for: reading, the shared memory (search, read, remember) and
 * the checks of its task. Everything else (approvals, starting or steering workflows, MRs and
 * comments, terminals, sessions, configuration, skills, other agents, editing what memory
 * keeps) is a person's. An allowlist, so a new method is a person's until it is added here.
 */
export const AGENT_METHODS: ReadonlySet<MethodName> = new Set<MethodName>([
  'daemon.hello',
  'daemon.ping',
  'daemon.status',
  'session.list',
  'session.get',
  'events.list',
  'project.config',
  'engine.list',
  'agent.list',
  'agent.get',
  'agents.graph',
  'memory.search',
  'memory.read',
  'memory.related',
  'memory.remember',
  'memory.recall',
  'memory.outline',
  'memory.graph',
  'memory.usage',
  'memory.stats',
  'memory.map',
  'git.head',
  'git.status',
  'git.branches',
  'git.graph',
  'task.list',
  'task.show',
  'task.board',
  'task.timeline',
  'flow.status',
  'flow.list',
  'mr.status',
  'mr.validate',
  'run.verify',
  'skills.list',
  'docs.list',
  'docs.read',
  'docs.asset',
  'doctor.run',
]);

export const mayCall = (c: Caller, method: MethodName): boolean =>
  c.kind === 'person' || AGENT_METHODS.has(method);
