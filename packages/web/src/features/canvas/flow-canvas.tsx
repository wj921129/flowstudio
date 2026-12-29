/**
 * @fileoverview 主画布容器组件 (FlowCanvas)
 * @description 组装 React Flow 视口，集成自由拖拽与智能对齐参考线、橡皮筋框选、全局快捷键、正交连线与就地浮动工具条
 */

import React, { useEffect, useLayoutEffect, useCallback, useState, useRef, useMemo } from 'react';
import {
  ReactFlow,
  Background,
  SelectionMode,
  ConnectionMode,
  MarkerType,
  ConnectionLineType,
  ViewportPortal,
  useReactFlow,
  type NodeChange,
} from '@xyflow/react';
import {
  DEFAULT_SNAP_GRID,
  isFlowNodeType,
  getDefaultNodeSize,
  type FlowNode,
  type FlowEdge,
  type FlowNodeType,
  type XYPosition,
  diffMermaidToOps,
  parseDrawioXml,
  parseBpmnXml,
  hasNodeDetail,
} from '@flowstudio/shared';
import { generateUniqueId, createNodeFromType } from '../../lib/node-utils';
import { useFlowStore, getViewportZoom } from '../../stores/flow-store';
import { nodeTypes } from './custom-nodes';
import { edgeTypes, EdgeRoutingManager } from './custom-edges';
import { AlignmentGuides } from './alignment-guides';
import { ContextualActionBar } from './floating-toolbar/contextual-action-bar';
import { CanvasControls } from './canvas-controls';
import { FloatingToolbar } from '../toolbar/floating-toolbar';
import { CommentsLayer, ReviewDrawer } from '../comments';
import { CollaborativeCursors } from '../collaboration/collaborative-cursors';
import { AiBatchBanner } from '../collaboration/ai-batch-banner';
import { AiBatchDiffOverlay } from '../collaboration/ai-batch-diff-overlay';
import { useCollaboration } from '../collaboration/collaboration-provider';
import { useRemoteUsersStore } from '../collaboration/remote-users-store';
import { handleNodeDragNesting } from './utils/lane-nesting-manager';
import { findEdgeAtPosition, getEdgePoints, splitEdgeAndInsertNode, healOnDelete, getNodeWorldPosition } from './utils/split-insert-manager';
import { projectPointOntoPolyline } from './custom-edges/waypoint-path-utils';
import { CONTAINER_NODE_DRAG_MIME, EDGE_LABEL_DRAG_MIME } from '../sidebar/tabs/elements-panel';
import { computePathSpotlight, computeGlobalPathSpotlight, getDecisionBranches } from './utils/path-spotlight';
import { isNodeLocked } from './utils/node-lock-manager';
import { computeActiveGroupEdgeZIndex, deriveDisplayNodes, type DisplayNodeCacheEntry } from './utils/display-nodes';
import { computeDragAlignment, resolveSnapThreshold, type AlignGuide } from './utils/alignment-snap';
import {
  computeCanvasTranslateExtent,
  computeNodesBounds,
  shouldEnableCanvasPerfMode,
} from './utils/canvas-bounds';
import { TEMPLATES_REGISTRY, instantiateTemplate } from '../sidebar/templates';
import { useSidebarStore } from '../sidebar/sidebar-store';
import { getThemePreset } from '../sidebar/styles/theme-presets';
import { WatermarkLayer, PresentationControls, usePresentationStore } from '../presentation';
import { SnapshotDiffOverlay, SnapshotDiffSidebar } from '../snapshot';
import { NodeContentPopover } from './node-content-popover';
import { GroupPipOverlay } from './group-pip-overlay';
import {
  GroupViewStoreContext,
  buildProxyHandleKeysMap,
  createGroupViewContextStore,
  type GroupViewContextStoreApi,
} from './context/group-view-context';
import {
  CanvasFocusStoreContext,
  createCanvasFocusStore,
  type CanvasFocusStoreApi,
} from './context/canvas-focus-store';
import {
  applyCompactPositionOverrides,
  deriveGroupViewBaseProjection,
  stabilizeCollapsedGroupIds,
  syncCompactMovedEdgeWaypoints,
  type CompactOverlayCacheEntry,
  type GroupStats,
} from './utils/group-view-projection';
import {
  computeActiveGroupOverlap,
  computeSelectedChainFocus,
  resolveActiveExpandedGroupId,
} from './utils/canvas-focus';
import { resolveCollapsedGroupIds, useGroupViewStore } from '../../stores/group-view-store';


const CURSOR_BROADCAST_INTERVAL_MS = 40;
const CONTAINER_NODE_TYPE_SET = new Set(['pool', 'lane', 'group']);
const SWIMLANE_CONTAINER_TYPE_SET = new Set(['pool', 'lane']);
const PRO_OPTIONS = { hideAttribution: true };
const CONNECTION_LINE_STYLE = {
  stroke: 'var(--fs-selection-ring, #2563eb)',
  strokeWidth: 2,
  strokeDasharray: '4,4',
};
const DEFAULT_EDGE_OPTIONS = {
  type: 'orthogonal' as const,
  markerEnd: { type: MarkerType.ArrowClosed },
};
const IS_VALID_CONNECTION = (connection: { source?: string | null; target?: string | null }) =>
  Boolean(connection.source && connection.target && connection.source !== connection.target);
const FIT_VIEW_OPTIONS = { includeHiddenNodes: true };

function resolveDropNodeSize(
  type: FlowNodeType,
  orientation: 'horizontal' | 'vertical',
  hasExistingPool: boolean
): { width: number; height: number } {
  if (type === 'pool') {
    return orientation === 'horizontal' ? { width: 800, height: 440 } : { width: 520, height: 520 };
  }
  if (type === 'lane' && !hasExistingPool) {
    return { width: 260, height: 520 };
  }
  return getDefaultNodeSize(type);
}

export const FlowCanvas: React.FC = () => {
  const nodes = useFlowStore((s) => s.nodes);
  const edges = useFlowStore((s) => s.edges);
  const activeTool = useFlowStore((s) => s.activeTool);
  const onNodesChange = useFlowStore((s) => s.onNodesChange);
  const onEdgesChange = useFlowStore((s) => s.onEdgesChange);
  const onConnect = useFlowStore((s) => s.onConnect);
  const addNode = useFlowStore((s) => s.addNode);
  const addNodes = useFlowStore((s) => s.addNodes);
  const appendSubgraph = useFlowStore((s) => s.appendSubgraph);
  const setSelectedNodes = useFlowStore((s) => s.setSelectedNodes);
  const setSelectedEdge = useFlowStore((s) => s.setSelectedEdge);
  const selectedNodeIds = useFlowStore((s) => s.selectedNodeIds);
  const selectedEdgeId = useFlowStore((s) => s.selectedEdgeId);
  const groupSelectedNodes = useFlowStore((s) => s.groupSelectedNodes);
  const ungroupNodes = useFlowStore((s) => s.ungroupNodes);
  const deleteSelected = useFlowStore((s) => s.deleteSelected);
  const undo = useFlowStore((s) => s.undo);
  const redo = useFlowStore((s) => s.redo);
  const setActiveTool = useFlowStore((s) => s.setActiveTool);
  const isSpacePanning = useFlowStore((s) => s.isSpacePanning);
  const setSpacePanning = useFlowStore((s) => s.setSpacePanning);
  const applyIncrementalUpdate = useFlowStore((s) => s.applyIncrementalUpdate);
  const spotlightActive = useFlowStore((s) => s.spotlightActive);
  const spotlightTargetId = useFlowStore((s) => s.spotlightTargetId);
  const spotlightBranchFilter = useFlowStore((s) => s.spotlightBranchFilter);
  const toggleSpotlightMode = useFlowStore((s) => s.toggleSpotlightMode);
  const setSpotlightTarget = useFlowStore((s) => s.setSpotlightTarget);
  const followingUserId = useFlowStore((s) => s.followingUserId);
  const setFollowingUser = useFlowStore((s) => s.setFollowingUser);
  const toastMessage = useFlowStore((s) => s.toastMessage);
  const showToast = useFlowStore((s) => s.showToast);
  const isReadOnly = usePresentationStore((s) => s.isReadOnly);
  const isPresenting = usePresentationStore((s) => s.isPresenting);
  const isReconnectingEdge = useFlowStore((s) => s.isReconnectingEdge);
  const collapsedOverrides = useGroupViewStore((s) => s.collapsedOverrides);
  const compactPositions = useGroupViewStore((s) => s.compactPositions);
  const compactOrigin = useGroupViewStore((s) => s.compactOrigin);
  const isPipOpen = useGroupViewStore((s) => Boolean(s.activePipGroupId));
  const isPipMaximized = useGroupViewStore((s) => Boolean(s.activePipGroupId && s.isPipMaximized));
  const closePip = useGroupViewStore((s) => s.closePip);
  const syncGroupDiagram = useGroupViewStore((s) => s.syncDiagram);
  const [isConnectingEdge, setIsConnectingEdge] = useState(false);
  const effectivePanMode = isSpacePanning || isReadOnly || activeTool === 'pan';

  const { screenToFlowPosition, setViewport, getZoom } = useReactFlow();
  const collab = useCollaboration();
  const setAlignmentSnapEnabled = useFlowStore((s) => s.setAlignmentSnapEnabled);
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const compactDragOriginRef = useRef<Map<string, { compactStart: XYPosition; rawStart: XYPosition }>>(new Map());
  const focusStoreRef = useRef<CanvasFocusStoreApi | null>(null);
  if (!focusStoreRef.current) {
    focusStoreRef.current = createCanvasFocusStore('fs-edge-focus-arrow');
  }
  const focusStore = focusStoreRef.current;

  useEffect(() => {
    compactDragOriginRef.current.clear();
    syncGroupDiagram(collab?.diagramId ?? null);
  }, [collab?.diagramId, syncGroupDiagram]);

  const diagramOrientationMeta = useFlowStore((s) => s.diagramOrientation);
  const diagramOrientation = useMemo<'vertical' | 'horizontal'>(() => {
    if (diagramOrientationMeta === 'horizontal' || diagramOrientationMeta === 'vertical') {
      return diagramOrientationMeta;
    }
    const hasHorizPool = nodes.some((n) => n.type === 'pool' && n.data?.orientation === 'horizontal');
    return hasHorizPool ? 'horizontal' : 'vertical';
  }, [diagramOrientationMeta, nodes]);

  const prevCollapsedGroupIdsRef = useRef<Set<string> | null>(null);
  const collapsedGroupIds = useMemo(() => {
    const next = stabilizeCollapsedGroupIds(
      resolveCollapsedGroupIds(nodes, collapsedOverrides),
      prevCollapsedGroupIdsRef.current,
    );
    prevCollapsedGroupIdsRef.current = next;
    return next;
  }, [nodes, collapsedOverrides]);

  const compactOverrideKeySig = useMemo(
    () => Object.keys(compactPositions).sort().join(','),
    [compactPositions],
  );
  const compactOverrideKeySet = useMemo(
    () => (compactOverrideKeySig ? new Set(compactOverrideKeySig.split(',')) : undefined),
    [compactOverrideKeySig],
  );

  const prevStatsMapRef = useRef<Map<string, GroupStats> | null>(null);
  const baseGroupProjection = useMemo(() => {
    const next = deriveGroupViewBaseProjection(
      nodes,
      edges,
      collapsedGroupIds,
      diagramOrientation,
      compactOverrideKeySet,
      compactOrigin,
      prevStatsMapRef.current,
    );
    prevStatsMapRef.current = next.groupStatsMap;
    return next;
  }, [nodes, edges, collapsedGroupIds, diagramOrientation, compactOverrideKeySet, compactOrigin]);

  const compactOverlayCacheRef = useRef<Map<string, CompactOverlayCacheEntry>>(new Map());
  const groupProjection = useMemo(
    () => applyCompactPositionOverrides(baseGroupProjection, compactPositions, compactOverlayCacheRef.current),
    [baseGroupProjection, compactPositions],
  );

  const compactOriginRef = useRef<XYPosition | null>(null);
  compactOriginRef.current = groupProjection.compactOrigin;

  useEffect(() => {
    if (!groupProjection.isCompactOverview) {
      compactDragOriginRef.current.clear();
      compactOverlayCacheRef.current.clear();
      const gv = useGroupViewStore.getState();
      if (Object.keys(gv.compactPositions).length > 0 || gv.compactOrigin !== null) {
        gv.clearCompactPositions();
      }
    }
  }, [groupProjection.isCompactOverview]);

  const proxyHandleKeysByGroupId = useMemo(
    () => buildProxyHandleKeysMap(groupProjection.proxyHandlesByGroupId),
    [groupProjection.proxyHandlesByGroupId],
  );

  const groupViewStoreRef = useRef<GroupViewContextStoreApi | null>(null);
  if (!groupViewStoreRef.current) {
    const store = createGroupViewContextStore();
    store.setState({
      groupStatsMap: groupProjection.groupStatsMap,
      collapsedGroupIds,
      proxyHandleKeysByGroupId,
      isCompactOverview: groupProjection.isCompactOverview,
    });
    groupViewStoreRef.current = store;
  }
  const groupViewStore = groupViewStoreRef.current;

  useLayoutEffect(() => {
    groupViewStore.getState().sync({
      groupStatsMap: groupProjection.groupStatsMap,
      collapsedGroupIds,
      proxyHandleKeysByGroupId,
      isCompactOverview: groupProjection.isCompactOverview,
    });
  }, [
    groupViewStore,
    groupProjection.groupStatsMap,
    collapsedGroupIds,
    proxyHandleKeysByGroupId,
    groupProjection.isCompactOverview,
  ]);

  // 拖拽悬停至连线附近的预览态状态（插入步骤或放置连线标签）
  const [hoveredEdgeForInsert, setHoveredEdgeForInsert] = useState<{
    edgeId: string;
    point: { x: number; y: number };
    mode: 'insert' | 'label';
  } | null>(null);

  const followingUser = useRemoteUsersStore((s) =>
    followingUserId ? s.remoteUsers.find((u) => u.clientId === followingUserId) ?? null : null
  );

  // 监听并执行主讲人视角与聚光灯带看跟随 (M1)
  useEffect(() => {
    if (!followingUser) return;

    if (followingUser.viewport) {
      setViewport(
        { x: followingUser.viewport.x, y: followingUser.viewport.y, zoom: followingUser.viewport.zoom },
        { duration: 150 }
      );
    }

    // 同步聚光灯带看高亮链路
    if (followingUser.spotlightTargetId) {
      if (!spotlightActive || spotlightTargetId !== followingUser.spotlightTargetId) {
        toggleSpotlightMode(true);
        setSpotlightTarget(followingUser.spotlightTargetId, 'all');
      }
    } else if (spotlightActive) {
      toggleSpotlightMode(false);
      setSpotlightTarget(null);
    }
  }, [
    followingUser,
    setViewport,
    spotlightActive,
    spotlightTargetId,
    toggleSpotlightMode,
    setSpotlightTarget,
  ]);

  const hoverPopoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverPopoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPointerInPopoverRef = useRef(false);

  const clearHoverPopoverTimers = useCallback(() => {
    if (hoverPopoverOpenTimerRef.current) {
      clearTimeout(hoverPopoverOpenTimerRef.current);
      hoverPopoverOpenTimerRef.current = null;
    }
    if (hoverPopoverCloseTimerRef.current) {
      clearTimeout(hoverPopoverCloseTimerRef.current);
      hoverPopoverCloseTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearHoverPopoverTimers(), [clearHoverPopoverTimers]);

  const scheduleCloseContentPopover = useCallback(() => {
    if (hoverPopoverOpenTimerRef.current) {
      clearTimeout(hoverPopoverOpenTimerRef.current);
      hoverPopoverOpenTimerRef.current = null;
    }
    if (hoverPopoverCloseTimerRef.current) {
      clearTimeout(hoverPopoverCloseTimerRef.current);
    }
    hoverPopoverCloseTimerRef.current = setTimeout(() => {
      hoverPopoverCloseTimerRef.current = null;
      if (!isPointerInPopoverRef.current) {
        useFlowStore.getState().openContentPopover(null);
      }
    }, 180);
  }, []);

  const scheduleOpenContentPopover = useCallback(
    (nodeId: string) => {
      clearHoverPopoverTimers();
      if (isSpacePanning || isPresenting || isReconnectingEdge || isConnectingEdge) {
        useFlowStore.getState().openContentPopover(null);
        return;
      }
      const store = useFlowStore.getState();
      const target = store.nodes.find((n) => n.id === nodeId);
      if (
        !target ||
        CONTAINER_NODE_TYPE_SET.has(target.type ?? '') ||
        !hasNodeDetail(target.data)
      ) {
        if (store.contentPopoverNodeId) store.openContentPopover(null);
        return;
      }
      if (store.contentPopoverNodeId === nodeId) return;
      if (store.contentPopoverNodeId) store.openContentPopover(null);
      hoverPopoverOpenTimerRef.current = setTimeout(() => {
        hoverPopoverOpenTimerRef.current = null;
        const latest = useFlowStore.getState();
        if (latest.isSpacePanning || usePresentationStore.getState().isPresenting) return;
        latest.openContentPopover(nodeId);
      }, 500);
    },
    [clearHoverPopoverTimers, isSpacePanning, isPresenting, isReconnectingEdge, isConnectingEdge]
  );

  const handlePopoverMouseEnter = useCallback(() => {
    isPointerInPopoverRef.current = true;
    if (hoverPopoverCloseTimerRef.current) {
      clearTimeout(hoverPopoverCloseTimerRef.current);
      hoverPopoverCloseTimerRef.current = null;
    }
  }, []);

  const handlePopoverMouseLeave = useCallback(() => {
    isPointerInPopoverRef.current = false;
    scheduleCloseContentPopover();
  }, [scheduleCloseContentPopover]);

  useEffect(() => {
    if (isSpacePanning || isPresenting || spotlightActive || isReconnectingEdge || isConnectingEdge) {
      focusStore.getState().clearHoverImmediate();
    }
    if (isSpacePanning || isPresenting || isReconnectingEdge || isConnectingEdge) {
      clearHoverPopoverTimers();
      isPointerInPopoverRef.current = false;
      if (useFlowStore.getState().contentPopoverNodeId) {
        useFlowStore.getState().openContentPopover(null);
      }
    }
  }, [focusStore, isSpacePanning, isPresenting, spotlightActive, isReconnectingEdge, isConnectingEdge, clearHoverPopoverTimers]);

  useEffect(() => () => focusStore.getState().dispose(), [focusStore]);

  useEffect(() => {
    focusStore.getState().syncGraph(groupProjection.nodes, groupProjection.edges, collapsedGroupIds);
  }, [focusStore, groupProjection.nodes, groupProjection.edges, collapsedGroupIds]);

  useEffect(() => {
    focusStore.getState().setSuppressed(spotlightActive);
  }, [focusStore, spotlightActive]);

  const selectedChainFocus = useMemo(() => {
    if (
      spotlightActive ||
      isReconnectingEdge ||
      isConnectingEdge ||
      selectedEdgeId ||
      selectedNodeIds.length !== 1
    ) {
      return null;
    }
    return computeSelectedChainFocus(
      groupProjection.nodes,
      groupProjection.edges,
      selectedNodeIds[0],
      collapsedGroupIds,
    );
  }, [
    spotlightActive,
    isReconnectingEdge,
    isConnectingEdge,
    selectedEdgeId,
    selectedNodeIds,
    groupProjection.nodes,
    groupProjection.edges,
    collapsedGroupIds,
  ]);

  const activeGroupId = useMemo(() => {
    if (spotlightActive || isReconnectingEdge || isConnectingEdge) return null;
    return resolveActiveExpandedGroupId(
      groupProjection.nodes,
      selectedNodeIds,
      selectedEdgeId,
      collapsedGroupIds,
    );
  }, [
    spotlightActive,
    isReconnectingEdge,
    isConnectingEdge,
    groupProjection.nodes,
    selectedNodeIds,
    selectedEdgeId,
    collapsedGroupIds,
  ]);

  const groupOverlap = useMemo(() => {
    if (!activeGroupId) return null;
    const manager = EdgeRoutingManager.getInstance();
    return computeActiveGroupOverlap(
      groupProjection.nodes,
      groupProjection.edges,
      activeGroupId,
      collapsedGroupIds,
      selectedChainFocus?.edgeIds ?? null,
      (eid) => manager.getEdgeSegments(eid),
    );
  }, [
    activeGroupId,
    groupProjection.nodes,
    groupProjection.edges,
    collapsedGroupIds,
    selectedChainFocus,
  ]);

  useEffect(() => {
    focusStore.getState().setGroupOverlap(groupOverlap);
  }, [focusStore, groupOverlap]);

  useEffect(() => {
    focusStore
      .getState()
      .setSelectedChainFocus(
        selectedChainFocus,
        selectedNodeIds.length === 1 && !selectedEdgeId ? selectedNodeIds[0] : null
      );
  }, [focusStore, selectedChainFocus, selectedNodeIds, selectedEdgeId]);

  const autoSpotlightTargetId = useMemo(() => {
    if (selectedNodeIds.length === 1 && !selectedEdgeId) return selectedNodeIds[0];
    return null;
  }, [selectedNodeIds, selectedEdgeId]);

  const effectiveSpotlightTargetId = spotlightActive ? (spotlightTargetId || autoSpotlightTargetId) : null;

  const spotlightResult = useMemo(() => {
    if (!spotlightActive) return null;
    const spNodes = groupProjection.isCompactOverview ? groupProjection.nodes : nodes;
    const spEdges = groupProjection.isCompactOverview ? groupProjection.edges : edges;
    if (effectiveSpotlightTargetId) {
      return computePathSpotlight(spNodes, spEdges, effectiveSpotlightTargetId, {
        decisionBranchFilter: spotlightBranchFilter,
      });
    }
    return computeGlobalPathSpotlight(spNodes, spEdges);
  }, [spotlightActive, effectiveSpotlightTargetId, spotlightBranchFilter, groupProjection.isCompactOverview, groupProjection.nodes, groupProjection.edges, nodes, edges]);

  const decisionBranches = useMemo(() => {
    if (!effectiveSpotlightTargetId) return [];
    return getDecisionBranches(effectiveSpotlightTargetId, edges);
  }, [effectiveSpotlightTargetId, edges]);

  const contentHeight = useMemo(
    () => computeNodesBounds(groupProjection.nodes)?.height ?? 0,
    [groupProjection.nodes],
  );
  const containerHeightRef = useRef(0);
  const isCanvasPerfModeRef = useRef(false);
  const [isCanvasPerfMode, setIsCanvasPerfMode] = useState(false);
  const perfInputsRef = useRef({ nodeCount: 0, contentHeight: 0 });
  perfInputsRef.current = { nodeCount: groupProjection.nodes.length, contentHeight };

  const syncCanvasPerfMode = useCallback((zoom: number) => {
    const container = canvasContainerRef.current;
    const heightPx = containerHeightRef.current || container?.clientHeight || 0;
    const { nodeCount, contentHeight: ch } = perfInputsRef.current;
    const next = shouldEnableCanvasPerfMode(heightPx, zoom, nodeCount, ch);
    if (container) {
      container.classList.toggle('fs-canvas-perf-mode', next);
    }
    if (isCanvasPerfModeRef.current !== next) {
      isCanvasPerfModeRef.current = next;
      setIsCanvasPerfMode(next);
    }
  }, []);

  const readLiveZoom = useCallback(() => {
    try {
      const z = getZoom();
      if (Number.isFinite(z) && z > 0) return z;
    } catch {}
    return getViewportZoom();
  }, [getZoom]);

  useLayoutEffect(() => {
    const container = canvasContainerRef.current;
    if (!container) return;
    containerHeightRef.current = container.clientHeight;
    syncCanvasPerfMode(readLiveZoom());
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        containerHeightRef.current = rect.height;
        syncCanvasPerfMode(readLiveZoom());
      }
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [syncCanvasPerfMode, readLiveZoom]);

  useEffect(() => {
    syncCanvasPerfMode(readLiveZoom());
  }, [groupProjection.nodes.length, contentHeight, syncCanvasPerfMode, readLiveZoom]);

  const shouldPrecomputeHandles = groupProjection.nodes.length > 30;
  const shouldVirtualize = shouldPrecomputeHandles && !isCanvasPerfMode;
  const displayNodeCacheRef = useRef<Map<string, DisplayNodeCacheEntry>>(new Map());

  const displayNodes = useMemo(() => {
    const hasSpotlightDim = Boolean(spotlightActive && spotlightResult);
    return deriveDisplayNodes(
      groupProjection.nodes,
      {
        hasSpotlightDim,
        spotlightResult,
        isReadOnly,
        isCompactOverview: groupProjection.isCompactOverview,
        collapsedGroupIds,
        activeGroupId,
        groupOverlapBlurredNodeIds: groupOverlap?.blurredNodeIds ?? null,
        precomputeHandles: shouldPrecomputeHandles,
        edges: groupProjection.edges,
        proxyHandlesByGroupId: groupProjection.proxyHandlesByGroupId,
      },
      displayNodeCacheRef.current
    );
  }, [
    groupProjection.nodes,
    groupProjection.edges,
    groupProjection.proxyHandlesByGroupId,
    groupProjection.isCompactOverview,
    shouldPrecomputeHandles,
    spotlightActive,
    spotlightResult,
    isReadOnly,
    collapsedGroupIds,
    activeGroupId,
    groupOverlap,
  ]);

  const displayNodesRef = useRef<FlowNode[]>(displayNodes);
  displayNodesRef.current = displayNodes;

  useMemo(() => {
    EdgeRoutingManager.getInstance().updateNodes(displayNodes, collapsedGroupIds);
  }, [displayNodes, collapsedGroupIds]);

  useEffect(() => () => EdgeRoutingManager.getInstance().reset(), []);

  const displayEdges = useMemo(() => {
    const baseEdges = groupProjection.edges;
    const tintMarker = (marker: FlowEdge['markerEnd'], color: string, fallbackType?: MarkerType) => {
      if (marker && typeof marker === 'object') return { ...marker, color };
      if (!marker && fallbackType) return { type: fallbackType, color };
      return marker;
    };

    const selectionRing = 'var(--fs-selection-ring, #2563eb)';
    const hasSelected = Boolean(selectedEdgeId) || baseEdges.some((e) => e.selected);
    if (!spotlightResult && !hoveredEdgeForInsert && !hasSelected && !groupOverlap) return baseEdges;
    const edgeIds = spotlightResult?.edgeIds;
    const ownEdgeNodeById = groupOverlap ? new Map(displayNodes.map((n) => [n.id, n])) : null;
    const selectedNodeIdSet = groupOverlap ? new Set(selectedNodeIds) : null;

    return baseEdges.map((edge) => {
      const isHovered = hoveredEdgeForInsert?.edgeId === edge.id;
      if (isHovered) {
        return {
          ...edge,
          animated: true,
          style: {
            ...edge.style,
            stroke: '#6366f1',
            strokeWidth: 3,
            strokeDasharray: '6,6',
          },
        };
      }

      const isEdgeSelected = Boolean(edge.selected || (selectedEdgeId && edge.id === selectedEdgeId));
      const selectedPatch = isEdgeSelected
        ? {
            markerEnd: tintMarker(edge.markerEnd, selectionRing, MarkerType.ArrowClosed),
            ...(edge.markerStart ? { markerStart: tintMarker(edge.markerStart, selectionRing) } : {}),
          }
        : null;

      if (spotlightResult) {
        const isHighlighted = edgeIds ? edgeIds.has(edge.id) : true;
        const dimOthers = spotlightActive;
        const nextStroke = isEdgeSelected || isHighlighted ? selectionRing : edge.style?.stroke;
        return {
          ...edge,
          ...(selectedPatch || {}),
          ...(isHighlighted && !selectedPatch
            ? {
                markerEnd: tintMarker(edge.markerEnd, selectionRing, MarkerType.ArrowClosed),
                ...(edge.markerStart ? { markerStart: tintMarker(edge.markerStart, selectionRing) } : {}),
              }
            : {}),
          animated: isHighlighted,
          interactionWidth: dimOthers && !isHighlighted ? 0 : undefined,
          style: {
            ...edge.style,
            opacity: dimOthers ? (isHighlighted ? 1 : 0.15) : 1,
            pointerEvents: dimOthers && !isHighlighted ? 'none' : undefined,
            stroke: nextStroke,
            strokeWidth: isHighlighted || isEdgeSelected ? 2.5 : edge.style?.strokeWidth ?? 1.5,
            transition: 'opacity 0.2s ease',
          },
        };
      }

      const isBlurredByGroup = Boolean(!spotlightResult && groupOverlap?.blurredEdgeIds.has(edge.id));
      const isOwnGroupEdge = Boolean(!spotlightResult && groupOverlap?.ownEdgeIds.has(edge.id));

      if (isBlurredByGroup) {
        return {
          ...edge,
          className: edge.className
            ? edge.className.includes('fs-edge-group-overlap-blur')
              ? edge.className
              : `${edge.className} fs-edge-group-overlap-blur`
            : 'fs-edge-group-overlap-blur',
          interactionWidth: 0,
          style: {
            ...edge.style,
            pointerEvents: 'none' as const,
          },
        };
      }

      if (selectedPatch) {
        return {
          ...edge,
          ...selectedPatch,
          ...(isOwnGroupEdge && groupOverlap && ownEdgeNodeById && selectedNodeIdSet
            ? {
                zIndex: computeActiveGroupEdgeZIndex(
                  edge,
                  groupOverlap.activeGroupId,
                  groupOverlap.ownNodeIds,
                  selectedNodeIdSet,
                  ownEdgeNodeById,
                ),
              }
            : {}),
          style: {
            ...edge.style,
            stroke: selectionRing,
            strokeWidth: Math.max(typeof edge.style?.strokeWidth === 'number' ? edge.style.strokeWidth : 1.5, 2),
          },
        };
      }

      if (isOwnGroupEdge && groupOverlap && ownEdgeNodeById && selectedNodeIdSet) {
        return {
          ...edge,
          zIndex: computeActiveGroupEdgeZIndex(
            edge,
            groupOverlap.activeGroupId,
            groupOverlap.ownNodeIds,
            selectedNodeIdSet,
            ownEdgeNodeById,
          ),
        };
      }

      return edge;
    });
  }, [groupProjection.edges, spotlightResult, spotlightActive, hoveredEdgeForInsert, selectedEdgeId, groupOverlap, displayNodes, selectedNodeIds]);

  useEffect(() => {
    EdgeRoutingManager.getInstance().syncActiveEdges(new Set(displayEdges.map((e) => e.id)));
  }, [displayEdges]);

  const lastCursorBroadcastRef = useRef(0);

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!collab) return;

      const now = performance.now();
      if (now - lastCursorBroadcastRef.current < CURSOR_BROADCAST_INTERVAL_MS) return;
      lastCursorBroadcastRef.current = now;

      collab.broadcastCursor(screenToFlowPosition({ x: e.clientX, y: e.clientY }));
    },
    [collab, screenToFlowPosition]
  );

  const handleMouseLeave = useCallback(() => {
    setHoveredEdgeForInsert(null);
    focusStore.getState().clearHoverImmediate();
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    useFlowStore.getState().openContentPopover(null);
    if (!collab) return;
    lastCursorBroadcastRef.current = 0;
    collab.broadcastCursor(null);
  }, [collab, focusStore, clearHoverPopoverTimers]);

  const handleNodeMouseEnter = useCallback(
    (_event: React.MouseEvent, node: { id: string; type?: string }) => {
      if (SWIMLANE_CONTAINER_TYPE_SET.has(node.type ?? '')) return;
      if (!isSpacePanning && !isPresenting && !spotlightActive && !isReconnectingEdge && !isConnectingEdge) {
        focusStore.getState().scheduleHover(node.id);
      }
      if (node.type === 'group') {
        scheduleCloseContentPopover();
        return;
      }
      scheduleOpenContentPopover(node.id);
    },
    [
      focusStore,
      isSpacePanning,
      isPresenting,
      spotlightActive,
      isReconnectingEdge,
      isConnectingEdge,
      scheduleOpenContentPopover,
      scheduleCloseContentPopover,
    ]
  );

  const handleNodeMouseLeave = useCallback(
    (_event: React.MouseEvent, node: { id: string }) => {
      focusStore.getState().clearHoverIfMatch(node.id);
      scheduleCloseContentPopover();
    },
    [focusStore, scheduleCloseContentPopover]
  );

  const handleNodeDragStart = useCallback(() => {
    focusStore.getState().clearHoverImmediate();
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    if (useFlowStore.getState().contentPopoverNodeId) {
      useFlowStore.getState().openContentPopover(null);
    }
  }, [focusStore, clearHoverPopoverTimers]);

  /** 视口缩放随 pan/zoom 变化，对齐感应半径需要据此换算，并向协同者广播视口 */
  const handleViewportMove = useCallback(
    (_event: unknown, viewport: { x: number; y: number; zoom: number }) => {
      useFlowStore.getState().setViewportZoom(viewport.zoom);
      syncCanvasPerfMode(viewport.zoom);
      collab?.broadcastViewport?.(viewport);
    },
    [collab, syncCanvasPerfMode]
  );

  const handleViewportMoveEnd = useCallback(
    (_event: unknown, viewport: { x: number; y: number; zoom: number }) => {
      useFlowStore.getState().commitViewportZoom(viewport.zoom);
      syncCanvasPerfMode(viewport.zoom);
    },
    [syncCanvasPerfMode]
  );

  /** 用户主动平移/拖动画布时自动退出主讲人视角跟随 */
  const handleMoveStart = useCallback(
    (event: unknown) => {
      focusStore.getState().clearHoverImmediate();
      clearHoverPopoverTimers();
      isPointerInPopoverRef.current = false;
      if (useFlowStore.getState().contentPopoverNodeId) {
        useFlowStore.getState().openContentPopover(null);
      }
      if (event && followingUserId) {
        setFollowingUser(null);
      }
    },
    [focusStore, followingUserId, setFollowingUser, clearHoverPopoverTimers]
  );

  // 按住 Alt 期间临时关闭智能对齐吸附，回到逐像素自由落点
  useEffect(() => {
    const handleAltKey = (e: KeyboardEvent) => {
      if (e.key !== 'Alt') return;
      setAlignmentSnapEnabled(e.type !== 'keydown');
    };
    const restoreSnap = () => setAlignmentSnapEnabled(true);

    window.addEventListener('keydown', handleAltKey);
    window.addEventListener('keyup', handleAltKey);
    window.addEventListener('blur', restoreSnap);

    return () => {
      window.removeEventListener('keydown', handleAltKey);
      window.removeEventListener('keyup', handleAltKey);
      window.removeEventListener('blur', restoreSnap);
    };
  }, [setAlignmentSnapEnabled]);


  // 内存剪贴板（用于 Ctrl+C / Ctrl+V 节点快捷复制粘贴）
  const clipboardRef = useRef<FlowNode[]>([]);

  // 连线模式下的暂存起始源节点 ID
  const [connectSourceNodeId, setConnectSourceNodeId] = useState<string | null>(null);

  // 当工具模式切出连线模式时，清理暂存状态
  useEffect(() => {
    if (activeTool !== 'connect') {
      setConnectSourceNodeId(null);
    }
  }, [activeTool]);

  /**
   * 画布拖拽经过处理器：允许放置操作，并实时检测光标是否在连线感应区内以呈现断键插入浮标
   */
  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      if (isReadOnly || isSpacePanning || activeTool === 'pan') {
        setHoveredEdgeForInsert(null);
        return;
      }
      e.preventDefault();
      const types = Array.from(e.dataTransfer.types);
      const isLabelDrag = types.includes(EDGE_LABEL_DRAG_MIME);
      const isTemplateDrag = types.includes('application/flowstudio-template-id');
      const isContainerDrag = types.includes(CONTAINER_NODE_DRAG_MIME);
      if (isLabelDrag || isTemplateDrag) {
        e.dataTransfer.dropEffect = 'copy';
      } else {
        e.dataTransfer.dropEffect = 'move';
      }

      if (!isLabelDrag && (groupProjection.isCompactOverview || isTemplateDrag || isContainerDrag)) {
        setHoveredEdgeForInsert(null);
        return;
      }

      const flowPosition = screenToFlowPosition({
        x: e.clientX,
        y: e.clientY,
      });

      const currentNodes = isLabelDrag ? displayNodes : useFlowStore.getState().nodes;
      const currentEdges = isLabelDrag
        ? displayEdges.filter((edge) => !edge.data?.isProxyEdge)
        : useFlowStore.getState().edges;
      const hitResult = findEdgeAtPosition(
        currentEdges,
        currentNodes,
        flowPosition,
        isLabelDrag ? 28 : 20
      );

      if (hitResult) {
        setHoveredEdgeForInsert({
          edgeId: hitResult.edge.id,
          point: hitResult.projection,
          mode: isLabelDrag ? 'label' : 'insert',
        });
      } else {
        setHoveredEdgeForInsert(null);
      }
    },
    [screenToFlowPosition, isReadOnly, isSpacePanning, activeTool, groupProjection.isCompactOverview, displayNodes, displayEdges]
  );

  /**
   * 画布拖拽放置处理器：将图元落点转换为画布坐标并按光标居中生成节点；
   * 若落点在连线上则自动触发断键串接与下游智能顺推
   */
  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      if (isReadOnly || isSpacePanning || activeTool === 'pan') return;
      e.preventDefault();
      e.stopPropagation();

      if (e.dataTransfer.getData(EDGE_LABEL_DRAG_MIME)) {
        const flowPosition = screenToFlowPosition({
          x: e.clientX,
          y: e.clientY,
        });
        const store = useFlowStore.getState();
        const labelEdges = displayEdges.filter((edge) => !edge.data?.isProxyEdge);
        const hitResult = findEdgeAtPosition(labelEdges, displayNodes, flowPosition, 28);
        setHoveredEdgeForInsert(null);
        if (!hitResult) {
          store.showToast('请将标签拖放到目标连线上');
          return;
        }
        const byId = new Map(displayNodes.map((n) => [n.id, n]));
        const pts = getEdgePoints(hitResult.edge, displayNodes, byId);
        const { ratio } = projectPointOntoPolyline(pts, flowPosition);
        store.updateEdgeData(hitResult.edge.id, {
          label: hitResult.edge.data?.label || '标签',
          labelRatio: ratio,
        });
        setSelectedNodes([]);
        setSelectedEdge(hitResult.edge.id);
        store.setSelectedEdgeLabelId(hitResult.edge.id);
        store.setEditingEdgeLabelId(hitResult.edge.id);
        return;
      }

      const templateId = e.dataTransfer.getData('application/flowstudio-template-id');
      if (templateId) {
        const template = TEMPLATES_REGISTRY.find((t) => t.id === templateId);
        if (template) {
          const flowPosition = screenToFlowPosition({
            x: e.clientX,
            y: e.clientY,
          });
          const activeThemeId = useSidebarStore.getState().activeThemeId;
          const currentTheme = getThemePreset(activeThemeId);
          const instance = instantiateTemplate(template, currentTheme, flowPosition);
          const prevNodeIds = new Set(useFlowStore.getState().nodes.map((n) => n.id));

          appendSubgraph(instance.nodes, instance.edges);
          const addedNodes = useFlowStore.getState().nodes.filter((n) => !prevNodeIds.has(n.id));
          if (groupProjection.isCompactOverview) {
            const patch: Record<string, XYPosition> = {};
            for (const n of addedNodes) {
              if (!n.parentId) patch[n.id] = { x: n.position.x, y: n.position.y };
            }
            if (Object.keys(patch).length > 0) {
              const gv = useGroupViewStore.getState();
              if (!gv.compactOrigin && compactOriginRef.current) {
                gv.setCompactOrigin(compactOriginRef.current);
              }
              gv.setCompactPositions(patch);
            }
          }
          setSelectedNodes(addedNodes.length > 0 ? addedNodes.map((n) => n.id) : instance.nodes.map((n) => n.id));
          setSelectedEdge(null);
          setHoveredEdgeForInsert(null);
          return;
        }
      }

      const rawType = e.dataTransfer.getData('application/flowstudio-node-type');
      if (!isFlowNodeType(rawType)) {
        setHoveredEdgeForInsert(null);
        return;
      }
      const rawRole = e.dataTransfer.getData('application/flowstudio-node-role');
      const rawPoolOrientation = e.dataTransfer.getData('application/flowstudio-pool-orientation');
      const poolOrientation = rawPoolOrientation === 'horizontal' ? 'horizontal' : 'vertical';
      const nodeOptions =
        rawRole === 'start' || rawRole === 'end'
          ? { label: rawRole === 'start' ? '开始' : '结束', role: rawRole as 'start' | 'end' }
          : rawType === 'pool'
          ? { orientation: poolOrientation as 'horizontal' | 'vertical' }
          : undefined;

      const flowPosition = screenToFlowPosition({
        x: e.clientX,
        y: e.clientY,
      });

      const currentEdges = useFlowStore.getState().edges;
      const currentNodes = useFlowStore.getState().nodes;
      const hasExistingPool = currentNodes.some((n) => n.type === 'pool');
      const defaultSize = resolveDropNodeSize(rawType, poolOrientation, hasExistingPool);
      const centeredPosition = {
        x: flowPosition.x - defaultSize.width / 2,
        y: flowPosition.y - defaultSize.height / 2,
      };

      const hitResult =
        !groupProjection.isCompactOverview && !CONTAINER_NODE_TYPE_SET.has(rawType)
          ? findEdgeAtPosition(currentEdges, currentNodes, flowPosition, 20)
          : null;

      if (hitResult) {
        const newNode = createNodeFromType(rawType, centeredPosition, nodeOptions);
        const { nextNodes, nextEdges } = splitEdgeAndInsertNode({
          nodes: currentNodes,
          edges: currentEdges,
          targetEdge: hitResult.edge,
          newNode,
          safetyGap: 60,
        });
        const prevNodeById = new Map(currentNodes.map((n) => [n.id, n]));
        const prevEdgeById = new Map(currentEdges.map((edge) => [edge.id, edge]));
        const changedNodes = nextNodes.filter((n) => prevNodeById.get(n.id) !== n);
        const addedEdges = nextEdges.filter((edge) => !prevEdgeById.has(edge.id));
        applyIncrementalUpdate({
          putNodes: changedNodes,
          putEdges: addedEdges,
          removeEdgeIds: [hitResult.edge.id],
          selectNodeIds: [newNode.id],
        });
        setHoveredEdgeForInsert(null);
        return;
      }

      setHoveredEdgeForInsert(null);

      if (rawType === 'pool') {
        const poolNode = addNode('pool', centeredPosition, nodeOptions);
        if (poolNode?.id) {
          if (groupProjection.isCompactOverview && !poolNode.parentId) {
            const gv = useGroupViewStore.getState();
            if (!gv.compactOrigin && compactOriginRef.current) {
              gv.setCompactOrigin(compactOriginRef.current);
            }
            gv.setCompactPositions({ [poolNode.id]: { ...poolNode.position } });
          }
          setSelectedNodes([poolNode.id]);
          setSelectedEdge(null);
        }
        return;
      }

      const newNode = addNode(rawType, centeredPosition, nodeOptions);
      if (newNode?.id) {
        if (groupProjection.isCompactOverview && !newNode.parentId) {
          const gv = useGroupViewStore.getState();
          if (!gv.compactOrigin && compactOriginRef.current) {
            gv.setCompactOrigin(compactOriginRef.current);
          }
          gv.setCompactPositions({ [newNode.id]: { ...newNode.position } });
        }
        setSelectedNodes([newNode.id]);
        setSelectedEdge(null);
      }
    },
    [
      screenToFlowPosition,
      addNode,
      addNodes,
      appendSubgraph,
      applyIncrementalUpdate,
      setSelectedNodes,
      setSelectedEdge,
      isReadOnly,
      isSpacePanning,
      activeTool,
      groupProjection.isCompactOverview,
      displayNodes,
      displayEdges,
    ]
  );

  /**
   * 连线点击事件处理器：激活连线属性模式，并清空所有节点选中状态；
   * 选中后自动触发链路走查
   */
  const handleEdgeClick = useCallback(
    (event: React.MouseEvent, edge: { id: string; data?: Record<string, unknown> }) => {
      if (isSpacePanning || isPresenting || edge.data?.isProxyEdge) return;
      setSelectedNodes([]);
      setSelectedEdge(edge.id);
      setConnectSourceNodeId(null);

      if (event.altKey) {
        toggleSpotlightMode(true);
        setSpotlightTarget(edge.id, 'all');
      }
    },
    [isSpacePanning, isPresenting, setSelectedNodes, setSelectedEdge, toggleSpotlightMode, setSpotlightTarget]
  );

  const handleSelectionChange = useCallback(
    ({ nodes: selectedNodes, edges: selectedEdges }: { nodes: FlowNode[]; edges: FlowEdge[] }) => {
      const { isSpacePanning: spacePanningNow } = useFlowStore.getState();
      if (spacePanningNow) return;
      const nodeIds = selectedNodes.map((n) => n.id);
      setSelectedNodes(nodeIds);
      if (selectedEdges.length > 0) {
        setSelectedEdge(selectedEdges[0].id);
      } else if (nodeIds.length > 0) {
        setSelectedEdge(null);
      }
    },
    [setSelectedNodes, setSelectedEdge]
  );

  const handleConnect = useCallback(
    (connection: any) => {
      setConnectSourceNodeId(null);
      onConnect(connection);
    },
    [onConnect]
  );

  const handleConnectStart = useCallback(() => {
    setConnectSourceNodeId(null);
    focusStore.getState().clearHoverImmediate();
    setIsConnectingEdge(true);
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    useFlowStore.getState().openContentPopover(null);
  }, [focusStore, clearHoverPopoverTimers]);

  const handleEdgeDoubleClick = useCallback(
    (_e: React.MouseEvent, edge: { id: string; data?: Record<string, unknown> }) => {
      const { isSpacePanning: spaceNow, activeTool: toolNow } = useFlowStore.getState();
      if (isReadOnly || spaceNow || toolNow === 'pan' || edge.data?.isProxyEdge) return;
      setSelectedNodes([]);
      setSelectedEdge(edge.id);
      useFlowStore.getState().setEditingEdgeLabelId(edge.id);
    },
    [isReadOnly, setSelectedNodes, setSelectedEdge]
  );

  const handleConnectEnd = useCallback(() => {
    setIsConnectingEdge(false);
  }, []);

  /**
   * 节点点击事件处理器：
   * - 支持 Alt + Click 开启因果链路聚光灯走查
   * - 聚光灯模式下点击直接聚焦该节点因果链路
   * - 选择/常规模式：清空连线选中状态，确保属性面板专注呈现节点属性
   * - 连线模式：两两点击节点直接建立正交连线，并高亮反馈
   */
  const handleNodeClick = useCallback(
    (event: React.MouseEvent, node: { id: string }) => {
      if (isSpacePanning || isPresenting) return;
      setSelectedEdge(null);

      if (event.altKey) {
        toggleSpotlightMode(true);
        setSpotlightTarget(node.id, 'all');
        setSelectedNodes([node.id]);
        return;
      }

      if (isReadOnly || activeTool === 'pan') {
        setSelectedNodes([node.id]);
        return;
      }

      if (activeTool === 'connect') {
        if (!connectSourceNodeId) {
          setConnectSourceNodeId(node.id);
          setSelectedNodes([node.id]);
        } else if (connectSourceNodeId !== node.id) {
          onConnect({
            source: connectSourceNodeId,
            target: node.id,
            sourceHandle: null,
            targetHandle: null,
          });
          setConnectSourceNodeId(null);
          setSelectedNodes([node.id]);
        } else {
          // 再次点击相同节点取消源标记
          setConnectSourceNodeId(null);
          setSelectedNodes([]);
        }
      } else {
        setSelectedNodes([node.id]);
      }
    },
    [
      isReadOnly,
      isPresenting,
      isSpacePanning,
      activeTool,
      connectSourceNodeId,
      onConnect,
      setSelectedNodes,
      setSelectedEdge,
      toggleSpotlightMode,
      setSpotlightTarget,
    ]
  );

  /**
   * 节点拖拽松手事件处理器：
   * 1. 若移动孤立节点（无连线节点）至连线上，自动触发断键串接
   * 2. 执行泳道吸附、坐标转换与容器尺寸自动扩充
   */
  const handleMainNodesChange = useCallback(
    (changes: NodeChange[]) => {
      if (!groupProjection.isCompactOverview) {
        onNodesChange(changes);
        return;
      }
      if (changes.length === 0) return;

      const store = useFlowStore.getState();
      const {
        nodes: rawNodes,
        edges: rawEdges,
        isSpacePanning: spaceNow,
        activeTool: toolNow,
        alignmentSnapEnabled,
        alignmentGuides,
      } = store;
      const isInteractionLocked = isReadOnly || spaceNow || toolNow === 'pan';
      const rawNodeById = new Map(rawNodes.map((n) => [n.id, n]));
      const displayNodeById = new Map(displayNodesRef.current.map((n) => [n.id, n]));

      const lockedNodeIds = new Set(rawNodes.filter((n) => isNodeLocked(n, 'position')).map((n) => n.id));
      const lockedContainers = new Set<string>();
      for (const n of rawNodes) {
        if (n.parentId && lockedNodeIds.has(n.id)) {
          const visited = new Set<string>([n.id]);
          let curr: string | undefined = n.parentId;
          while (curr && !visited.has(curr)) {
            visited.add(curr);
            lockedContainers.add(curr);
            curr = rawNodeById.get(curr)?.parentId;
          }
        }
      }

      const passthroughChanges: NodeChange[] = [];
      const compactPositionChanges: Array<{ id: string; position: XYPosition; dragging?: boolean }> = [];
      const removedIds: string[] = [];

      for (const c of changes) {
        if (spaceNow && c.type === 'select') continue;
        if (isInteractionLocked && (c.type === 'remove' || c.type === 'dimensions' || c.type === 'position')) continue;
        if (c.type === 'dimensions' && collapsedGroupIds.has(c.id)) continue;
        if (c.type === 'remove') {
          removedIds.push(c.id);
          passthroughChanges.push(c);
          continue;
        }
        if (c.type === 'position') {
          if (lockedNodeIds.has(c.id) || lockedContainers.has(c.id)) continue;
          const rawNode = rawNodeById.get(c.id);
          if (rawNode && !rawNode.parentId) {
            const dragging = (c as { dragging?: boolean }).dragging;
            if (c.position) {
              if (!compactDragOriginRef.current.has(c.id)) {
                const displayNode = displayNodeById.get(c.id);
                compactDragOriginRef.current.set(c.id, {
                  compactStart: displayNode ? { ...displayNode.position } : { ...rawNode.position },
                  rawStart: { ...rawNode.position },
                });
              }
              compactPositionChanges.push({ id: c.id, position: c.position, dragging });
            } else if (dragging === false && compactDragOriginRef.current.has(c.id)) {
              const fallbackPos =
                useGroupViewStore.getState().compactPositions[c.id] ??
                displayNodeById.get(c.id)?.position ??
                rawNode.position;
              compactPositionChanges.push({ id: c.id, position: fallbackPos, dragging: false });
            }
            continue;
          }
        }
        passthroughChanges.push(c);
      }

      if (compactPositionChanges.length > 0) {
        const proposedPositions = new Map<string, XYPosition>();
        for (const pc of compactPositionChanges) {
          proposedPositions.set(pc.id, pc.position);
        }
        const hasDragEnd = compactPositionChanges.some((pc) => pc.dragging === false);
        let snappedPositions = proposedPositions;
        let nextGuides: AlignGuide[] = [];
        if (alignmentSnapEnabled) {
          const snapped = computeDragAlignment(
            displayNodesRef.current,
            proposedPositions,
            resolveSnapThreshold(getViewportZoom())
          );
          snappedPositions = snapped.positions;
          if (snapped.guides.length > 0) {
            nextGuides = hasDragEnd ? [] : snapped.guides;
          }
        }
        if (nextGuides.length > 0 || alignmentGuides.length > 0) {
          useFlowStore.setState({ alignmentGuides: nextGuides });
        }

        const compactPatch: Record<string, XYPosition> = {};
        const putNodes: FlowNode[] = [];
        const movedTopLevelDeltas = new Map<string, { dx: number; dy: number }>();

        for (const pc of compactPositionChanges) {
          const finalPos = snappedPositions.get(pc.id) ?? pc.position;
          compactPatch[pc.id] = { x: finalPos.x, y: finalPos.y };
          if (pc.dragging !== true) {
            const origin = compactDragOriginRef.current.get(pc.id);
            const rawNode = rawNodeById.get(pc.id);
            if (origin && rawNode) {
              const dx = finalPos.x - origin.compactStart.x;
              const dy = finalPos.y - origin.compactStart.y;
              if (dx !== 0 || dy !== 0) {
                putNodes.push({
                  ...rawNode,
                  position: { x: origin.rawStart.x + dx, y: origin.rawStart.y + dy },
                });
                movedTopLevelDeltas.set(rawNode.id, { dx, dy });
              }
            }
            compactDragOriginRef.current.delete(pc.id);
          }
        }

        const gv = useGroupViewStore.getState();
        if (!gv.compactOrigin && compactOriginRef.current) {
          gv.setCompactOrigin(compactOriginRef.current);
        }
        gv.setCompactPositions(compactPatch);

        const putEdges = syncCompactMovedEdgeWaypoints(rawNodes, rawEdges, movedTopLevelDeltas);

        if (putNodes.length > 0 || putEdges.length > 0) {
          applyIncrementalUpdate({
            ...(putNodes.length > 0 ? { putNodes } : {}),
            ...(putEdges.length > 0 ? { putEdges } : {}),
          });
        }
      }

      if (removedIds.length > 0) {
        useGroupViewStore.getState().removeCompactPositions(removedIds);
        for (const id of removedIds) compactDragOriginRef.current.delete(id);
      }

      if (passthroughChanges.length > 0) {
        onNodesChange(passthroughChanges);
      }
    },
    [groupProjection.isCompactOverview, collapsedGroupIds, isReadOnly, onNodesChange, applyIncrementalUpdate]
  );

  const handleNodeDragStop = useCallback(
    (_event: any, node: any) => {
      if (groupProjection.isCompactOverview) return;
      const store = useFlowStore.getState();
      const isConnected = store.edges.some((e) => e.source === node.id || e.target === node.id);
      const isContainer = ['pool', 'lane', 'group'].includes(node.type ?? '');

      if (!isConnected && !isContainer) {
        const targetNode = store.nodes.find((n) => n.id === node.id);
        if (targetNode) {
          const byId = new Map(store.nodes.map((n) => [n.id, n]));
          const worldPos = getNodeWorldPosition(targetNode, byId);
          const centerPos = {
            x: worldPos.x + (targetNode.width ?? 120) / 2,
            y: worldPos.y + (targetNode.height ?? 60) / 2,
          };
          const hitResult = findEdgeAtPosition(store.edges, store.nodes, centerPos, 24);
          if (hitResult) {
            const { nextNodes, nextEdges } = splitEdgeAndInsertNode({
              nodes: store.nodes,
              edges: store.edges,
              targetEdge: hitResult.edge,
              newNode: targetNode,
              safetyGap: 60,
            });
            const prevNodeById = new Map(store.nodes.map((n) => [n.id, n]));
            const prevEdgeById = new Map(store.edges.map((e) => [e.id, e]));
            store.applyIncrementalUpdate({
              putNodes: nextNodes.filter((n) => prevNodeById.get(n.id) !== n),
              putEdges: nextEdges.filter((e) => !prevEdgeById.has(e.id)),
              removeEdgeIds: [hitResult.edge.id],
            });
            return;
          }
        }
      }

      const prevNodeById = new Map(store.nodes.map((n) => [n.id, n]));
      const { updated, nextNodes } = handleNodeDragNesting(node.id, store.nodes);
      if (updated) {
        store.applyIncrementalUpdate({
          putNodes: nextNodes.filter((n) => prevNodeById.get(n.id) !== n),
        });
      }
    },
    [groupProjection.isCompactOverview]
  );

  /**
   * 画布空白区域点击事件处理器：清空所有节点与连线选中态及连线源状态
   */
  const handlePaneClick = useCallback(() => {
    if (isSpacePanning) return;
    const store = useFlowStore.getState();
    store.openContentPopover(null);
    setSelectedNodes([]);
    setSelectedEdge(null);
    store.setSelectedEdgeLabelId(null);
    setConnectSourceNodeId(null);
    setHoveredEdgeForInsert(null);
    if (spotlightTargetId) {
      toggleSpotlightMode(false);
      setSpotlightTarget(null);
    }
  }, [isSpacePanning, setSelectedNodes, setSelectedEdge, spotlightTargetId, toggleSpotlightMode, setSpotlightTarget]);

  const handleCanvasPointerDownCapture = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    canvasContainerRef.current?.focus({ preventScroll: true });
  }, []);

  // 画布聚焦中按住空格临时切换为平移交互，松开恢复原状态
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isPresenting) return;
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isInput) return;

      e.preventDefault();
      if (!e.repeat) {
        setSpacePanning(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePanning(false);
      }
    };

    const handleWindowBlur = () => {
      setSpacePanning(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
      setSpacePanning(false);
    };
  }, [isPresenting, setSpacePanning]);

  // 绑定全局高频快捷键 (Ctrl+G, Ctrl+Shift+G, Delete, Ctrl+Z, Ctrl+Shift+Z)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 避免干扰内联输入框等表单交互
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isInput) {
        return;
      }

      const isMac =
        typeof navigator !== 'undefined' &&
        /Mac|iPod|iPhone|iPad/.test(navigator.platform);
      const modKey = isMac ? e.metaKey : e.ctrlKey;

      const { isSpacePanning: spacePanningNow, activeTool: activeToolNow } = useFlowStore.getState();
      const isInteractionLocked = isReadOnly || spacePanningNow || activeToolNow === 'pan';

      if (isInteractionLocked) {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          return;
        }
        if (
          modKey &&
          (e.key === 'a' ||
            e.key === 'A' ||
            e.key === 'l' ||
            e.key === 'L' ||
            e.key === 'v' ||
            e.key === 'V' ||
            e.key === 'z' ||
            e.key === 'Z' ||
            e.key === 'y' ||
            e.key === 'Y' ||
            e.key === 'g' ||
            e.key === 'G')
        ) {
          e.preventDefault();
          return;
        }
      }

      // 成组 (Ctrl+G) 与解散组合 (Ctrl+Shift+G)
      if (modKey && (e.key === 'g' || e.key === 'G')) {
        e.preventDefault();
        if (e.shiftKey) {
          ungroupNodes();
        } else {
          const { nodes: currentNodes, selectedNodeIds: currentSelectedIds } = useFlowStore.getState();
          const selected = currentNodes.filter((n) => currentSelectedIds.includes(n.id) || n.selected);
          if (selected.length < 2) {
            useFlowStore.getState().showToast('成组至少需选择 2 个图元');
            return;
          }
          groupSelectedNodes({ asFrame: false });
        }
        return;
      }

      // 全选所有节点 (Ctrl+A / Cmd+A)
      if (modKey && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        const currentNodes = useFlowStore.getState().nodes;
        setSelectedNodes(currentNodes.map((n) => n.id));
        setSelectedEdge(null);
        return;
      }

      // 复制选中节点至内存剪贴板 (Ctrl+C / Cmd+C)
      if (modKey && (e.key === 'c' || e.key === 'C')) {
        const { nodes: currentNodes, selectedNodeIds: currentSelectedIds } =
          useFlowStore.getState();
        const selected = currentNodes.filter(
          (n) => currentSelectedIds.includes(n.id) || n.selected
        );
        if (selected.length > 0) {
          e.preventDefault();
          clipboardRef.current = JSON.parse(JSON.stringify(selected));
        }
        return;
      }

      // 粘贴剪贴板中的节点 (Ctrl+V / Cmd+V)
      if (modKey && (e.key === 'v' || e.key === 'V')) {
        if (clipboardRef.current && clipboardRef.current.length > 0) {
          e.preventDefault();
          // 为克隆图元生成全新唯一 ID，并保留/重映射内部成组父子层级关系
          const idMap = new Map<string, string>();
          clipboardRef.current.forEach((n) => {
            idMap.set(n.id, generateUniqueId(n.type));
          });

          const clonedNodes: FlowNode[] = clipboardRef.current.map((n) => {
            const newId = idMap.get(n.id)!;
            const newParentId =
              n.parentId && idMap.has(n.parentId)
                ? idMap.get(n.parentId)
                : n.parentId;

            return {
              ...JSON.parse(JSON.stringify(n)),
              id: newId,
              parentId: newParentId,
              position: {
                x: n.position.x + 20,
                y: n.position.y + 20,
              },
              selected: true,
            };
          });

          // 更新剪贴板引用坐标以便连续多次粘贴依次偏移
          clipboardRef.current = clonedNodes;
          addNodes(clonedNodes);
          return;
        }
      }

      // 循环切换节点锚定锁模式 (Ctrl+L / Cmd+L)
      if (modKey && (e.key === 'l' || e.key === 'L')) {
        e.preventDefault();
        useFlowStore.getState().toggleSelectedLockMode();
        return;
      }

      // 撤销 (Ctrl+Z) 与重做 (Ctrl+Shift+Z / Ctrl+Y)
      if (modKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }

      if (modKey && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        redo();
        return;
      }

      // 批量删除与 Shift 愈合式删除
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        const { nodes: curNodes, edges: curEdges, selectedNodeIds: curSel } =
          useFlowStore.getState();

        const hasFullLocked = curNodes.some(
          (n) => curSel.includes(n.id) && isNodeLocked(n, 'delete')
        );
        const hasProtectedContainer = curNodes.some((n) => {
          if (!curSel.includes(n.id) || !['pool', 'lane', 'group'].includes(n.type ?? '')) return false;
          const findLockedDescendant = (parentId: string): boolean => {
            return curNodes.some((child) => child.parentId === parentId && (isNodeLocked(child, 'delete') || findLockedDescendant(child.id)));
          };
          return findLockedDescendant(n.id);
        });

        if (hasFullLocked) {
          useFlowStore.getState().showToast('选中的节点已完全锁定，禁止删除');
        } else if (hasProtectedContainer) {
          useFlowStore.getState().showToast('该泳道内包含锁定的节点，禁止删除');
        }

        if (e.shiftKey) {
          if (curSel.length === 1) {
            const healRes = healOnDelete(curSel[0], curNodes, curEdges);
            if (healRes.canHeal) {
              useFlowStore.getState().applyIncrementalUpdate({
                removeNodeIds: [curSel[0]],
                putEdges: healRes.healedEdge ? [healRes.healedEdge] : [],
                clearSelection: true,
              });
              return;
            }
          }
        }
        deleteSelected();
        return;
      }

      // 取消连线模式、退出聚光灯或清空选中 (Escape)
      if (e.key === 'Escape') {
        e.preventDefault();
        if (useGroupViewStore.getState().activePipGroupId) {
          closePip();
          return;
        }
        useFlowStore.getState().setSelectedEdgeLabelId(null);
        if (spotlightActive) {
          toggleSpotlightMode(false);
          setSpotlightTarget(null);
        }
        if (connectSourceNodeId) {
          setConnectSourceNodeId(null);
          setActiveTool('select');
          setSelectedNodes([]);
          setSelectedEdge(null);
        } else if (activeTool === 'connect') {
          setActiveTool('select');
          setSelectedNodes([]);
          setSelectedEdge(null);
        } else {
          setSelectedNodes([]);
          setSelectedEdge(null);
        }
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    groupSelectedNodes,
    ungroupNodes,
    deleteSelected,
    undo,
    redo,
    addNodes,
    connectSourceNodeId,
    activeTool,
    setActiveTool,
    setSelectedNodes,
    setSelectedEdge,
    spotlightActive,
    toggleSpotlightMode,
    setSpotlightTarget,
    closePip,
    isReadOnly,
  ]);

  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const { isSpacePanning: spacePanningNow, activeTool: activeToolNow } = useFlowStore.getState();
      if (isReadOnly || spacePanningNow || activeToolNow === 'pan') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable || target.closest('input, textarea, [contenteditable="true"]'))) return;
      const text = e.clipboardData?.getData('text/plain')?.trim();
      if (!text) return;
      if (/^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram)\b/i.test(text) || (text.includes('-->') && (text.includes('subgraph') || text.includes('[')))) {
        try {
          const curNodes = useFlowStore.getState().nodes;
          const curEdges = useFlowStore.getState().edges;
          const diffResult = diffMermaidToOps(text, curNodes, curEdges);
          if (diffResult.ops.length > 0) {
            e.preventDefault();
            const { addedNodes, addedEdges } = useFlowStore.getState().applyMermaidOps(diffResult.ops);
            useFlowStore.getState().showToast(`剪贴板已智能识别 Mermaid：新增 ${addedNodes} 节点、${addedEdges} 连线`);
            return;
          }
        } catch {}
      }
      if (/<mxfile|<mxGraphModel/i.test(text)) {
        try {
          e.preventDefault();
          const res = await parseDrawioXml(text);
          if (res.nodes.length > 0) {
            useFlowStore.getState().appendSubgraph(res.nodes, res.edges);
            useFlowStore.getState().showToast(`剪贴板已智能识别 Draw.io：导入 ${res.nodes.length} 个节点`);
            return;
          }
        } catch {}
      }
      if (/<(?:bpmn:)?definitions/i.test(text) && /<process/i.test(text)) {
        try {
          e.preventDefault();
          const res = parseBpmnXml(text);
          if (res.nodes.length > 0) {
            useFlowStore.getState().appendSubgraph(res.nodes, res.edges);
            useFlowStore.getState().showToast(`剪贴板已智能识别 BPMN：导入 ${res.nodes.length} 个节点`);
            return;
          }
        } catch {}
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [isReadOnly]);

  const prevExtentRef = useRef<ReturnType<typeof computeCanvasTranslateExtent> | null>(null);
  const translateExtent = useMemo(() => {
    const next = computeCanvasTranslateExtent(displayNodes);
    const prev = prevExtentRef.current;
    if (
      prev &&
      prev[0][0] === next[0][0] &&
      prev[0][1] === next[0][1] &&
      prev[1][0] === next[1][0] &&
      prev[1][1] === next[1][1]
    ) {
      return prev;
    }
    prevExtentRef.current = next;
    return next;
  }, [displayNodes]);

  // 根据当前激活的工具模式配置画布专属光标
  const cursorClass =
    isSpacePanning || activeTool === 'pan'
      ? 'fs-cursor-pan'
      : activeTool === 'connect'
      ? 'fs-cursor-connect'
      : '';

  return (
    <div
      ref={canvasContainerRef}
      tabIndex={-1}
      onPointerDownCapture={handleCanvasPointerDownCapture}
      className={`w-full h-full relative overflow-hidden outline-none bg-[var(--fs-canvas-bg)] ${cursorClass}${isCanvasPerfMode ? ' fs-canvas-perf-mode' : ''}`}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      <CollaborativeCursors />
      <AiBatchBanner diagramId={collab?.diagramId} onToast={showToast} />

      {/* 全局轻提示 Toast */}
      {toastMessage && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-slate-900/95 text-white text-xs font-medium rounded-xl shadow-2xl border border-slate-700/80 backdrop-blur-md animate-in fade-in slide-in-from-top-2">
          {toastMessage}
        </div>
      )}

      {/* 主讲人视角跟随浮层指示条 */}
      {followingUser && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-1.5 bg-blue-600/90 text-white text-xs font-medium rounded-full shadow-lg backdrop-blur-md border border-blue-400/30">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400"></span>
          </span>
          <span>
            正在跟随 <b>{followingUser.nickname}</b> 的视角
          </span>
          <button
            onClick={() => setFollowingUser(null)}
            className="ml-1 text-[11px] bg-white/20 hover:bg-white/30 px-2 py-0.5 rounded-full transition-colors cursor-pointer"
          >
            退出跟随
          </button>
        </div>
      )}

      {/* 聚光灯决策节点分支单选筛选胶囊 */}
      {spotlightActive && effectiveSpotlightTargetId && decisionBranches.length > 0 && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 p-1 bg-slate-900/85 text-white rounded-full shadow-xl border border-slate-700/60 backdrop-blur-md">
          <span className="text-[11px] font-medium text-slate-300 pl-2.5 pr-1">因果分支:</span>
          <button
            key="all"
            onClick={() => setSpotlightTarget(effectiveSpotlightTargetId, 'all')}
            className={`px-2.5 py-1 text-xs rounded-full transition-all cursor-pointer ${
              spotlightBranchFilter === 'all' || !spotlightBranchFilter
                ? 'bg-blue-600 text-white font-semibold shadow-sm'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            全部分支
          </button>
          {decisionBranches.map((label) => {
            const isSelected = spotlightBranchFilter === label;
            return (
              <button
                key={label}
                onClick={() => setSpotlightTarget(effectiveSpotlightTargetId, label)}
                className={`px-2.5 py-1 text-xs rounded-full transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-blue-600 text-white font-semibold shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                仅看[{label}]
              </button>
            );
          })}
          <button
            onClick={() => {
              setSelectedNodes([]);
              setSelectedEdge(null);
              toggleSpotlightMode(false);
              setSpotlightTarget(null);
            }}
            className="ml-1 text-slate-400 hover:text-white p-1 rounded-full hover:bg-slate-800 cursor-pointer"
            title="退出链路走查 (Esc)"
          >
            ✕
          </button>
        </div>
      )}

      <GroupViewStoreContext.Provider value={groupViewStore}>
      <CanvasFocusStoreContext.Provider value={focusStore}>
      <div className="w-full h-full" style={isPipMaximized ? { visibility: 'hidden' } : undefined}>
      <svg width={0} height={0} style={{ position: 'absolute', pointerEvents: 'none' }} aria-hidden="true">
        <defs>
          <marker
            id="fs-edge-focus-arrow"
            viewBox="-10 -10 20 20"
            markerUnits="userSpaceOnUse"
            markerWidth="14"
            markerHeight="14"
            refX="0"
            refY="0"
            orient="auto-start-reverse"
          >
            <polyline
              points="-5,-4 0,0 -5,4 -5,-4"
              fill="var(--fs-edge-focus-stroke, #475569)"
              stroke="var(--fs-edge-focus-stroke, #475569)"
              strokeWidth="1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </marker>
        </defs>
      </svg>
      <ReactFlow
        nodes={displayNodes}
        edges={displayEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={(instance) => syncCanvasPerfMode(instance.getViewport().zoom)}
        onlyRenderVisibleElements={shouldVirtualize}
        proOptions={PRO_OPTIONS}
        deleteKeyCode={null}
        onNodesChange={handleMainNodesChange}
        onEdgesChange={onEdgesChange}
        onSelectionChange={handleSelectionChange}
        onConnect={handleConnect}
        onConnectStart={handleConnectStart}
        onConnectEnd={handleConnectEnd}
        edgesReconnectable={false}
        onEdgeClick={handleEdgeClick}
        onEdgeDoubleClick={handleEdgeDoubleClick}
        onNodeClick={handleNodeClick}
        onNodeMouseEnter={handleNodeMouseEnter}
        onNodeMouseLeave={handleNodeMouseLeave}
        onNodeDragStart={handleNodeDragStart}
        onNodeDragStop={handleNodeDragStop}
        onMove={handleViewportMove}
        onMoveEnd={handleViewportMoveEnd}
        onMoveStart={handleMoveStart}
        onPaneClick={handlePaneClick}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        panOnDrag={effectivePanMode ? [0, 1, 2] : [1, 2]}
        panOnScroll={effectivePanMode}
        nodesDraggable={!isSpacePanning && !isReadOnly && activeTool === 'select'}
        elementsSelectable={!isSpacePanning && !isPresenting && (activeTool === 'select' || activeTool === 'pan' || isReadOnly)}
        nodesConnectable={!isSpacePanning && !isReadOnly && activeTool !== 'pan'}
        connectionRadius={35}
        selectionMode={SelectionMode.Partial}
        selectionOnDrag={!isSpacePanning && !isReadOnly && activeTool === 'select'}
        connectionMode={ConnectionMode.Loose}
        connectionLineType={ConnectionLineType.SmoothStep}
        connectionLineStyle={CONNECTION_LINE_STYLE}
        isValidConnection={IS_VALID_CONNECTION}
        defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
        elevateEdgesOnSelect={false}
        translateExtent={translateExtent}
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
        minZoom={0.1}
        maxZoom={2.5}
        className={`w-full h-full ${cursorClass}`}
      >
        {/* 点阵网格背景 */}
        <Background
          gap={DEFAULT_SNAP_GRID[0]}
          size={1}
          color="var(--fs-canvas-dot)"
        />

        {/* 悬停断键插入 / 添加标签浮标 */}
        <ViewportPortal>
          {hoveredEdgeForInsert && (
            <div
              style={{
                position: 'absolute',
                transform: `translate(${hoveredEdgeForInsert.point.x}px, ${hoveredEdgeForInsert.point.y}px) translate(-50%, -50%)`,
                pointerEvents: 'none',
              }}
              className="z-50 flex items-center gap-1.5 px-3 py-1 bg-indigo-600 text-white text-xs font-semibold rounded-full shadow-lg ring-2 ring-white/40 animate-pulse"
            >
              <span className="text-base font-bold leading-none">+</span>
              <span>{hoveredEdgeForInsert.mode === 'label' ? '放置标签' : '插入步骤'}</span>
            </div>
          )}
        </ViewportPortal>

        {/* AI 批次画布级 Visual Diff 染色与单点 Cherry-Pick 审阅台 */}
        {!isPresenting && <AiBatchDiffOverlay />}

        {/* 历史版本快照 Visual Diff 染色覆盖层 */}
        {!isPresenting && <SnapshotDiffOverlay />}

        {/* 拖拽智能对齐参考线 */}
        {!isPresenting && !isReadOnly && <AlignmentGuides />}

        {/* 多选与组合悬浮操作条 */}
        {!isPresenting && !effectivePanMode && <ContextualActionBar />}

        {/* 左下角视口辅助缩放与小地图控件 */}
        {!isPresenting && <CanvasControls />}

        {/* 底部居中悬浮主工具栏 */}
        {!isPresenting && !isReadOnly && <FloatingToolbar />}

        {/* 画布协同批注图钉层与评论讨论串 */}
        {!isPresenting && <CommentsLayer />}

        {/* 评审模式右侧顺序跳转抽屉 */}
        {!isPresenting && <ReviewDrawer />}
      </ReactFlow>
      </div>
      </CanvasFocusStoreContext.Provider>
      </GroupViewStoreContext.Provider>

      <GroupPipOverlay orientation={diagramOrientation} />

      {/* 历史版本 Visual Diff 差异清单侧边栏 */}
      {!isPresenting && <SnapshotDiffSidebar />}

      {/* 节点详细说明浮层 */}
      <NodeContentPopover
        containerRef={canvasContainerRef}
        onMouseEnter={handlePopoverMouseEnter}
        onMouseLeave={handlePopoverMouseLeave}
        nodesOverride={displayNodes}
        suppress={isPipOpen}
      />

      {/* 动态安全防泄密水印图层 */}
      <WatermarkLayer />

      {/* 全屏故事板演讲演示控制台 */}
      <PresentationControls />
    </div>
  );
};
