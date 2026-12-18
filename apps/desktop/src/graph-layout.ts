import ELK from 'elkjs/lib/elk.bundled.js';

/** Boxes placed by ELK in layers (ADR-0016): shared by the agents' graph and the memory's. */
const elk = new ELK();

export async function layered(
  nodes: readonly { id: string; width: number; height: number }[],
  edges: readonly { id: string; from: string; to: string }[],
  o: { direction?: 'RIGHT' | 'DOWN'; spacing?: number } = {},
): Promise<Map<string, { x: number; y: number }>> {
  const ids = new Set(nodes.map((n) => n.id));
  const out = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': o.direction ?? 'RIGHT',
      'elk.spacing.nodeNode': String(o.spacing ?? 28),
      'elk.layered.spacing.nodeNodeBetweenLayers': String((o.spacing ?? 28) * 2),
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
    },
    children: nodes.map((n) => ({ id: n.id, width: n.width, height: n.height })),
    edges: edges
      .filter((e) => ids.has(e.from) && ids.has(e.to))
      .map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] })),
  });
  return new Map((out.children ?? []).map((c) => [c.id, { x: c.x ?? 0, y: c.y ?? 0 }]));
}
