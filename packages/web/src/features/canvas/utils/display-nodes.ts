import { Position, type NodeHandle } from '@xyflow/react';
import {
  getDefaultNodeSize,
  getNodeRegistryEntry,
  getShapeBorderNormalizedPoint,
  parseBorderAnchorHandle,
  type BorderSide,
  type FlowEdge,
  type FlowNode,
} from '@flowstudio/shared';
import type { PathSpotlightResult } from './path-spotlight';
import { isNodeLocked } from './node-lock-manager';

export const POOL_Z_INDEX = -2000;
export const LANE_Z_INDEX = -1500;
export const GROUP_Z_INDEX = -1200;
export const ACTIVE_GROUP_Z_INDEX = 1200;
export const ACTIVE_GROUP_EDGE_Z_INDEX = 2250;
export const ACTIVE_GROUP_CHILD_Z_INDEX = 2300;

export function computeActiveGroupEdgeZIndex(
  edge: Pick<FlowEdge, 'source' | 'target'>,
  activeGroupId: string,
  ownNodeIds: ReadonlySet<string>,
  selectedNodeIds: ReadonlySet<string>,
  nodeById: ReadonlyMap<string, FlowNode>
): number {
  const resolveEndpointNodeZ = (nodeId: string): number => {
    const n = nodeById.get(nodeId);
    if (!n || !n.parentId) return 0;
    const isSelected = selectedNodeIds.has(nodeId) || Boolean(n.selected);
    const baseZ =
      nodeId === activeGroupId
        ? ACTIVE_GROUP_Z_INDEX
        : ownNodeIds.has(nodeId)
        ? ACTIVE_GROUP_CHILD_Z_INDEX
        : typeof n.zIndex === 'number'
        ? n.zIndex
        : 0;
    return baseZ + (isSelected ? 1000 : 0);
  };
  const nodeZ = Math.max(resolveEndpointNodeZ(edge.source), resolveEndpointNodeZ(edge.target));
  return ACTIVE_GROUP_EDGE_Z_INDEX - nodeZ;
}

export function getSwimlaneBaseZIndex(type: FlowNode['type']): number | undefined {
  if (type === 'pool') return POOL_Z_INDEX;
  if (type === 'lane') return LANE_Z_INDEX;
  return undefined;
}

function getBaseContainerZIndex(
  node: FlowNode,
  collapsedGroupIds?: ReadonlySet<string>
): number | undefined {
  if (node.type === 'group') {
    const isCollapsed = collapsedGroupIds ? collapsedGroupIds.has(node.id) : Boolean(node.data?.isCollapsed);
    return isCollapsed ? undefined : GROUP_Z_INDEX;
  }
  return getSwimlaneBaseZIndex(node.type);
}

export type NodeHoverFocusState = 'none' | 'focus' | 'dim';

export interface DisplayNodeCacheEntry {
  raw: FlowNode;
  draggable: false | undefined;
  zIndex: number | undefined;
  hasSpotlightDim: boolean;
  isHighlighted: boolean;
  hoverState: NodeHoverFocusState;
  isGroupOverlapBlurred?: boolean;
  handlesSig?: string;
  precomputeW?: number;
  precomputeH?: number;
  derived: FlowNode;
}

export interface DeriveDisplayNodesOptions {
  hasSpotlightDim: boolean;
  spotlightResult: PathSpotlightResult | null;
  isReadOnly: boolean;
  hoverFocusNodeIds?: ReadonlySet<string> | null;
  isCompactOverview?: boolean;
  collapsedGroupIds?: ReadonlySet<string>;
  activeGroupId?: string | null;
  groupOverlapBlurredNodeIds?: ReadonlySet<string> | null;
  precomputeHandles?: boolean;
  edges?: readonly FlowEdge[];
  proxyHandlesByGroupId?: ReadonlyMap<string, readonly string[]>;
}

const POSITION_BY_SIDE: Record<BorderSide, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
};

const COLLAPSED_GROUP_BASE_HANDLES = ['top', 'right', 'bottom', 'left'] as const;
const edgeBorderHandlesCache = new WeakMap<readonly FlowEdge[], Map<string, string[]>>();

function getEdgeBorderHandlesMap(edges?: readonly FlowEdge[]): Map<string, string[]> | null {
  if (!edges || edges.length === 0) return null;
  let cached = edgeBorderHandlesCache.get(edges);
  if (cached) return cached;
  const sets = new Map<string, Set<string>>();
  const record = (nodeId: string, handleId?: string | null) => {
    if (!handleId || !parseBorderAnchorHandle(handleId)) return;
    let s = sets.get(nodeId);
    if (!s) {
      s = new Set();
      sets.set(nodeId, s);
    }
    s.add(handleId);
  };
  for (const e of edges) {
    record(e.source, e.sourceHandle);
    record(e.target, e.targetHandle);
  }
  cached = new Map();
  for (const [id, s] of sets) cached.set(id, Array.from(s).sort());
  edgeBorderHandlesCache.set(edges, cached);
  return cached;
}

function collectPrecomputedHandleIds(
  node: FlowNode,
  isCollapsedGroup: boolean,
  edgeHandlesMap: Map<string, string[]> | null,
  proxyHandlesByGroupId?: ReadonlyMap<string, readonly string[]>,
): string[] | null {
  if (node.type === 'pool' || node.type === 'lane' || (node.type === 'group' && !isCollapsedGroup)) {
    return null;
  }
  const merged = new Set<string>();
  if (isCollapsedGroup) {
    for (const hid of COLLAPSED_GROUP_BASE_HANDLES) merged.add(hid);
    const proxy = proxyHandlesByGroupId?.get(node.id);
    if (proxy) {
      for (const hid of proxy) merged.add(hid);
    }
  } else {
    const defined = getNodeRegistryEntry(node.type)?.handles ?? [];
    for (const h of defined) merged.add(h.id);
  }
  const edgeHandles = edgeHandlesMap?.get(node.id);
  if (edgeHandles) {
    for (const hid of edgeHandles) merged.add(hid);
  }
  return merged.size > 0 ? Array.from(merged).sort() : null;
}

function buildPrecomputedNodeHandles(
  nodeType: FlowNode['type'],
  width: number,
  height: number,
  handleIds: string[],
): NodeHandle[] {
  const handles: NodeHandle[] = [];
  for (const hid of handleIds) {
    const parsed = parseBorderAnchorHandle(hid);
    if (!parsed) continue;
    const { u, v } = getShapeBorderNormalizedPoint(parsed.side, parsed.offset, nodeType, {
      width,
      height,
    });
    const x =
      parsed.side === 'left'
        ? u * width
        : parsed.side === 'right'
        ? u * width - 1
        : u * width - 0.5;
    const y =
      parsed.side === 'top'
        ? v * height
        : parsed.side === 'bottom'
        ? v * height - 1
        : v * height - 0.5;
    handles.push({
      id: hid,
      type: 'source',
      position: POSITION_BY_SIDE[parsed.side],
      x,
      y,
      width: 1,
      height: 1,
    });
  }
  return handles;
}

function appendNodeClassName(base: string | undefined, extra: string): string {
  if (!base) return extra;
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.includes(extra)) return base;
  return `${base} ${extra}`;
}

function sortNodesByHierarchy(nodes: FlowNode[], nodeById: Map<string, FlowNode>): FlowNode[] {
  const depthCache = new Map<string, number>();
  const getDepth = (node: FlowNode): number => {
    const cached = depthCache.get(node.id);
    if (cached !== undefined) return cached;
    let depth = 0;
    const visited = new Set<string>([node.id]);
    let curr: FlowNode | undefined = node;
    while (curr?.parentId && !visited.has(curr.parentId)) {
      visited.add(curr.parentId);
      const parent = nodeById.get(curr.parentId);
      if (!parent) break;
      depth++;
      curr = parent;
    }
    depthCache.set(node.id, depth);
    return depth;
  };
  return [...nodes].sort((a, b) => getDepth(a) - getDepth(b));
}

export function deriveDisplayNodes(
  nodes: FlowNode[],
  options: DeriveDisplayNodesOptions,
  cache?: Map<string, DisplayNodeCacheEntry>
): FlowNode[] {
  const {
    hasSpotlightDim,
    spotlightResult,
    isReadOnly,
    hoverFocusNodeIds,
    collapsedGroupIds,
    activeGroupId,
    groupOverlapBlurredNodeIds,
    precomputeHandles,
    edges,
    proxyHandlesByGroupId,
  } = options;
  const hasHoverFocus = Boolean(!hasSpotlightDim && hoverFocusNodeIds && hoverFocusNodeIds.size > 0);
  const hasActiveGroup = Boolean(activeGroupId);
  const hasGroupOverlapBlur = Boolean(groupOverlapBlurredNodeIds && groupOverlapBlurredNodeIds.size > 0);
  const edgeHandlesMap = precomputeHandles ? getEdgeBorderHandlesMap(edges) : null;

  const nodeById = new Map<string, FlowNode>();
  const lockedNodeIds = new Set<string>();
  const unresolvedParentIds: string[] = [];
  let hasSwimlaneZAdjust = false;

  for (const n of nodes) {
    nodeById.set(n.id, n);
    if (isNodeLocked(n, 'position')) {
      lockedNodeIds.add(n.id);
    }
    if (n.parentId && !nodeById.has(n.parentId)) {
      unresolvedParentIds.push(n.parentId);
    }
    const baseZ = getBaseContainerZIndex(n, collapsedGroupIds);
    if (baseZ !== undefined && (n.zIndex !== baseZ || n.style?.zIndex !== undefined)) {
      hasSwimlaneZAdjust = true;
    }
  }

  const hoverFocusedAncestors = new Set<string>();
  if (hasHoverFocus && hoverFocusNodeIds) {
    for (const focusId of hoverFocusNodeIds) {
      let curr = nodeById.get(focusId)?.parentId;
      const visited = new Set<string>([focusId]);
      while (curr && !visited.has(curr)) {
        visited.add(curr);
        hoverFocusedAncestors.add(curr);
        curr = nodeById.get(curr)?.parentId;
      }
    }
  }

  const needsTopologicalSort = unresolvedParentIds.some((pid) => nodeById.has(pid));

  const lockedContainers = new Set<string>();
  if (lockedNodeIds.size > 0) {
    for (const n of nodes) {
      if (n.parentId && lockedNodeIds.has(n.id)) {
        const visited = new Set<string>([n.id]);
        let curr: string | undefined = n.parentId;
        while (curr && !visited.has(curr)) {
          visited.add(curr);
          lockedContainers.add(curr);
          curr = nodeById.get(curr)?.parentId;
        }
      }
    }
  }

  const activeGroupMemberIds = new Set<string>();
  if (hasActiveGroup && activeGroupId) {
    for (const n of nodes) {
      if (n.id === activeGroupId || activeGroupMemberIds.has(n.id)) continue;
      const chain: string[] = [n.id];
      const visited: Set<string> = new Set([n.id]);
      let curr: string | undefined = n.parentId;
      while (curr && !visited.has(curr)) {
        if (curr === activeGroupId || activeGroupMemberIds.has(curr)) {
          for (const cid of chain) activeGroupMemberIds.add(cid);
          break;
        }
        visited.add(curr);
        chain.push(curr);
        curr = nodeById.get(curr)?.parentId;
      }
    }
  }

  const hasAnyLocked = lockedNodeIds.size > 0 || lockedContainers.size > 0;
  if (!hasSpotlightDim && !hasHoverFocus && !hasAnyLocked && !isReadOnly && !hasSwimlaneZAdjust && !needsTopologicalSort && !precomputeHandles && !hasActiveGroup && !hasGroupOverlapBlur) {
    cache?.clear();
    return nodes;
  }

  const orderedNodes = needsTopologicalSort ? sortNodesByHierarchy(nodes, nodeById) : nodes;
  const nextCache = cache ? new Map<string, DisplayNodeCacheEntry>() : null;
  const result = orderedNodes.map((node) => {
    const isLockedFromDrag =
      isReadOnly ||
      lockedNodeIds.has(node.id) ||
      lockedContainers.has(node.id);
    const draggable: false | undefined = isLockedFromDrag ? false : undefined;
    const baseZ = getBaseContainerZIndex(node, collapsedGroupIds);
    const isElevatedGroup = Boolean(hasActiveGroup && node.id === activeGroupId);
    const isElevatedChild = hasActiveGroup && activeGroupMemberIds.has(node.id);
    const targetZ = isElevatedGroup
      ? ACTIVE_GROUP_Z_INDEX
      : isElevatedChild
      ? ACTIVE_GROUP_CHILD_Z_INDEX
      : baseZ ?? node.zIndex;
    const hasStyleZOverride = (baseZ !== undefined || isElevatedGroup || isElevatedChild) && node.style?.zIndex !== undefined;
    const isHighlighted =
      hasSpotlightDim && spotlightResult
        ? spotlightResult.nodeIds.has(node.id) || spotlightResult.laneIds.has(node.id)
        : true;
    const hoverState: NodeHoverFocusState = !hasHoverFocus
      ? 'none'
      : hoverFocusNodeIds!.has(node.id)
      ? 'focus'
      : hoverFocusedAncestors.has(node.id)
      ? 'none'
      : 'dim';
    const isGroupOverlapBlurred = Boolean(hasGroupOverlapBlur && groupOverlapBlurredNodeIds!.has(node.id));

    const isCollapsedGroup =
      node.type === 'group' &&
      (collapsedGroupIds ? collapsedGroupIds.has(node.id) : Boolean(node.data?.isCollapsed));
    const fallbackSize = precomputeHandles ? getDefaultNodeSize(node.type) : null;
    const precomputeW = precomputeHandles ? (node.width ?? fallbackSize!.width) : undefined;
    const precomputeH = precomputeHandles ? (node.height ?? fallbackSize!.height) : undefined;
    const handleIds = precomputeHandles
      ? collectPrecomputedHandleIds(node, isCollapsedGroup, edgeHandlesMap, proxyHandlesByGroupId)
      : null;
    const handlesSig = precomputeHandles ? (handleIds ? handleIds.join(',') : '') : undefined;

    if (!precomputeHandles && !hasSpotlightDim && hoverState === 'none' && !isGroupOverlapBlurred && draggable === node.draggable && targetZ === node.zIndex && !hasStyleZOverride) {
      return node;
    }

    const cached = cache?.get(node.id);
    if (
      cached &&
      cached.raw === node &&
      cached.draggable === draggable &&
      cached.zIndex === targetZ &&
      cached.hasSpotlightDim === hasSpotlightDim &&
      cached.isHighlighted === isHighlighted &&
      cached.hoverState === hoverState &&
      Boolean(cached.isGroupOverlapBlurred) === isGroupOverlapBlurred &&
      cached.handlesSig === handlesSig &&
      cached.precomputeW === precomputeW &&
      cached.precomputeH === precomputeH
    ) {
      nextCache?.set(node.id, cached);
      return cached.derived;
    }

    let nextStyle = node.style;
    if (hasStyleZOverride && node.style) {
      const { zIndex: _omitted, ...restStyle } = node.style;
      nextStyle = restStyle;
    }
    if (hasSpotlightDim) {
      nextStyle = {
        ...nextStyle,
        opacity: isHighlighted ? 1 : 0.15,
        filter: isHighlighted ? undefined : 'grayscale(80%)',
        transition: 'opacity 0.2s ease, filter 0.2s ease',
      };
    }

    let nextClassName =
      hoverState === 'focus'
        ? appendNodeClassName(node.className, 'fs-node-hover-focus')
        : hoverState === 'dim'
        ? appendNodeClassName(node.className, 'fs-node-hover-dim')
        : node.className;
    if (isGroupOverlapBlurred) {
      nextClassName = appendNodeClassName(nextClassName, 'fs-node-group-overlap-blur');
    }

    const precomputedHandles =
      precomputeHandles && handleIds && precomputeW !== undefined && precomputeH !== undefined
        ? buildPrecomputedNodeHandles(node.type, precomputeW, precomputeH, handleIds)
        : undefined;

    const derived: FlowNode = {
      ...node,
      draggable,
      ...(targetZ !== undefined ? { zIndex: targetZ } : {}),
      ...(nextClassName !== node.className ? { className: nextClassName } : {}),
      ...(precomputeHandles
        ? {
            initialWidth: precomputeW,
            initialHeight: precomputeH,
            ...(precomputedHandles ? { handles: precomputedHandles } : {}),
          }
        : {}),
      style: nextStyle,
    };

    nextCache?.set(node.id, {
      raw: node,
      draggable,
      zIndex: targetZ,
      hasSpotlightDim,
      isHighlighted,
      hoverState,
      isGroupOverlapBlurred,
      handlesSig,
      precomputeW,
      precomputeH,
      derived,
    });
    return derived;
  });

  if (cache && nextCache) {
    cache.clear();
    for (const [k, v] of nextCache) cache.set(k, v);
  }
  return result;
}
