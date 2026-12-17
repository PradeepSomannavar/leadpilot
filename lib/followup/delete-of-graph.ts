

export function withoutNode<N extends { id: string }>(nodes: N[], id: string): N[] {
  return nodes.filter((n) => n.id !== id);
}

export function withoutNodeEdges<E extends { source: string; target: string }>(
  edges: E[],
  id: string,
): E[] {
  return edges.filter((e) => e.source !== id && e.target !== id);
}

export function withoutEdge<E extends { id: string }>(edges: E[], id: string): E[] {
  return edges.filter((e) => e.id !== id);
}
