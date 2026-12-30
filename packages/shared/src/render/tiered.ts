import { getDefaultNodeSize, toNodeTextFields } from '../node-registry.js';
import type { NormalizedSpec } from '../spec/normalize.js';
import type { FlowEdge, FlowNode, FlowNodeType } from '../types.js';
import { PARALLEL_TRACK_SPACING, TIER_GAP, TIER_VGAP } from './constants.js';
import { computeEdgeLabelGapRequirement } from '../edge-label-layout.js';
import { computeCorridorBudget } from './parallel-track-router.js';
import { transposeRenderContext, transposeRenderResult } from './transpose.js';
import type { RenderContext, RenderResult } from './types.js';

export function renderTiered(n: NormalizedSpec, ctx: RenderContext): RenderResult {
  const isHoriz = n.orientation === 'horizontal';
  const activeCtx = isHoriz ? transposeRenderContext(ctx) : ctx;
  const warnings = [...n.warnings];
  if (activeCtx.fixed.size > 0) warnings.push('tiered-dag 暂不支持 fixed 让位，锁节点保持原坐标');
  const eid = (id: string) => activeCtx.idPrefix + id;
  const nodeById = new Map(n.nodes.map((x) => [x.id, x]));
  const nodeOf = (id: string) => nodeById.get(id)!;
  const sizeOf = (id: string) => {
    const s = getDefaultNodeSize(nodeOf(id).type ?? 'process');
    return isHoriz ? { width: s.height, height: s.width } : s;
  };
  const incoming = new Map<string, string[]>();
  for (const e of n.edges) {
    const list = incoming.get(e.to) ?? [];
    list.push(e.from);
    incoming.set(e.to, list);
  }
  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  let hasCycle = false;
  const layer = (id: string): number => {
    const hit = memo.get(id);
    if (hit !== undefined) return hit;
    if (visiting.has(id)) {
      hasCycle = true;
      return 0;
    }
    visiting.add(id);
    const ins = incoming.get(id) ?? [];
    const l = ins.length > 0 ? Math.max(...ins.map(layer)) + 1 : 0;
    visiting.delete(id);
    memo.set(id, l);
    return l;
  };
  for (const x of n.nodes) layer(x.id);
  if (hasCycle) warnings.push('tiered-dag 检测到有向环，已降级打破环计算层级');
  const rows = new Map<number, string[]>();
  for (const x of n.nodes) {
    const l = memo.get(x.id)!;
    rows.set(l, [...(rows.get(l) ?? []), x.id]);
  }
  const rowWidth = (ids: string[]) => ids.reduce((acc, id) => acc + sizeOf(id).width, 0) + TIER_GAP * (ids.length - 1);
  const maxRowW = Math.max(0, ...[...rows.values()].map(rowWidth));
  const centerX = activeCtx.origin.x + maxRowW / 2;
  const pos = new Map<string, { x: number; y: number; width: number; height: number }>();
  const adaptiveEdgeLabels = n.adaptiveEdgeLabels !== false;
  const mainAxis: 'vertical' | 'horizontal' = isHoriz ? 'horizontal' : 'vertical';
  const layerGapCount = new Map<number, number>();
  const layerGapLabel = new Map<number, number>();
  const formattedLabels = new Map<string, string>();
  for (const e of n.edges) {
    const key = `${e.from}|${e.to}|${e.kind}`;
    const sl = memo.get(e.from) ?? 0;
    const tl = memo.get(e.to) ?? 0;
    if (e.label) {
      if (adaptiveEdgeLabels) {
        const req = computeEdgeLabelGapRequirement(e.label, mainAxis);
        formattedLabels.set(key, req.text);
        for (let l = sl; l < tl; l++) {
          layerGapLabel.set(l, Math.max(layerGapLabel.get(l) ?? 0, req.requiredSpan));
        }
      } else {
        formattedLabels.set(key, e.label);
      }
    }
    for (let l = sl; l < tl; l++) {
      layerGapCount.set(l, (layerGapCount.get(l) ?? 0) + 1);
    }
  }
  let cursor = activeCtx.origin.y;
  for (const l of [...rows.keys()].sort((a, b) => a - b)) {
    const ids = rows.get(l)!;
    const rowH = Math.max(...ids.map((id) => sizeOf(id).height));
    let x = centerX - rowWidth(ids) / 2;
    for (const id of ids) {
      const f = activeCtx.fixed.get(id);
      const s = sizeOf(id);
      pos.set(id, f ? { x: f.position.x, y: f.position.y, width: f.width, height: f.height } : { x, y: cursor + (rowH - s.height) / 2, width: s.width, height: s.height });
      x += s.width + TIER_GAP;
    }
    const labelReq = layerGapLabel.get(l) ?? 0;
    const edgeCount = layerGapCount.get(l) ?? 1;
    const nextGap =
      labelReq > TIER_VGAP
        ? labelReq
        : edgeCount >= 4
        ? computeCorridorBudget(edgeCount, labelReq, TIER_VGAP, PARALLEL_TRACK_SPACING)
        : TIER_VGAP;
    cursor += rowH + nextGap;
  }
  const nodes: FlowNode[] = [];
  for (const [id, p] of pos) {
    const src = nodeOf(id);
    const type: FlowNodeType = src.type ?? 'process';
    nodes.push({ id: eid(id), type, position: { x: p.x, y: p.y }, width: p.width, height: p.height, data: { ...toNodeTextFields(src), type, role: src.role } });
  }
  const edges: FlowEdge[] = n.edges.map((e) => {
    const finalLabel = formattedLabels.get(`${e.from}|${e.to}|${e.kind}`) ?? e.label;
    return {
      id: `${activeCtx.idPrefix}e-${e.from}-${e.to}-${e.kind}`,
      source: eid(e.from),
      target: eid(e.to),
      type: 'orthogonal',
      sourceHandle: 'bottom',
      targetHandle: 'top',
      data: { kind: e.kind, ...(finalLabel ? { label: finalLabel } : {}) },
    };
  });
  const res: RenderResult = { nodes, edges, warnings };
  return isHoriz ? transposeRenderResult(res) : res;
}