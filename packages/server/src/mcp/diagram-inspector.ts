import type * as Y from 'yjs';
import {
  analyzeGraphTopology,
  type BorderSide,
  type FlowEdge,
  type FlowNode,
  inferBestSides,
  isBraceEdge,
  parseBorderAnchorHandle,
  resolveNodeTitle,
  resolveNodeWorldBoxes,
} from '@flowstudio/shared';
import { getMapDimensions } from './swimlane-geometry.js';

export function inspectDiagramSemantics(
  nodesMap: Y.Map<Y.Map<unknown>>,
  edgesMap: Y.Map<Y.Map<unknown>>,
  metaMap?: Y.Map<unknown>,
): string[] {
  const warnings: string[] = [];
  const containerOrNoteTypes = new Set(['pool', 'lane', 'comment', 'group']);
  const businessNodes: Array<{ id: string; type: string; label: string; parentId?: string }> = [];
  const labelById = new Map<string, string>();
  const flowNodes: FlowNode[] = [];
  const flowEdges: FlowEdge[] = [];
  let hasLane = false;
  let poolOrientation: string | undefined;

  nodesMap.forEach((nodeMap, id) => {
    const type = (nodeMap.get('type') as string) || 'process';
    if (type === 'lane') hasLane = true;
    const data = (nodeMap.get('data') as Record<string, unknown>) || {};
    if (type === 'pool' && typeof data.orientation === 'string') {
      poolOrientation = data.orientation;
    }
    const label = resolveNodeTitle(data).trim() || id;
    const parentId = nodeMap.get('parentId') as string | undefined;
    labelById.set(id, label);
    flowNodes.push({
      id,
      type: type as FlowNode['type'],
      position: (nodeMap.get('position') as FlowNode['position']) || { x: 0, y: 0 },
      parentId,
      width: nodeMap.get('width') as number | undefined,
      height: nodeMap.get('height') as number | undefined,
      data: data as FlowNode['data'],
    });
    if (containerOrNoteTypes.has(type)) return;
    businessNodes.push({ id, type, label, parentId });
  });

  if (businessNodes.length === 0) return warnings;

  const connectedIds = new Set<string>();
  const outEdgesBySource = new Map<string, Array<{ label: string; kind?: string; target?: string }>>();
  const nodeTypeById = new Map(flowNodes.map((fn) => [fn.id, fn.type]));
  edgesMap.forEach((edgeMap, id) => {
    const source = edgeMap.get('source') as string;
    const target = edgeMap.get('target') as string;
    const sourceHandle = edgeMap.get('sourceHandle') as string | undefined;
    const targetHandle = edgeMap.get('targetHandle') as string | undefined;
    const type = edgeMap.get('type') as FlowEdge['type'] | undefined;
    const data = (edgeMap.get('data') as Record<string, unknown>) || {};
    const label = typeof data.label === 'string' ? data.label.trim() : '';
    const kind = typeof data.kind === 'string' ? data.kind : undefined;
    if (source && target) {
      flowEdges.push({ id, source, target, ...(type ? { type } : {}), sourceHandle, targetHandle, data: data as FlowEdge['data'] });
    }
    if (source) {
      connectedIds.add(source);
      const list = outEdgesBySource.get(source) ?? [];
      list.push({ label, kind, target });
      outEdgesBySource.set(source, list);
    }
    if (target) connectedIds.add(target);
  });

  if (businessNodes.length >= 2) {
    const isolated = businessNodes.filter((n) => !connectedIds.has(n.id)).map((n) => `${n.label}(${n.id})`);
    if (isolated.length > 0) {
      warnings.push(`检测到孤立节点: ${isolated.slice(0, 5).join('、')}${isolated.length > 5 ? ` 等 ${isolated.length} 个` : ''}，建议通过 connect 接入主链路`);
    }
  }

  for (const n of businessNodes) {
    if (n.type !== 'decision') continue;
    const outEdges = (outEdgesBySource.get(n.id) ?? []).filter(
      (e) => e.kind !== 'annotate' && (!e.target || nodeTypeById.get(e.target) !== 'comment'),
    );
    if (outEdges.length >= 2) {
      const missingCount = outEdges.filter((e) => !e.label).length;
      if (missingCount > 0) {
        warnings.push(`判断节点 ${n.label}(${n.id}) 有 ${missingCount} 条分支连线缺少条件标签，建议补充是/否等分支说明`);
      }
    }
  }

  if (hasLane) {
    const unlaned = businessNodes.filter((n) => !n.parentId).map((n) => `${n.label}(${n.id})`);
    if (unlaned.length > 0) {
      warnings.push(`泳道图中存在未归属泳道的游离节点: ${unlaned.slice(0, 5).join('、')}${unlaned.length > 5 ? ` 等 ${unlaned.length} 个` : ''}，建议通过 move_to_lane 归属泳道`);
    }
  }

  const boxes = resolveNodeWorldBoxes(flowNodes);
  const portBuckets = new Map<string, Array<{ offset: number; isBrace: boolean }>>();
  const addPort = (nodeId: string, side: BorderSide, offset: number, isBrace: boolean) => {
    const key = `${nodeId}::${side}`;
    const bucket = portBuckets.get(key);
    if (bucket) bucket.push({ offset, isBrace });
    else portBuckets.set(key, [{ offset, isBrace }]);
  };
  for (const edge of flowEdges) {
    const sBox = boxes.get(edge.source);
    const tBox = boxes.get(edge.target);
    const fallback = sBox && tBox ? inferBestSides(sBox, tBox) : { sourceSide: 'right' as BorderSide, targetSide: 'left' as BorderSide };
    const ps = parseBorderAnchorHandle(edge.sourceHandle);
    const pt = parseBorderAnchorHandle(edge.targetHandle);
    const braceEdge = isBraceEdge(edge);
    addPort(edge.source, ps?.side ?? fallback.sourceSide, ps?.offset ?? 0.5, braceEdge);
    addPort(edge.target, pt?.side ?? fallback.targetSide, pt?.offset ?? 0.5, braceEdge);
  }
  const overlappedPorts: string[] = [];
  for (const [key, ports] of portBuckets.entries()) {
    if (ports.length < 2) continue;
    const sorted = [...ports].sort((a, b) => a.offset - b.offset);
    let hasOverlap = false;
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (curr.offset - prev.offset < 0.03) {
        const bothCenteredBrace =
          prev.isBrace &&
          curr.isBrace &&
          Math.abs(prev.offset - 0.5) < 0.002 &&
          Math.abs(curr.offset - 0.5) < 0.002;
        if (!bothCenteredBrace) {
          hasOverlap = true;
          break;
        }
      }
    }
    if (hasOverlap) {
      const sep = key.indexOf('::');
      const nodeId = key.slice(0, sep);
      const side = key.slice(sep + 2);
      overlappedPorts.push(`${labelById.get(nodeId) ?? nodeId}(${nodeId}) 的 ${side} 侧`);
    }
  }
  if (overlappedPorts.length > 0) {
    warnings.push(
      `检测到同点连线重叠: ${overlappedPorts.slice(0, 5).join('、')}${overlappedPorts.length > 5 ? ` 等 ${overlappedPorts.length} 处` : ''}，建议通过 update_edge 错开锚点或执行 auto_layout`,
    );
  }

  const overlapPairs: string[] = [];
  const bizBoxes = businessNodes
    .map((n) => ({ ...n, box: boxes.get(n.id)! }))
    .filter((item) => Boolean(item.box));
  for (let i = 0; i < bizBoxes.length; i++) {
    for (let j = i + 1; j < bizBoxes.length; j++) {
      const a = bizBoxes[i].box;
      const b = bizBoxes[j].box;
      const ix = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const iy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (ix > 0 && iy > 0 && ix * iy > 4) {
        overlapPairs.push(`${bizBoxes[i].label}(${bizBoxes[i].id}) 与 ${bizBoxes[j].label}(${bizBoxes[j].id})`);
      }
    }
  }
  if (overlapPairs.length > 0) {
    warnings.push(`检测到业务节点物理重叠: ${overlapPairs.slice(0, 3).join('、')}${overlapPairs.length > 3 ? ` 等 ${overlapPairs.length} 处` : ''}，建议执行 auto_layout 重新排布`);
  }

  const laneOutOfBounds: string[] = [];
  const groupOutOfBounds: string[] = [];
  nodesMap.forEach((nodeMap, id) => {
    const type = nodeMap.get('type') as string;
    if (type === 'pool' || type === 'lane' || type === 'group') return;
    const parentId = nodeMap.get('parentId') as string | undefined;
    if (!parentId) return;
    const parentMap = nodesMap.get(parentId);
    if (!parentMap) return;
    const parentType = parentMap.get('type') as string;
    if (parentType !== 'lane' && parentType !== 'group') return;
    const pos = (nodeMap.get('position') as { x: number; y: number } | undefined) ?? { x: 0, y: 0 };
    const childDim = getMapDimensions(nodeMap);
    const parentDim = getMapDimensions(parentMap);
    if (pos.x < -2 || pos.y < -2 || pos.x + childDim.width > parentDim.width + 2 || pos.y + childDim.height > parentDim.height + 2) {
      const tag = `${labelById.get(id) ?? id}(${id})`;
      if (parentType === 'lane') laneOutOfBounds.push(tag);
      else groupOutOfBounds.push(tag);
    }
  });
  if (laneOutOfBounds.length > 0) {
    warnings.push(`检测到泳道子节点越界: ${laneOutOfBounds.slice(0, 5).join('、')} 超出所属泳道范围，建议执行 auto_layout 扩容对齐`);
  }
  if (groupOutOfBounds.length > 0) {
    warnings.push(`检测到分组子节点越界: ${groupOutOfBounds.slice(0, 5).join('、')} 超出所属分组容器范围，建议调整坐标或重渲布局`);
  }
  const groupNodes = flowNodes
    .filter((n) => n.type === 'group')
    .map((n) => ({ id: n.id, label: labelById.get(n.id) ?? n.id, box: boxes.get(n.id)! }))
    .filter((item) => Boolean(item.box));
  const groupOverlapPairs: string[] = [];
  for (let i = 0; i < groupNodes.length; i++) {
    for (let j = i + 1; j < groupNodes.length; j++) {
      const a = groupNodes[i].box;
      const b = groupNodes[j].box;
      const ix = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const iy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (ix > 0 && iy > 0 && ix * iy > 4) {
        groupOverlapPairs.push(`${groupNodes[i].label}(${groupNodes[i].id}) 与 ${groupNodes[j].label}(${groupNodes[j].id})`);
      }
    }
  }
  if (groupOverlapPairs.length > 0) {
    warnings.push(`检测到分组容器物理重叠: ${groupOverlapPairs.slice(0, 3).join('、')}${groupOverlapPairs.length > 3 ? ` 等 ${groupOverlapPairs.length} 处` : ''}，建议重渲分组布局`);
  }

  const metaOri = metaMap?.get('orientation') as string | undefined;
  const paradigm = metaMap?.get('paradigm') as string | undefined;
  const isHorizontal =
    hasLane
      ? (poolOrientation ?? metaOri ?? 'horizontal') !== 'vertical'
      : metaOri === 'horizontal';
  const bizSet = new Set(businessNodes.map((n) => n.id));
  const reverseEdges: string[] = [];
  for (const edge of flowEdges) {
    const kind = edge.data?.kind;
    if (kind === 'loop' || kind === 'annotate') continue;
    if (!bizSet.has(edge.source) || !bizSet.has(edge.target)) continue;
    const sBox = boxes.get(edge.source);
    const tBox = boxes.get(edge.target);
    if (!sBox || !tBox) continue;
    const sc = isHorizontal ? sBox.x + sBox.width / 2 : sBox.y + sBox.height / 2;
    const tc = isHorizontal ? tBox.x + tBox.width / 2 : tBox.y + tBox.height / 2;
    if (tc < sc - 40) {
      reverseEdges.push(`${labelById.get(edge.source) ?? edge.source}->${labelById.get(edge.target) ?? edge.target}`);
    }
  }
  if (reverseEdges.length > 0) {
    warnings.push(`检测到正向连线逆流倒退(${isHorizontal ? '右→左' : '下→上'}): ${reverseEdges.slice(0, 3).join('、')}，若为回退请标 kind="loop" 或执行 auto_layout`);
  }

  const negNodes: string[] = [];
  flowNodes.forEach((n) => {
    if (n.type === 'pool' || n.type === 'lane') return;
    const wb = boxes.get(n.id);
    if (wb && (wb.x < 0 || wb.y < 0)) negNodes.push(`${labelById.get(n.id) ?? n.id}(${n.id})`);
  });
  if (negNodes.length > 0) {
    warnings.push(`检测到节点飞入负坐标区: ${negNodes.slice(0, 4).join('、')}，建议执行 auto_layout 归一化至画布正区间`);
  }

  const topo = analyzeGraphTopology(
    businessNodes.map((n) => ({ id: n.id, type: n.type, label: n.label })),
    flowEdges.map((e) => ({ from: e.source, to: e.target, kind: typeof e.data?.kind === 'string' ? e.data.kind : undefined })),
  );
  const nonTrivialComps = topo.components.filter((c) => c.nodeIds.length >= 2);
  if (nonTrivialComps.length >= 2) {
    warnings.push(`检测到 ${nonTrivialComps.length} 组互不连通的业务链路（存在断链），请确认是否缺少主线连接`);
  }

  const overloadedBranchNodes: string[] = [];
  const coarseGranularityNodes: string[] = [];
  for (const fn of flowNodes) {
    if (containerOrNoteTypes.has(fn.type) || fn.type === 'decision' || fn.type === 'start-end') continue;
    const items = Array.isArray(fn.data?.detailItems) ? fn.data.detailItems : [];
    if (items.length === 0) continue;
    const conditionedCount = items.filter(
      (it) => it && typeof it === 'object' && typeof (it as { condition?: unknown }).condition === 'string' && ((it as { condition: string }).condition).trim().length > 0,
    ).length;
    const nodeTag = `${labelById.get(fn.id) ?? fn.id}(${fn.id})`;
    if (conditionedCount >= 3 || (items.length >= 4 && conditionedCount >= 2)) {
      overloadedBranchNodes.push(`${nodeTag}[${conditionedCount}项条件分支]`);
    } else if (items.length >= 5) {
      coarseGranularityNodes.push(`${nodeTag}[${items.length}项子步骤]`);
    }
  }
  if (overloadedBranchNodes.length > 0) {
    warnings.push(`检测到执行节点内折叠过多条件分支: ${overloadedBranchNodes.slice(0, 5).join('、')}${overloadedBranchNodes.length > 5 ? ` 等 ${overloadedBranchNodes.length} 个` : ''}，请将改变走向/主体的判断外化为画布 decision 与独立分支节点，或拆出 L2 子图`);
  }
  if (coarseGranularityNodes.length > 0) {
    warnings.push(`检测到执行节点业务粒度过粗: ${coarseGranularityNodes.slice(0, 5).join('、')}${coarseGranularityNodes.length > 5 ? ` 等 ${coarseGranularityNodes.length} 个` : ''}，建议拆分为多个原子流程节点或 L2 子图`);
  }

  return warnings;
}
