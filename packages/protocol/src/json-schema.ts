import { z } from 'zod';
import { EvidenceReport } from './evidence.ts';
import { RadEvent } from './events.ts';
import {
  PacksFile,
  PolicyFile,
  RadomeConfig,
  RolesFile,
  SkillFrontmatter,
  StackFile,
  TaskManifest,
  WorkflowFile,
} from './kit.ts';
import { AgentRun } from './agent.ts';
import { Session } from './session.ts';

/** Published contracts, exported as JSON Schema for tools outside TypeScript. */
export function jsonSchemas(): Record<string, unknown> {
  const all = {
    'evidence-report': EvidenceReport,
    'rad-event': RadEvent,
    'radome-config': RadomeConfig,
    'kit-roles': RolesFile,
    'kit-policy': PolicyFile,
    'kit-workflow': WorkflowFile,
    'kit-stack': StackFile,
    'kit-packs': PacksFile,
    'kit-skill': SkillFrontmatter,
    'task-manifest': TaskManifest,
    session: Session,
    'agent-run': AgentRun,
  };
  return Object.fromEntries(Object.entries(all).map(([k, s]) => [k, z.toJSONSchema(s, { io: 'input' })]));
}
