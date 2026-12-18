import type { AgentGraph } from '@radome/protocol';
import { Mark, STATE_LABEL, agentMark, isWorking } from '@radome/ui';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import ELK from 'elkjs/lib/elk.bundled.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DaemonClient } from './daemon-client.ts';

/**
 * AGENTES as a graph (RF-M5-03, RF-M5-05; ADR-0016): the agents of the session, what each one
 * left, who took over from whom (animated while the next one works), the shared memory and the
 * documents they read. Laid out by ELK, drawn by React Flow, refreshed by the daemon's events.
 */
type GNode = AgentGraph['nodes'][number];
type Data = { n: GNode; on: boolean };

const SIZE: Record<GNode['kind'], [number, number]> = {
  agent: [190, 58],
  artifact: [160, 38],
  memory: [170, 40],
  doc: [170, 34],
};
const LIVE = /^(agent\.(started|state|reassigned|tool)|memory\.query|artifact\.created|workflow\.started)$/;

const elk = new ELK();

/** Positions by ELK (layered, left to right): only when the shape of the graph changes. */
async function layout(g: AgentGraph): Promise<Map<string, { x: number; y: number }>> {
  const ids = new Set(g.nodes.map((n) => n.id));
  const out = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.spacing.nodeNode': '28',
      'elk.layered.spacing.nodeNodeBetweenLayers': '56',
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
    },
    children: g.nodes.map((n) => ({ id: n.id, width: SIZE[n.kind][0], height: SIZE[n.kind][1] })),
    edges: g.edges
      .filter((e) => ids.has(e.from) && ids.has(e.to))
      .map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
  });
  return new Map((out.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0 }]));
}

function GraphNodeBox({ data }: NodeProps<Node<Data>>) {
  const { n, on } = data;
  const mark = n.kind === 'agent' && n.state ? agentMark(n.state) : undefined;
  return (
    <div
      className={`ag-node ag-${n.kind}${on ? ' on' : ''}${n.state && isWorking(n.state) ? ' working' : ''}`}
      title={n.path ?? n.sub ?? n.label}
    >
      <Handle type="target" position={Position.Left} />
      <span className="ag-label">
        {mark ? <Mark kind={mark} /> : null}
        {n.kind === 'memory' ? '▤ ' : n.kind === 'doc' ? '¶ ' : n.kind === 'artifact' ? '▭ ' : ''}
        {n.label}
        {n.taskId && n.kind === 'agent' ? (
          <span className="mut"> · {/^L/i.test(n.taskId) ? n.taskId : `#${n.taskId}`}</span>
        ) : null}
      </span>
      {n.kind === 'agent' ? (
        <span className="ag-sub">
          {n.sub} · {n.state ? STATE_LABEL[n.state] : ''}
        </span>
      ) : n.sub ? (
        <span className="ag-sub">{n.sub}</span>
      ) : null}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { box: GraphNodeBox };

export function AgentGraphView({
  client,
  sessionId,
  all,
  selected,
  onSelect,
  onDocs,
}: {
  client: DaemonClient;
  sessionId: string;
  all: boolean;
  selected: string | undefined;
  onSelect: (agentId: string) => void;
  /** Documents each agent read, for the detail panel (RF-M5-07). */
  onDocs: (docs: Map<string, string[]>) => void;
}) {
  const [graph, setGraph] = useState<AgentGraph | undefined>();
  const [pos, setPos] = useState<Map<string, { x: number; y: number }>>(new Map());
  const [error, setError] = useState<string | undefined>();
  const [tick, setTick] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let live = true;
    client
      .call('agents.graph', all ? { all: true } : { sessionId })
      .then((g) => {
        if (!live) return;
        setGraph(g);
        setError(undefined);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [client, sessionId, all, tick]);

  useEffect(
    () =>
      client.on('rad.event', (e) => {
        if (!LIVE.test(e.type)) return;
        clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setTick((n) => n + 1), 500);
      }),
    [client],
  );
  useEffect(() => () => clearTimeout(timer.current), []);

  // Lay out again only when nodes or edges come or go; a state change keeps every box in place.
  const shape = graph
    ? `${graph.nodes.map((n) => n.id).join('|')}#${graph.edges.map((e) => e.id).join('|')}`
    : '';
  useEffect(() => {
    if (!graph) return;
    let live = true;
    layout(graph)
      .then((p) => live && setPos(p))
      .catch((e: Error) => live && setError(`no se pudo colocar el grafo: ${e.message}`));
    return () => {
      live = false;
    };
  }, [shape]);

  useEffect(() => {
    if (!graph) return;
    const docs = new Map<string, string[]>();
    for (const e of graph.edges) {
      if (e.kind !== 'reads') continue;
      const doc = graph.nodes.find((n) => n.id === e.from)?.path;
      const agent = graph.nodes.find((n) => n.id === e.to)?.agentId;
      if (doc && agent) docs.set(agent, [...(docs.get(agent) ?? []), doc]);
    }
    onDocs(docs);
  }, [graph, onDocs]);

  const nodes = useMemo<Node<Data>[]>(
    () =>
      (graph?.nodes ?? []).map((n) => ({
        id: n.id,
        type: 'box',
        position: pos.get(n.id) ?? { x: 0, y: 0 },
        data: { n, on: !!n.agentId && n.agentId === selected },
        draggable: false,
        connectable: false,
      })),
    [graph, pos, selected],
  );
  const edges = useMemo<Edge[]>(
    () =>
      (graph?.edges ?? []).map((e) => ({
        id: e.id,
        source: e.from,
        target: e.to,
        animated: e.live,
        className: `ag-e ag-e-${e.kind}${e.live ? ' live' : ''}`,
        ...(e.label ? { label: e.label } : {}),
        ...(e.kind === 'handoff' || e.kind === 'produces'
          ? { markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 } }
          : {}),
      })),
    [graph],
  );

  if (error && !graph) return <p className="rail-err tb-pad">{error}</p>;
  if (!graph) return <p className="mut tb-pad">cargando…</p>;
  if (!graph.nodes.length)
    return (
      <div className="notice">
        <p>No hay agentes que dibujar en {all ? 'ninguna sesión' : 'esta sesión'}.</p>
      </div>
    );
  return (
    <div className="ag-graph">
      {error ? <p className="rail-err">{error}</p> : null}
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        // Readable first: a big graph opens on its start, and you pan or zoom out to see it all.
        fitViewOptions={{ minZoom: 0.6, maxZoom: 1 }}
        minZoom={0.15}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_, n) => {
          const id = (n.data as Data).n.agentId;
          if (id) onSelect(id);
        }}
      >
        <Background gap={24} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
