export type EdgeRoutingType = 'orthogonal' | 'bezier' | 'straight';

export interface EdgeRoutingLike {
  type?: string | null;
  data?: { routingType?: unknown } | null;
}

export function resolveEdgeRoutingType(edge?: EdgeRoutingLike | null): EdgeRoutingType {
  const raw = edge?.data?.routingType ?? edge?.type;
  if (raw === 'straight' || raw === 'bezier' || raw === 'orthogonal') return raw;
  return 'orthogonal';
}

export function isStraightEdge(edge?: EdgeRoutingLike | null): boolean {
  return resolveEdgeRoutingType(edge) === 'straight';
}
