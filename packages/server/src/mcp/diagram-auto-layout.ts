import * as Y from 'yjs';
import type ELK from 'elkjs/lib/elk.bundled.js';
import {
  type AiBatchEntityDiff,
  alignWaypointsToAnchors,
  assignParallelEdgeTracks,
  type CircuitEdgePlan,
  computeCorridorBudget,
  computeEdgeLabelGapRequirement,
  distributeEdgePorts,
  type FlowEdge,
  type FlowNode,
  isAutoManagedPort,
  layoutCircuitFlowGraph,
  layoutGroupedCircuitFlow,
  layoutTreeGraph,
  PARALLEL_TRACK_SPACING,
  resolveNodeTitle,
  resolveNodeWorldBoxes,
  type SpecEdgeRouting,
} from '@flowstudio/shared';
import type { DiagramRepository } from '../db/diagram-repository.js';
import type { AiBatchManager } from '../collaboration/ai-batch-manager.js';
import type { DocumentWriter } from '../collaboration/document-writer.js';
import { deepEqual, getNodeLockMode, snapshotMap } from '../collaboration/entity-state.js';
import {
  collectLiveLockState,
  computeSwimlanePlacement,
  getMapDimensions,
  LAYOUT_PADDING,
  type LayoutPoint,
  orderLaneIds,
} from './swimlane-geometry.js';

export interface AutoLayoutContext {
  repo: DiagramRepository;
  writer: DocumentWriter;
  batchManager: AiBatchManager;
  elkInstance: InstanceType<typeof ELK>;
  withAiAwareness: <T>(
    diagramId: string,
    agentName: string | undefined,
    summary: string,
    targetNodeIds: string[],
    action: () => Promise<T>,
  ) => Promise<T>;
  newBatchId: (prefix?: string) => string;
}

export interface AutoLayoutInput {
  diagramId: string;
  direction?: 'RIGHT' | 'DOWN';
  mode?: 'circuit' | 'layered' | 'tree';
  edgeRouting?: 'orthogonal' | 'straight' | 'brace';
  adaptiveEdgeLabels?: boolean;
  agentName?: string;
}

export async function executeAutoLayout(ctx: AutoLayoutContext, input: AutoLayoutInput) {
  if (!ctx.repo.getDiagramById(input.diagramId)) {
    throw new Error(`图表 ${input.diagramId} 不存在`);
  }

  return ctx.withAiAwareness(
    input.diagramId,
    input.agentName,
    'AI 正在执行自动排版...',
    [],
    async () => {
      ctx.writer.createSnapshot(input.diagramId, '服务端自动排版前快照', 'auto');

      const graph = await ctx.writer.readDocument(input.diagramId, (doc) => {
        const nodesMap = doc.getMap<Y.Map<unknown>>('nodes');
        const edgesMap = doc.getMap<Y.Map<unknown>>('edges');
        const metaMap = doc.getMap<unknown>('meta');
        const paradigm = metaMap.get('paradigm') as string | undefined;
        const orientation = metaMap.get('orientation') as string | undefined;
        const metaEdgeRouting = metaMap.get('edgeRouting') as 'orthogonal' | 'straight' | 'brace' | undefined;
        const metaAdaptiveEdgeLabels = metaMap.get('adaptiveEdgeLabels') as boolean | undefined;
        const children: Array<{
          id: string;
          type: string;
          label: string;
          parentId?: string;
          position: LayoutPoint;
          width: number;
          height: number;
          locked: boolean;
          role?: string;
          attachTo?: string;
          earlyExit?: boolean;
        }> = [];
        const pools: Array<{
          id: string;
          position: LayoutPoint;
          width: number;
          height: number;
          horizontal: boolean;
          laneOrder: string[];
          locked: boolean;
        }> = [];
        const lanes: Array<{
          id: string;
          parentId?: string;
          position: LayoutPoint;
          width: number;
          height: number;
          locked: boolean;
        }> = [];
        const groups: Array<{
          id: string;
          label: string;
          position: LayoutPoint;
          width: number;
          height: number;
          locked: boolean;
        }> = [];

        nodesMap.forEach((nodeMap, id) => {
          const type = (nodeMap.get('type') as string) || 'process';
          const size = getMapDimensions(nodeMap);
          const data = (nodeMap.get('data') as Record<string, unknown> | undefined) ?? {};
          if (type === 'pool') {
            pools.push({
              id,
              position: (nodeMap.get('position') as LayoutPoint | undefined) ?? { x: 0, y: 0 },
              width: size.width,
              height: size.height,
              horizontal: (data.orientation ?? 'horizontal') !== 'vertical',
              laneOrder: Array.isArray(data.laneOrder) ? (data.laneOrder as string[]) : [],
              locked: getNodeLockMode(nodeMap) !== 'none',
            });
            return;
          }
          if (type === 'lane') {
            lanes.push({
              id,
              parentId: nodeMap.get('parentId') as string | undefined,
              position: (nodeMap.get('position') as LayoutPoint | undefined) ?? { x: 0, y: 0 },
              width: size.width,
              height: size.height,
              locked: getNodeLockMode(nodeMap) !== 'none',
            });
            return;
          }
          if (type === 'group') {
            groups.push({
              id,
              label: resolveNodeTitle(data) || id,
              position: (nodeMap.get('position') as LayoutPoint | undefined) ?? { x: 0, y: 0 },
              width: size.width,
              height: size.height,
              locked: getNodeLockMode(nodeMap) !== 'none',
            });
            return;
          }
          children.push({
            id,
            type,
            label: resolveNodeTitle(data) || id,
            parentId: nodeMap.get('parentId') as string | undefined,
            position: (nodeMap.get('position') as LayoutPoint | undefined) ?? { x: 0, y: 0 },
            width: size.width,
            height: size.height,
            locked: getNodeLockMode(nodeMap) !== 'none',
            role: typeof data.role === 'string' ? data.role : undefined,
            attachTo: typeof data.attachTo === 'string' ? data.attachTo : undefined,
            earlyExit: typeof data.earlyExit === 'boolean' ? data.earlyExit : undefined,
          });
        });

        const elkEdges: Array<{ id: string; sources: string[]; targets: string[]; kind?: string; label?: string; routing?: string }> = [];
        edgesMap.forEach((edgeMap, id) => {
          const source = edgeMap.get('source') as string;
          const target = edgeMap.get('target') as string;
          const edgeData = (edgeMap.get('data') as Record<string, unknown> | undefined) ?? {};
          const rawRouting = (edgeData.routingType ?? edgeMap.get('type')) as string | undefined;
          if (source && target) {
            elkEdges.push({
              id,
              sources: [source],
              targets: [target],
              kind: typeof edgeData.kind === 'string' ? edgeData.kind : undefined,
              label: typeof edgeData.label === 'string' ? edgeData.label : undefined,
              routing: rawRouting,
            });
          }
        });
        return { paradigm, orientation, metaEdgeRouting, metaAdaptiveEdgeLabels, children, pools, lanes, groups, elkEdges };
      });

      const adaptiveEdgeLabels = input.adaptiveEdgeLabels ?? (graph.metaAdaptiveEdgeLabels === false ? false : true);
      const hasGroups = graph.pools.length === 0 && graph.lanes.length === 0 && graph.groups.length > 0;
      const defaultMode =
        graph.pools.length === 0
          ? hasGroups
            ? 'circuit'
            : graph.paradigm === 'tree'
            ? 'tree'
            : graph.paradigm === 'circuit-flow'
            ? 'circuit'
            : 'layered'
          : 'layered';
      const requestedMode = input.mode ?? defaultMode;
      const modeWarnings: string[] = [];
      if ((requestedMode === 'tree' || requestedMode === 'circuit') && graph.pools.length > 0) {
        modeWarnings.push(`泳道图暂不支持 ${requestedMode} 模式，已自动回退为泳道排版`);
      }
      if (hasGroups && (requestedMode === 'tree' || requestedMode === 'layered')) {
        modeWarnings.push(`含分组容器的图表暂仅支持 circuit 分组排版，已自动切换为 circuit 模式`);
      }
      const activeMode: 'circuit' | 'layered' | 'tree' =
        graph.pools.length > 0 ? 'layered' : hasGroups ? 'circuit' : requestedMode;

      const effectiveDirection: 'RIGHT' | 'DOWN' =
        input.direction ??
        (graph.pools.length > 0
          ? graph.pools.some((p) => !p.horizontal)
            ? 'DOWN'
            : 'RIGHT'
          : graph.orientation === 'horizontal'
          ? 'RIGHT'
          : 'DOWN');

      const bizEdges = graph.elkEdges.filter((e) => e.kind !== 'loop' && e.kind !== 'annotate');
      const earlyIds = new Set(
        graph.children
          .filter((c) => c.earlyExit === true || /失败|异常|驳回|报错|拒绝|拦截|超时|非法|跳过|缺口|终止|熔断|降级|限额|退出|不通过|未授权|不足|throw|error|fail|reject|abort|denied|invalid/i.test(c.label))
          .map((c) => c.id),
      );
      const mainBizEdges = bizEdges.filter((e) => !earlyIds.has(e.targets[0]));
      const routingPool = mainBizEdges.length > 0 ? mainBizEdges : bizEdges;
      const braceCount = routingPool.filter((e) => e.routing === 'brace').length;
      const straightCount = routingPool.filter((e) => e.routing === 'straight').length;
      const inferredRouting: 'orthogonal' | 'straight' | 'brace' =
        graph.metaEdgeRouting === 'straight' || graph.metaEdgeRouting === 'orthogonal' || graph.metaEdgeRouting === 'brace'
          ? graph.metaEdgeRouting
          : routingPool.length > 0 && braceCount / routingPool.length > 0.5
          ? 'brace'
          : routingPool.length > 0 && straightCount / routingPool.length > 0.5
          ? 'straight'
          : 'orthogonal';
      const effectiveEdgeRouting = input.edgeRouting ?? inferredRouting;

      const lockedIds = new Set(graph.children.filter((c) => c.locked).map((c) => c.id));
      const laneById = new Map(graph.lanes.map((lane) => [lane.id, lane]));
      const poolById = new Map(graph.pools.map((pool) => [pool.id, pool]));
      const groupById = new Map(graph.groups.map((g) => [g.id, g]));

      const parentOf = new Map<string, string | undefined>();
      graph.pools.forEach((pool) => parentOf.set(pool.id, undefined));
      graph.lanes.forEach((lane) => parentOf.set(lane.id, lane.parentId));
      graph.groups.forEach((g) => parentOf.set(g.id, undefined));
      graph.children.forEach((child) => parentOf.set(child.id, child.parentId));
      const lockedAny = new Set<string>([
        ...graph.pools.filter((pool) => pool.locked).map((pool) => pool.id),
        ...graph.lanes.filter((lane) => lane.locked).map((lane) => lane.id),
        ...graph.groups.filter((g) => g.locked).map((g) => g.id),
        ...lockedIds,
      ]);
      const frozenIds = new Set<string>();
      const markAncestorChain = (startId: string) => {
        let cursor: string | undefined = startId;
        const seen = new Set<string>();
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          frozenIds.add(cursor);
          cursor = parentOf.get(cursor);
        }
      };
      lockedAny.forEach(markAncestorChain);
      for (const child of graph.children) {
        let cursor: string | undefined = parentOf.get(child.id);
        const seen = new Set<string>([child.id]);
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          if (lockedAny.has(cursor)) {
            markAncestorChain(child.id);
            break;
          }
          cursor = parentOf.get(cursor);
        }
      }
      const laneHasLockedChild = new Set<string>();
      const groupHasLockedChild = new Set<string>();
      for (const frozenId of frozenIds) {
        const frozenLane = laneById.get(frozenId);
        if (frozenLane && !frozenLane.locked) laneHasLockedChild.add(frozenId);
        const frozenGroup = groupById.get(frozenId);
        if (frozenGroup && !frozenGroup.locked) groupHasLockedChild.add(frozenId);
      }

      const globalPositions = new Map<string, LayoutPoint>();
      let treeBackEdgeKeys = new Set<string>();
      let circuitEdgePlans = new Map<string, CircuitEdgePlan>();
      let formattedLabels = new Map<string, string>();
      const groupUpdates = new Map<string, { x: number; y: number; width: number; height: number }>();
      const groupLocalChildPositions = new Map<string, LayoutPoint>();
      const groupFrozenWarnings: string[] = [];

      if (activeMode === 'tree') {
        const treeRes = layoutTreeGraph(
          graph.children.map((c) => ({
            id: c.id,
            width: c.width,
            height: c.height,
            role: c.role,
            attachTo: c.attachTo,
            fixed: c.locked ? { position: c.position, width: c.width, height: c.height } : undefined,
          })),
          graph.elkEdges.map((e) => ({ from: e.sources[0], to: e.targets[0], kind: e.kind, label: e.label })),
          { origin: { x: 50, y: 50 }, direction: effectiveDirection, adaptiveEdgeLabels },
        );
        modeWarnings.push(...treeRes.warnings);
        treeBackEdgeKeys = treeRes.backEdgeKeys;
        for (const [id, box] of treeRes.positions) {
          globalPositions.set(id, { x: box.x, y: box.y });
        }
      } else if (hasGroups) {
        for (const g of graph.groups) {
          if (g.locked || groupHasLockedChild.has(g.id)) {
            groupFrozenWarnings.push(
              g.locked
                ? `分组 ${g.id} 已锁定，排版保持原位`
                : `分组 ${g.id} 含锁定子节点，排版保持原位`,
            );
          }
        }
        const groupedRes = layoutGroupedCircuitFlow(
          {
            groups: graph.groups.map((g) => ({
              id: g.id,
              label: g.label,
              width: g.width,
              height: g.height,
              ...((g.locked || groupHasLockedChild.has(g.id))
                ? { fixed: { position: g.position, width: g.width, height: g.height } }
                : {}),
            })),
            nodes: graph.children.map((c) => ({
              id: c.id,
              width: c.width,
              height: c.height,
              type: c.type,
              label: c.label,
              role: c.role,
              attachTo: c.attachTo,
              earlyExit: c.earlyExit,
              groupId: c.parentId,
              fixed: c.locked ? { position: c.position, width: c.width, height: c.height } : undefined,
            })),
            edges: graph.elkEdges.map((e) => ({ from: e.sources[0], to: e.targets[0], kind: e.kind, label: e.label })),
          },
          {
            direction: effectiveDirection,
            edgeRouting: effectiveEdgeRouting,
            adaptiveEdgeLabels,
            origin: { x: 50, y: 50 },
            preserveEmptyGroups: true,
          },
        );
        modeWarnings.push(...groupedRes.warnings);
        for (const [gid, box] of groupedRes.groupBoxes) {
          groupUpdates.set(gid, { x: box.x, y: box.y, width: box.width, height: box.height });
        }
        for (const [id, local] of groupedRes.memberLocalPositions) {
          groupLocalChildPositions.set(id, { x: local.x, y: local.y });
        }
        for (const [id, box] of groupedRes.freePositions) {
          globalPositions.set(id, { x: box.x, y: box.y });
        }
        for (const [key, plan] of groupedRes.innerEdgePlans) circuitEdgePlans.set(key, plan);
        for (const [key, plan] of groupedRes.outerEdgePlans) circuitEdgePlans.set(key, plan);
        formattedLabels = groupedRes.formattedLabels;
      } else if (activeMode === 'circuit') {
        const circuitRes = layoutCircuitFlowGraph(
          graph.children.map((c) => ({
            id: c.id,
            width: c.width,
            height: c.height,
            type: c.type,
            label: c.label,
            role: c.role,
            attachTo: c.attachTo,
            earlyExit: c.earlyExit,
            fixed: c.locked ? { position: c.position, width: c.width, height: c.height } : undefined,
          })),
          graph.elkEdges.map((e) => ({ from: e.sources[0], to: e.targets[0], kind: e.kind, label: e.label })),
          {
            direction: effectiveDirection,
            edgeRouting: effectiveEdgeRouting,
            adaptiveEdgeLabels,
            origin: { x: 50, y: 50 },
          },
        );
        modeWarnings.push(...circuitRes.warnings);
        circuitEdgePlans = circuitRes.edgePlans;
        formattedLabels = circuitRes.formattedLabels;
        for (const [id, box] of circuitRes.positions) {
          globalPositions.set(id, { x: box.x, y: box.y });
        }
      } else {
        const layoutEdges = graph.elkEdges.filter((e) => e.kind !== 'loop' && e.kind !== 'annotate');
        const mainAxis: 'vertical' | 'horizontal' = effectiveDirection === 'RIGHT' ? 'horizontal' : 'vertical';
        let maxEdgeLabelSpan = 0;
        const outDegMap = new Map<string, number>();
        const inDegMap = new Map<string, number>();
        for (const e of layoutEdges) {
          const s = e.sources[0];
          const t = e.targets[0];
          outDegMap.set(s, (outDegMap.get(s) ?? 0) + 1);
          inDegMap.set(t, (inDegMap.get(t) ?? 0) + 1);
          if (adaptiveEdgeLabels && e.label) {
            const req = computeEdgeLabelGapRequirement(e.label, mainAxis);
            formattedLabels.set(`${s}|${t}|${e.kind ?? 'next'}`, req.text);
            maxEdgeLabelSpan = Math.max(maxEdgeLabelSpan, req.requiredSpan);
          }
        }
        const maxFan = Math.max(1, ...outDegMap.values(), ...inDegMap.values());
        const layerSpacing = computeCorridorBudget(maxFan, maxEdgeLabelSpan, 80, PARALLEL_TRACK_SPACING);
        const nodeSpacing = Math.max(60, Math.min(140, 60 + Math.max(0, maxFan - 2) * 14));
        const layoutRes = await ctx.elkInstance.layout({
          id: 'root',
          layoutOptions: {
            'elk.algorithm': 'layered',
            'elk.direction': effectiveDirection,
            'elk.spacing.nodeNode': String(nodeSpacing),
            'elk.layered.spacing.nodeNodeBetweenLayers': String(layerSpacing),
            'elk.spacing.edgeEdge': '16',
            'elk.spacing.edgeNode': '20',
            'elk.edgeRouting': 'ORTHOGONAL',
            'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
            'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
          },
          children: graph.children.map((c) => ({ id: c.id, width: c.width, height: c.height })),
          edges: layoutEdges.map((e) => ({ id: e.id, sources: e.sources, targets: e.targets })),
        });
        for (const child of layoutRes.children ?? []) {
          globalPositions.set(child.id, { x: child.x ?? 0, y: child.y ?? 0 });
        }
      }

      const sizingPositions = new Map(globalPositions);
      for (const child of graph.children) {
        if (!child.locked) continue;
        if (child.parentId) {
          const lane = laneById.get(child.parentId);
          if (!lane) continue;
          const pool = lane.parentId ? poolById.get(lane.parentId) : undefined;
          sizingPositions.set(child.id, {
            x: child.position.x + lane.position.x + (pool?.position.x ?? 0),
            y: child.position.y + lane.position.y + (pool?.position.y ?? 0),
          });
        } else {
          sizingPositions.set(child.id, { x: child.position.x, y: child.position.y });
        }
      }

      const poolUpdates = new Map<string, { width: number; height: number }>();
      const laneUpdates = new Map<string, { x: number; y: number; width: number; height: number }>();
      const childPositions = new Map<string, LayoutPoint>(groupLocalChildPositions);
      const planWarnings: string[] = [...modeWarnings, ...groupFrozenWarnings];
      const handledLaneIds = new Set<string>();

      for (const pool of graph.pools) {
        const poolLanes = graph.lanes.filter((lane) => lane.parentId === pool.id);
        if (poolLanes.length === 0) continue;
        const laneIds = orderLaneIds(pool.laneOrder, poolLanes, pool.horizontal);
        for (const laneId of laneIds) handledLaneIds.add(laneId);

        if (pool.locked) {
          planWarnings.push(`泳池 ${pool.id} 已锁定，排版保持原位`);
          continue;
        }

        const laneChildren = graph.children.filter(
          (child) => child.parentId && laneIds.includes(child.parentId),
        );
        const fixedLaneFrames = new Map<
          string,
          { x: number; y: number; width: number; height: number }
        >();
        for (const lane of poolLanes) {
          const fixedByLock = lane.locked;
          const fixedByChild = laneHasLockedChild.has(lane.id);
          if (!fixedByLock && !fixedByChild) continue;
          fixedLaneFrames.set(lane.id, {
            x: lane.position.x,
            y: lane.position.y,
            width: lane.width,
            height: lane.height,
          });
          planWarnings.push(
            fixedByLock
              ? `泳道 ${lane.id} 已锁定，排版保持原位`
              : `泳道 ${lane.id} 含锁定子节点，排版保持原位`,
          );
        }
        const placement = computeSwimlanePlacement({
          horizontal: pool.horizontal,
          laneIds,
          children: laneChildren.map((child) => ({
            id: child.id,
            laneId: child.parentId!,
            width: child.width,
            height: child.height,
          })),
          globalPositions: sizingPositions,
          fixedFrames: fixedLaneFrames,
        });
        poolUpdates.set(pool.id, placement.poolSize);

        for (const laneId of laneIds) {
          const lane = poolLanes.find((item) => item.id === laneId)!;
          if (lane.locked || laneHasLockedChild.has(laneId)) continue;
          const frame = placement.laneFrames.get(laneId);
          if (frame) laneUpdates.set(laneId, frame);
          for (const child of laneChildren) {
            if (child.parentId !== laneId) continue;
            const pos = placement.childPositions.get(child.id);
            if (pos) childPositions.set(child.id, pos);
          }
        }
      }

      for (const lane of graph.lanes) {
        if (handledLaneIds.has(lane.id)) continue;
        if (lane.locked || laneHasLockedChild.has(lane.id)) {
          planWarnings.push(
            lane.locked
              ? `泳道 ${lane.id} 已锁定，排版保持原位`
              : `泳道 ${lane.id} 含锁定子节点，排版保持原位`,
          );
          continue;
        }
        const laneChildren = graph.children.filter((child) => child.parentId === lane.id);
        if (laneChildren.length === 0) continue;

        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const child of laneChildren) {
          const pos = sizingPositions.get(child.id);
          if (!pos) continue;
          minX = Math.min(minX, pos.x);
          maxX = Math.max(maxX, pos.x + child.width);
          minY = Math.min(minY, pos.y);
          maxY = Math.max(maxY, pos.y + child.height);
        }
        if (minX === Infinity) continue;

        laneUpdates.set(lane.id, {
          x: lane.position.x,
          y: lane.position.y,
          width: Math.max(lane.width, maxX - minX + LAYOUT_PADDING * 2),
          height: Math.max(lane.height, maxY - minY + LAYOUT_PADDING * 2),
        });
        for (const child of laneChildren) {
          const pos = sizingPositions.get(child.id);
          if (!pos) continue;
          childPositions.set(child.id, {
            x: Math.max(LAYOUT_PADDING, pos.x - minX + LAYOUT_PADDING),
            y: Math.max(LAYOUT_PADDING, pos.y - minY + LAYOUT_PADDING),
          });
        }
      }

      for (const child of graph.children) {
        if (childPositions.has(child.id) || frozenIds.has(child.id)) continue;
        if (child.parentId && (graph.lanes.some((lane) => lane.id === child.parentId) || groupById.has(child.parentId))) continue;
        const pos = sizingPositions.get(child.id);
        if (pos) childPositions.set(child.id, pos);
      }

      const batchId = ctx.newBatchId('ai-layout');

      const outcome = await ctx.writer.mutate(input.diagramId, `ai:${batchId}`, (doc) => {
        const nodesMap = doc.getMap<Y.Map<unknown>>('nodes');
        const edgesMap = doc.getMap<Y.Map<unknown>>('edges');
        const metaMap = doc.getMap<unknown>('meta');
        const diffs: AiBatchEntityDiff[] = [];
        const warnings: string[] = [...planWarnings];
        const { containersWithLockedChild, hasLockedAncestor } = collectLiveLockState(nodesMap);
        const frozenContainerIds = new Set<string>([...laneHasLockedChild, ...groupHasLockedChild]);

        const recordPositionPatch = (entityId: string, patch: (nodeMap: Y.Map<unknown>) => void) => {
          const nodeMap = nodesMap.get(entityId);
          if (!nodeMap) return;
          const before = snapshotMap(nodeMap);
          patch(nodeMap);
          const after = snapshotMap(nodeMap);
          if (!deepEqual(before, after)) {
            diffs.push({
              entityId,
              entityType: 'node',
              opType: 'update',
              beforeState: before,
              afterState: after,
            });
          }
        };

        const patchSize = (nodeMap: Y.Map<unknown>, width: number, height: number) => {
          nodeMap.set('width', width);
          nodeMap.set('height', height);
          const style = nodeMap.get('style');
          if (style && typeof style === 'object') {
            nodeMap.set('style', { ...(style as Record<string, unknown>), width, height });
          }
        };

        for (const [poolId, size] of poolUpdates) {
          const poolMap = nodesMap.get(poolId);
          if (!poolMap) continue;
          if (getNodeLockMode(poolMap) !== 'none') {
            warnings.push(`泳池 ${poolId} 已锁定，排版保持原位`);
            continue;
          }
          recordPositionPatch(poolId, (map) => patchSize(map, size.width, size.height));
        }

        for (const [laneId, frame] of laneUpdates) {
          const laneMap = nodesMap.get(laneId);
          if (!laneMap) continue;
          if (getNodeLockMode(laneMap) !== 'none' || hasLockedAncestor(laneId)) {
            warnings.push(`泳道 ${laneId} 已锁定，排版保持原位`);
            frozenContainerIds.add(laneId);
            continue;
          }
          if (containersWithLockedChild.has(laneId)) {
            warnings.push(`泳道 ${laneId} 含锁定子节点，排版保持原位`);
            frozenContainerIds.add(laneId);
            continue;
          }
          recordPositionPatch(laneId, (map) => {
            map.set('position', { x: frame.x, y: frame.y });
            patchSize(map, frame.width, frame.height);
          });
        }

        for (const [groupId, frame] of groupUpdates) {
          const groupMap = nodesMap.get(groupId);
          if (!groupMap) continue;
          if (getNodeLockMode(groupMap) !== 'none' || hasLockedAncestor(groupId)) {
            warnings.push(`分组 ${groupId} 已锁定，排版保持原位`);
            frozenContainerIds.add(groupId);
            continue;
          }
          if (containersWithLockedChild.has(groupId)) {
            warnings.push(`分组 ${groupId} 含锁定子节点，排版保持原位`);
            frozenContainerIds.add(groupId);
            continue;
          }
          recordPositionPatch(groupId, (map) => {
            map.set('position', { x: frame.x, y: frame.y });
            patchSize(map, frame.width, frame.height);
          });
        }

        for (const child of graph.children) {
          const childMap = nodesMap.get(child.id);
          if (!childMap) continue;
          if (lockedIds.has(child.id) || frozenIds.has(child.id)) {
            warnings.push(
              lockedIds.has(child.id)
                ? `节点 ${child.id} 已锁定坐标，排版保持原位`
                : `节点 ${child.id} 位于锁定容器内，排版保持原位`,
            );
            continue;
          }
          if (getNodeLockMode(childMap) !== 'none') {
            warnings.push(`节点 ${child.id} 已锁定坐标，排版保持原位`);
            continue;
          }
          if (hasLockedAncestor(child.id, frozenContainerIds)) {
            warnings.push(`节点 ${child.id} 位于锁定容器内，排版保持原位`);
            continue;
          }
          const pos = childPositions.get(child.id);
          if (!pos) continue;
          recordPositionPatch(child.id, (map) => {
            map.set('position', { x: pos.x, y: pos.y });
          });
        }

        if (graph.pools.length === 0) {
          if (input.direction) metaMap.set('orientation', input.direction === 'RIGHT' ? 'horizontal' : 'vertical');
          if (hasGroups) {
            if (input.mode) metaMap.set('paradigm', 'circuit-flow');
          } else if (input.mode === 'circuit') metaMap.set('paradigm', 'circuit-flow');
          else if (input.mode === 'tree') metaMap.set('paradigm', 'tree');
        }
        if (input.edgeRouting) metaMap.set('edgeRouting', input.edgeRouting);

        const nodeDiffCount = diffs.length;
        const liveNodes: FlowNode[] = [];
        const isNodeLockedLive = (id: string): boolean => {
          const m = nodesMap.get(id);
          if (!m) return false;
          return (
            lockedIds.has(id)
            || frozenIds.has(id)
            || getNodeLockMode(m) !== 'none'
            || hasLockedAncestor(id, frozenContainerIds)
          );
        };
        nodesMap.forEach((m, id) => {
          liveNodes.push({
            id,
            type: (m.get('type') as FlowNode['type']) || 'process',
            position: (m.get('position') as LayoutPoint) || { x: 0, y: 0 },
            parentId: m.get('parentId') as string | undefined,
            width: m.get('width') as number | undefined,
            height: m.get('height') as number | undefined,
            data: (m.get('data') as FlowNode['data']) || { label: id, type: 'process' },
          });
        });

        const fixedEdgeIds = new Set<string>();
        const lockedSourceEdgeIds = new Set<string>();
        const lockedTargetEdgeIds = new Set<string>();
        const bothAutoEdgeIds = new Set<string>();
        const liveEdges: FlowEdge[] = [];
        const circuitPlanByEdgeId = new Map<string, CircuitEdgePlan>();
        const targetRoutingByEdgeId = new Map<string, SpecEdgeRouting>();

        edgesMap.forEach((m, id) => {
          const source = m.get('source') as string;
          const target = m.get('target') as string;
          if (!source || !target) return;
          const edgeType = m.get('type') as FlowEdge['type'] | undefined;
          const rawData = (m.get('data') as Record<string, unknown> | undefined) ?? {};
          const sourceHandle = m.get('sourceHandle') as string | undefined;
          const targetHandle = m.get('targetHandle') as string | undefined;
          const edgeLocked = isNodeLockedLive(source) || isNodeLockedLive(target) || rawData.manualRoute === true;
          if (edgeLocked) {
            fixedEdgeIds.add(id);
            liveEdges.push({
              id,
              source,
              target,
              ...(edgeType ? { type: edgeType } : {}),
              sourceHandle,
              targetHandle,
              data: rawData as FlowEdge['data'],
            });
            return;
          }
          const sourceAuto = isAutoManagedPort(sourceHandle, rawData.autoSourceHandle as string | undefined);
          const targetAuto = isAutoManagedPort(targetHandle, rawData.autoTargetHandle as string | undefined);
          if (!sourceAuto) lockedSourceEdgeIds.add(id);
          if (!targetAuto) lockedTargetEdgeIds.add(id);
          if (sourceAuto && targetAuto) bothAutoEdgeIds.add(id);
          const kind = typeof rawData.kind === 'string' ? rawData.kind : undefined;
          let seededSource: string | undefined;
          let seededTarget: string | undefined;
          let plan: CircuitEdgePlan | undefined;
          if (activeMode === 'tree') {
            const isBack = kind === 'loop' || treeBackEdgeKeys.has(`${source}|${target}|${kind ?? 'next'}`);
            const isRight = effectiveDirection === 'RIGHT';
            if (kind === 'annotate') {
              seededSource = isRight ? 'bottom' : 'right';
              seededTarget = isRight ? 'top' : 'left';
            } else if (isBack) {
              seededSource = isRight ? 'bottom' : 'right';
              seededTarget = isRight ? 'bottom' : 'right';
            } else {
              seededSource = isRight ? 'right' : 'bottom';
              seededTarget = isRight ? 'left' : 'top';
            }
          } else if (activeMode === 'circuit') {
            plan = circuitEdgePlans.get(`${source}|${target}|${kind ?? 'next'}`);
            if (plan) {
              circuitPlanByEdgeId.set(id, plan);
              seededSource = plan.sourceHandle;
              seededTarget = plan.targetHandle;
            }
          }
          const prevRouting = (rawData.routingType as string | undefined) ?? edgeType;
          const targetRouting: SpecEdgeRouting = input.edgeRouting
            ? plan?.routingType ?? input.edgeRouting
            : (plan?.routingType === 'straight' || plan?.routingType === 'brace') && activeMode === 'circuit'
            ? plan.routingType
            : plan?.routingType === 'orthogonal' &&
              (effectiveEdgeRouting === 'straight' || effectiveEdgeRouting === 'brace')
            ? 'orthogonal'
            : prevRouting === 'straight' || prevRouting === 'orthogonal' || prevRouting === 'brace'
            ? (prevRouting as SpecEdgeRouting)
            : effectiveEdgeRouting;
          targetRoutingByEdgeId.set(id, targetRouting);
          const preparedData: Record<string, unknown> = { ...rawData, routingType: targetRouting };
          if (targetRouting === 'straight' || targetRouting === 'brace') {
            delete preparedData.waypoints;
          }
          liveEdges.push({
            id,
            source,
            target,
            type: targetRouting,
            ...(sourceAuto ? (seededSource ? { sourceHandle: seededSource } : {}) : { sourceHandle }),
            ...(targetAuto ? (seededTarget ? { targetHandle: seededTarget } : {}) : { targetHandle }),
            data: preparedData as FlowEdge['data'],
          });
        });

        const distributed = distributeEdgePorts(liveNodes, liveEdges, {
          fixedEdgeIds,
          lockedSourceEdgeIds,
          lockedTargetEdgeIds,
          flowDirection: effectiveDirection,
        });
        const liveBoxes = resolveNodeWorldBoxes(liveNodes);
        const preparedForTracks = distributed.map((nextEdge) => {
          if (fixedEdgeIds.has(nextEdge.id)) return nextEdge;
          const nextData = { ...(nextEdge.data ?? {}) } as Record<string, unknown>;
          const plan = circuitPlanByEdgeId.get(nextEdge.id);
          const targetRouting = targetRoutingByEdgeId.get(nextEdge.id) ?? 'orthogonal';
          const edgeKey = `${nextEdge.source}|${nextEdge.target}|${typeof nextData.kind === 'string' ? nextData.kind : 'next'}`;
          const fLabel = formattedLabels.get(edgeKey);
          if (adaptiveEdgeLabels && fLabel) nextData.label = fLabel;
          if (targetRouting === 'straight' || targetRouting === 'brace') {
            nextData.routingType = targetRouting;
            delete nextData.waypoints;
            return { ...nextEdge, type: targetRouting, data: nextData as FlowEdge['data'] };
          }
          nextData.routingType = 'orthogonal';
          if (activeMode === 'circuit' && plan?.waypoints && bothAutoEdgeIds.has(nextEdge.id)) {
            const sBox = liveBoxes.get(nextEdge.source);
            const tBox = liveBoxes.get(nextEdge.target);
            nextData.waypoints =
              sBox && tBox
                ? alignWaypointsToAnchors(plan.waypoints, sBox, nextEdge.sourceHandle, tBox, nextEdge.targetHandle)
                : plan.waypoints;
          } else if (bothAutoEdgeIds.has(nextEdge.id) && 'waypoints' in nextData) {
            delete nextData.waypoints;
          }
          return { ...nextEdge, type: 'orthogonal', data: nextData as FlowEdge['data'] };
        });

        const trackedEdges = assignParallelEdgeTracks(liveNodes, preparedForTracks, {
          fixedEdgeIds,
          flowDirection: effectiveDirection,
        });

        for (const nextEdge of trackedEdges) {
          if (fixedEdgeIds.has(nextEdge.id)) continue;
          const edgeMap = edgesMap.get(nextEdge.id);
          if (!edgeMap) continue;
          const before = snapshotMap(edgeMap);
          if (nextEdge.sourceHandle) edgeMap.set('sourceHandle', nextEdge.sourceHandle);
          if (nextEdge.targetHandle) edgeMap.set('targetHandle', nextEdge.targetHandle);
          edgeMap.set('type', nextEdge.type ?? 'orthogonal');
          edgeMap.set('data', { ...(nextEdge.data ?? {}) });
          const after = snapshotMap(edgeMap);
          if (!deepEqual(before, after)) {
            diffs.push({
              entityId: nextEdge.id,
              entityType: 'edge',
              opType: 'update',
              beforeState: before,
              afterState: after,
            });
          }
        }

        const edgeDiffCount = diffs.length - nodeDiffCount;
        return { diffs, nodeDiffCount, edgeDiffCount, warnings: Array.from(new Set(warnings)) };
      });

      if (outcome.result.diffs.length > 0) {
        const { nodeDiffCount, edgeDiffCount } = outcome.result;
        const summary = edgeDiffCount > 0
          ? `AI 自动排版调整了 ${nodeDiffCount} 个节点坐标与 ${edgeDiffCount} 条连线端口`
          : `AI 自动排版调整了 ${nodeDiffCount} 个节点坐标`;
        ctx.batchManager.recordBatch({
          batchId,
          diagramId: input.diagramId,
          agentName: input.agentName,
          summary,
          status: 'active',
          diffs: outcome.result.diffs,
          createdAt: new Date().toISOString(),
        });
      }

      return {
        success: true,
        batchId,
        message: '服务端排版完成',
        warnings: outcome.result.warnings,
        live: outcome.live,
      };
    },
  );
}
