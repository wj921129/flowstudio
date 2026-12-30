import { distributeEdgePorts, hasExplicitBorderOffset } from '../edge-port-allocator.js';
import { formatAdaptiveEdgeLabel } from '../edge-label-layout.js';
import { assignParallelEdgeTracks } from './parallel-track-router.js';
import { normalizeSpec } from '../spec/normalize.js';
import type { DiagramSpec, Paradigm, SpecEdgeKind, SpecEdgeRouting } from '../spec/types.js';
import type { FlowEdge } from '../types.js';
import { renderCircuitFlow } from './circuit-flow.js';
import { ORIGIN } from './constants.js';
import { renderSwimlane } from './swimlane.js';
import { renderTiered } from './tiered.js';
import { renderTimeline } from './timeline.js';
import { renderTree } from './tree.js';
import type { RenderContext, RenderOptions, RenderResult } from './types.js';

const RENDERERS: Record<Paradigm, (n: ReturnType<typeof normalizeSpec>, ctx: RenderContext) => RenderResult> = {
  'circuit-flow': renderCircuitFlow,
  'timeline-annotated': renderTimeline,
  swimlane: renderSwimlane,
  'tiered-dag': renderTiered,
  tree: renderTree,
};

const edgeKeyOf = (source: string, target: string, kind?: SpecEdgeKind | unknown) =>
  `${source}|${target}|${typeof kind === 'string' && kind ? kind : 'next'}`;

export function renderSpec(spec: DiagramSpec, opts: RenderOptions = {}): RenderResult {
  const n = normalizeSpec(spec);
  const ctx: RenderContext = {
    idPrefix: opts.idPrefix ?? '',
    origin: opts.origin ?? { ...ORIGIN },
    fixed: opts.fixed ?? new Map(),
    laneSizes: opts.laneSizes ?? new Map(),
    poolPosition: opts.poolPosition,
    obstacles: opts.obstacles ?? new Map(),
  };
  const result = RENDERERS[n.paradigm](n, ctx);

  const specEdgesByKey = new Map<string, (typeof n.edges)[number]>();
  for (const se of n.edges) {
    specEdgesByKey.set(edgeKeyOf(`${ctx.idPrefix}${se.from}`, `${ctx.idPrefix}${se.to}`, se.kind), se);
  }

  const protectedByKey = new Map<string, FlowEdge>();
  for (const pe of opts.protectedEdges ?? []) {
    protectedByKey.set(edgeKeyOf(pe.source, pe.target, pe.data?.kind), pe);
  }

  const fixedEdgeIds = new Set<string>();
  const lockedSourceEdgeIds = new Set<string>();
  const lockedTargetEdgeIds = new Set<string>();
  const seenKeys = new Set<string>();

  const enrichedEdges = result.edges.map((edge) => {
    const key = edgeKeyOf(edge.source, edge.target, edge.data?.kind);
    seenKeys.add(key);
    const protectedEdge = protectedByKey.get(key);
    if (protectedEdge) {
      fixedEdgeIds.add(edge.id);
      return {
        ...edge,
        ...(protectedEdge.type ? { type: protectedEdge.type } : {}),
        ...(protectedEdge.sourceHandle ? { sourceHandle: protectedEdge.sourceHandle } : {}),
        ...(protectedEdge.targetHandle ? { targetHandle: protectedEdge.targetHandle } : {}),
        data: { ...(edge.data ?? {}), ...(protectedEdge.data ?? {}) },
      };
    }

    const specEdge = specEdgesByKey.get(key);
    const routing =
      specEdge?.routingType ??
      (edge.data?.routingType === 'straight' || edge.data?.routingType === 'orthogonal' || edge.data?.routingType === 'brace'
        ? (edge.data.routingType as SpecEdgeRouting)
        : undefined) ??
      n.edgeRouting ??
      (edge.type === 'straight' ? 'straight' : edge.type === 'brace' ? 'brace' : 'orthogonal');
    const nextSourceHandle = specEdge?.sourceHandle ?? edge.sourceHandle;
    const nextTargetHandle = specEdge?.targetHandle ?? edge.targetHandle;
    if (specEdge?.sourceHandle && hasExplicitBorderOffset(specEdge.sourceHandle)) {
      lockedSourceEdgeIds.add(edge.id);
    }
    if (specEdge?.targetHandle && hasExplicitBorderOffset(specEdge.targetHandle)) {
      lockedTargetEdgeIds.add(edge.id);
    }

    const strokeStyle = specEdge?.strokeStyle ?? (specEdge?.kind === 'annotate' ? 'dashed' : undefined);
    const prevStyle = edge.data?.style;
    const nextStyle = strokeStyle ? { ...(prevStyle ?? {}), strokeStyle } : prevStyle;
    const baseData: Record<string, unknown> = { ...(edge.data ?? {}), routingType: routing };
    if (
      n.adaptiveEdgeLabels !== false &&
      typeof baseData.label === 'string' &&
      baseData.label.trim().length > 0 &&
      !baseData.label.includes('\n')
    ) {
      baseData.label = formatAdaptiveEdgeLabel(baseData.label, {
        axis: n.orientation === 'horizontal' ? 'horizontal' : 'vertical',
      }).text;
    }
    if (nextStyle) baseData.style = nextStyle;
    if (routing === 'straight' || routing === 'brace') delete baseData.waypoints;

    return {
      ...edge,
      type: routing,
      ...(nextSourceHandle ? { sourceHandle: nextSourceHandle } : {}),
      ...(nextTargetHandle ? { targetHandle: nextTargetHandle } : {}),
      data: baseData as FlowEdge['data'],
    };
  });

  const obstacleEdges = (opts.protectedEdges ?? []).filter(
    (pe) => !seenKeys.has(edgeKeyOf(pe.source, pe.target, pe.data?.kind)),
  );

  const flowDirection = n.orientation === 'horizontal' ? 'RIGHT' : 'DOWN';

  const distributedEdges = distributeEdgePorts(result.nodes, enrichedEdges, {
    fixedEdgeIds,
    lockedSourceEdgeIds,
    lockedTargetEdgeIds,
    obstacleEdges,
    flowDirection,
  });

  const trackedEdges = assignParallelEdgeTracks(result.nodes, distributedEdges, {
    fixedEdgeIds,
    flowDirection,
  });

  return {
    ...result,
    edges: trackedEdges,
  };
}
