export type EdgeRoutingType = 'orthogonal' | 'bezier' | 'straight' | 'brace';

export interface EdgeRoutingLike {
  type?: string | null;
  data?: { routingType?: unknown } | null;
}

export function resolveEdgeRoutingType(edge?: EdgeRoutingLike | null): EdgeRoutingType {
  const raw = edge?.data?.routingType ?? edge?.type;
  if (raw === 'straight' || raw === 'bezier' || raw === 'orthogonal' || raw === 'brace') return raw;
  return 'orthogonal';
}

export function isStraightEdge(edge?: EdgeRoutingLike | null): boolean {
  return resolveEdgeRoutingType(edge) === 'straight';
}

export function isBraceEdge(edge?: EdgeRoutingLike | null): boolean {
  return resolveEdgeRoutingType(edge) === 'brace';
}
