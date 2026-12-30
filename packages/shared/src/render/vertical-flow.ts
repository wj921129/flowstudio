import { getDefaultNodeSize, toNodeTextFields } from '../node-registry.js';
import type { NormalizedSpec } from '../spec/normalize.js';
import type { SpecNode } from '../spec/types.js';
import type { FlowEdge, FlowNode, FlowNodeType, XYPosition } from '../types.js';
import { ANNOT_COL_GAP, ANNOT_COL_SIZE, ANNOT_GAP, BRANCH_GAP, BRANCH_VGAP, LOOP_RISE, LOOP_SIDE, MAIN_GAP, PARALLEL_TRACK_SPACING } from './constants.js';
import { computeEdgeLabelGapRequirement } from '../edge-label-layout.js';
import { computeCorridorBudget } from './parallel-track-router.js';
import { transposeRenderContext, transposeRenderResult } from './transpose.js';
import type { RenderContext, RenderResult } from './types.js';

type Box = { x: number; y: number; width: number; height: number };

export function flowSizeOf(n: SpecNode & { role: string }, swapped = false): { width: number; height: number } {
  const s = getDefaultNodeSize(n.type ?? (n.role === 'annotation' ? 'comment' : 'process'));
  return swapped ? { width: s.height, height: s.width } : s;
}

export function renderVerticalFlow(n: NormalizedSpec, ctx: RenderContext): RenderResult {
  const isHoriz = n.orientation === 'horizontal';
  const activeCtx = isHoriz ? transposeRenderContext(ctx) : ctx;
  const warnings = [...n.warnings];
  const pos = new Map<string, Box>();
  const eid = (id: string) => activeCtx.idPrefix + id;
  const nodeOf = (id: string) => n.nodes.find((x) => x.id === id)!;
  const sizeOf = (node: SpecNode & { role: string }) => flowSizeOf(node, isHoriz);
  const fixedBox = (id: string): Box | undefined => {
    const f = activeCtx.fixed.get(id);
    return f ? { x: f.position.x, y: f.position.y, width: f.width, height: f.height } : undefined;
  };
  const hitFixed = (x: number, y: number, w: number, h: number) => {
    for (const f of activeCtx.fixed.values()) {
      if (x < f.position.x + f.width && f.position.x < x + w && y < f.position.y + f.height && f.position.y < y + h) return f;
    }
    return undefined;
  };
  const avoid = (x: number, y: number, w: number, h: number) => {
    let yy = y;
    let f = hitFixed(x, yy, w, h);
    let guard = 0;
    while (f && guard++ < 1000) {
      yy = f.position.y + f.height + MAIN_GAP;
      f = hitFixed(x, yy, w, h);
    }
    return yy;
  };

  const mains = n.mainOrder.map(nodeOf);
  const maxMainW = Math.max(0, ...mains.map((m) => sizeOf(m).width));
  const CX = activeCtx.origin.x + maxMainW / 2;
  const trunkRight = CX + maxMainW / 2;
  const adaptiveEdgeLabels = n.adaptiveEdgeLabels !== false;
  const mainAxis: 'vertical' | 'horizontal' = isHoriz ? 'horizontal' : 'vertical';
  const mainGapByFrom = new Map<string, number>();
  const formattedLabels = new Map<string, string>();
  for (const e of n.edges) {
    const key = `${e.from}|${e.to}|${e.kind}`;
    if (e.label) {
      if (adaptiveEdgeLabels) {
        const req = computeEdgeLabelGapRequirement(e.label, mainAxis);
        formattedLabels.set(key, req.text);
        if (e.kind === 'next') {
          mainGapByFrom.set(e.from, Math.max(mainGapByFrom.get(e.from) ?? 0, req.requiredSpan));
        }
      } else {
        formattedLabels.set(key, e.label);
      }
    }
  }
  const mainEdgeCountByFrom = new Map<string, number>();
  for (const e of n.edges) {
    if (e.kind === 'next') {
      mainEdgeCountByFrom.set(e.from, (mainEdgeCountByFrom.get(e.from) ?? 0) + 1);
    }
  }
  let cursor = activeCtx.origin.y;
  let annotRight = trunkRight - BRANCH_GAP;
  let annotCursor = activeCtx.origin.y;
  for (const m of mains) {
    const anns = n.nodes.filter((x) => x.role === 'annotation' && x.attachTo === m.id);
    const cols: Array<Array<typeof anns[number]>> = [];
    for (let i = 0; i < anns.length; i += ANNOT_COL_SIZE) cols.push(anns.slice(i, i + ANNOT_COL_SIZE));
    const colMetrics = cols.map((col) => {
      const sizes = col.map((a) => fixedBox(a.id) ?? sizeOf(a));
      return {
        w: Math.max(...sizes.map((s) => s.width)),
        h: sizes.reduce((acc, s) => acc + s.height, 0) + ANNOT_GAP * (sizes.length - 1),
      };
    });
    const blockH = Math.max(0, ...colMetrics.map((c) => c.h));
    const f = fixedBox(m.id);
    const s = f ?? sizeOf(m);
    const stepGap = computeCorridorBudget(
      mainEdgeCountByFrom.get(m.id) ?? 1,
      mainGapByFrom.get(m.id) ?? 0,
      MAIN_GAP,
      PARALLEL_TRACK_SPACING,
    );
    let y: number;
    if (f) {
      y = f.y;
      cursor = Math.max(cursor, f.y + f.height + stepGap);
    } else {
      y = avoid(CX - s.width / 2, cursor, s.width, s.height);
      cursor = y + s.height + stepGap;
    }
    pos.set(m.id, { x: f ? f.x : CX - s.width / 2, y, width: s.width, height: s.height });
    const blockTop = cols.length > 0 ? Math.max(annotCursor, y + s.height / 2 - blockH / 2) : 0;
    let colX = trunkRight + BRANCH_GAP;
    cols.forEach((col, ci) => {
      let ay = blockTop;
      for (const a of col) {
        const af = fixedBox(a.id);
        const as = af ?? sizeOf(a);
        pos.set(a.id, af ?? { x: colX + (colMetrics[ci].w - as.width) / 2, y: ay, width: as.width, height: as.height });
        ay += as.height + ANNOT_GAP;
      }
      colX += colMetrics[ci].w + ANNOT_COL_GAP;
    });
    if (cols.length > 0) {
      annotRight = Math.max(annotRight, colX - ANNOT_COL_GAP);
      annotCursor = blockTop + blockH + ANNOT_GAP;
    }
  }

  const groups = new Map<string, string[]>();
  for (const e of n.edges) {
    if (e.kind !== 'branch') continue;
    const list = groups.get(e.from) ?? [];
    list.push(e.to);
    groups.set(e.from, list);
  }
  const placed = new Set<string>();
  let RC = activeCtx.origin.y;
  const layoutBlock = (roots: string[], fromId: string) => {
    const rel = new Map<string, number>();
    const members: string[] = [];
    let y = 0;
    let blockW = 0;
    const walk = (id: string) => {
      if (placed.has(id)) return;
      placed.add(id);
      const s = fixedBox(id) ?? sizeOf(nodeOf(id));
      rel.set(id, y);
      members.push(id);
      blockW = Math.max(blockW, s.width);
      y += s.height + BRANCH_VGAP;
      for (const e of n.edges) if (e.from === id && (e.kind === 'next' || e.kind === 'branch')) walk(e.to);
    };
    roots.forEach(walk);
    if (members.length === 0) return;
    const blockH = y - BRANCH_VGAP;
    const from = pos.get(fromId)!;
    const firstW = (fixedBox(roots[0]) ?? sizeOf(nodeOf(roots[0]))).width;
    let center = from.x + from.width + BRANCH_GAP + firstW / 2;
    const leftmost = center - blockW / 2;
    const bound = Math.max(trunkRight + MAIN_GAP, annotRight + BRANCH_GAP);
    if (leftmost < bound) center += bound - leftmost;
    let blockY = Math.max(from.y + from.height / 2 - (fixedBox(roots[0]) ?? sizeOf(nodeOf(roots[0]))).height / 2, RC);
    blockY = avoid(center - blockW / 2, blockY, blockW, blockH);
    RC = blockY + blockH + BRANCH_VGAP;
    for (const id of members) {
      const f = fixedBox(id);
      const s = f ?? sizeOf(nodeOf(id));
      pos.set(id, f ?? { x: center - s.width / 2, y: blockY + rel.get(id)!, width: s.width, height: s.height });
    }
  };
  let pending = [...groups.entries()];
  let guard = 0;
  while (pending.length > 0 && guard++ < 1000) {
    const ready = pending.filter(([fromId]) => pos.has(fromId));
    if (ready.length === 0) break;
    for (const [fromId, roots] of ready) layoutBlock(roots.filter((r) => !placed.has(r)), fromId);
    pending = pending.filter(([fromId]) => !ready.some(([f]) => f === fromId));
  }

  const nodes: FlowNode[] = [];
  for (const [id, p] of pos) {
    const src = nodeOf(id);
    const type: FlowNodeType = src.type ?? (src.role === 'annotation' ? 'comment' : 'process');
    nodes.push({
      id: eid(id),
      type,
      position: { x: p.x, y: p.y },
      width: p.width,
      height: p.height,
      data: {
        ...toNodeTextFields(src),
        type,
        role: src.role,
        ...(src.attachTo ? { attachTo: eid(src.attachTo) } : {}),
      },
    });
  }
  for (const src of n.nodes) {
    if (!pos.has(src.id)) warnings.push(`节点 ${src.id} 未参与布局，跳过`);
  }

  const edges: FlowEdge[] = [];
  let leftJumpLane = 0;
  let rightJumpLane = 0;
  for (const e of n.edges) {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) {
      warnings.push(`连线 ${e.from} -> ${e.to} 端点未布局，跳过`);
      continue;
    }
    let sourceHandle = 'bottom';
    let targetHandle = 'top';
    let waypoints: XYPosition[] | undefined;
    if (e.kind === 'loop') {
      const fromMain = nodeOf(e.from).role === 'main';
      const sideX = Math.max(a.x + a.width, b.x + b.width) + LOOP_SIDE;
      const riseY = Math.min(a.y, b.y) - LOOP_RISE;
      if (fromMain) {
        sourceHandle = 'right';
        targetHandle = 'right';
        waypoints = [
          { x: sideX, y: a.y + a.height / 2 },
          { x: sideX, y: riseY },
          { x: sideX, y: b.y + b.height / 2 },
        ];
      } else {
        sourceHandle = 'top';
        targetHandle = 'right';
        waypoints = [
          { x: a.x + a.width / 2, y: riseY },
          { x: sideX, y: riseY },
          { x: sideX, y: b.y + b.height / 2 },
        ];
      }
    } else if (e.kind === 'jump') {
      const scx = a.x + a.width / 2;
      const tcx = b.x + b.width / 2;
      const yMin = Math.min(a.y, b.y) - 20;
      const yMax = Math.max(a.y + a.height, b.y + b.height) + 20;
      let localMinLeft = Math.min(a.x, b.x);
      let localMaxRight = Math.max(a.x + a.width, b.x + b.width);
      for (const p of pos.values()) {
        if (p.y + p.height >= yMin && p.y <= yMax) {
          localMinLeft = Math.min(localMinLeft, p.x);
          localMaxRight = Math.max(localMaxRight, p.x + p.width);
        }
      }
      if (tcx < scx - 16) {
        sourceHandle = 'left';
        targetHandle = 'left';
        const sideX = localMinLeft - LOOP_SIDE * ++leftJumpLane;
        waypoints = [
          { x: sideX, y: a.y + a.height / 2 },
          { x: sideX, y: b.y + b.height / 2 },
        ];
      } else {
        sourceHandle = 'right';
        targetHandle = 'right';
        const sideX = localMaxRight + LOOP_SIDE * ++rightJumpLane;
        waypoints = [
          { x: sideX, y: a.y + a.height / 2 },
          { x: sideX, y: b.y + b.height / 2 },
        ];
      }
    } else if (e.kind === 'annotate') {
      sourceHandle = 'right';
      targetHandle = 'left';
      const midX = trunkRight + BRANCH_GAP / 2;
      waypoints = [
        { x: midX, y: a.y + a.height / 2 },
        { x: midX, y: b.y + b.height / 2 },
      ];
    } else if (b.x >= a.x + a.width) {
      sourceHandle = 'right';
      targetHandle = 'left';
    }
    const finalLabel = formattedLabels.get(`${e.from}|${e.to}|${e.kind}`) ?? e.label;
    edges.push({
      id: `${activeCtx.idPrefix}e-${e.from}-${e.to}-${e.kind}`,
      source: eid(e.from),
      target: eid(e.to),
      type: 'orthogonal',
      sourceHandle,
      targetHandle,
      data: { kind: e.kind, ...(finalLabel ? { label: finalLabel } : {}), ...(waypoints ? { waypoints } : {}) },
    });
  }
  const res: RenderResult = { nodes, edges, warnings };
  return isHoriz ? transposeRenderResult(res) : res;
}