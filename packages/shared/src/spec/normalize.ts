import { analyzeGraphTopology } from '../render/topology.js';
import { normalizeCodeLocationField, normalizeDetailItems, normalizeKeyRules } from '../node-detail.js';
import { diagramSpecSchema } from './spec-schema.js';
import type {
  DiagramSpec,
  Paradigm,
  SpecEdge,
  SpecEdgeKind,
  SpecEdgeRouting,
  SpecNode,
  SpecRole,
  SwimlaneOrientation,
} from './types.js';

export class SpecError extends Error {}

export interface NormalizedSpecGroup {
  id: string;
  title: string;
  label: string;
  summary?: string;
  collapsed: boolean;
  headerColor?: string;
}

export interface NormalizedSpec {
  paradigm: Paradigm;
  orientation: SwimlaneOrientation;
  edgeRouting: SpecEdgeRouting;
  adaptiveEdgeLabels: boolean;
  title?: string;
  lanes: Array<{ id: string; label: string }>;
  groups: NormalizedSpecGroup[];
  nodes: Array<SpecNode & { role: SpecRole; title: string; label: string }>;
  edges: Array<SpecEdge & { kind: SpecEdgeKind }>;
  mainOrder: string[];
  warnings: string[];
}

export function normalizeSpec(spec: DiagramSpec): NormalizedSpec {
  const parsed = diagramSpecSchema.safeParse(spec);
  if (!parsed.success) {
    throw new SpecError(`DiagramSpec 校验失败: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`).join('; ')}`);
  }
  const s = parsed.data;
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const n of s.nodes) {
    if (seen.has(n.id)) throw new SpecError(`节点 id 重复: ${n.id}`);
    seen.add(n.id);
  }
  const allEdges: Array<SpecEdge & { kind: SpecEdgeKind }> = s.edges.map((e) => ({ ...e, kind: e.kind ?? 'next' }));
  for (const e of allEdges) {
    if (!seen.has(e.from) || !seen.has(e.to)) throw new SpecError(`连线端点不存在: ${e.from} -> ${e.to}`);
  }

  let edges = allEdges;
  if (s.paradigm !== 'tree') {
    const dropped = edges.filter((e) => e.kind === 'tree');
    if (dropped.length > 0) {
      warnings.push(`非 tree 范式忽略 ${dropped.length} 条 tree 边`);
      edges = edges.filter((e) => e.kind !== 'tree');
    }
  }

  const orientation: SwimlaneOrientation = s.orientation ?? 'vertical';
  const edgeRouting: SpecEdgeRouting = s.edgeRouting ?? 'orthogonal';
  const adaptiveEdgeLabels = s.adaptiveEdgeLabels !== false;
  const rawGroups = s.groups ?? [];
  const hasNodeGroupId = s.nodes.some((n) => Boolean(n.groupId));
  if (s.paradigm !== 'circuit-flow' && (rawGroups.length > 0 || hasNodeGroupId)) {
    throw new SpecError(
      s.paradigm === 'swimlane'
        ? 'swimlane 范式请使用 lanes 划分区域，不支持 groups'
        : '当前仅 circuit-flow 范式支持 groups 分组',
    );
  }

  if (s.paradigm === 'circuit-flow') {
    for (const e of edges) {
      if (e.from === e.to) throw new SpecError(`circuit-flow 自环不被支持: ${e.from}`);
    }
    const groupIds = new Set<string>();
    const normalizedGroups: NormalizedSpecGroup[] = [];
    for (const g of rawGroups) {
      if (groupIds.has(g.id)) throw new SpecError(`分组 id 重复: ${g.id}`);
      if (seen.has(g.id)) throw new SpecError(`分组 id 与节点 id 冲突: ${g.id}`);
      groupIds.add(g.id);
      const title = g.title?.trim() || g.label!.trim();
      const summary = typeof g.summary === 'string' ? g.summary.trim() : '';
      const headerColor = typeof g.headerColor === 'string' ? g.headerColor.trim() : '';
      normalizedGroups.push({
        id: g.id,
        title,
        label: title,
        ...(summary ? { summary } : {}),
        collapsed: Boolean(g.collapsed),
        ...(headerColor ? { headerColor } : {}),
      });
    }
    if (normalizedGroups.length > 0 || hasNodeGroupId) {
      for (const n of s.nodes) {
        if (n.type === 'group') throw new SpecError(`使用 groups 时禁止在 nodes 中混用 type="group" 节点: ${n.id}`);
        if (n.groupId && !groupIds.has(n.groupId)) throw new SpecError(`节点 ${n.id} 的 groupId 不存在: ${n.groupId}`);
      }
    }
    const annIds = new Set<string>([
      ...s.nodes.filter((n) => n.attachTo).map((n) => n.id),
      ...edges.filter((e) => e.kind === 'annotate').map((e) => e.to),
    ]);
    const nodes: Array<SpecNode & { role: SpecRole; title: string; label: string }> = s.nodes.map((n) => {
      const role: SpecRole = annIds.has(n.id) ? 'annotation' : n.role ?? 'main';
      const title = n.title?.trim() || n.label!.trim();
      const content = n.content !== undefined ? n.content : n.description;
      const keyRules = normalizeKeyRules(n.keyRules);
      const detailItems = normalizeDetailItems(n.detailItems);
      const techDetail = typeof n.techDetail === 'string' ? n.techDetail.trim() : '';
      const sourceLocation = normalizeCodeLocationField(n.sourceLocation);
      const implLocation = normalizeCodeLocationField(n.implLocation);
      return {
        ...n,
        role,
        title,
        label: title,
        ...(content !== undefined ? { content } : {}),
        ...(keyRules.length > 0 ? { keyRules } : {}),
        ...(detailItems.length > 0 ? { detailItems } : {}),
        ...(techDetail ? { techDetail } : {}),
        ...(sourceLocation ? { sourceLocation } : {}),
        ...(implLocation ? { implLocation } : {}),
      };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const e of edges.filter((x) => x.kind === 'annotate')) {
      const target = byId.get(e.to)!;
      if (target.attachTo && target.attachTo !== e.from) throw new SpecError(`附注 ${e.to} 的 attachTo 与 annotate 边宿主不一致`);
      target.attachTo = e.from;
    }
    for (const n of nodes) {
      if (n.role !== 'annotation') continue;
      if (!n.attachTo) throw new SpecError(`附注 ${n.id} 缺少宿主`);
      const host = byId.get(n.attachTo);
      if (!host) throw new SpecError(`附注宿主不存在: ${n.attachTo}`);
      if (host.role === 'annotation') throw new SpecError(`附注宿主不能是附注节点: ${n.attachTo}`);
      if (normalizedGroups.length > 0) {
        if (!n.groupId && host.groupId) n.groupId = host.groupId;
        else if (n.groupId !== host.groupId) throw new SpecError(`附注 ${n.id} 的 groupId 与宿主 ${host.id} 不一致`);
      }
      if (!edges.some((e) => e.kind === 'annotate' && e.from === n.attachTo && e.to === n.id)) {
        edges.push({ from: n.attachTo, to: n.id, kind: 'annotate' });
      }
    }
    const nonEmptyGroups: NormalizedSpecGroup[] = [];
    if (normalizedGroups.length > 0) {
      const occupiedGroupIds = new Set(nodes.map((n) => n.groupId).filter((id): id is string => Boolean(id)));
      for (const g of normalizedGroups) {
        if (!occupiedGroupIds.has(g.id)) {
          warnings.push(`分组 ${g.id} 不包含任何节点，已跳过`);
          continue;
        }
        nonEmptyGroups.push(g);
      }
    }
    const topo = analyzeGraphTopology(nodes, edges);
    if (topo.backEdgeKeys.size > 0) warnings.push(`circuit-flow 检测到 ${topo.backEdgeKeys.size} 条非 loop 暗环，已按入口优先破环`);
    return {
      paradigm: s.paradigm,
      orientation,
      edgeRouting,
      adaptiveEdgeLabels,
      title: s.title,
      lanes: s.lanes ?? [],
      groups: nonEmptyGroups,
      nodes,
      edges,
      mainOrder: topo.topoOrder,
      warnings,
    };
  }

  const annIds = new Set<string>([
    ...s.nodes.filter((n) => n.attachTo).map((n) => n.id),
    ...edges.filter((e) => e.kind === 'annotate').map((e) => e.to),
  ]);
  const branchIds = new Set(edges.filter((e) => e.kind === 'branch').map((e) => e.to));
  const nodes: Array<SpecNode & { role: SpecRole; title: string; label: string }> = s.nodes.map((n) => {
    const isAnn = annIds.has(n.id);
    const isBranch = branchIds.has(n.id);
    if (isAnn && isBranch) throw new SpecError(`节点 ${n.id} 同时被推断为附注与分支`);
    const role: SpecRole = isAnn ? 'annotation' : isBranch ? 'branch' : 'main';
    if (n.role && n.role !== role) throw new SpecError(`节点 ${n.id} 显式 role 与推断冲突`);
    const title = n.title?.trim() || n.label!.trim();
    const content = n.content !== undefined ? n.content : n.description;
    const keyRules = normalizeKeyRules(n.keyRules);
    const detailItems = normalizeDetailItems(n.detailItems);
    const techDetail = typeof n.techDetail === 'string' ? n.techDetail.trim() : '';
    const sourceLocation = normalizeCodeLocationField(n.sourceLocation);
    const implLocation = normalizeCodeLocationField(n.implLocation);
    return {
      ...n,
      role,
      title,
      label: title,
      ...(content !== undefined ? { content } : {}),
      ...(keyRules.length > 0 ? { keyRules } : {}),
      ...(detailItems.length > 0 ? { detailItems } : {}),
      ...(techDetail ? { techDetail } : {}),
      ...(sourceLocation ? { sourceLocation } : {}),
      ...(implLocation ? { implLocation } : {}),
    };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const explicit = new Map(s.nodes.map((n) => [n.id, n.role]));
  const queue = nodes.filter((n) => n.role === 'branch').map((n) => n.id);
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const e of edges) {
      if (e.from !== id || (e.kind !== 'next' && e.kind !== 'branch' && e.kind !== 'tree')) continue;
      const target = byId.get(e.to)!;
      if (target.role !== 'main') continue;
      if (explicit.get(target.id) === 'main') continue;
      target.role = 'branch';
      queue.push(target.id);
    }
  }

  for (const e of edges.filter((x) => x.kind === 'annotate')) {
    const target = byId.get(e.to)!;
    if (target.attachTo && target.attachTo !== e.from) throw new SpecError(`附注 ${e.to} 的 attachTo 与 annotate 边宿主不一致`);
    target.attachTo = e.from;
  }
  const allowBranchAnnot = s.paradigm === 'swimlane' || s.paradigm === 'tree';
  for (const n of nodes) {
    if (n.role !== 'annotation') continue;
    if (!n.attachTo) throw new SpecError(`附注 ${n.id} 缺少宿主`);
    const host = byId.get(n.attachTo);
    if (!host) throw new SpecError(`附注宿主不存在: ${n.attachTo}`);
    if (host.role === 'annotation' || (!allowBranchAnnot && host.role !== 'main')) {
      throw new SpecError(`附注宿主必须是主干节点: ${n.attachTo}`);
    }
    if (!edges.some((e) => e.kind === 'annotate' && e.from === n.attachTo && e.to === n.id)) {
      edges.push({ from: n.attachTo, to: n.id, kind: 'annotate' });
    }
  }

  if (s.paradigm === 'tiered-dag') {
    if (nodes.some((n) => n.role !== 'main')) throw new SpecError(`${s.paradigm} 范式不允许附注或分支节点`);
    if (edges.some((e) => e.kind !== 'next')) throw new SpecError(`${s.paradigm} 范式仅接受 kind=next 的边`);
  }

  if (s.paradigm === 'swimlane') {
    const laneIds = new Set((s.lanes ?? []).map((l) => l.id));
    for (const n of nodes) {
      if (n.role === 'annotation') n.laneId = n.laneId ?? byId.get(n.attachTo!)!.laneId;
      if (!n.laneId || !laneIds.has(n.laneId)) throw new SpecError(`swimlane 节点 ${n.id} 缺少合法 laneId`);
    }
  }

  if (s.paradigm === 'tree') {
    for (const e of edges) {
      if (e.from === e.to) throw new SpecError(`tree 自环不被支持: ${e.from}`);
    }
  }

  const mainOrder = nodes.filter((n) => n.role === 'main').map((n) => n.id);
  const order = new Map<string, number>(mainOrder.map((id, i) => [id, i]));
  const anchor = (id: string, visited: Set<string>): number => {
    if (visited.has(id)) throw new SpecError(`branch 锚定存在环: ${id}`);
    visited.add(id);
    const inc = edges.find((e) => e.kind === 'branch' && e.to === id);
    if (!inc) return order.get(id) ?? -1;
    const from = byId.get(inc.from)!;
    return from.role === 'branch' ? anchor(from.id, visited) : order.get(from.id) ?? -1;
  };
  for (const n of nodes) if (n.role === 'branch') order.set(n.id, anchor(n.id, new Set()));
  for (const e of edges.filter((x) => x.kind === 'loop')) {
    const a = order.get(e.from);
    const b = order.get(e.to);
    if (a === undefined || b === undefined) throw new SpecError(`loop 边端点必须是主干或分支: ${e.from} -> ${e.to}`);
    if (s.paradigm === 'swimlane' || s.paradigm === 'tree') continue;
    if (b >= a) throw new SpecError(`loop 边必须指向拓扑序更早的节点: ${e.from} -> ${e.to}`);
  }
  for (const e of edges.filter((x) => x.kind === 'jump')) {
    const from = byId.get(e.from)!;
    const to = byId.get(e.to)!;
    if (s.paradigm === 'swimlane' || s.paradigm === 'tree') {
      if (from.role === 'annotation' || to.role === 'annotation') {
        throw new SpecError(`jump 边端点不能是附注节点: ${e.from} -> ${e.to}`);
      }
      continue;
    }
    if (from.role !== 'main' || to.role !== 'main') throw new SpecError(`jump 边端点必须是主干节点: ${e.from} -> ${e.to}`);
    const a = order.get(e.from);
    const b = order.get(e.to);
    if (a === undefined || b === undefined || b <= a) throw new SpecError(`jump 边必须指向拓扑序更晚的主干节点: ${e.from} -> ${e.to}`);
  }

  if (s.paradigm === 'tiered-dag') {
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      const list = adj.get(e.from) ?? [];
      list.push(e.to);
      adj.set(e.from, list);
    }
    const state = new Map<string, number>();
    const dfs = (id: string) => {
      if (state.get(id) === 1) throw new SpecError('tiered-dag 存在环');
      if (state.get(id) === 2) return;
      state.set(id, 1);
      for (const next of adj.get(id) ?? []) dfs(next);
      state.set(id, 2);
    };
    for (const n of nodes) dfs(n.id);
  }

  return {
    paradigm: s.paradigm,
    orientation,
    edgeRouting,
    adaptiveEdgeLabels,
    title: s.title,
    lanes: s.lanes ?? [],
    groups: [],
    nodes,
    edges,
    mainOrder,
    warnings,
  };
}
