import { MarkerType } from '@xyflow/react';
import type { FlowEdge, FlowNode } from '@flowstudio/shared';
import { computePathSpotlight } from './path-spotlight';

export interface CanvasFocusSet {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
}

const SWIMLANE_TYPES = new Set(['pool', 'lane']);

export function computeHoverFocus(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  hoveredNodeId: string | null,
  collapsedGroupIds?: ReadonlySet<string>,
): CanvasFocusSet | null {
  if (!hoveredNodeId) return null;
  const target = nodes.find((n) => n.id === hoveredNodeId);
  if (target && SWIMLANE_TYPES.has(target.type ?? '')) return null;
  const seedIds = new Set<string>([hoveredNodeId]);
  const isCollapsed = target?.type === 'group' && (collapsedGroupIds ? collapsedGroupIds.has(target.id) : Boolean(target.data?.isCollapsed));
  if (target?.type === 'group' && !isCollapsed) {
    for (const n of nodes) {
      if (n.parentId === hoveredNodeId) seedIds.add(n.id);
    }
  }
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
): CanvasFocusSet | null {
  if (!selectedNodeId) return null;
  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  if (!selectedNode || SWIMLANE_TYPES.has(selectedNode.type ?? '')) return null;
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
