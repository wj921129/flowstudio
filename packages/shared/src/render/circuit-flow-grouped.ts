import { getDefaultNodeSize, toNodeTextFields } from '../node-registry.js';
import type { NormalizedSpec } from '../spec/normalize.js';
import type { SpecEdgeRouting } from '../spec/types.js';
import type { FlowEdge, FlowNode, FlowNodeType } from '../types.js';
import {
  layoutCircuitFlowGraph,
  type CircuitEdgePlan,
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
import type { RenderContext, RenderFixed, RenderResult } from './types.js';

export interface GroupedCircuitGroupInput {
  id: string;
  label: string;
  width?: number;
  height?: number;
  fixed?: RenderFixed;
}

export interface GroupedCircuitNodeInput extends CircuitLayoutInputNode {
  groupId?: string;
}

export interface GroupedCircuitLayoutInput {
  groups: GroupedCircuitGroupInput[];
  nodes: GroupedCircuitNodeInput[];
  edges: CircuitLayoutInputEdge[];
}

export interface GroupedCircuitLayoutOptions {
  direction: 'DOWN' | 'RIGHT';
  edgeRouting?: SpecEdgeRouting;
  origin?: { x: number; y: number };
  preserveEmptyGroups?: boolean;
}

export interface GroupedCircuitLayoutResult {
  groupBoxes: Map<string, CircuitLayoutBox>;
  memberLocalPositions: Map<string, CircuitLayoutBox>;
  freePositions: Map<string, CircuitLayoutBox>;
  innerEdgePlans: Map<string, CircuitEdgePlan>;
  outerEdgePlans: Map<string, CircuitEdgePlan>;
  warnings: string[];
}

interface GroupLayoutPack {
  width: number;
  height: number;
  localPositions: Map<string, CircuitLayoutBox>;
  edgePlans: Map<string, CircuitEdgePlan>;
}

export function layoutGroupedCircuitFlow(
  input: GroupedCircuitLayoutInput,
  opts: GroupedCircuitLayoutOptions,
): GroupedCircuitLayoutResult {
  const warnings: string[] = [];
  const groupById = new Map(input.groups.map((g) => [g.id, g]));
  const membersByGroup = new Map<string, GroupedCircuitNodeInput[]>();
  const freeNodes: GroupedCircuitNodeInput[] = [];
  const nodeGroupOf = new Map<string, string | undefined>();

  for (const node of input.nodes) {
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
  for (const g of input.groups) {
    if (g.fixed) continue;
    const members = membersByGroup.get(g.id) ?? [];
    if (members.length === 0) {
      if (opts.preserveEmptyGroups) {
        groupPacks.set(g.id, {
          width: Math.max(GROUP_MIN_WIDTH, g.width ?? 0),
          height: Math.max(GROUP_MIN_HEIGHT, g.height ?? 0),
          localPositions: new Map(),
          edgePlans: new Map(),
        });
      }
      continue;
    }
    const memberIds = new Set(members.map((m) => m.id));
    const innerEdges = input.edges.filter((e) => memberIds.has(e.from) && memberIds.has(e.to));
    const externalExitIds = new Set<string>();
    for (const e of input.edges) {
      if (memberIds.has(e.from) && !memberIds.has(e.to)) {
        const src = members.find((m) => m.id === e.from);
        if (src && src.earlyExit !== true) externalExitIds.add(e.from);
      }
    }
    const innerLayout = layoutCircuitFlowGraph(members, innerEdges, {
      direction: opts.direction,
      edgeRouting: opts.edgeRouting,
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
    const edgePlans = new Map<string, CircuitEdgePlan>();
    for (const [key, plan] of innerLayout.edgePlans) {
      edgePlans.set(key, {
        ...plan,
        ...(plan.waypoints
          ? { waypoints: plan.waypoints.map((pt) => ({ x: pt.x + offsetX, y: pt.y + offsetY })) }
          : {}),
      });
    }
    groupPacks.set(g.id, {
      width: Math.max(GROUP_MIN_WIDTH, maxX - minX + GROUP_PADDING_X * 2),
      height: Math.max(GROUP_MIN_HEIGHT, GROUP_HEADER_HEIGHT + GROUP_PADDING_TOP + (maxY - minY) + GROUP_PADDING_BOTTOM),
      localPositions,
      edgePlans,
    });
  }

  const superNodes: CircuitLayoutInputNode[] = [];
  for (const g of input.groups) {
    if (g.fixed) {
      superNodes.push({
        id: g.id,
        width: g.fixed.width,
        height: g.fixed.height,
        type: 'group',
        label: g.label,
        role: 'main',
        fixed: g.fixed,
      });
      continue;
    }
    const pack = groupPacks.get(g.id);
    if (!pack) continue;
    superNodes.push({
      id: g.id,
      width: pack.width,
      height: pack.height,
      type: 'group',
      label: g.label,
      role: 'main',
    });
  }
  for (const node of freeNodes) {
    superNodes.push(node);
  }

  const superEdgeMap = new Map<string, CircuitLayoutInputEdge>();
  for (const e of input.edges) {
    const sf = nodeGroupOf.get(e.from) ?? e.from;
    const st = nodeGroupOf.get(e.to) ?? e.to;
    if (sf === st) continue;
    const kind = e.kind ?? 'next';
    const pairKey = `${sf}|${st}|${kind}`;
    if (!superEdgeMap.has(pairKey)) {
      superEdgeMap.set(pairKey, { from: sf, to: st, kind: e.kind, label: e.label });
    }
  }

  const outerLayout = layoutCircuitFlowGraph(superNodes, [...superEdgeMap.values()], {
    direction: opts.direction,
    edgeRouting: opts.edgeRouting,
    origin: opts.origin,
  });
  warnings.push(...outerLayout.warnings);

  const groupBoxes = new Map<string, CircuitLayoutBox>();
  const memberLocalPositions = new Map<string, CircuitLayoutBox>();
  for (const g of input.groups) {
    const pack = groupPacks.get(g.id);
    const pos = outerLayout.positions.get(g.id);
    if (!pack || !pos) continue;
    groupBoxes.set(g.id, { x: pos.x, y: pos.y, width: pack.width, height: pack.height });
    for (const [id, local] of pack.localPositions) {
      memberLocalPositions.set(id, local);
    }
  }

  const freePositions = new Map<string, CircuitLayoutBox>();
  for (const node of freeNodes) {
    const pos = outerLayout.positions.get(node.id);
    if (pos) freePositions.set(node.id, pos);
  }

  const innerEdgePlans = new Map<string, CircuitEdgePlan>();
  const outerEdgePlans = new Map<string, CircuitEdgePlan>();
  for (const e of input.edges) {
    const kind = e.kind ?? 'next';
    const edgeKey = `${e.from}|${e.to}|${kind}`;
    const fg = nodeGroupOf.get(e.from);
    const tg = nodeGroupOf.get(e.to);
    if (fg && fg === tg) {
      const pack = groupPacks.get(fg);
      const groupWorld = outerLayout.positions.get(fg);
      const plan = pack?.edgePlans.get(edgeKey);
      if (!plan || !groupWorld) continue;
      innerEdgePlans.set(edgeKey, {
        ...plan,
        ...(plan.waypoints
          ? { waypoints: plan.waypoints.map((pt) => ({ x: pt.x + groupWorld.x, y: pt.y + groupWorld.y })) }
          : {}),
      });
    } else {
      const sf = fg ?? e.from;
      const st = tg ?? e.to;
      const plan = outerLayout.edgePlans.get(`${sf}|${st}|${kind}`);
      if (!plan) continue;
      outerEdgePlans.set(edgeKey, {
        sourceHandle: plan.sourceHandle,
        targetHandle: plan.targetHandle,
        routingType: plan.routingType,
      });
    }
  }

  return { groupBoxes, memberLocalPositions, freePositions, innerEdgePlans, outerEdgePlans, warnings };
}

export function renderGroupedCircuitFlow(n: NormalizedSpec, ctx: RenderContext): RenderResult {
  const eid = (id: string) => ctx.idPrefix + id;
  const direction = n.orientation === 'horizontal' ? 'RIGHT' : 'DOWN';
  const groupById = new Map(n.groups.map((g) => [g.id, g]));
  const layout = layoutGroupedCircuitFlow(
    {
      groups: n.groups.map((g) => ({ id: g.id, label: g.title })),
      nodes: n.nodes.map((x) => {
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
          groupId: x.groupId,
        };
      }),
      edges: n.edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind, label: e.label })),
    },
    { direction, edgeRouting: n.edgeRouting, origin: ctx.origin },
  );
  const warnings = [...n.warnings, ...layout.warnings];

  const nodes: FlowNode[] = [];
  for (const g of n.groups) {
    const box = layout.groupBoxes.get(g.id);
    if (!box) continue;
    nodes.push({
      id: eid(g.id),
      type: 'group',
      position: { x: box.x, y: box.y },
      width: box.width,
      height: box.height,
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
    const gid = src.groupId && groupById.has(src.groupId) ? src.groupId : undefined;
    const type: FlowNodeType = src.type ?? (src.role === 'annotation' ? 'comment' : 'process');
    if (gid) {
      const local = layout.memberLocalPositions.get(src.id);
      if (!local || !layout.groupBoxes.has(gid)) {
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
      const p = layout.freePositions.get(src.id);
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

  const nodeGroupOf = new Map<string, string | undefined>();
  for (const x of n.nodes) {
    nodeGroupOf.set(x.id, x.groupId && groupById.has(x.groupId) ? x.groupId : undefined);
  }
  const edges: FlowEdge[] = [];
  for (const e of n.edges) {
    if (!placedNodeIds.has(e.from) || !placedNodeIds.has(e.to)) {
      warnings.push(`连线 ${e.from} -> ${e.to} 端点未布局，跳过`);
      continue;
    }
    const fg = nodeGroupOf.get(e.from);
    const tg = nodeGroupOf.get(e.to);
    const inSameGroup = Boolean(fg && fg === tg);
    const key = `${e.from}|${e.to}|${e.kind}`;
    const plan = inSameGroup ? layout.innerEdgePlans.get(key) : layout.outerEdgePlans.get(key);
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
        ...(inSameGroup && routing === 'orthogonal' && plan?.waypoints ? { waypoints: plan.waypoints } : {}),
      },
    });
  }

  return { nodes, edges, warnings };
}
