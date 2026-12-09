import { z } from 'zod';

/**
 * Shared memory (M6, ADR-0004). The unit is the section: a Markdown heading or a code symbol.
 * A section is addressed by its ref, `path#anchor` (just `path` for a file's preamble).
 */
export const MemoryTool = z.enum(['search', 'read_section', 'related', 'remember', 'recall']);
export type MemoryTool = z.infer<typeof MemoryTool>;

export const SectionKind = z.enum(['doc', 'symbol', 'file']);
export type SectionKind = z.infer<typeof SectionKind>;

/** One search hit: enough to decide whether to read it (~50 tokens), not the content. */
export const MemoryHit = z.object({
  ref: z.string(),
  path: z.string(),
  anchor: z.string(),
  title: z.string(),
  /** Breadcrumb: file › heading › subheading, or file › Class.method. */
  heading: z.string(),
  kind: SectionKind,
  summary: z.string(),
  /** What reading the whole section would cost. */
  tokens: z.number().int().nonnegative(),
  score: z.number(),
});
export type MemoryHit = z.infer<typeof MemoryHit>;

export const MemorySection = MemoryHit.omit({ score: true }).extend({
  body: z.string(),
  startLine: z.number().int().nonnegative(),
  endLine: z.number().int().nonnegative(),
  /** The body was cut to fit the budget. */
  truncated: z.boolean(),
});
export type MemorySection = z.infer<typeof MemorySection>;

export const FactScope = z.enum(['session', 'project']);
export type FactScope = z.infer<typeof FactScope>;

/** Something an agent or a person asked the project to remember, with where it came from. */
export const MemoryFact = z.object({
  id: z.string(),
  scope: FactScope,
  text: z.string(),
  evidence: z.string().optional(),
  sessionId: z.string().optional(),
  agentRunId: z.string().optional(),
  /** HEAD when it was remembered. */
  sha: z.string().optional(),
  createdAt: z.string(),
  /** Session facts expire; project facts (promoted by a person) do not. */
  expiresAt: z.string().optional(),
});
export type MemoryFact = z.infer<typeof MemoryFact>;

export const MemoryStats = z.object({
  root: z.string(),
  files: z.number().int().nonnegative(),
  sections: z.number().int().nonnegative(),
  docs: z.number().int().nonnegative(),
  symbols: z.number().int().nonnegative(),
  /** Estimated tokens of everything indexed: what loading it all would cost. */
  corpusTokens: z.number().int().nonnegative(),
  /** Sections with an embedding; search is lexical only until they are all there. */
  embedded: z.number().int().nonnegative(),
  vectors: z.enum(['on', 'off', 'unavailable']),
  mapTokens: z.number().int().nonnegative(),
  indexedAt: z.string().optional(),
  queries: z.number().int().nonnegative(),
  emptyQueries: z.number().int().nonnegative(),
  tokensServed: z.number().int().nonnegative(),
  p50Ms: z.number().nonnegative(),
  p95Ms: z.number().nonnegative(),
  /** Latest searches with no result: documentation gaps (RF-M6-07). */
  gaps: z.array(z.object({ query: z.string(), at: z.string() })),
  /** Most read sections. */
  top: z.array(z.object({ ref: z.string(), reads: z.number().int().positive() })),
  facts: z.object({
    session: z.number().int().nonnegative(),
    project: z.number().int().nonnegative(),
  }),
});
export type MemoryStats = z.infer<typeof MemoryStats>;
