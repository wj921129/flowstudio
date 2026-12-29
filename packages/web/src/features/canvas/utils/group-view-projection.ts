import {
  COLLAPSED_GROUP_HEIGHT,
  COLLAPSED_GROUP_WIDTH,
  distributeEdgePorts,
  hasExplicitBorderOffset,
  layoutCircuitFlowGraph,
  type FlowEdge,
  type FlowNode,
} from '@flowstudio/shared';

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

export function deriveGroupViewProjection(
  nodes: FlowNode[],
  edges: FlowEdge[],
  collapsedGroupIds: ReadonlySet<string>,
  orientation: 'vertical' | 'horizontal' = 'vertical',
): GroupViewProjection {
  const groupStatsMap = computeGroupStats(nodes, edges);
  if (collapsedGroupIds.size === 0) {
    return {
      nodes,
      edges,
      groupStatsMap,
      proxyHandlesByGroupId: new Map(),
      isCompactOverview: false,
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
  let originX = Infinity;
  let originY = Infinity;
  for (const n of topLevelNodes) {
    originX = Math.min(originX, n.position.x);
    originY = Math.min(originY, n.position.y);
  }
  const origin = Number.isFinite(originX) ? { x: originX, y: originY } : { x: 50, y: 50 };

  const parentOfAll = new Map<string, string | undefined>();
  for (const n of nodes) parentOfAll.set(n.id, n.parentId);

  const superEdgeMap = new Map<string, { from: string; to: string; kind: string; label?: string }>();
  for (const e of edges) {
    const fg = parentOfAll.get(e.source);
    const tg = parentOfAll.get(e.target);
    const sf = fg && groupIdSet.has(fg) ? fg : e.source;
    const st = tg && groupIdSet.has(tg) ? tg : e.target;
    if (sf === st || !topLevelIds.has(sf) || !topLevelIds.has(st)) continue;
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

  const direction = orientation === 'horizontal' ? 'RIGHT' : 'DOWN';
  const layout = layoutCircuitFlowGraph(
    topLevelNodes.map((n) => ({
      id: n.id,
      width: n.width ?? 160,
      height: n.height ?? 60,
      type: n.type,
      label: typeof n.data?.title === 'string' ? n.data.title : n.data?.label,
      role: typeof n.data?.role === 'string' ? n.data.role : undefined,
      attachTo: typeof n.data?.attachTo === 'string' ? n.data.attachTo : undefined,
      earlyExit: n.data?.earlyExit === true ? true : undefined,
    })),
    [...superEdgeMap.values()],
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
  const projectedNodePosById = new Map(projectedNodes.map((n) => [n.id, n.position]));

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
        const projGp = projectedNodePosById.get(sp);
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
  };
}
