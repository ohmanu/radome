import type { MemoryFact, MemoryHit } from '@radome/protocol';
import { Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useEffect, useMemo, useState } from 'react';
import { layered } from './graph-layout.ts';
import { t } from '@radome/ui';

/**
 * A section of the memory and how the rest relates to it (RF-M6-08; ADR-0017): what it links
 * to, what links to it, its neighbours in the file and the facts that cite it. Pressing a
 * section opens it.
 */
export interface Neighbourhood {
  center: MemoryHit;
  links: { hit: MemoryHit; relation: 'links' | 'linked_by' | 'near' }[];
  facts: MemoryFact[];
}
type Data = { label: string; sub: string; kind: 'center' | 'section' | 'fact'; title: string };

const W = 200;
const H = 44;
const RELATION = { links: t('enlaza'), linked_by: t('la enlaza'), near: t('mismo fichero') } as const;
const short = (h: MemoryHit) => h.heading.split(' › ').at(-1) ?? h.ref;

function Box({ data }: NodeProps<Node<Data>>) {
  return (
    <div className={`mg-node mg-${data.kind}`} title={data.title}>
      <Handle type="target" position={Position.Left} />
      <span className="ag-label">{data.label}</span>
      <span className="ag-sub">{data.sub}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { box: Box };

export function MemoryGraph({ n, onOpen }: { n: Neighbourhood; onOpen: (ref: string) => void }) {
  const [pos, setPos] = useState<Map<string, { x: number; y: number }>>(new Map());

  // Sections that link here on the left, the rest on the right: edges go the way links do.
  const { nodes, edges } = useMemo(() => {
    const c = n.center.ref;
    const nodes: { id: string; data: Data }[] = [
      { id: c, data: { label: short(n.center), sub: n.center.path, kind: 'center', title: n.center.ref } },
      ...n.links.map((l) => ({
        id: l.hit.ref,
        data: {
          label: short(l.hit),
          sub: l.hit.path === n.center.path ? `#${l.hit.anchor || '—'}` : l.hit.path,
          kind: 'section' as const,
          title: l.hit.summary || l.hit.ref,
        },
      })),
      ...n.facts.map((f) => ({
        id: `fact:${f.id}`,
        data: {
          label: f.text,
          sub: `${f.id} · ${f.scope === 'project' ? t('proyecto') : t('sesión')}`,
          kind: 'fact' as const,
          title: f.text,
        },
      })),
    ];
    const edges = [
      ...n.links.map((l) => {
        const into = l.relation === 'linked_by';
        return {
          id: `${l.relation}:${l.hit.ref}`,
          from: into ? l.hit.ref : c,
          to: into ? c : l.hit.ref,
          label: RELATION[l.relation],
          relation: l.relation,
        };
      }),
      ...n.facts.map((f) => ({
        id: `f:${f.id}`,
        from: `fact:${f.id}`,
        to: c,
        label: t('cita'),
        relation: 'fact',
      })),
    ];
    return { nodes, edges };
  }, [n]);

  useEffect(() => {
    let live = true;
    void layered(
      nodes.map((x) => ({ id: x.id, width: W, height: H })),
      edges,
      { spacing: 16 },
    ).then((p) => live && setPos(p));
    return () => {
      live = false;
    };
  }, [nodes, edges]);

  const flowNodes = useMemo<Node<Data>[]>(
    () =>
      nodes.map((x) => ({
        id: x.id,
        type: 'box',
        position: pos.get(x.id) ?? { x: 0, y: 0 },
        data: x.data,
        draggable: false,
        connectable: false,
      })),
    [nodes, pos],
  );
  const flowEdges = useMemo<Edge[]>(
    () =>
      edges.map((e) => ({
        id: e.id,
        source: e.from,
        target: e.to,
        label: e.label,
        className: `ag-e mg-e-${e.relation}`,
        markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12 },
      })),
    [edges],
  );

  // fitView frames what it gets first: wait for ELK.
  if (!nodes.every((x) => pos.has(x.id))) return <div className="mg-graph" />;
  return (
    <div className="mg-graph" aria-label={t('Relaciones de la sección')}>
      <ReactFlow
        key={n.center.ref}
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ maxZoom: 1, padding: 0.1 }}
        minZoom={0.3}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_, node) => {
          if (!node.id.startsWith('fact:') && node.id !== n.center.ref) onOpen(node.id);
        }}
      />
    </div>
  );
}
