import { getDefaultNodeSize, toNodeTextFields } from '../node-registry.js';
import type { NormalizedSpec } from '../spec/normalize.js';
import type { SpecNode } from '../spec/types.js';
import type { FlowEdge, FlowNode, FlowNodeType } from '../types.js';
import { ANNOT_GAP, BRANCH_VGAP, GRID_COL_GAP, LANE_HEADER, LANE_PAD, MAIN_GAP, PARALLEL_TRACK_SPACING } from './constants.js';
import { computeEdgeLabelGapRequirement } from '../edge-label-layout.js';
import { computeCorridorBudget } from './parallel-track-router.js';
import { analyzeGraphTopology } from './topology.js';
import { flipHandleId } from './transpose.js';
import type { RenderContext, RenderResult } from './types.js';

type Box = { x: number; y: number; width: number; height: number };

const VERT_LANE_HEADER = 36;
const HORIZ_MAIN_START = LANE_HEADER + 24;
const VERT_MAIN_START = VERT_LANE_HEADER + 24;
const EARLY_EXIT_RE = /失败|异常|驳回|报错|拒绝|拦截|超时|非法|跳过|缺口|终止|熔断|降级|限额|退出|不通过|未授权|不足|throw|error|fail|reject|abort|denied|invalid/i;

function isEarlyExitTitle(title: string): boolean {
  const t = title.trim();
  return t.length > 0 && (EARLY_EXIT_RE.test(t) || /\breturn\b/i.test(t));
}

function sizeOfNode(node: SpecNode & { role: string }): { width: number; height: number } {
  return getDefaultNodeSize(node.type ?? (node.role === 'annotation' ? 'comment' : 'process'));
}

export function renderSwimlane(n: NormalizedSpec, ctx: RenderContext): RenderResult {
  const laneOf = new Map(n.nodes.map((x) => [x.id, x.laneId!]));
  const bizLanes = new Set(n.nodes.filter((x) => x.role !== 'annotation').map((x) => laneOf.get(x.id)));
  if (n.orientation === 'horizontal' && bizLanes.size <= 1) return renderHorizontalTrunk(n, ctx);
  return renderCrossLaneDirectional(n, ctx);
}

function renderHorizontalTrunk(n: NormalizedSpec, ctx: RenderContext): RenderResult {
  const warnings = [...n.warnings];
  const eid = (id: string) => ctx.idPrefix + id;
  const nodeOf = (id: string) => n.nodes.find((x) => x.id === id)!;
  const laneOf = new Map(n.nodes.map((x) => [x.id, x.laneId!]));

  const fixedOf = (id: string): Box | undefined => {
    const f = ctx.fixed.get(id);
    return f ? { x: f.position.x, y: f.position.y, width: f.width, height: f.height } : undefined;
  };
  const sizeOf = (id: string) => sizeOfNode(nodeOf(id));
  const boxOf = (id: string): Box => {
    const f = fixedOf(id);
    if (f) return f;
    const s = sizeOf(id);
    return { x: 0, y: 0, width: s.width, height: s.height };
  };

  const pos = new Map<string, Box>();
  const mains = n.mainOrder.map(nodeOf);
  const branches = n.nodes.filter((x) => x.role === 'branch');
  const flowsBackToTrunk = (id: string) => n.edges.some(
    (e) => e.from === id && (e.kind === 'next' || e.kind === 'loop') && nodeOf(e.to).role === 'main',
  );
  const mergeBranches = branches.filter((b) => flowsBackToTrunk(b.id));
  const endBranches = branches.filter((b) => !flowsBackToTrunk(b.id));

  const topBand = mergeBranches.length > 0
    ? Math.max(...mergeBranches.map((b) => boxOf(b.id).height)) + BRANCH_VGAP
    : 0;
  const mainTop = LANE_PAD + topBand;

  let cursor = LANE_PAD;
  const mainHeight = Math.max(0, ...mains.map((m) => boxOf(m.id).height));
  for (const m of mains) {
    const f = fixedOf(m.id);
    const box = boxOf(m.id);
    const x = f ? f.x : cursor;
    pos.set(m.id, { x, y: f ? f.y : mainTop + (mainHeight - box.height) / 2, width: box.width, height: box.height });
    cursor = x + box.width + MAIN_GAP;
  }
  const mainBottom = mainTop + mainHeight;

  const branchAnchorX = (id: string, width: number): number => {
    const src = n.edges.find((e) => e.kind === 'branch' && e.to === id);
    const host = src ? pos.get(src.from) : undefined;
    if (!host) return LANE_PAD;
    return host.x + (host.width - width) / 2;
  };
  for (const b of mergeBranches) {
    const f = fixedOf(b.id);
    const box = boxOf(b.id);
    pos.set(b.id, {
      x: f ? f.x : branchAnchorX(b.id, box.width),
      y: f ? f.y : LANE_PAD,
      width: box.width,
      height: box.height,
    });
  }
  for (const b of endBranches) {
    const f = fixedOf(b.id);
    const box = boxOf(b.id);
    pos.set(b.id, {
      x: f ? f.x : branchAnchorX(b.id, box.width),
      y: f ? f.y : mainBottom + BRANCH_VGAP,
      width: box.width,
      height: box.height,
    });
  }

  const overlaps = (a: Box, b: Box) =>
    a.x < b.x + b.width + ANNOT_GAP && b.x < a.x + a.width + ANNOT_GAP
    && a.y < b.y + b.height + ANNOT_GAP && b.y < a.y + a.height + ANNOT_GAP;
  for (const lane of n.lanes) {
    const annots = n.nodes.filter((x) => x.role === 'annotation' && laneOf.get(x.id) === lane.id);
    const ordered = [...annots].sort((a, b) => (pos.get(a.attachTo!)?.x ?? 0) - (pos.get(b.attachTo!)?.x ?? 0));
    const taken: Box[] = n.nodes
      .filter((x) => x.role !== 'annotation' && laneOf.get(x.id) === lane.id)
      .map((x) => pos.get(x.id))
      .filter((b): b is Box => Boolean(b));
    for (const a of ordered) {
      const f = fixedOf(a.id);
      if (f) {
        pos.set(a.id, f);
        taken.push(f);
        continue;
      }
      const host = pos.get(a.attachTo!);
      if (!host) {
        warnings.push(`附注 ${a.id} 的宿主 ${a.attachTo} 未参与布局，跳过`);
        continue;
      }
      const s = sizeOf(a.id);
      const x = host.x + (host.width - s.width) / 2;
      let y = LANE_PAD;
      let guard = 0;
      while (taken.some((p) => overlaps({ x, y, width: s.width, height: s.height }, p)) && guard++ < 200) {
        y += s.height + ANNOT_GAP;
      }
      const placed = { x, y, width: s.width, height: s.height };
      taken.push(placed);
      pos.set(a.id, placed);
    }
  }

  for (const src of n.nodes) {
    if (!pos.has(src.id)) warnings.push(`节点 ${src.id} 未参与布局，跳过`);
  }

  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  const poolId = eid('pool');
  let frameY = LANE_HEADER;
  let poolW = 800;

  for (const lane of n.lanes) {
    const members = n.nodes.filter((x) => x.laneId === lane.id);
    let right = 0;
    let bottom = 0;
    for (const m of members) {
      const p = pos.get(m.id);
      if (!p) continue;
      right = Math.max(right, p.x + p.width);
      bottom = Math.max(bottom, p.y + p.height);
    }
    const kept = ctx.laneSizes.get(lane.id);
    const width = Math.max(800, right + LANE_PAD, kept?.width ?? 0);
    const height = Math.max(200, bottom + LANE_PAD, kept?.height ?? 0);
    poolW = Math.max(poolW, width);
    nodes.push({
      id: eid(lane.id),
      type: 'lane',
      parentId: poolId,
      extent: 'parent',
      position: { x: 0, y: frameY },
      width,
      height,
      data: { label: lane.label, type: 'lane', laneTitle: lane.label },
    });
    for (const m of members) {
      const p = pos.get(m.id);
      if (!p) continue;
      const type: FlowNodeType = m.type ?? (m.role === 'annotation' ? 'comment' : 'process');
      nodes.push({
        id: eid(m.id),
        type,
        parentId: eid(lane.id),
        extent: 'parent',
        position: { x: p.x, y: p.y },
        width: p.width,
        height: p.height,
        data: {
          ...toNodeTextFields(m),
          type,
          role: m.role,
          ...(m.attachTo ? { attachTo: eid(m.attachTo) } : {}),
        },
      });
    }
    frameY += height;
  }

  let poolY = ctx.origin.y;
  let poolX = ctx.origin.x;
  if (ctx.poolPosition) {
    poolX = ctx.poolPosition.x;
    poolY = ctx.poolPosition.y;
  } else if (ctx.obstacles.size > 0) {
    const bottom = Math.max(...[...ctx.obstacles.values()].map((f) => f.position.y + f.height));
    if (bottom + MAIN_GAP > poolY) {
      poolY = bottom + MAIN_GAP;
      warnings.push(`新骨架池下移至 y=${poolY} 避让人工保留容器`);
    }
  }
  nodes.unshift({
    id: poolId,
    type: 'pool',
    position: { x: poolX, y: poolY },
    width: poolW,
    height: frameY,
    data: {
      label: n.title ?? '业务泳道池',
      type: 'pool',
      orientation: 'horizontal',
      laneOrder: n.lanes.map((l) => eid(l.id)),
      headerSize: LANE_HEADER,
    },
  });

  const laneIndex = new Map(n.lanes.map((l, i) => [l.id, i]));
  for (const e of n.edges) {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) {
      warnings.push(`连线 ${e.from} -> ${e.to} 端点未布局，跳过`);
      continue;
    }
    const ai = laneIndex.get(laneOf.get(e.from)!) ?? 0;
    const bi = laneIndex.get(laneOf.get(e.to)!) ?? 0;
    let sourceHandle: string;
    let targetHandle: string;
    if (ai === bi) {
      if (b.x >= a.x + a.width) {
        sourceHandle = 'right';
        targetHandle = 'left';
      } else if (b.y >= a.y + a.height) {
        sourceHandle = 'bottom';
        targetHandle = 'top';
      } else {
        sourceHandle = 'top';
        targetHandle = 'bottom';
      }
    } else if (bi > ai) {
      sourceHandle = 'bottom';
      targetHandle = 'top';
    } else {
      sourceHandle = 'top';
      targetHandle = 'bottom';
    }
    edges.push({
      id: `${ctx.idPrefix}e-${e.from}-${e.to}-${e.kind}`,
      source: eid(e.from),
      target: eid(e.to),
      type: 'orthogonal',
      sourceHandle,
      targetHandle,
      data: { kind: e.kind, ...(e.label ? { label: e.label } : {}) },
    });
  }
  return { nodes, edges, warnings };
}

function renderCrossLaneDirectional(n: NormalizedSpec, ctx: RenderContext): RenderResult {
  const warnings = [...n.warnings];
  const eid = (id: string) => ctx.idPrefix + id;
  const isHoriz = n.orientation === 'horizontal';
  const poolId = eid('pool');
  const nodeById = new Map(n.nodes.map((x) => [x.id, x]));
  const topo = analyzeGraphTopology(n.nodes, n.edges);
  const { bizNodes, annotNodes: annots, backEdgeKeys: backEdges, layerOf } = topo;
  if (backEdges.size > 0) warnings.push(`swimlane 检测到 ${backEdges.size} 条非 loop 环回边，已破环分层`);

  const fixedOf = (id: string): Box | undefined => {
    const f = ctx.fixed.get(id);
    return f ? { x: f.position.x, y: f.position.y, width: f.width, height: f.height } : undefined;
  };
  const boxOf = (id: string): Box => {
    const f = fixedOf(id);
    if (f) return f;
    const s = sizeOfNode(nodeById.get(id)!);
    return { x: 0, y: 0, width: s.width, height: s.height };
  };
  const mainSpanOf = (b: { width: number; height: number }) => (isHoriz ? b.width : b.height);
  const crossSpanOf = (b: { width: number; height: number }) => (isHoriz ? b.height : b.width);

  const bizIdSet = new Set(bizNodes.map((b) => b.id));
  const outEdges = new Map<string, Array<{ to: string; kind: string }>>();
  const incomingSources = new Map<string, string[]>();
  const hasAnyLoopOrBackOut = new Set<string>();
  for (const id of bizIdSet) {
    outEdges.set(id, []);
    incomingSources.set(id, []);
  }
  for (const e of n.edges) {
    if (!bizIdSet.has(e.from) || !bizIdSet.has(e.to)) continue;
    const key = `${e.from}|${e.to}|${e.kind}`;
    if (e.kind === 'loop' || backEdges.has(key)) {
      hasAnyLoopOrBackOut.add(e.from);
      continue;
    }
    const list = outEdges.get(e.from)!;
    if (!list.some((x) => x.to === e.to && x.kind === e.kind)) list.push({ to: e.to, kind: e.kind });
    incomingSources.get(e.to)!.push(e.from);
  }

  const collectSameLaneTerminalChain = (parentId: string, startId: string): string[] | null => {
    const parentLane = nodeById.get(parentId)?.laneId;
    const chain: string[] = [];
    const seen = new Set<string>([parentId]);
    let cur: string | undefined = startId;
    let prev = parentId;
    while (cur) {
      if (seen.has(cur)) return null;
      const curNode = nodeById.get(cur);
      if (!curNode || curNode.role === 'annotation' || curNode.laneId !== parentLane) return null;
      if (fixedOf(cur) || hasAnyLoopOrBackOut.has(cur)) return null;
      const ins = incomingSources.get(cur) ?? [];
      if (ins.length === 0 || !ins.every((p) => p === prev)) return null;
      const outs: Array<{ to: string; kind: string }> = outEdges.get(cur) ?? [];
      if (outs.length > 1) return null;
      seen.add(cur);
      chain.push(cur);
      prev = cur;
      cur = outs[0]?.to;
    }
    return chain.length > 0 ? chain : null;
  };

  type SideWingSpec = { chain: string[]; sideDir: 1 | -1; edgeKind: string };
  const laneIndex = new Map(n.lanes.map((l, i) => [l.id, i]));
  const sideWingsByHost = new Map<string, SideWingSpec[]>();
  const sideWingNodeIds = new Set<string>();
  const sideWingEdges = new Set<string>();

  for (const u of bizNodes) {
    const outs = outEdges.get(u.id) ?? [];
    if (outs.length < 2) continue;
    const uniqueTargets = new Map<string, string>();
    for (const o of outs) {
      if (!uniqueTargets.has(o.to) || o.kind !== 'branch') uniqueTargets.set(o.to, o.kind);
    }
    if (uniqueTargets.size < 2) continue;

    const uLaneIdx = laneIndex.get(u.laneId!) ?? 0;
    const entries = [...uniqueTargets.entries()].map(([to, kind]) => {
      const targetNode = nodeById.get(to)!;
      const chain = targetNode.earlyExit === false ? null : collectSameLaneTerminalChain(u.id, to);
      const title = targetNode.title ?? targetNode.label ?? '';
      const explicitExit = targetNode.earlyExit === true || isEarlyExitTitle(title);
      return { to, kind, chain, explicitExit, optOut: targetNode.earlyExit === false };
    });

    const hasContinuingEdge = entries.some((item) => !item.chain && !item.explicitExit);
    const hasNonBranchMain = entries.some((item) => item.kind !== 'branch' && !item.explicitExit);
    const sideCandidates: Array<{ to: string; kind: string; chain: string[] }> = [];
    const mainCandidates: string[] = [];

    for (const item of entries) {
      const branchLeaf = item.kind === 'branch' && (hasContinuingEdge || hasNonBranchMain);
      if (item.chain && !item.optOut && (item.explicitExit || branchLeaf)) {
        sideCandidates.push({ to: item.to, kind: item.kind, chain: item.chain });
      } else {
        mainCandidates.push(item.to);
      }
    }

    if (mainCandidates.length >= 1 && sideCandidates.length >= 1) {
      const crossDirs = new Set(
        mainCandidates
          .map((t) => laneIndex.get(nodeById.get(t)?.laneId ?? '') ?? uLaneIdx)
          .filter((idx) => idx !== uLaneIdx)
          .map((idx) => (idx > uLaneIdx ? 1 : -1)),
      );
      const wings: SideWingSpec[] = sideCandidates.map((cand, idx) => {
        const defaultDir: 1 | -1 = idx === 1 ? -1 : 1;
        const sideDir: 1 | -1 =
          sideCandidates.length === 1 && crossDirs.size === 1 && crossDirs.has(1) ? -1 : defaultDir;
        for (const nid of cand.chain) sideWingNodeIds.add(nid);
        sideWingEdges.add(`${u.id}|${cand.to}|${cand.kind}`);
        return { chain: cand.chain, sideDir, edgeKind: cand.kind };
      });
      sideWingsByHost.set(u.id, wings);
    }
  }

  const maxLayer = bizNodes.reduce(
    (m, b) => (sideWingNodeIds.has(b.id) ? m : Math.max(m, layerOf.get(b.id) ?? 0)),
    0,
  );
  const layerMaxMain = new Map<number, number>();
  for (const b of bizNodes) {
    if (sideWingNodeIds.has(b.id)) continue;
    const l = layerOf.get(b.id) ?? 0;
    layerMaxMain.set(l, Math.max(layerMaxMain.get(l) ?? 0, mainSpanOf(boxOf(b.id))));
    const wings = sideWingsByHost.get(b.id);
    if (wings) {
      for (const w of wings) {
        const headSpan = mainSpanOf(boxOf(w.chain[0]));
        layerMaxMain.set(l, Math.max(layerMaxMain.get(l) ?? 0, headSpan));
      }
    }
  }
  const layerStart = new Map<number, number>();
  const mainAxis: 'vertical' | 'horizontal' = isHoriz ? 'horizontal' : 'vertical';
  const crossAxis: 'vertical' | 'horizontal' = isHoriz ? 'vertical' : 'horizontal';
  const adaptiveEdgeLabels = n.adaptiveEdgeLabels !== false;
  const formattedLabels = new Map<string, string>();
  const layerGapCount = new Map<number, number>();
  const layerGapLabel = new Map<number, number>();
  const sideLabelGapByEdge = new Map<string, number>();

  for (const e of n.edges) {
    const key = `${e.from}|${e.to}|${e.kind}`;
    const srcLayer = layerOf.get(e.from);
    const dstLayer = layerOf.get(e.to);
    const isSide = sideWingEdges.has(key) || e.kind === 'annotate';
    if (e.label) {
      if (adaptiveEdgeLabels) {
        const req = computeEdgeLabelGapRequirement(e.label, isSide ? crossAxis : mainAxis);
        formattedLabels.set(key, req.text);
        if (isSide) {
          sideLabelGapByEdge.set(key, req.requiredSpan);
        } else if (srcLayer !== undefined && dstLayer !== undefined && dstLayer > srcLayer) {
          for (let l = srcLayer; l < dstLayer; l++) {
            layerGapLabel.set(l, Math.max(layerGapLabel.get(l) ?? 0, req.requiredSpan));
          }
        }
      } else {
        formattedLabels.set(key, e.label);
      }
    }
    if (!isSide && e.kind !== 'loop' && !backEdges.has(key) && srcLayer !== undefined && dstLayer !== undefined && dstLayer > srcLayer) {
      for (let l = srcLayer; l < dstLayer; l++) {
        layerGapCount.set(l, (layerGapCount.get(l) ?? 0) + 1);
      }
    }
  }

  let mainCursor = isHoriz ? HORIZ_MAIN_START : VERT_MAIN_START;
  for (let l = 0; l <= maxLayer; l++) {
    layerStart.set(l, mainCursor);
    const gap = computeCorridorBudget(layerGapCount.get(l) ?? 1, layerGapLabel.get(l) ?? 0, MAIN_GAP, PARALLEL_TRACK_SPACING);
    mainCursor += (layerMaxMain.get(l) ?? 0) + gap;
  }

  const pos = new Map<string, Box>();
  const laneDims = new Map<string, { width: number; height: number }>();
  type RelBox = { main: number; cross: number; mainSpan: number; crossSpan: number; w: number; h: number };
  const overlapsRel = (a: RelBox, b: RelBox) =>
    a.cross < b.cross + b.crossSpan + ANNOT_GAP &&
    b.cross < a.cross + a.crossSpan + ANNOT_GAP &&
    a.main < b.main + b.mainSpan + ANNOT_GAP &&
    b.main < a.main + a.mainSpan + ANNOT_GAP;
  const toRel = (b: Box): RelBox => ({
    main: isHoriz ? b.x : b.y,
    cross: isHoriz ? b.y : b.x,
    mainSpan: isHoriz ? b.width : b.height,
    crossSpan: isHoriz ? b.height : b.width,
    w: b.width,
    h: b.height,
  });
  const toPhys = (r: RelBox, crossOffset: number): Box =>
    isHoriz
      ? { x: r.main, y: r.cross + crossOffset, width: r.w, height: r.h }
      : { x: r.cross + crossOffset, y: r.main, width: r.w, height: r.h };

  const minMainBound = Math.round(LANE_PAD / 2);

  for (const lane of n.lanes) {
    const laneBiz = bizNodes.filter((x) => x.laneId === lane.id);
    const buckets = new Map<number, Array<SpecNode & { role: string }>>();
    for (const b of laneBiz) {
      if (sideWingNodeIds.has(b.id)) continue;
      const l = layerOf.get(b.id) ?? 0;
      buckets.set(l, [...(buckets.get(l) ?? []), b]);
    }
    const crossGap = isHoriz ? BRANCH_VGAP : GRID_COL_GAP;
    const laneFixedBoxes: Box[] = [];
    for (const b of laneBiz) {
      const f = fixedOf(b.id);
      if (f) {
        pos.set(b.id, f);
        laneFixedBoxes.push(f);
      }
    }

    const unfixedRel = new Map<string, RelBox>();
    const takenRel: RelBox[] = [];

    for (const [l, items] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
      const unfixed = items.filter((it) => !fixedOf(it.id));
      if (unfixed.length === 0) continue;
      const boxes = unfixed.map((it) => ({ id: it.id, box: boxOf(it.id) }));
      const totalCross = boxes.reduce((acc, it) => acc + crossSpanOf(it.box), 0) + crossGap * (boxes.length - 1);
      let crossCursor = -totalCross / 2;
      const mStart = layerStart.get(l)!;
      const layerSpan = layerMaxMain.get(l) ?? 0;
      for (const it of boxes) {
        const w = it.box.width;
        const h = it.box.height;
        const mSpan = mainSpanOf(it.box);
        const cSpan = crossSpanOf(it.box);
        const alignedMain = mStart + Math.max(0, (layerSpan - mSpan) / 2);
        const rb: RelBox = { main: alignedMain, cross: crossCursor, mainSpan: mSpan, crossSpan: cSpan, w, h };
        unfixedRel.set(it.id, rb);
        takenRel.push(rb);
        crossCursor += cSpan + crossGap;
      }
    }

    for (const u of laneBiz) {
      const wings = sideWingsByHost.get(u.id);
      if (!wings) continue;
      const hostFixed = fixedOf(u.id);
      const hostRel = unfixedRel.get(u.id) ?? (hostFixed ? toRel(hostFixed) : undefined);
      if (!hostRel) continue;
      const hostCenterMain = hostRel.main + hostRel.mainSpan / 2;

      for (const wing of wings) {
        const wingItems = wing.chain.map((id) => ({ id, box: boxOf(id) }));
        const maxWingCross = Math.max(...wingItems.map((it) => crossSpanOf(it.box)));
        const headSpanMain = mainSpanOf(wingItems[0].box);
        const headStartMain = Math.max(minMainBound, hostCenterMain - headSpanMain / 2);

        const wingKey = `${u.id}|${wing.chain[0]}|${wing.edgeKind}`;
        const wingCrossGap = Math.max(crossGap, sideLabelGapByEdge.get(wingKey) ?? 0);
        const buildChainCandidates = (sideDir: 1 | -1, stepExtra: number): RelBox[] => {
          const baseCross =
            sideDir > 0
              ? hostRel.cross + hostRel.crossSpan + wingCrossGap + stepExtra
              : hostRel.cross - wingCrossGap - maxWingCross - stepExtra;
          let m = headStartMain;
          return wingItems.map((it) => {
            const cSpan = crossSpanOf(it.box);
            const mSpan = mainSpanOf(it.box);
            const rb: RelBox = {
              main: m,
              cross: baseCross + (maxWingCross - cSpan) / 2,
              mainSpan: mSpan,
              crossSpan: cSpan,
              w: it.box.width,
              h: it.box.height,
            };
            m += mSpan + MAIN_GAP;
            return rb;
          });
        };

        const fits = (cands: RelBox[]) => cands.every((c) => !takenRel.some((t) => overlapsRel(c, t)));
        let placedChain = buildChainCandidates(wing.sideDir, 0);
        if (!fits(placedChain)) {
          const oppositeDir: 1 | -1 = wing.sideDir === 1 ? -1 : 1;
          const oppChain = buildChainCandidates(oppositeDir, 0);
          if (fits(oppChain)) {
            placedChain = oppChain;
          } else {
            let guard = 1;
            while (!fits(placedChain) && guard <= 40) {
              placedChain = buildChainCandidates(wing.sideDir, guard * (maxWingCross + ANNOT_GAP));
              guard++;
            }
          }
        }
        placedChain.forEach((rb, idx) => {
          unfixedRel.set(wingItems[idx].id, rb);
          takenRel.push(rb);
        });
      }
    }

    const laneAnnots = annots
      .filter((a) => a.laneId === lane.id)
      .sort((a, b) => {
        const ha = unfixedRel.get(a.attachTo!) ?? (fixedOf(a.attachTo!) ? toRel(fixedOf(a.attachTo!)!) : undefined);
        const hb = unfixedRel.get(b.attachTo!) ?? (fixedOf(b.attachTo!) ? toRel(fixedOf(b.attachTo!)!) : undefined);
        return (ha?.main ?? 0) - (hb?.main ?? 0);
      });

    for (const a of laneAnnots) {
      const f = fixedOf(a.id);
      if (f) {
        pos.set(a.id, f);
        laneFixedBoxes.push(f);
        continue;
      }
      const hostFixed = a.attachTo ? fixedOf(a.attachTo) : undefined;
      const hostRel = (a.attachTo ? unfixedRel.get(a.attachTo) : undefined) ?? (hostFixed ? toRel(hostFixed) : undefined);
      const s = sizeOfNode(a);
      const mSpan = mainSpanOf(s);
      const cSpan = crossSpanOf(s);
      const hostCenterMain = hostRel
        ? hostRel.main + hostRel.mainSpan / 2
        : (isHoriz ? HORIZ_MAIN_START : VERT_MAIN_START) + mSpan / 2;
      const preferredMain = Math.max(minMainBound, hostCenterMain - mSpan / 2);

      const hostCenterCross = hostRel ? hostRel.cross + hostRel.crossSpan / 2 : 0;
      const primaryDir: 1 | -1 = hostRel && hostCenterCross < -2 ? -1 : 1;
      const secondaryDir: 1 | -1 = primaryDir === 1 ? -1 : 1;

      const crossForDir = (dir: 1 | -1, extra: number) => {
        if (!hostRel) return dir > 0 ? extra : -cSpan - extra;
        return dir > 0
          ? hostRel.cross + hostRel.crossSpan + crossGap + extra
          : hostRel.cross - crossGap - cSpan - extra;
      };

      const makeBox = (m: number, c: number): RelBox => ({
        main: m,
        cross: c,
        mainSpan: mSpan,
        crossSpan: cSpan,
        w: s.width,
        h: s.height,
      });

      const annotGapStep = cSpan + ANNOT_GAP;
      let chosen = makeBox(preferredMain, crossForDir(primaryDir, 0));
      if (takenRel.some((b) => overlapsRel(chosen, b))) {
        const alt = makeBox(preferredMain, crossForDir(secondaryDir, 0));
        if (!takenRel.some((b) => overlapsRel(alt, b))) {
          chosen = alt;
        } else {
          let solved = false;
          for (let step = 1; step <= 8 && !solved; step++) {
            for (const dir of [primaryDir, secondaryDir]) {
              const cand = makeBox(preferredMain, crossForDir(dir, step * annotGapStep));
              if (!takenRel.some((b) => overlapsRel(cand, b))) {
                chosen = cand;
                solved = true;
                break;
              }
            }
          }
          let guard = 1;
          while (!solved && guard++ <= 200) {
            const cand = makeBox(preferredMain + guard * (mSpan + ANNOT_GAP), crossForDir(primaryDir, 0));
            if (!takenRel.some((b) => overlapsRel(cand, b))) {
              chosen = cand;
              solved = true;
            }
          }
        }
      }
      unfixedRel.set(a.id, chosen);
      takenRel.push(chosen);
    }

    let minRelCross = Infinity;
    let maxRelCross = -Infinity;
    for (const rb of unfixedRel.values()) {
      minRelCross = Math.min(minRelCross, rb.cross);
      maxRelCross = Math.max(maxRelCross, rb.cross + rb.crossSpan);
    }
    const kept = ctx.laneSizes.get(lane.id);
    const minLaneCross = isHoriz ? 200 : 240;
    const keptCross = isHoriz ? kept?.height : kept?.width;
    const relContentSpan = Number.isFinite(minRelCross) ? maxRelCross - minRelCross : 0;
    const targetCrossSpan = Math.max(minLaneCross, relContentSpan + LANE_PAD * 2, keptCross ?? 0);
    const crossShift = Number.isFinite(minRelCross)
      ? Math.max(LANE_PAD - minRelCross, (targetCrossSpan - (minRelCross + maxRelCross)) / 2)
      : LANE_PAD;

    const overlapsPhys = (a: Box, b: Box) =>
      a.x < b.x + b.width + ANNOT_GAP &&
      b.x < a.x + a.width + ANNOT_GAP &&
      a.y < b.y + b.height + ANNOT_GAP &&
      b.y < a.y + a.height + ANNOT_GAP;
    const placedPhys: Box[] = [...laneFixedBoxes];
    for (const [id, rb] of unfixedRel) {
      let cand = toPhys(rb, crossShift);
      if (laneFixedBoxes.length > 0) {
        let guard = 0;
        while (placedPhys.some((fb) => overlapsPhys(cand, fb)) && guard++ < 100) {
          cand = isHoriz
            ? { ...cand, y: cand.y + cand.height + ANNOT_GAP }
            : { ...cand, x: cand.x + cand.width + ANNOT_GAP };
        }
      }
      pos.set(id, cand);
      placedPhys.push(cand);
    }

    const members = n.nodes.filter((x) => x.laneId === lane.id);
    let maxRight = 0;
    let maxBottom = 0;
    for (const m of members) {
      const p = pos.get(m.id);
      if (!p) continue;
      maxRight = Math.max(maxRight, p.x + p.width);
      maxBottom = Math.max(maxBottom, p.y + p.height);
    }
    const width = isHoriz
      ? Math.max(800, maxRight + LANE_PAD, kept?.width ?? 0)
      : Math.max(240, maxRight + LANE_PAD, kept?.width ?? 0);
    const height = isHoriz
      ? Math.max(200, maxBottom + LANE_PAD, kept?.height ?? 0)
      : Math.max(480, maxBottom + LANE_PAD, kept?.height ?? 0);
    laneDims.set(lane.id, { width, height });
  }

  const poolW = isHoriz
    ? Math.max(800, ...[...laneDims.values()].map((d) => d.width))
    : Math.max(240, [...laneDims.values()].reduce((acc, d) => acc + d.width, 0));
  const poolLaneH = isHoriz
    ? 0
    : Math.max(480, ...[...laneDims.values()].map((d) => d.height));

  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  const world = new Map<string, Box>();
  const laneOf = new Map<string, string>();
  let frameX = 0;
  let frameY = LANE_HEADER;

  for (const lane of n.lanes) {
    const dim = laneDims.get(lane.id)!;
    const width = isHoriz ? poolW : dim.width;
    const height = isHoriz ? dim.height : poolLaneH;
    const lx = isHoriz ? 0 : frameX;
    const ly = isHoriz ? frameY : LANE_HEADER;
    nodes.push({
      id: eid(lane.id),
      type: 'lane',
      parentId: poolId,
      extent: 'parent',
      position: { x: lx, y: ly },
      width,
      height,
      data: { label: lane.label, type: 'lane', laneTitle: lane.label },
    });
    for (const m of n.nodes.filter((x) => x.laneId === lane.id)) {
      const p = pos.get(m.id);
      if (!p) continue;
      const type: FlowNodeType = m.type ?? (m.role === 'annotation' ? 'comment' : 'process');
      laneOf.set(eid(m.id), lane.id);
      nodes.push({
        id: eid(m.id),
        type,
        parentId: eid(lane.id),
        extent: 'parent',
        position: { x: p.x, y: p.y },
        width: p.width,
        height: p.height,
        data: {
          ...toNodeTextFields(m),
          type,
          role: m.role,
          ...(m.attachTo ? { attachTo: eid(m.attachTo) } : {}),
        },
      });
      world.set(eid(m.id), { x: lx + p.x, y: ly + p.y, width: p.width, height: p.height });
    }
    if (isHoriz) frameY += height;
    else frameX += width;
  }

  let poolX = ctx.origin.x;
  let poolY = ctx.origin.y;
  if (ctx.poolPosition) {
    poolX = ctx.poolPosition.x;
    poolY = ctx.poolPosition.y;
  } else if (ctx.obstacles.size > 0) {
    const bottom = Math.max(...[...ctx.obstacles.values()].map((f) => f.position.y + f.height));
    if (bottom + MAIN_GAP > poolY) {
      poolY = bottom + MAIN_GAP;
      warnings.push(`新骨架池下移至 y=${poolY} 避让人工保留容器`);
    }
  }

  nodes.unshift({
    id: poolId,
    type: 'pool',
    position: { x: poolX, y: poolY },
    width: poolW,
    height: isHoriz ? frameY : LANE_HEADER + poolLaneH,
    data: {
      label: n.title ?? '业务泳道池',
      type: 'pool',
      orientation: n.orientation,
      laneOrder: n.lanes.map((l) => eid(l.id)),
      headerSize: LANE_HEADER,
    },
  });

  for (const e of n.edges) {
    const a = world.get(eid(e.from));
    const b = world.get(eid(e.to));
    if (!a || !b) {
      warnings.push(`连线 ${e.from} -> ${e.to} 端点未布局，跳过`);
      continue;
    }
    const ai = laneIndex.get(laneOf.get(eid(e.from))!) ?? 0;
    const bi = laneIndex.get(laneOf.get(eid(e.to))!) ?? 0;
    const edgeKey = `${e.from}|${e.to}|${e.kind}`;
    const isSideWingEdge = sideWingEdges.has(edgeKey);
    const aMain = isHoriz ? a.x : a.y;
    const bMain = isHoriz ? b.x : b.y;
    const aMainSpan = mainSpanOf(a);
    const bMainSpan = mainSpanOf(b);
    const aCrossCenter = (isHoriz ? a.y : a.x) + crossSpanOf(a) / 2;
    const bCrossCenter = (isHoriz ? b.y : b.x) + crossSpanOf(b) / 2;
    let vSource: string;
    let vTarget: string;

    if (e.kind === 'annotate' || isSideWingEdge) {
      if (bCrossCenter >= aCrossCenter) {
        vSource = 'right';
        vTarget = 'left';
      } else {
        vSource = 'left';
        vTarget = 'right';
      }
    } else if (ai === bi) {
      if (e.kind === 'loop' || backEdges.has(edgeKey) || bMain + bMainSpan <= aMain + 2) {
        vSource = 'right';
        vTarget = 'right';
      } else if (bMain >= aMain + aMainSpan - 2) {
        vSource = 'bottom';
        vTarget = 'top';
      } else if (bCrossCenter >= aCrossCenter) {
        vSource = 'right';
        vTarget = 'left';
      } else {
        vSource = 'left';
        vTarget = 'right';
      }
    } else if (bi > ai) {
      if (bMain >= aMain + aMainSpan - 2) {
        vSource = 'right';
        vTarget = 'top';
      } else if (bMain + bMainSpan <= aMain + 2) {
        vSource = 'right';
        vTarget = 'right';
      } else {
        vSource = 'right';
        vTarget = 'left';
      }
    } else {
      if (bMain >= aMain + aMainSpan - 2) {
        vSource = 'left';
        vTarget = 'top';
      } else {
        vSource = 'left';
        vTarget = 'right';
      }
    }

    const sourceHandle = (isHoriz ? flipHandleId(vSource) : vSource)!;
    const targetHandle = (isHoriz ? flipHandleId(vTarget) : vTarget)!;
    const routing = e.routingType ?? (isSideWingEdge ? 'straight' : n.edgeRouting ?? 'orthogonal');
    const finalLabel = formattedLabels.get(edgeKey) ?? e.label;

    edges.push({
      id: `${ctx.idPrefix}e-${e.from}-${e.to}-${e.kind}`,
      source: eid(e.from),
      target: eid(e.to),
      type: routing,
      sourceHandle,
      targetHandle,
      data: {
        kind: e.kind,
        routingType: routing,
        ...(finalLabel ? { label: finalLabel } : {}),
      },
    });
  }

  return { nodes, edges, warnings };
}
