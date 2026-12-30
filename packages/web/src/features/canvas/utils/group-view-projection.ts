import {
  COLLAPSED_GROUP_HEIGHT,
  COLLAPSED_GROUP_WIDTH,
  distributeEdgePorts,
  hasExplicitBorderOffset,
  layoutCircuitFlowGraph,
  resolveNodeWorldBoxes,
  type FlowEdge,
  type FlowNode,
  type XYPosition,
} from '@flowstudio/shared';
import { adjustWaypointsOnNodeMove } from '../custom-edges/waypoint-path-utils';

export interface GroupStats {
  childCount: number;
  decisionCount: number;
  earlyExitCount: number;
  inletCount: number;
  outletCount: number;
}

export interface GroupViewProjection {
  nodes: FlowNode[];
  edges: FlowEdge[];
  groupStatsMap: Map<string, GroupStats>;
  proxyHandlesByGroupId: Map<string, string[]>;
  isCompactOverview: boolean;
  compactOrigin: XYPosition | null;
}

export interface GroupViewBaseProjection extends GroupViewProjection {
  baseNodePosById: Map<string, XYPosition>;
  groupIdSet: Set<string>;
  parentOfAll: Map<string, string | undefined>;
  collapsedParentOf: Map<string, string>;
}

export interface CompactOverlayCacheEntry {
  base: FlowNode;
  x: number;
  y: number;
  derived: FlowNode;
}

const EMPTY_PROXY_HANDLES = new Map<string, string[]>();
const EMPTY_POS_MAP = new Map<string, XYPosition>();
const EMPTY_ID_SET = new Set<string>();
const EMPTY_PARENT_MAP = new Map<string, string | undefined>();
const EMPTY_COLLAPSED_MAP = new Map<string, string>();

export function stabilizeCollapsedGroupIds(
  next: Set<string>,
  prev?: ReadonlySet<string> | null,
): Set<string> {
  if (prev && prev.size === next.size) {
    let same = true;
    for (const id of next) {
      if (!prev.has(id)) {
        same = false;
        break;
      }
    }
    if (same) return prev as Set<string>;
  }
  return next;
}

export function stabilizeGroupStatsMap(
  next: Map<string, GroupStats>,
  prev?: Map<string, GroupStats> | null,
): Map<string, GroupStats> {
  if (prev && prev.size === next.size) {
    let same = true;
    for (const [id, ns] of next) {
      const ps = prev.get(id);
      if (
        !ps ||
        ps.childCount !== ns.childCount ||
        ps.decisionCount !== ns.decisionCount ||
        ps.earlyExitCount !== ns.earlyExitCount ||
        ps.inletCount !== ns.inletCount ||
        ps.outletCount !== ns.outletCount
      ) {
        same = false;
        break;
      }
    }
    if (same) return prev;
  }
  return next;
}

export function computeGroupStats(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
): Map<string, GroupStats> {
  const stats = new Map<string, GroupStats>();
  const parentOf = new Map<string, string>();
  for (const n of nodes) {
    if (n.type === 'group') {
      stats.set(n.id, {
        childCount: 0,
        decisionCount: 0,
        earlyExitCount: 0,
        inletCount: 0,
        outletCount: 0,
      });
    }
  }
  for (const n of nodes) {
    if (!n.parentId || !stats.has(n.parentId)) continue;
    parentOf.set(n.id, n.parentId);
    const s = stats.get(n.parentId)!;
    s.childCount++;
    if (n.type === 'decision') s.decisionCount++;
    if (n.data?.earlyExit === true) s.earlyExitCount++;
  }
  for (const e of edges) {
    const sg = parentOf.get(e.source);
    const tg = parentOf.get(e.target);
    if (sg && sg !== tg) stats.get(sg)!.outletCount++;
    if (tg && tg !== sg) stats.get(tg)!.inletCount++;
  }
  return stats;
}

const edgeKindPriority: Record<string, number> = {
  loop: 4,
  branch: 3,
  jump: 2,
  next: 1,
};

export function syncCompactMovedEdgeWaypoints(
  rawNodes: readonly FlowNode[],
  rawEdges: readonly FlowEdge[],
  movedTopLevelDeltas: ReadonlyMap<string, { dx: number; dy: number }>,
): FlowEdge[] {
  if (movedTopLevelDeltas.size === 0) return [];
  const rawNodeById = new Map(rawNodes.map((n) => [n.id, n]));
  const putEdges: FlowEdge[] = [];
  for (const edge of rawEdges) {
    if (!edge.data?.waypoints || edge.data.waypoints.length === 0) continue;
    const sp = rawNodeById.get(edge.source)?.parentId;
    const tp = rawNodeById.get(edge.target)?.parentId;
    const srcInGroup = Boolean(sp && rawNodeById.get(sp)?.type === 'group');
    const tgtInGroup = Boolean(tp && rawNodeById.get(tp)?.type === 'group');
    if (srcInGroup && sp === tp && movedTopLevelDeltas.has(sp!)) {
      const d = movedTopLevelDeltas.get(sp!)!;
      putEdges.push({
        ...edge,
        data: {
          ...edge.data,
          waypoints: edge.data.waypoints.map((pt) => ({ x: pt.x + d.dx, y: pt.y + d.dy })),
        },
      });
      continue;
    }
    const srcOwner = srcInGroup ? sp! : edge.source;
    const tgtOwner = tgtInGroup ? tp! : edge.target;
    if (movedTopLevelDeltas.has(srcOwner) || movedTopLevelDeltas.has(tgtOwner)) {
      if (edge.data?.manualRoute === true) {
        const sDelta = movedTopLevelDeltas.get(srcOwner) ?? { dx: 0, dy: 0 };
        const tDelta = movedTopLevelDeltas.get(tgtOwner) ?? { dx: 0, dy: 0 };
        const nextWps = adjustWaypointsOnNodeMove({
          waypoints: edge.data.waypoints,
          sourceDelta: { x: sDelta.dx, y: sDelta.dy },
          targetDelta: { x: tDelta.dx, y: tDelta.dy },
        });
        putEdges.push({ ...edge, data: { ...edge.data, waypoints: nextWps, manualRoute: true } });
      } else {
        const { waypoints: _drop, ...restData } = edge.data;
        putEdges.push({ ...edge, data: restData });
      }
    }
  }
  return putEdges;
}

export function deriveGroupViewBaseProjection(
  nodes: FlowNode[],
  edges: FlowEdge[],
  collapsedGroupIds: ReadonlySet<string>,
  orientation: 'vertical' | 'horizontal' = 'vertical',
  overrideKeys?: ReadonlySet<string>,
  compactOrigin?: XYPosition | null,
  prevStatsMap?: Map<string, GroupStats> | null,
): GroupViewBaseProjection {
  const groupStatsMap = stabilizeGroupStatsMap(computeGroupStats(nodes, edges), prevStatsMap);
  if (collapsedGroupIds.size === 0) {
    return {
      nodes,
      edges,
      groupStatsMap,
      proxyHandlesByGroupId: EMPTY_PROXY_HANDLES,
      isCompactOverview: false,
      compactOrigin: null,
      baseNodePosById: EMPTY_POS_MAP,
      groupIdSet: EMPTY_ID_SET,
      parentOfAll: EMPTY_PARENT_MAP,
      collapsedParentOf: EMPTY_COLLAPSED_MAP,
    };
  }

  const groupIdSet = new Set(nodes.filter((n) => n.type === 'group').map((n) => n.id));
  const hiddenNodeIds = new Set<string>();
  const collapsedParentOf = new Map<string, string>();
  for (const n of nodes) {
    if (n.parentId && collapsedGroupIds.has(n.parentId)) {
      hiddenNodeIds.add(n.id);
      collapsedParentOf.set(n.id, n.parentId);
    }
  }

  const visibleNodesBase: FlowNode[] = [];
  for (const n of nodes) {
    if (hiddenNodeIds.has(n.id)) continue;
    if (n.type === 'group' && collapsedGroupIds.has(n.id)) {
      visibleNodesBase.push({
        ...n,
        width: COLLAPSED_GROUP_WIDTH,
        height: COLLAPSED_GROUP_HEIGHT,
        ...(n.style ? { style: { ...n.style, width: COLLAPSED_GROUP_WIDTH, height: COLLAPSED_GROUP_HEIGHT } } : {}),
        data: {
          ...n.data,
          isCollapsed: true,
        },
      });
    } else if (n.type === 'group') {
      visibleNodesBase.push({
        ...n,
        data: {
          ...n.data,
          isCollapsed: false,
        },
      });
    } else {
      visibleNodesBase.push(n);
    }
  }

  const topLevelNodes = visibleNodesBase.filter((n) => !n.parentId);
  const topLevelIds = new Set(topLevelNodes.map((n) => n.id));
  const parentOfAll = new Map<string, string | undefined>();
  for (const n of nodes) parentOfAll.set(n.id, n.parentId);

  const superEdgeMap = new Map<string, { from: string; to: string; kind: string; label?: string }>();
  const connectedTopLevelIds = new Set<string>();
  for (const e of edges) {
    const fg = parentOfAll.get(e.source);
    const tg = parentOfAll.get(e.target);
    const sf = fg && groupIdSet.has(fg) ? fg : e.source;
    const st = tg && groupIdSet.has(tg) ? tg : e.target;
    if (sf === st || !topLevelIds.has(sf) || !topLevelIds.has(st)) continue;
    connectedTopLevelIds.add(sf);
    connectedTopLevelIds.add(st);
    const kind = typeof e.data?.kind === 'string' ? e.data.kind : 'next';
    const key = `${sf}|${st}|${kind}`;
    if (!superEdgeMap.has(key)) {
      superEdgeMap.set(key, {
        from: sf,
        to: st,
        kind,
        label: typeof e.data?.label === 'string' ? e.data.label : undefined,
      });
    }
  }
  for (const n of topLevelNodes) {
    const attachTo = typeof n.data?.attachTo === 'string' ? n.data.attachTo : undefined;
    if (attachTo && topLevelIds.has(attachTo)) {
      connectedTopLevelIds.add(n.id);
      connectedTopLevelIds.add(attachTo);
    }
  }

  const layoutCandidateNodes = topLevelNodes.filter(
    (n) => connectedTopLevelIds.has(n.id) || (n.type === 'group' && (groupStatsMap.get(n.id)?.childCount ?? 0) > 0),
  );
  const candidateById = new Map(layoutCandidateNodes.map((n) => [n.id, n]));
  const excludedComponentIds = new Set<string>();
  if (overrideKeys && overrideKeys.size > 0) {
    const adj = new Map<string, Set<string>>();
    for (const n of layoutCandidateNodes) adj.set(n.id, new Set());
    for (const e of superEdgeMap.values()) {
      if (adj.has(e.from) && adj.has(e.to)) {
        adj.get(e.from)!.add(e.to);
        adj.get(e.to)!.add(e.from);
      }
    }
    for (const n of layoutCandidateNodes) {
      const attachTo = typeof n.data?.attachTo === 'string' ? n.data.attachTo : undefined;
      if (attachTo && adj.has(attachTo)) {
        adj.get(n.id)!.add(attachTo);
        adj.get(attachTo)!.add(n.id);
      }
    }
    const visited = new Set<string>();
    for (const n of layoutCandidateNodes) {
      if (visited.has(n.id)) continue;
      const comp: string[] = [];
      const queue = [n.id];
      visited.add(n.id);
      while (queue.length > 0) {
        const cur = queue.pop()!;
        comp.push(cur);
        for (const nb of adj.get(cur) ?? []) {
          if (!visited.has(nb)) {
            visited.add(nb);
            queue.push(nb);
          }
        }
      }
      const allOverridden = comp.every((id) => overrideKeys.has(id));
      const hasNonEmptyGroup = comp.some((id) => {
        const cn = candidateById.get(id);
        return cn?.type === 'group' && (groupStatsMap.get(id)?.childCount ?? 0) > 0;
      });
      if (allOverridden && !hasNonEmptyGroup) {
        for (const id of comp) excludedComponentIds.add(id);
      }
    }
  }
  const layoutTopLevelNodes =
    excludedComponentIds.size > 0
      ? layoutCandidateNodes.filter((n) => !excludedComponentIds.has(n.id))
      : layoutCandidateNodes;
  const layoutSuperEdges =
    excludedComponentIds.size > 0
      ? [...superEdgeMap.values()].filter((e) => !excludedComponentIds.has(e.from) && !excludedComponentIds.has(e.to))
      : [...superEdgeMap.values()];

  let origin: XYPosition;
  if (compactOrigin) {
    origin = { x: compactOrigin.x, y: compactOrigin.y };
  } else {
    let originX = Infinity;
    let originY = Infinity;
    for (const n of layoutTopLevelNodes) {
      originX = Math.min(originX, n.position.x);
      originY = Math.min(originY, n.position.y);
    }
    origin = Number.isFinite(originX) ? { x: originX, y: originY } : { x: 50, y: 50 };
  }

  const direction = orientation === 'horizontal' ? 'RIGHT' : 'DOWN';
  const layout = layoutCircuitFlowGraph(
    layoutTopLevelNodes.map((n) => ({
      id: n.id,
      width: n.width ?? 160,
      height: n.height ?? 60,
      type: n.type,
      label: typeof n.data?.title === 'string' ? n.data.title : n.data?.label,
      role: typeof n.data?.role === 'string' ? n.data.role : undefined,
      attachTo: typeof n.data?.attachTo === 'string' ? n.data.attachTo : undefined,
      earlyExit: n.data?.earlyExit === true ? true : undefined,
    })),
    layoutSuperEdges,
    { direction, origin },
  );

  const projectedNodes = visibleNodesBase.map((n) => {
    if (n.parentId) return n;
    const p = layout.positions.get(n.id);
    if (!p) return n;
    return {
      ...n,
      position: { x: p.x, y: p.y },
      width: p.width,
      height: p.height,
    };
  });

  const rawNodePosById = new Map(nodes.map((n) => [n.id, n.position]));
  const baseNodePosById = new Map(projectedNodes.map((n) => [n.id, n.position]));
  const rawWorldBoxes = resolveNodeWorldBoxes(nodes);
  const projWorldBoxes = resolveNodeWorldBoxes(projectedNodes);

  const proxyBuckets = new Map<
    string,
    { source: string; target: string; kind: string; labels: string[]; count: number; originalEdge: FlowEdge }
  >();
  const nextEdges: FlowEdge[] = [];
  for (const e of edges) {
    const sg = collapsedParentOf.get(e.source);
    const tg = collapsedParentOf.get(e.target);
    if (sg && sg === tg) continue;
    if (!sg && !tg) {
      const sp = parentOfAll.get(e.source);
      const tp = parentOfAll.get(e.target);
      if (sp && sp === tp && groupIdSet.has(sp)) {
        const rawGp = rawNodePosById.get(sp);
        const projGp = baseNodePosById.get(sp);
        const dx = rawGp && projGp ? projGp.x - rawGp.x : 0;
        const dy = rawGp && projGp ? projGp.y - rawGp.y : 0;
        if (e.data?.waypoints && (dx !== 0 || dy !== 0)) {
          nextEdges.push({
            ...e,
            data: {
              ...e.data,
              waypoints: e.data.waypoints.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
            },
          });
        } else {
          nextEdges.push(e);
        }
      } else if (e.data?.manualRoute === true) {
        if (e.data.waypoints && e.data.waypoints.length > 0) {
          const rs = rawWorldBoxes.get(e.source);
          const ps = projWorldBoxes.get(e.source);
          const rt = rawWorldBoxes.get(e.target);
          const pt = projWorldBoxes.get(e.target);
          const sDelta = rs && ps ? { x: ps.x - rs.x, y: ps.y - rs.y } : { x: 0, y: 0 };
          const tDelta = rt && pt ? { x: pt.x - rt.x, y: pt.y - rt.y } : { x: 0, y: 0 };
          const nextWps =
            sDelta.x === 0 && sDelta.y === 0 && tDelta.x === 0 && tDelta.y === 0
              ? e.data.waypoints
              : adjustWaypointsOnNodeMove({ waypoints: e.data.waypoints, sourceDelta: sDelta, targetDelta: tDelta });
          nextEdges.push({ ...e, data: { ...e.data, waypoints: nextWps, manualRoute: true } });
        } else {
          nextEdges.push(e);
        }
      } else if (e.data?.waypoints) {
        const { waypoints: _drop, ...restData } = e.data;
        nextEdges.push({ ...e, data: restData });
      } else {
        nextEdges.push(e);
      }
      continue;
    }
    const effSource = sg ?? e.source;
    const effTarget = tg ?? e.target;
    if (effSource === effTarget) continue;
    const kind = typeof e.data?.kind === 'string' ? e.data.kind : 'next';
    const key = `${effSource}|${effTarget}|${kind}`;
    const bucket = proxyBuckets.get(key);
    const lbl = typeof e.data?.label === 'string' ? e.data.label.trim() : '';
    if (bucket) {
      bucket.count++;
      if (lbl && !bucket.labels.includes(lbl)) bucket.labels.push(lbl);
    } else {
      proxyBuckets.set(key, {
        source: effSource,
        target: effTarget,
        kind,
        labels: lbl ? [lbl] : [],
        count: 1,
        originalEdge: e,
      });
    }
  }

  for (const bucket of proxyBuckets.values()) {
    const sf = parentOfAll.get(bucket.source) && groupIdSet.has(parentOfAll.get(bucket.source)!)
      ? parentOfAll.get(bucket.source)!
      : bucket.source;
    const st = parentOfAll.get(bucket.target) && groupIdSet.has(parentOfAll.get(bucket.target)!)
      ? parentOfAll.get(bucket.target)!
      : bucket.target;
    const plan = layout.edgePlans.get(`${sf}|${st}|${bucket.kind}`);
    const routing = plan?.routingType ?? 'orthogonal';
    const labelText =
      bucket.labels.length > 0
        ? bucket.count > 1 && bucket.labels.length > 1
          ? `${bucket.labels[0]} 等${bucket.count}条`
          : bucket.labels[0]
        : bucket.count > 1
        ? `${bucket.count}条`
        : undefined;
    nextEdges.push({
      id: `__proxy__${bucket.source}__${bucket.target}__${bucket.kind}`,
      source: bucket.source,
      target: bucket.target,
      type: routing,
      sourceHandle: plan?.sourceHandle ?? (direction === 'RIGHT' ? 'right' : 'bottom'),
      targetHandle: plan?.targetHandle ?? (direction === 'RIGHT' ? 'left' : 'top'),
      data: {
        kind: bucket.kind,
        routingType: routing,
        ...(bucket.originalEdge.data?.style ? { style: bucket.originalEdge.data.style } : {}),
        ...(labelText ? { label: labelText } : {}),
        isProxyEdge: true,
        proxyCount: bucket.count,
      },
    });
  }

  const distributedEdges = distributeEdgePorts(projectedNodes, nextEdges, {
    flowDirection: direction,
  });
  const proxyHandlesByGroupId = new Map<string, string[]>();
  const recordHandle = (nodeId: string, handle: string | undefined) => {
    if (!collapsedGroupIds.has(nodeId) || !handle || !hasExplicitBorderOffset(handle)) return;
    const list = proxyHandlesByGroupId.get(nodeId) ?? [];
    if (!list.includes(handle)) list.push(handle);
    proxyHandlesByGroupId.set(nodeId, list);
  };
  for (const e of distributedEdges) {
    recordHandle(e.source, e.sourceHandle);
    recordHandle(e.target, e.targetHandle);
  }

  return {
    nodes: projectedNodes,
    edges: distributedEdges,
    groupStatsMap,
    proxyHandlesByGroupId,
    isCompactOverview: true,
    compactOrigin: origin,
    baseNodePosById,
    groupIdSet,
    parentOfAll,
    collapsedParentOf,
  };
}

export function applyCompactPositionOverrides(
  base: GroupViewBaseProjection,
  compactPositions?: Readonly<Record<string, XYPosition>>,
  overlayCache?: Map<string, CompactOverlayCacheEntry>,
): GroupViewProjection {
  if (!base.isCompactOverview || !compactPositions) {
    overlayCache?.clear();
    return base;
  }
  const keys = Object.keys(compactPositions);
  if (keys.length === 0) {
    overlayCache?.clear();
    return base;
  }

  let nodesChanged = false;
  const nextCache = overlayCache ? new Map<string, CompactOverlayCacheEntry>() : null;
  const nextNodes = base.nodes.map((n) => {
    if (n.parentId || !Object.prototype.hasOwnProperty.call(compactPositions, n.id)) {
      return n;
    }
    const ov = compactPositions[n.id];
    if (n.position.x === ov.x && n.position.y === ov.y) {
      return n;
    }
    nodesChanged = true;
    const cached = overlayCache?.get(n.id);
    if (cached && cached.base === n && cached.x === ov.x && cached.y === ov.y) {
      nextCache?.set(n.id, cached);
      return cached.derived;
    }
    const derived: FlowNode = { ...n, position: { x: ov.x, y: ov.y } };
    nextCache?.set(n.id, { base: n, x: ov.x, y: ov.y, derived });
    return derived;
  });

  if (overlayCache && nextCache) {
    overlayCache.clear();
    for (const [k, v] of nextCache) overlayCache.set(k, v);
  }

  const movedExpandedGroupDeltas = new Map<string, { dx: number; dy: number }>();
  for (const id of keys) {
    if (!base.groupIdSet.has(id)) continue;
    const basePos = base.baseNodePosById.get(id);
    if (!basePos) continue;
    const ov = compactPositions[id];
    const dx = ov.x - basePos.x;
    const dy = ov.y - basePos.y;
    if (dx !== 0 || dy !== 0) movedExpandedGroupDeltas.set(id, { dx, dy });
  }

  let nextEdges = base.edges;
  if (movedExpandedGroupDeltas.size > 0) {
    let edgesChanged = false;
    const mapped = base.edges.map((e) => {
      if (!e.data?.waypoints || e.data.waypoints.length === 0) return e;
      const sp = base.parentOfAll.get(e.source);
      const tp = base.parentOfAll.get(e.target);
      if (!sp || sp !== tp || base.collapsedParentOf.has(e.source)) return e;
      const delta = movedExpandedGroupDeltas.get(sp);
      if (!delta) return e;
      edgesChanged = true;
      return {
        ...e,
        data: {
          ...e.data,
          waypoints: e.data.waypoints.map((pt) => ({ x: pt.x + delta.dx, y: pt.y + delta.dy })),
        },
      };
    });
    if (edgesChanged) nextEdges = mapped;
  }

  if (!nodesChanged && nextEdges === base.edges) return base;
  return {
    nodes: nodesChanged ? nextNodes : base.nodes,
    edges: nextEdges,
    groupStatsMap: base.groupStatsMap,
    proxyHandlesByGroupId: base.proxyHandlesByGroupId,
    isCompactOverview: base.isCompactOverview,
    compactOrigin: base.compactOrigin,
  };
}

export function deriveGroupViewProjection(
  nodes: FlowNode[],
  edges: FlowEdge[],
  collapsedGroupIds: ReadonlySet<string>,
  orientation: 'vertical' | 'horizontal' = 'vertical',
  compactPositions?: Readonly<Record<string, XYPosition>>,
  compactOrigin?: XYPosition | null,
): GroupViewProjection {
  const overrideKeys =
    compactPositions && Object.keys(compactPositions).length > 0
      ? new Set(Object.keys(compactPositions))
      : undefined;
  const base = deriveGroupViewBaseProjection(
    nodes,
    edges,
    collapsedGroupIds,
    orientation,
    overrideKeys,
    compactOrigin,
  );
  return applyCompactPositionOverrides(base, compactPositions);
}
