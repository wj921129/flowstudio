import { getDefaultNodeSize, toNodeTextFields } from '../node-registry.js';
import type { NormalizedSpec } from '../spec/normalize.js';
import type { FlowEdge, FlowNode, FlowNodeType } from '../types.js';
import {
  layoutCircuitFlowGraph,
  type CircuitLayoutBox,
  type CircuitLayoutInputEdge,
  type CircuitLayoutInputNode,
} from './circuit-flow-layout.js';
import {
  GROUP_HEADER_HEIGHT,
  GROUP_MIN_HEIGHT,
  GROUP_MIN_WIDTH,
  GROUP_PADDING_BOTTOM,
  GROUP_PADDING_TOP,
  GROUP_PADDING_X,
} from './constants.js';
import type { RenderContext, RenderResult } from './types.js';

interface GroupLayoutPack {
  id: string;
  width: number;
  height: number;
  localPositions: Map<string, CircuitLayoutBox>;
  edgePlans: Map<string, { sourceHandle: 'top' | 'right' | 'bottom' | 'left'; targetHandle: 'top' | 'right' | 'bottom' | 'left'; routingType: 'orthogonal' | 'straight' | 'brace'; waypoints?: Array<{ x: number; y: number }> }>;
}

export function renderGroupedCircuitFlow(n: NormalizedSpec, ctx: RenderContext): RenderResult {
  const eid = (id: string) => ctx.idPrefix + id;
  const direction = n.orientation === 'horizontal' ? 'RIGHT' : 'DOWN';
  const warnings = [...n.warnings];
  const groupById = new Map(n.groups.map((g) => [g.id, g]));
  const membersByGroup = new Map<string, typeof n.nodes>();
  const freeNodes: typeof n.nodes = [];
  const nodeGroupOf = new Map<string, string | undefined>();

  for (const node of n.nodes) {
    if (node.groupId && groupById.has(node.groupId)) {
      nodeGroupOf.set(node.id, node.groupId);
      const list = membersByGroup.get(node.groupId) ?? [];
      list.push(node);
      membersByGroup.set(node.groupId, list);
    } else {
      nodeGroupOf.set(node.id, undefined);
      freeNodes.push(node);
    }
  }

  const groupPacks = new Map<string, GroupLayoutPack>();
  for (const g of n.groups) {
    const members = membersByGroup.get(g.id) ?? [];
    if (members.length === 0) continue;
    const memberIds = new Set(members.map((m) => m.id));
    const innerEdges: CircuitLayoutInputEdge[] = n.edges
      .filter((e) => memberIds.has(e.from) && memberIds.has(e.to))
      .map((e) => ({ from: e.from, to: e.to, kind: e.kind, label: e.label }));
    const innerNodes: CircuitLayoutInputNode[] = members.map((x) => {
      const type = x.type ?? (x.role === 'annotation' ? 'comment' : 'process');
      const s = getDefaultNodeSize(type);
      const f = ctx.fixed.get(x.id);
      return {
        id: x.id,
        width: f?.width ?? s.width,
        height: f?.height ?? s.height,
        type,
        label: x.title ?? x.label,
        role: x.role,
        attachTo: x.attachTo,
        earlyExit: x.earlyExit,
        fixed: f,
      };
    });

    const externalExitIds = new Set<string>();
    for (const e of n.edges) {
      if (memberIds.has(e.from) && !memberIds.has(e.to)) {
        const src = members.find((m) => m.id === e.from);
        if (src && src.earlyExit !== true) externalExitIds.add(e.from);
      }
    }

    const innerLayout = layoutCircuitFlowGraph(innerNodes, innerEdges, {
      direction,
      edgeRouting: n.edgeRouting,
      origin: { x: 0, y: 0 },
      externalExitIds,
    });
    warnings.push(...innerLayout.warnings);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const box of innerLayout.positions.values()) {
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width);
      maxY = Math.max(maxY, box.y + box.height);
    }
    for (const plan of innerLayout.edgePlans.values()) {
      for (const pt of plan.waypoints ?? []) {
        minX = Math.min(minX, pt.x);
        minY = Math.min(minY, pt.y);
        maxX = Math.max(maxX, pt.x);
        maxY = Math.max(maxY, pt.y);
      }
    }
    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = 0;
      maxY = 0;
    }

    const offsetX = GROUP_PADDING_X - minX;
    const offsetY = GROUP_HEADER_HEIGHT + GROUP_PADDING_TOP - minY;
    const localPositions = new Map<string, CircuitLayoutBox>();
    for (const [id, box] of innerLayout.positions) {
      localPositions.set(id, {
        x: box.x + offsetX,
        y: box.y + offsetY,
        width: box.width,
        height: box.height,
      });
    }
    const contentW = maxX - minX;
    const contentH = maxY - minY;
    const width = Math.max(GROUP_MIN_WIDTH, contentW + GROUP_PADDING_X * 2);
    const height = Math.max(GROUP_MIN_HEIGHT, GROUP_HEADER_HEIGHT + GROUP_PADDING_TOP + contentH + GROUP_PADDING_BOTTOM);
    const innerEdgePlans = new Map<string, GroupLayoutPack['edgePlans'] extends Map<string, infer V> ? V : never>();
    for (const [key, plan] of innerLayout.edgePlans) {
      innerEdgePlans.set(key, {
        ...plan,
        ...(plan.waypoints
          ? { waypoints: plan.waypoints.map((pt) => ({ x: pt.x + offsetX, y: pt.y + offsetY })) }
          : {}),
      });
    }

    groupPacks.set(g.id, { id: g.id, width, height, localPositions, edgePlans: innerEdgePlans });
  }

  const superNodes: CircuitLayoutInputNode[] = [];
  for (const g of n.groups) {
    const pack = groupPacks.get(g.id);
    if (!pack) continue;
    superNodes.push({
      id: g.id,
      width: pack.width,
      height: pack.height,
      type: 'group',
      label: g.title,
      role: 'main',
    });
  }
  for (const x of freeNodes) {
    const type = x.type ?? (x.role === 'annotation' ? 'comment' : 'process');
    const s = getDefaultNodeSize(type);
    const f = ctx.fixed.get(x.id);
    superNodes.push({
      id: x.id,
      width: f?.width ?? s.width,
      height: f?.height ?? s.height,
      type,
      label: x.title ?? x.label,
      role: x.role,
      attachTo: x.attachTo,
      earlyExit: x.earlyExit,
      fixed: f,
    });
  }

  const superEdgeMap = new Map<string, CircuitLayoutInputEdge>();
  for (const e of n.edges) {
    const sf = nodeGroupOf.get(e.from) ?? e.from;
    const st = nodeGroupOf.get(e.to) ?? e.to;
    if (sf === st) continue;
    const pairKey = `${sf}|${st}|${e.kind}`;
    if (!superEdgeMap.has(pairKey)) {
      superEdgeMap.set(pairKey, { from: sf, to: st, kind: e.kind, label: e.label });
    }
  }

  const outerLayout = layoutCircuitFlowGraph(superNodes, [...superEdgeMap.values()], {
    direction,
    edgeRouting: n.edgeRouting,
    origin: ctx.origin,
  });
  warnings.push(...outerLayout.warnings);

  const nodes: FlowNode[] = [];
  for (const g of n.groups) {
    const pack = groupPacks.get(g.id);
    const pos = outerLayout.positions.get(g.id);
    if (!pack || !pos) continue;
    nodes.push({
      id: eid(g.id),
      type: 'group',
      position: { x: pos.x, y: pos.y },
      width: pack.width,
      height: pack.height,
      data: {
        title: g.title,
        label: g.label,
        type: 'group',
        isFrame: true,
        ...(g.collapsed ? { isCollapsed: true } : {}),
        ...(g.summary ? { content: g.summary } : {}),
        ...(g.headerColor ? { headerColor: g.headerColor } : {}),
      },
    });
  }

  const placedNodeIds = new Set<string>();
  for (const src of n.nodes) {
    const gid = nodeGroupOf.get(src.id);
    const type: FlowNodeType = src.type ?? (src.role === 'annotation' ? 'comment' : 'process');
    if (gid) {
      const pack = groupPacks.get(gid);
      const local = pack?.localPositions.get(src.id);
      if (!pack || !local || !outerLayout.positions.has(gid)) {
        warnings.push(`节点 ${src.id} 未参与分组 ${gid} 布局，跳过`);
        continue;
      }
      placedNodeIds.add(src.id);
      nodes.push({
        id: eid(src.id),
        type,
        parentId: eid(gid),
        extent: 'parent',
        position: { x: local.x, y: local.y },
        width: local.width,
        height: local.height,
        data: {
          ...toNodeTextFields(src),
          type,
          role: src.role,
          ...(src.attachTo ? { attachTo: eid(src.attachTo) } : {}),
          ...(src.earlyExit !== undefined ? { earlyExit: src.earlyExit } : {}),
        },
      });
    } else {
      const p = outerLayout.positions.get(src.id);
      if (!p) {
        warnings.push(`节点 ${src.id} 未参与布局，跳过`);
        continue;
      }
      placedNodeIds.add(src.id);
      nodes.push({
        id: eid(src.id),
        type,
        position: { x: p.x, y: p.y },
        width: p.width,
        height: p.height,
        data: {
          ...toNodeTextFields(src),
          type,
          role: src.role,
          ...(src.attachTo ? { attachTo: eid(src.attachTo) } : {}),
          ...(src.earlyExit !== undefined ? { earlyExit: src.earlyExit } : {}),
        },
      });
    }
  }

  const edges: FlowEdge[] = [];
  for (const e of n.edges) {
    if (!placedNodeIds.has(e.from) || !placedNodeIds.has(e.to)) {
      warnings.push(`连线 ${e.from} -> ${e.to} 端点未布局，跳过`);
      continue;
    }
    const fg = nodeGroupOf.get(e.from);
    const tg = nodeGroupOf.get(e.to);
    if (fg && fg === tg) {
      const pack = groupPacks.get(fg);
      const groupWorld = outerLayout.positions.get(fg);
      const key = `${e.from}|${e.to}|${e.kind}`;
      const plan = pack?.edgePlans.get(key);
      const routing = e.routingType ?? plan?.routingType ?? n.edgeRouting ?? 'orthogonal';
      const worldWaypoints =
        routing === 'orthogonal' && plan?.waypoints && groupWorld
          ? plan.waypoints.map((pt) => ({ x: pt.x + groupWorld.x, y: pt.y + groupWorld.y }))
          : undefined;
      edges.push({
        id: `${ctx.idPrefix}e-${e.from}-${e.to}-${e.kind}`,
        source: eid(e.from),
        target: eid(e.to),
        type: routing,
        sourceHandle: plan?.sourceHandle ?? (direction === 'RIGHT' ? 'right' : 'bottom'),
        targetHandle: plan?.targetHandle ?? (direction === 'RIGHT' ? 'left' : 'top'),
        data: {
          kind: e.kind,
          routingType: routing,
          ...(e.label ? { label: e.label } : {}),
          ...(worldWaypoints ? { waypoints: worldWaypoints } : {}),
        },
      });
    } else {
      const sf = fg ?? e.from;
      const st = tg ?? e.to;
      const outerKey = `${sf}|${st}|${e.kind}`;
      const plan = outerLayout.edgePlans.get(outerKey);
      const routing = e.routingType ?? plan?.routingType ?? n.edgeRouting ?? 'orthogonal';
      edges.push({
        id: `${ctx.idPrefix}e-${e.from}-${e.to}-${e.kind}`,
        source: eid(e.from),
        target: eid(e.to),
        type: routing,
        sourceHandle: plan?.sourceHandle ?? (direction === 'RIGHT' ? 'right' : 'bottom'),
        targetHandle: plan?.targetHandle ?? (direction === 'RIGHT' ? 'left' : 'top'),
        data: {
          kind: e.kind,
          routingType: routing,
          ...(e.label ? { label: e.label } : {}),
        },
      });
    }
  }

  return { nodes, edges, warnings };
}
