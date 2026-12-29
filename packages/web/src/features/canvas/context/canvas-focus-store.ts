import React from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { FlowEdge, FlowNode } from '@flowstudio/shared';
import {
  computeHoverFocus,
  resolveActiveFocus,
  type ActiveGroupOverlapResult,
  type CanvasFocusSet,
} from '../utils/canvas-focus';

export const FLOW_DOT_SMIL_EDGE_LIMIT = 12;
export const HOVER_FOCUS_DEBOUNCE_MS = 50;

export type NodeFocusState = 'none' | 'focus' | 'dim';
export type EdgeFocusState = 'none' | 'dim' | 'focus-smil' | 'focus-clean';
export type EdgeGroupOverlapState = 'none' | 'own' | 'blur';

const EMPTY_SET: ReadonlySet<string> = new Set();

export interface CanvasFocusStoreState {
  markerId: string;
  activeFocus: CanvasFocusSet | null;
  ancestorNodeIds: ReadonlySet<string>;
  groupOverlap: ActiveGroupOverlapResult | null;
  suppressed: boolean;
  syncGraph: (
    nodes: readonly FlowNode[],
    edges: readonly FlowEdge[],
    collapsedGroupIds?: ReadonlySet<string>,
  ) => void;
  setSuppressed: (suppressed: boolean) => void;
  setSelectedChainFocus: (focus: CanvasFocusSet | null, selectedNodeId: string | null) => void;
  setGroupOverlap: (overlap: ActiveGroupOverlapResult | null) => void;
  scheduleHover: (nodeId: string, delayMs?: number) => void;
  clearHoverIfMatch: (nodeId: string) => void;
  clearHoverImmediate: () => void;
  dispose: () => void;
}

export type CanvasFocusStoreApi = StoreApi<CanvasFocusStoreState>;

function buildAncestorNodeIds(
  nodes: readonly FlowNode[],
  focusNodeIds: ReadonlySet<string>,
): ReadonlySet<string> {
  if (focusNodeIds.size === 0) return EMPTY_SET;
  const nodeById = new Map<string, FlowNode>();
  for (const n of nodes) nodeById.set(n.id, n);
  const ancestors = new Set<string>();
  for (const focusId of focusNodeIds) {
    let curr = nodeById.get(focusId)?.parentId;
    const visited = new Set<string>([focusId]);
    while (curr && !visited.has(curr)) {
      visited.add(curr);
      ancestors.add(curr);
      curr = nodeById.get(curr)?.parentId;
    }
  }
  return ancestors.size > 0 ? ancestors : EMPTY_SET;
}

export function createCanvasFocusStore(markerId = 'fs-edge-focus-arrow'): CanvasFocusStoreApi {
  let nodes: readonly FlowNode[] = [];
  let edges: readonly FlowEdge[] = [];
  let collapsedGroupIds: ReadonlySet<string> | undefined;
  let hoveredNodeId: string | null = null;
  let pendingHoverId: string | null = null;
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;
  let hoverFocus: CanvasFocusSet | null = null;
  let selectedChainFocus: CanvasFocusSet | null = null;
  let selectedNodeId: string | null = null;
  let suppressed = false;

  const clearTimer = () => {
    if (hoverTimer !== null) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
  };

  return createStore<CanvasFocusStoreState>((set, get) => {
    const recomputeActiveFocus = () => {
      const nextFocus = suppressed
        ? null
        : resolveActiveFocus(hoverFocus, selectedChainFocus, hoveredNodeId, selectedNodeId);
      const prev = get();
      if (prev.activeFocus === nextFocus && prev.suppressed === suppressed) return;
      const ancestorNodeIds = nextFocus ? buildAncestorNodeIds(nodes, nextFocus.nodeIds) : EMPTY_SET;
      set({ activeFocus: nextFocus, ancestorNodeIds, suppressed });
    };

    return {
      markerId,
      activeFocus: null,
      ancestorNodeIds: EMPTY_SET,
      groupOverlap: null,
      suppressed: false,
      syncGraph: (nextNodes, nextEdges, nextCollapsedGroupIds) => {
        nodes = nextNodes;
        edges = nextEdges;
        collapsedGroupIds = nextCollapsedGroupIds;
        if (hoveredNodeId !== null) {
          hoverFocus = computeHoverFocus(nodes, edges, hoveredNodeId, collapsedGroupIds);
          recomputeActiveFocus();
        }
      },
      setSuppressed: (nextSuppressed) => {
        if (suppressed === nextSuppressed) return;
        suppressed = nextSuppressed;
        if (suppressed) {
          clearTimer();
          pendingHoverId = null;
          hoveredNodeId = null;
          hoverFocus = null;
        }
        recomputeActiveFocus();
      },
      setSelectedChainFocus: (focus, nextSelectedNodeId) => {
        if (selectedChainFocus === focus && selectedNodeId === nextSelectedNodeId) return;
        selectedChainFocus = focus;
        selectedNodeId = nextSelectedNodeId;
        recomputeActiveFocus();
      },
      setGroupOverlap: (overlap) => {
        if (get().groupOverlap === overlap) return;
        set({ groupOverlap: overlap });
      },
      scheduleHover: (nodeId, delayMs = HOVER_FOCUS_DEBOUNCE_MS) => {
        clearTimer();
        pendingHoverId = nodeId;
        if (hoveredNodeId === nodeId) return;
        if (delayMs <= 0) {
          pendingHoverId = null;
          hoveredNodeId = nodeId;
          hoverFocus = computeHoverFocus(nodes, edges, nodeId, collapsedGroupIds);
          recomputeActiveFocus();
          return;
        }
        hoverTimer = setTimeout(() => {
          hoverTimer = null;
          if (pendingHoverId !== nodeId || suppressed) return;
          pendingHoverId = null;
          hoveredNodeId = nodeId;
          hoverFocus = computeHoverFocus(nodes, edges, nodeId, collapsedGroupIds);
          recomputeActiveFocus();
        }, delayMs);
      },
      clearHoverIfMatch: (nodeId) => {
        if (pendingHoverId === nodeId) {
          clearTimer();
          pendingHoverId = null;
        }
        if (hoveredNodeId === nodeId) {
          hoveredNodeId = null;
          hoverFocus = null;
          recomputeActiveFocus();
        }
      },
      clearHoverImmediate: () => {
        clearTimer();
        pendingHoverId = null;
        if (hoveredNodeId !== null || hoverFocus !== null) {
          hoveredNodeId = null;
          hoverFocus = null;
          recomputeActiveFocus();
        }
      },
      dispose: () => {
        clearTimer();
        pendingHoverId = null;
        hoveredNodeId = null;
        hoverFocus = null;
      },
    };
  });
}

export function selectCanvasNodeFocusState(
  state: CanvasFocusStoreState,
  nodeId: string,
): NodeFocusState {
  if (state.suppressed || !state.activeFocus || state.activeFocus.nodeIds.size === 0) return 'none';
  if (state.activeFocus.nodeIds.has(nodeId)) return 'focus';
  if (state.ancestorNodeIds.has(nodeId)) return 'none';
  return 'dim';
}

export function selectCanvasEdgeFocusState(
  state: CanvasFocusStoreState,
  edgeId: string,
): EdgeFocusState {
  if (state.suppressed || !state.activeFocus) return 'none';
  if (!state.activeFocus.edgeIds.has(edgeId)) return 'dim';
  return 'focus-smil';
}

export function selectCanvasIsActiveGroup(
  state: CanvasFocusStoreState,
  nodeId: string,
): boolean {
  return !state.suppressed && state.groupOverlap?.activeGroupId === nodeId;
}

export function selectCanvasEdgeGroupOverlapState(
  state: CanvasFocusStoreState,
  edgeId: string,
): EdgeGroupOverlapState {
  if (state.suppressed || !state.groupOverlap) return 'none';
  if (state.groupOverlap.blurredEdgeIds.has(edgeId)) return 'blur';
  if (state.groupOverlap.ownEdgeIds.has(edgeId)) return 'own';
  return 'none';
}

export const CanvasFocusStoreContext = React.createContext<CanvasFocusStoreApi | null>(null);

const EMPTY_FOCUS_STORE = createCanvasFocusStore();

export function useCanvasNodeFocusState(nodeId: string): NodeFocusState {
  const store = React.useContext(CanvasFocusStoreContext) ?? EMPTY_FOCUS_STORE;
  return useStore(store, (s) => selectCanvasNodeFocusState(s, nodeId));
}

export function useCanvasEdgeFocusState(edgeId: string): EdgeFocusState {
  const store = React.useContext(CanvasFocusStoreContext) ?? EMPTY_FOCUS_STORE;
  return useStore(store, (s) => selectCanvasEdgeFocusState(s, edgeId));
}

export function useCanvasIsActiveGroup(nodeId: string): boolean {
  const store = React.useContext(CanvasFocusStoreContext) ?? EMPTY_FOCUS_STORE;
  return useStore(store, (s) => selectCanvasIsActiveGroup(s, nodeId));
}

export function useCanvasEdgeGroupOverlapState(edgeId: string): EdgeGroupOverlapState {
  const store = React.useContext(CanvasFocusStoreContext) ?? EMPTY_FOCUS_STORE;
  return useStore(store, (s) => selectCanvasEdgeGroupOverlapState(s, edgeId));
}

export function useCanvasFocusMarkerId(): string {
  const store = React.useContext(CanvasFocusStoreContext) ?? EMPTY_FOCUS_STORE;
  return store.getState().markerId;
}
