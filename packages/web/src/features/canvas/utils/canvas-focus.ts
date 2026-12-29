import { MarkerType } from '@xyflow/react';
import type { FlowEdge, FlowNode, XYPosition } from '@flowstudio/shared';
import { computePathSpotlight } from './path-spotlight';
import { getNodeDimensions } from './group-calculator';
import { getEdgePoints, getNodeWorldPosition } from './split-insert-manager';

export interface CanvasFocusSet {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
}

export interface ActiveGroupOverlapResult {
  activeGroupId: string;
  ownNodeIds: Set<string>;
  ownEdgeIds: Set<string>;
  blurredNodeIds: Set<string>;
  blurredEdgeIds: Set<string>;
}

interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const SWIMLANE_TYPES = new Set(['pool', 'lane']);

function isExpandedGroup(node: FlowNode | undefined, collapsedGroupIds?: ReadonlySet<string>): boolean {
  if (!node || node.type !== 'group') return false;
  const isCollapsed = collapsedGroupIds ? collapsedGroupIds.has(node.id) : Boolean(node.data?.isCollapsed);
  return !isCollapsed;
}

function rectsOverlap(a: RectBox, b: RectBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function segmentIntersectsRect(p1: XYPosition, p2: XYPosition, rect: RectBox): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const checks: [number, number][] = [
    [-dx, p1.x - rect.left],
    [dx, rect.right - p1.x],
    [-dy, p1.y - rect.top],
    [dy, rect.bottom - p1.y],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

export function resolveActiveExpandedGroupId(
  nodes: readonly FlowNode[],
  selectedNodeIds: readonly string[],
  selectedEdgeId: string | null,
  collapsedGroupIds?: ReadonlySet<string>,
): string | null {
  if (selectedEdgeId || selectedNodeIds.length === 0) return null;
  const nodeById = new Map<string, FlowNode>();
  for (const n of nodes) nodeById.set(n.id, n);
  let resolvedGroupId: string | null = null;
  for (const id of selectedNodeIds) {
    const start = nodeById.get(id);
    if (!start) return null;
    let candidate: string | null = null;
    if (isExpandedGroup(start, collapsedGroupIds)) {
      candidate = start.id;
    } else {
      const visited = new Set<string>([start.id]);
      let curr = start.parentId;
      while (curr && !visited.has(curr)) {
        visited.add(curr);
        const parent = nodeById.get(curr);
        if (!parent) break;
        if (isExpandedGroup(parent, collapsedGroupIds)) {
          candidate = parent.id;
          break;
        }
        curr = parent.parentId;
      }
    }
    if (!candidate) return null;
    if (resolvedGroupId === null) {
      resolvedGroupId = candidate;
    } else if (resolvedGroupId !== candidate) {
      return null;
    }
  }
  return resolvedGroupId;
}

export function computeActiveGroupOverlap(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  activeGroupId: string | null,
  collapsedGroupIds?: ReadonlySet<string>,
  focusEdgeIds?: ReadonlySet<string> | null,
  getEdgeSegments?: (edgeId: string) => readonly { start: XYPosition; end: XYPosition }[] | undefined,
): ActiveGroupOverlapResult | null {
  if (!activeGroupId) return null;
  const nodeById = new Map<string, FlowNode>();
  for (const n of nodes) nodeById.set(n.id, n);
  const activeGroup = nodeById.get(activeGroupId);
  if (!isExpandedGroup(activeGroup, collapsedGroupIds)) return null;

  const groupPos = getNodeWorldPosition(activeGroup!, nodeById);
  const groupSize = getNodeDimensions(activeGroup!);
  const groupRect: RectBox = {
    left: groupPos.x,
    top: groupPos.y,
    right: groupPos.x + groupSize.width,
    bottom: groupPos.y + groupSize.height,
  };

  const ownNodeIds = new Set<string>([activeGroupId]);
  for (const n of nodes) {
    if (ownNodeIds.has(n.id)) continue;
    const chain: string[] = [n.id];
    const visited = new Set<string>([n.id]);
    let curr = n.parentId;
    while (curr && !visited.has(curr)) {
      if (ownNodeIds.has(curr)) {
        for (const cid of chain) ownNodeIds.add(cid);
        break;
      }
      visited.add(curr);
      chain.push(curr);
      curr = nodeById.get(curr)?.parentId;
    }
  }

  const ancestorIds = new Set<string>();
  const visitedAnc = new Set<string>([activeGroupId]);
  let anc = activeGroup!.parentId;
  while (anc && !visitedAnc.has(anc)) {
    visitedAnc.add(anc);
    ancestorIds.add(anc);
    anc = nodeById.get(anc)?.parentId;
  }

  const blurredNodeIds = new Set<string>();
  for (const n of nodes) {
    if (n.hidden || ownNodeIds.has(n.id) || ancestorIds.has(n.id) || SWIMLANE_TYPES.has(n.type ?? '')) {
      continue;
    }
    const pos = getNodeWorldPosition(n, nodeById);
    const size = getNodeDimensions(n);
    const rect: RectBox = {
      left: pos.x,
      top: pos.y,
      right: pos.x + size.width,
      bottom: pos.y + size.height,
    };
    if (rectsOverlap(rect, groupRect)) {
      blurredNodeIds.add(n.id);
    }
  }

  const ownEdgeIds = new Set<string>();
  const blurredEdgeIds = new Set<string>();
  for (const e of edges) {
    if (ownNodeIds.has(e.source) || ownNodeIds.has(e.target)) {
      ownEdgeIds.add(e.id);
      continue;
    }
    if (focusEdgeIds?.has(e.id)) continue;
    const routed = getEdgeSegments?.(e.id);
    if (routed && routed.length > 0) {
      if (routed.some((seg) => segmentIntersectsRect(seg.start, seg.end, groupRect))) {
        blurredEdgeIds.add(e.id);
      }
      continue;
    }
    const pts = getEdgePoints(e, nodes as FlowNode[], nodeById);
    for (let i = 1; i < pts.length; i++) {
      if (segmentIntersectsRect(pts[i - 1], pts[i], groupRect)) {
        blurredEdgeIds.add(e.id);
        break;
      }
    }
  }

  return {
    activeGroupId,
    ownNodeIds,
    ownEdgeIds,
    blurredNodeIds,
    blurredEdgeIds,
  };
}

export function computeHoverFocus(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  hoveredNodeId: string | null,
  collapsedGroupIds?: ReadonlySet<string>,
): CanvasFocusSet | null {
  if (!hoveredNodeId) return null;
  const target = nodes.find((n) => n.id === hoveredNodeId);
  if (target && SWIMLANE_TYPES.has(target.type ?? '')) return null;
  if (isExpandedGroup(target, collapsedGroupIds)) return null;
  const seedIds = new Set<string>([hoveredNodeId]);
  const nodeIds = new Set<string>(seedIds);
  const edgeIds = new Set<string>();
  for (const e of edges) {
    if (seedIds.has(e.source) || seedIds.has(e.target)) {
      edgeIds.add(e.id);
      nodeIds.add(e.source);
      nodeIds.add(e.target);
    }
  }
  return { nodeIds, edgeIds };
}

export function computeSelectedChainFocus(
  nodes: FlowNode[],
  edges: FlowEdge[],
  selectedNodeId: string | null,
  collapsedGroupIds?: ReadonlySet<string>,
): CanvasFocusSet | null {
  if (!selectedNodeId) return null;
  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  if (!selectedNode || SWIMLANE_TYPES.has(selectedNode.type ?? '')) return null;
  if (isExpandedGroup(selectedNode, collapsedGroupIds)) return null;
  const res = computePathSpotlight(nodes, edges, selectedNode.id);
  return { nodeIds: res.nodeIds, edgeIds: res.edgeIds };
}

export function resolveActiveFocus(
  hoverFocus: CanvasFocusSet | null,
  selectedChainFocus: CanvasFocusSet | null,
  hoveredNodeId: string | null,
  selectedNodeId: string | null,
): CanvasFocusSet | null {
  if (hoverFocus && (!selectedNodeId || hoveredNodeId !== selectedNodeId)) {
    return hoverFocus;
  }
  return selectedChainFocus;
}

function tintMarker(marker: FlowEdge['markerEnd'], color: string, fallbackType?: MarkerType) {
  if (marker && typeof marker === 'object') return { ...marker, color };
  if (!marker && fallbackType) return { type: fallbackType, color };
  return marker;
}

export function decorateFocusEdges(
  baseEdges: FlowEdge[],
  activeFocus: CanvasFocusSet | null,
  selectedEdgeId?: string | null,
): FlowEdge[] {
  if (!activeFocus) return baseEdges;
  const selectionRing = 'var(--fs-selection-ring, #2563eb)';
  const focusStroke = 'var(--fs-edge-focus-stroke, #475569)';
  return baseEdges.map((edge) => {
    const isEdgeSelected = Boolean(edge.selected || (selectedEdgeId && edge.id === selectedEdgeId));
    const selectedPatch = isEdgeSelected
      ? {
          markerEnd: tintMarker(edge.markerEnd, selectionRing, MarkerType.ArrowClosed),
          ...(edge.markerStart ? { markerStart: tintMarker(edge.markerStart, selectionRing) } : {}),
        }
      : null;
    const isFocusEdge = activeFocus.edgeIds.has(edge.id);
    const baseW = typeof edge.style?.strokeWidth === 'number' ? edge.style.strokeWidth : 1.5;
    if (isFocusEdge) {
      const hasCustomColor = Boolean(edge.data?.style?.strokeColor || edge.style?.stroke);
      const nextStroke = isEdgeSelected ? selectionRing : hasCustomColor ? edge.style?.stroke : focusStroke;
      return {
        ...edge,
        ...(selectedPatch ||
          (!hasCustomColor
            ? {
                markerEnd: tintMarker(edge.markerEnd, focusStroke, MarkerType.ArrowClosed),
                ...(edge.markerStart ? { markerStart: tintMarker(edge.markerStart, focusStroke) } : {}),
              }
            : {})),
        style: {
          ...edge.style,
          opacity: 1,
          ...(nextStroke ? { stroke: nextStroke } : {}),
          strokeWidth: Math.max(baseW + 1.5, 3),
          transition: 'opacity 0.16s ease, stroke-width 0.16s ease',
        },
      };
    }
    return {
      ...edge,
      ...(selectedPatch || {}),
      style: {
        ...edge.style,
        ...(isEdgeSelected ? { stroke: selectionRing, strokeWidth: Math.max(baseW, 2) } : {}),
        opacity: 0.5,
        transition: 'opacity 0.16s ease, stroke-width 0.16s ease',
      },
    };
  });
}
