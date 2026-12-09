import { z } from 'zod';

export const Engine = z.enum(['claude', 'codex', 'copilot']);
export type Engine = z.infer<typeof Engine>;

export const Role = z.enum([
  'orchestrator',
  'analyst',
  'architect',
  'frontend',
  'backend',
  'data-integration',
  'verifier',
  'reviewer',
  'skill-maintainer',
]);
export type Role = z.infer<typeof Role>;

/** Autonomy levels L0 (everything approved by a human) … L4 (autonomous up to MR). */
export const Autonomy = z.enum(['L0', 'L1', 'L2', 'L3', 'L4']);
export type Autonomy = z.infer<typeof Autonomy>;

export const GateStatus = z.enum(['PASS', 'FAIL', 'BLOCKED']);
export type GateStatus = z.infer<typeof GateStatus>;

export const ArtifactKind = z.enum([
  'brief',
  'task-manifest',
  'manifest',
  'adr',
  'contract',
  'diff',
  'tests',
  'evidence',
  'review',
  'plan',
]);
export type ArtifactKind = z.infer<typeof ArtifactKind>;
