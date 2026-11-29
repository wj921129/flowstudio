import type { XYPosition } from '../types.js';
import type { RenderContext, RenderFixed, RenderResult } from './types.js';

export type HandleSide = 'top' | 'right' | 'bottom' | 'left';

export function flipSide(side: HandleSide): HandleSide {
  if (side === 'top') return 'left';
  if (side === 'bottom') return 'right';
  if (side === 'left') return 'top';
  return 'bottom';
}

export function flipHandleId(handle?: string): string | undefined {
  if (!handle) return handle;
  const at = handle.indexOf('@');
  const base = at >= 0 ? handle.slice(0, at) : handle;
  const suffix = at >= 0 ? handle.slice(at) : '';
  if (base === 'top' || base === 'right' || base === 'bottom' || base === 'left') {
    return `${flipSide(base)}${suffix}`;
  }
  return handle;
}

export function transposeXY(p: XYPosition): XYPosition {
  return { x: p.y, y: p.x };
}

export function transposeRenderContext(ctx: RenderContext): RenderContext {
  const swapFixed = (m?: Map<string, RenderFixed>) => {
    const out = new Map<string, RenderFixed>();
    if (!m) return out;
    for (const [id, f] of m) {
      out.set(id, { position: transposeXY(f.position), width: f.height, height: f.width });
    }
    return out;
  };
  return {
    ...ctx,
    origin: transposeXY(ctx.origin),
    fixed: swapFixed(ctx.fixed),
    obstacles: swapFixed(ctx.obstacles),
  };
}

export function transposeRenderResult(res: RenderResult): RenderResult {
  const nodes = res.nodes.map((node) => {
    const w = node.width;
    const h = node.height;
    return {
      ...node,
      position: transposeXY(node.position),
      ...(h !== undefined ? { width: h } : {}),
      ...(w !== undefined ? { height: w } : {}),
    };
  });
  const edges = res.edges.map((edge) => {
    const waypoints = edge.data?.waypoints as XYPosition[] | undefined;
    return {
      ...edge,
      sourceHandle: flipHandleId(edge.sourceHandle),
      targetHandle: flipHandleId(edge.targetHandle),
      ...(waypoints ? { data: { ...edge.data, waypoints: waypoints.map(transposeXY) } } : {}),
    };
  });
  return { nodes, edges, warnings: res.warnings };
}
