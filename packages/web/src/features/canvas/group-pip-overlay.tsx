import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  ConnectionMode,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type NodeChange,
} from '@xyflow/react';
import {
  DEFAULT_SNAP_GRID,
  hasNodeDetail,
  resolveNodeTitle,
  type FlowEdge,
  type FlowNode,
  type XYPosition,
} from '@flowstudio/shared';
import { Expand, Maximize2, Minimize2, Shrink, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useFlowStore } from '../../stores/flow-store';
import { useGroupViewStore } from '../../stores/group-view-store';
import { usePresentationStore } from '../presentation';
import { nodeTypes } from './custom-nodes';
import { GroupPortalNode } from './custom-nodes/group-portal-node';
import { edgeTypes, EdgeRoutingManager, EdgeRoutingManagerContext } from './custom-edges';
import {
  CanvasFocusStoreContext,
  createCanvasFocusStore,
  type CanvasFocusStoreApi,
} from './context/canvas-focus-store';
import { NodeContentPopover } from './node-content-popover';
import { buildGroupPipGraph, computePipNodeMoveDelta } from './utils/group-pip-projection';
import { computeGroupStats } from './utils/group-view-projection';
import { deriveDisplayNodes, type DisplayNodeCacheEntry } from './utils/display-nodes';
import { computeSelectedChainFocus } from './utils/canvas-focus';

const pipNodeTypes = {
  ...nodeTypes,
  'group-portal': GroupPortalNode,
};

const PipZoomControls: React.FC = () => {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  return (
    <div className="nodrag nopan absolute right-3 bottom-3 z-20 flex items-center gap-0.5 p-1 rounded-xl bg-[var(--fs-surface)]/92 backdrop-blur-md border border-[var(--fs-border)] shadow-lg">
      <button
        type="button"
        aria-label="画中画放大"
        onClick={() => zoomIn({ duration: 180 })}
        className="p-1.5 rounded-lg hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] cursor-pointer"
      >
        <ZoomIn className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        aria-label="画中画缩小"
        onClick={() => zoomOut({ duration: 180 })}
        className="p-1.5 rounded-lg hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] cursor-pointer"
      >
        <ZoomOut className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        aria-label="画中画自适应"
        onClick={() => fitView({ padding: 0.16, duration: 200 })}
        className="p-1.5 rounded-lg hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] cursor-pointer"
      >
        <Maximize2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

interface GroupPipCanvasInnerProps {
  groupId: string;
  pipNodes: FlowNode[];
  pipEdges: FlowEdge[];
  isReadOnly: boolean;
}

const GroupPipCanvasInner: React.FC<GroupPipCanvasInnerProps> = ({
  groupId,
  pipNodes,
  pipEdges,
  isReadOnly,
}) => {
  const { fitView } = useReactFlow();
  const activeTool = useFlowStore((s) => s.activeTool);
  const isSpacePanning = useFlowStore((s) => s.isSpacePanning);
  const effectivePanMode = isSpacePanning || isReadOnly || activeTool === 'pan';
  const canDragNodes = !isSpacePanning && !isReadOnly && activeTool === 'select';
  const pipCursorClass = isSpacePanning || activeTool === 'pan' ? 'fs-cursor-pan' : '';
  const containerRef = useRef<HTMLDivElement>(null);
  const [pipPopoverNodeId, setPipPopoverNodeId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [draftPositions, setDraftPositions] = useState<Record<string, XYPosition>>({});
  const routingManager = useMemo(() => new EdgeRoutingManager(), []);
  const pipFocusStoreRef = useRef<CanvasFocusStoreApi | null>(null);
  if (!pipFocusStoreRef.current) {
    pipFocusStoreRef.current = createCanvasFocusStore('fs-edge-focus-arrow-pip');
  }
  const pipFocusStore = pipFocusStoreRef.current;
  const displayNodeCacheRef = useRef<Map<string, DisplayNodeCacheEntry>>(new Map());
  const hoverPopoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverPopoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPointerInPopoverRef = useRef(false);
  const pipPopoverNodeIdRef = useRef<string | null>(null);
  pipPopoverNodeIdRef.current = pipPopoverNodeId;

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

  const scheduleClosePipPopover = useCallback(() => {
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
        setPipPopoverNodeId(null);
      }
    }, 180);
  }, []);

  const renderedNodes = useMemo(
    () =>
      pipNodes.map((n) => {
        const draft = draftPositions[n.id];
        const selected = n.id === selectedNodeId;
        return draft || n.selected !== selected ? { ...n, ...(draft ? { position: draft } : {}), selected } : n;
      }),
    [pipNodes, draftPositions, selectedNodeId],
  );

  const renderedNodesRef = useRef<FlowNode[]>(renderedNodes);
  renderedNodesRef.current = renderedNodes;

  const scheduleOpenPipPopover = useCallback(
    (nodeId: string) => {
      clearHoverPopoverTimers();
      if (useFlowStore.getState().isSpacePanning) {
        setPipPopoverNodeId(null);
        return;
      }
      const target = renderedNodesRef.current.find((n) => n.id === nodeId);
      if (!target || (target.type as string) === 'group-portal' || !hasNodeDetail(target.data)) {
        setPipPopoverNodeId(null);
        return;
      }
      if (pipPopoverNodeIdRef.current === nodeId) return;
      setPipPopoverNodeId(null);
      hoverPopoverOpenTimerRef.current = setTimeout(() => {
        hoverPopoverOpenTimerRef.current = null;
        if (useFlowStore.getState().isSpacePanning) return;
        setPipPopoverNodeId(nodeId);
      }, 500);
    },
    [clearHoverPopoverTimers],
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
    scheduleClosePipPopover();
  }, [scheduleClosePipPopover]);

  const handleDismissPopover = useCallback(() => {
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    setPipPopoverNodeId(null);
  }, [clearHoverPopoverTimers]);

  const selectedChainFocus = useMemo(
    () => computeSelectedChainFocus(renderedNodes, pipEdges, selectedNodeId),
    [renderedNodes, pipEdges, selectedNodeId],
  );

  useEffect(() => {
    pipFocusStore.getState().syncGraph(renderedNodes, pipEdges);
  }, [pipFocusStore, renderedNodes, pipEdges]);

  useEffect(() => {
    pipFocusStore.getState().setSelectedChainFocus(selectedChainFocus, selectedNodeId);
  }, [pipFocusStore, selectedChainFocus, selectedNodeId]);

  useEffect(() => {
    return () => {
      pipFocusStore.getState().dispose();
    };
  }, [pipFocusStore]);

  const displayPipNodes = useMemo(
    () =>
      deriveDisplayNodes(
        renderedNodes,
        {
          hasSpotlightDim: false,
          spotlightResult: null,
          isReadOnly,
        },
        displayNodeCacheRef.current,
      ),
    [renderedNodes, isReadOnly],
  );

  useMemo(() => {
    routingManager.updateNodes(displayPipNodes);
  }, [routingManager, displayPipNodes]);

  useEffect(() => {
    return () => {
      routingManager.reset();
    };
  }, [routingManager]);

  useEffect(() => {
    if (!canDragNodes) {
      setDraftPositions((prev) => (Object.keys(prev).length > 0 ? {} : prev));
    }
  }, [canDragNodes]);

  useEffect(() => {
    if (!isSpacePanning) return;
    pipFocusStore.getState().clearHoverImmediate();
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    setPipPopoverNodeId(null);
  }, [isSpacePanning, pipFocusStore, clearHoverPopoverTimers]);

  useEffect(() => {
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    setDraftPositions({});
    setPipPopoverNodeId(null);
    pipFocusStore.getState().clearHoverImmediate();
    setSelectedNodeId(null);
    const raf = requestAnimationFrame(() => {
      fitView({ padding: 0.16, duration: 200 });
    });
    return () => cancelAnimationFrame(raf);
  }, [groupId, fitView, pipFocusStore, clearHoverPopoverTimers]);

  const handleNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const { activeTool: toolNow, isSpacePanning: spaceNow } = useFlowStore.getState();
      if (isReadOnly || spaceNow || toolNow !== 'select') return;
      const patch: Record<string, XYPosition> = {};
      let hasChange = false;
      for (const ch of changes) {
        if (ch.type !== 'position' || !ch.position) continue;
        const target = pipNodes.find((n) => n.id === ch.id);
        if (!target || (target.type as string) === 'group-portal' || target.draggable === false) continue;
        patch[ch.id] = ch.position;
        hasChange = true;
      }
      if (hasChange) {
        setDraftPositions((prev) => ({ ...prev, ...patch }));
      }
    },
    [isReadOnly, pipNodes],
  );

  useEffect(() => {
    setDraftPositions((prev) => {
      const ids = Object.keys(prev);
      if (ids.length === 0) return prev;
      const aliveEditable = new Set(
        pipNodes
          .filter((n) => (n.type as string) !== 'group-portal' && n.draggable !== false)
          .map((n) => n.id),
      );
      let changed = false;
      const next: Record<string, XYPosition> = {};
      for (const id of ids) {
        if (aliveEditable.has(id)) next[id] = prev[id];
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [pipNodes]);

  const handleNodeDragStop = useCallback(
    (
      _event: React.MouseEvent | MouseEvent | TouchEvent,
      node: { id: string; position: XYPosition; type?: string },
      draggedNodes?: Array<{ id: string; position: XYPosition; type?: string }>,
    ) => {
      const targets = draggedNodes && draggedNodes.length > 0 ? draggedNodes : [node];
      const { activeTool: toolNow, isSpacePanning: spaceNow } = useFlowStore.getState();
      if (isReadOnly || spaceNow || toolNow !== 'select') return;
      setDraftPositions((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const t of targets) {
          if (next[t.id]) {
            delete next[t.id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      const currentNodes = useFlowStore.getState().nodes;
      let workingNodes = currentNodes;
      const putMap = new Map<string, FlowNode>();
      for (const t of targets) {
        if (t.type === 'group-portal') continue;
        const delta = computePipNodeMoveDelta(groupId, t.id, t.position, workingNodes);
        if (!delta) continue;
        for (const pn of delta.putNodes) {
          putMap.set(pn.id, pn);
        }
        workingNodes = workingNodes.map((n) => putMap.get(n.id) ?? n);
      }
      if (putMap.size > 0) {
        useFlowStore.getState().applyIncrementalUpdate({ putNodes: [...putMap.values()] });
      }
    },
    [groupId, isReadOnly],
  );

  const handleNodeMouseEnter = useCallback(
    (_event: React.MouseEvent, node: { id: string; type?: string }) => {
      if (useFlowStore.getState().isSpacePanning) return;
      pipFocusStore.getState().scheduleHover(node.id);
      if (node.type === 'group-portal') {
        scheduleClosePipPopover();
        return;
      }
      scheduleOpenPipPopover(node.id);
    },
    [pipFocusStore, scheduleOpenPipPopover, scheduleClosePipPopover],
  );

  const handleNodeMouseLeave = useCallback(
    (_event: React.MouseEvent, node: { id: string }) => {
      pipFocusStore.getState().clearHoverIfMatch(node.id);
      scheduleClosePipPopover();
    },
    [pipFocusStore, scheduleClosePipPopover],
  );

  const handleNodeDragStart = useCallback(() => {
    pipFocusStore.getState().clearHoverImmediate();
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    setPipPopoverNodeId(null);
  }, [pipFocusStore, clearHoverPopoverTimers]);

  const handleMoveStart = useCallback(() => {
    pipFocusStore.getState().clearHoverImmediate();
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    setPipPopoverNodeId(null);
  }, [pipFocusStore, clearHoverPopoverTimers]);

  const handleContainerMouseLeave = useCallback(() => {
    pipFocusStore.getState().clearHoverImmediate();
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    setPipPopoverNodeId(null);
  }, [pipFocusStore, clearHoverPopoverTimers]);

  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: { id: string; type?: string; data?: Record<string, unknown> }) => {
      if (useFlowStore.getState().isSpacePanning) return;
      if (node.type === 'group-portal' && node.data?.targetGroupId) return;
      setSelectedNodeId(node.id);
    },
    [],
  );

  const handlePaneClick = useCallback(() => {
    if (useFlowStore.getState().isSpacePanning) return;
    clearHoverPopoverTimers();
    isPointerInPopoverRef.current = false;
    setPipPopoverNodeId(null);
    setSelectedNodeId(null);
  }, [clearHoverPopoverTimers]);

  return (
    <EdgeRoutingManagerContext.Provider value={routingManager}>
      <CanvasFocusStoreContext.Provider value={pipFocusStore}>
      <div
        ref={containerRef}
        onMouseLeave={handleContainerMouseLeave}
        className="relative flex-1 min-h-0 w-full bg-[var(--fs-canvas-bg)]"
      >
        <svg width={0} height={0} style={{ position: 'absolute', pointerEvents: 'none' }} aria-hidden="true">
          <defs>
            <marker
              id="fs-edge-focus-arrow-pip"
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
          nodes={displayPipNodes}
          edges={pipEdges}
          nodeTypes={pipNodeTypes}
          edgeTypes={edgeTypes}
          proOptions={{ hideAttribution: true }}
          deleteKeyCode={null}
          multiSelectionKeyCode={null}
          nodesDraggable={canDragNodes}
          panOnDrag={[0, 1, 2]}
          panOnScroll={effectivePanMode}
          elementsSelectable={!isSpacePanning}
          nodesConnectable={false}
          edgesReconnectable={false}
          connectionMode={ConnectionMode.Loose}
          onNodesChange={handleNodesChange}
          onNodeDragStart={handleNodeDragStart}
          onNodeDragStop={handleNodeDragStop}
          onNodeMouseEnter={handleNodeMouseEnter}
          onNodeMouseLeave={handleNodeMouseLeave}
          onMoveStart={handleMoveStart}
          onNodeClick={handleNodeClick}
          onPaneClick={handlePaneClick}
          fitView
          minZoom={0.15}
          maxZoom={2.5}
          className={`w-full h-full ${pipCursorClass}`}
        >
          <Background gap={DEFAULT_SNAP_GRID[0]} size={1} color="var(--fs-canvas-dot)" />
        </ReactFlow>
        <PipZoomControls />
        <NodeContentPopover
          containerRef={containerRef}
          nodesOverride={displayPipNodes}
          activeNodeIdOverride={pipPopoverNodeId}
          onMouseEnter={handlePopoverMouseEnter}
          onMouseLeave={handlePopoverMouseLeave}
          onDismissOverride={handleDismissPopover}
        />
      </div>
      </CanvasFocusStoreContext.Provider>
    </EdgeRoutingManagerContext.Provider>
  );
};

export interface GroupPipOverlayProps {
  orientation?: 'vertical' | 'horizontal';
}

export const GroupPipOverlay: React.FC<GroupPipOverlayProps> = ({ orientation = 'vertical' }) => {
  const activePipGroupId = useGroupViewStore((s) => s.activePipGroupId);
  const isPresenting = usePresentationStore((s) => s.isPresenting);
  if (!activePipGroupId || isPresenting) return null;
  return <GroupPipOverlayContent activePipGroupId={activePipGroupId} orientation={orientation} />;
};

interface GroupPipOverlayContentProps {
  activePipGroupId: string;
  orientation: 'vertical' | 'horizontal';
}

const GroupPipOverlayContent: React.FC<GroupPipOverlayContentProps> = ({ activePipGroupId, orientation }) => {
  const isPipMaximized = useGroupViewStore((s) => s.isPipMaximized);
  const closePip = useGroupViewStore((s) => s.closePip);
  const togglePipMaximized = useGroupViewStore((s) => s.togglePipMaximized);
  const openPip = useGroupViewStore((s) => s.openPip);
  const setGroupCollapsed = useGroupViewStore((s) => s.setGroupCollapsed);
  const nodes = useFlowStore((s) => s.nodes);
  const edges = useFlowStore((s) => s.edges);
  const isReadOnly = usePresentationStore((s) => s.isReadOnly);

  const allGroups = useMemo(() => nodes.filter((n) => n.type === 'group'), [nodes]);
  const statsMap = useMemo(() => computeGroupStats(nodes, edges), [nodes, edges]);
  const pipGraph = useMemo(
    () => buildGroupPipGraph(activePipGroupId, nodes, edges, orientation),
    [activePipGroupId, nodes, edges, orientation],
  );

  useEffect(() => {
    if (!pipGraph) {
      closePip();
    }
  }, [pipGraph, closePip]);

  if (!pipGraph) return null;

  const { groupNode } = pipGraph;
  const stats = statsMap.get(groupNode.id);
  const title = resolveNodeTitle(groupNode.data) || groupNode.id;
  const summary =
    (typeof groupNode.data.content === 'string' && groupNode.data.content.trim()) ||
    (typeof groupNode.data.description === 'string' && groupNode.data.description.trim()) ||
    '';
  const headerColor =
    typeof groupNode.data.headerColor === 'string' && groupNode.data.headerColor.trim()
      ? groupNode.data.headerColor.trim()
      : '';

  return (
    <div
      data-testid="group-pip-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) closePip();
      }}
      className={`absolute inset-0 z-50 flex items-center justify-center bg-slate-950/35 backdrop-blur-xs ${
        isPipMaximized ? 'p-0' : 'p-4'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`flex flex-col bg-[var(--fs-surface)] border border-[var(--fs-border)] shadow-2xl overflow-hidden ${
          isPipMaximized ? 'w-full h-full rounded-none' : 'w-[86%] h-[84%] rounded-2xl'
        }`}
      >
        <div className="h-12 px-4 flex items-center justify-between gap-3 border-b border-[var(--fs-border)] bg-[var(--fs-surface)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {headerColor && (
              <span
                className="w-3 h-3 rounded-full shrink-0"
                style={{ backgroundColor: headerColor }}
              />
            )}
            <div className="min-w-0 flex flex-col">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-semibold text-[var(--fs-text)] truncate">{title}</span>
                {stats && (
                  <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--fs-bg)] text-[var(--fs-text-muted)] tabular-nums">
                    {stats.childCount} 节点 · {stats.decisionCount} 判断
                    {stats.earlyExitCount > 0 ? ` · ${stats.earlyExitCount} 早退` : ''}
                  </span>
                )}
              </div>
              {summary && (
                <span className="text-[11px] text-[var(--fs-text-muted)] truncate">{summary}</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {allGroups.length > 1 && (
              <select
                aria-label="切换画中画分组"
                value={activePipGroupId}
                onChange={(e) => openPip(e.target.value)}
                className="h-7 max-w-44 px-2 rounded-lg text-xs border border-[var(--fs-border)] bg-[var(--fs-bg)] text-[var(--fs-text)] outline-none cursor-pointer"
              >
                {allGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {resolveNodeTitle(g.data) || g.id}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => {
                setGroupCollapsed(activePipGroupId, false);
                closePip();
              }}
              className="h-7 px-2.5 rounded-lg text-xs font-medium border border-[var(--fs-border)] bg-[var(--fs-bg)] text-[var(--fs-text)] hover:bg-[var(--fs-surface)] inline-flex items-center gap-1 cursor-pointer"
            >
              <Expand className="w-3.5 h-3.5" />
              <span>在主画布展开</span>
            </button>
            <button
              type="button"
              aria-label={isPipMaximized ? '还原画中画' : '最大化画中画'}
              title={isPipMaximized ? '还原' : '最大化'}
              onClick={togglePipMaximized}
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] cursor-pointer"
            >
              {isPipMaximized ? <Shrink className="w-4 h-4" /> : <Minimize2 className="w-4 h-4 rotate-45" />}
            </button>
            <button
              type="button"
              aria-label="关闭画中画"
              title="关闭 (Esc)"
              onClick={closePip}
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <ReactFlowProvider>
          <GroupPipCanvasInner
            groupId={activePipGroupId}
            pipNodes={pipGraph.nodes}
            pipEdges={pipGraph.edges}
            isReadOnly={isReadOnly}
          />
        </ReactFlowProvider>
      </div>
    </div>
  );
};
