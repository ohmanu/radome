import type {
  MemoryFact,
  MemoryHit,
  MemoryTool,
  MethodName,
  MethodParams,
  MethodResult,
} from '@radome/protocol';

/**
 * radome-memory: the MCP server every agent gets (RF-M6-04). It only translates: the index,
 * the budget and the metrics live in radomed, which this server reaches over its WebSocket.
 * MCP over stdio is newline-delimited JSON-RPC 2.0; the few methods a tools-only server needs
 * are implemented here, without an SDK.
 */

export const SERVER_NAME = 'radome-memory';
export const SERVER_VERSION = '0.1.0';
/** Protocol versions this server speaks; it answers with the client's when it is one of them. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

/** What the server needs from radomed: memory RPC calls, already scoped to this agent. */
export type Backend = <M extends MethodName>(method: M, params: MethodParams<M>) => Promise<MethodResult<M>>;

export interface ServerContext {
  backend: Backend;
  tools: MemoryTool[];
  agentRunId?: string | undefined;
  sessionId?: string | undefined;
  dir?: string | undefined;
}

interface ToolDef {
  name: MemoryTool;
  description: string;
  inputSchema: Record<string, unknown>;
}

const str = (description: string) => ({ type: 'string', description });

export const TOOLS: ToolDef[] = [
  {
    name: 'search',
    description:
      'Busca en la documentación y el código del proyecto. Devuelve secciones (ref, ruta, resumen y lo que cuesta leerlas en tokens), no su contenido. Úsalo antes de abrir ficheros enteros.',
    inputSchema: {
      type: 'object',
      properties: {
        query: str('Qué buscas, en lenguaje natural o con palabras clave.'),
        k: { type: 'integer', minimum: 1, maximum: 20, description: 'Número de resultados (5 por defecto).' },
        scope: str('Solo rutas que empiezan así, p. ej. «docs/» o «packages/core/».'),
        kind: {
          type: 'string',
          enum: ['doc', 'symbol', 'file'],
          description: 'doc: Markdown; symbol: código; file: configuración.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_section',
    description: 'Lee una sección por su ref (ruta#ancla), tal como la devuelve search o related.',
    inputSchema: {
      type: 'object',
      properties: { ref: str('Ref de la sección, p. ej. «docs/adr/0004-memoria-hibrida-mcp.md#decisión».') },
      required: ['ref'],
      additionalProperties: false,
    },
  },
  {
    name: 'related',
    description:
      'Secciones relacionadas con una ref: las que enlaza, las que la enlazan y sus vecinas en el mismo fichero.',
    inputSchema: {
      type: 'object',
      properties: { ref: str('Ref de la sección.') },
      required: ['ref'],
      additionalProperties: false,
    },
  },
  {
    name: 'remember',
    description:
      'Guarda en la memoria de la sesión un hecho útil para otros agentes (una decisión, un bloqueo, algo que costó averiguar), con su evidencia. Caduca salvo que una persona lo apruebe para el proyecto.',
    inputSchema: {
      type: 'object',
      properties: {
        fact: str('El hecho, en una o dos frases.'),
        evidence: str('De dónde sale: ruta, ref, comando o commit.'),
      },
      required: ['fact'],
      additionalProperties: false,
    },
  },
  {
    name: 'recall',
    description:
      'Hechos recordados en esta sesión y los aprobados para el proyecto, sobre un tema o los más recientes.',
    inputSchema: {
      type: 'object',
      properties: { topic: str('Tema; sin él, los más recientes.') },
      additionalProperties: false,
    },
  },
];

/** 18.000: thousands grouped as in Spanish, also for four digits. */
const fmt = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function hitLines(hits: MemoryHit[]): string[] {
  return hits.flatMap((h, i) => [
    `${i + 1}. ${h.ref} (~${fmt(h.tokens)} t)`,
    `   ${h.heading.split(' › ').slice(1).join(' › ') || h.title}${h.summary ? `: ${h.summary}` : ''}`,
  ]);
}

const budgetNote = (left: number | undefined) =>
  left === undefined ? '' : ` · presupuesto de memoria restante ~${fmt(Math.max(0, left))} t`;

function factLines(facts: MemoryFact[]): string[] {
  return facts.map((f) => {
    const who = [f.scope === 'project' ? 'proyecto' : 'sesión', f.agentRunId, f.sha, f.createdAt.slice(0, 10)]
      .filter(Boolean)
      .join(' · ');
    return `- [${f.id}] ${f.text}${f.evidence ? ` (evidencia: ${f.evidence})` : ''} — ${who}`;
  });
}

const EXHAUSTED =
  'Has agotado tu presupuesto de memoria. Trabaja con lo que ya tienes o pide a una persona que lo amplíe (memory.budget en .radome/radome.yaml).';

type Args = Record<string, unknown>;

/** Run one tool and render its answer as compact text for the model. */
export async function callTool(ctx: ServerContext, name: string, args: Args): Promise<string> {
  if (!ctx.tools.includes(name as MemoryTool))
    throw new Error(`la herramienta ${name} no está permitida para este rol`);
  const scope = {
    ...(ctx.dir ? { dir: ctx.dir } : {}),
    ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
    ...(ctx.agentRunId ? { agentRunId: ctx.agentRunId } : {}),
    tools: ctx.tools,
  };
  const s = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : undefined);
  switch (name as MemoryTool) {
    case 'search': {
      const query = s('query');
      if (!query) throw new Error('falta query');
      const r = await ctx.backend('memory.search', {
        ...scope,
        query,
        ...(typeof args['k'] === 'number' ? { k: args['k'] } : {}),
        ...(s('scope') ? { scope: s('scope') } : {}),
        ...(s('kind') ? { kind: s('kind') as 'doc' | 'symbol' | 'file' } : {}),
      });
      if (!r.hits.length)
        return r.budgetLeft !== undefined && r.budgetLeft <= 0
          ? EXHAUSTED
          : `Sin resultados para «${query}». Prueba con otras palabras, quita el filtro o mira el mapa del proyecto.`;
      return [
        `${r.hits.length} secciones · ~${fmt(r.tokens)} t · búsqueda ${r.mode === 'hybrid' ? 'híbrida' : 'léxica'}${budgetNote(r.budgetLeft)}`,
        ...hitLines(r.hits),
        ...(r.cut ? [`(${r.cut} resultados más no caben en el presupuesto)`] : []),
        'Lee la que necesites con read_section.',
      ].join('\n');
    }
    case 'read_section': {
      const ref = s('ref');
      if (!ref) throw new Error('falta ref');
      const r = await ctx.backend('memory.read', { ...scope, ref });
      const sec = r.section;
      if (!sec.body && r.budgetLeft !== undefined && r.budgetLeft <= 0) return EXHAUSTED;
      return [
        `${sec.ref} · líneas ${sec.startLine}-${sec.endLine} · ~${fmt(sec.tokens)} t${budgetNote(r.budgetLeft)}`,
        sec.heading,
        '',
        sec.body,
      ].join('\n');
    }
    case 'related': {
      const ref = s('ref');
      if (!ref) throw new Error('falta ref');
      const r = await ctx.backend('memory.related', { ...scope, ref });
      return r.hits.length
        ? [`Relacionadas con ${ref}:`, ...hitLines(r.hits)].join('\n')
        : `Nada relacionado con ${ref}.`;
    }
    case 'remember': {
      const fact = s('fact');
      if (!fact) throw new Error('falta fact');
      const f = await ctx.backend('memory.remember', {
        ...scope,
        fact,
        ...(s('evidence') ? { evidence: s('evidence') } : {}),
      });
      return `Guardado ${f.id} en la memoria de la sesión${f.expiresAt ? ` hasta el ${f.expiresAt.slice(0, 10)}` : ''}.`;
    }
    case 'recall': {
      const r = await ctx.backend('memory.recall', {
        ...scope,
        ...(s('topic') ? { topic: s('topic') } : {}),
      });
      return r.facts.length ? factLines(r.facts).join('\n') : 'No hay hechos recordados sobre eso.';
    }
  }
}

interface Message {
  jsonrpc: '2.0';
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const INSTRUCTIONS =
  'Memoria compartida del proyecto (RADOME). Busca con search antes de abrir ficheros enteros, lee solo la sección que necesites con read_section y cita sus refs.';

/** Answer one MCP message; notifications get no answer. */
export async function handle(ctx: ServerContext, m: Message): Promise<object | undefined> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: m.id ?? null, result });
  const fail = (code: number, message: string) => ({
    jsonrpc: '2.0',
    id: m.id ?? null,
    error: { code, message },
  });
  if (m.id === undefined || m.id === null) return undefined;
  switch (m.method) {
    case 'initialize': {
      const asked =
        typeof m.params?.['protocolVersion'] === 'string' ? (m.params['protocolVersion'] as string) : '';
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.filter((t) => ctx.tools.includes(t.name)) });
    case 'tools/call': {
      const name = typeof m.params?.['name'] === 'string' ? (m.params['name'] as string) : '';
      const args = (m.params?.['arguments'] ?? {}) as Args;
      try {
        return reply({ content: [{ type: 'text', text: await callTool(ctx, name, args) }] });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: (e as Error).message }], isError: true });
      }
    }
    case 'resources/list':
      return reply({ resources: [] });
    case 'prompts/list':
      return reply({ prompts: [] });
    default:
      return fail(-32601, `método no soportado: ${m.method ?? '?'}`);
  }
}

/** `--home h --agent a --session s --dir d --tools search,read_section` */
export function parseArgs(argv: string[]): {
  home?: string;
  agent?: string;
  session?: string;
  dir?: string;
  /** The agent run's credential: radomed knows it is that agent by it. */
  credential?: string;
  tools: MemoryTool[];
} {
  const get = (k: string) => {
    const i = argv.indexOf(`--${k}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const all = TOOLS.map((t) => t.name);
  const tools = (get('tools')?.split(',') ?? all).filter((t): t is MemoryTool =>
    all.includes(t as MemoryTool),
  );
  const out: ReturnType<typeof parseArgs> = { tools };
  for (const k of ['home', 'agent', 'session', 'dir', 'credential'] as const) {
    const v = get(k);
    if (v) out[k] = v;
  }
  return out;
}
