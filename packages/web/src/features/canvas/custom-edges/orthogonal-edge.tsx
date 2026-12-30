import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  useReactFlow,
  Position,
  MarkerType,
  type EdgeProps,
  type Edge,
} from '@xyflow/react';
import type { FlowEdgeData, XYPosition } from '@flowstudio/shared';
import { getEdgeDashArray, isBraceEdge, isStraightEdge, measureEdgeLabelBox } from '@flowstudio/shared';
import {
  SEGMENT_MERGE_SNAP_THRESHOLD,
  buildBraceEdgePath,
  buildStraightEdgePath,
  findNearestNodeBorderAnchor,
  getPointAtPolylineRatio,
  getSegmentAxis,
  inferAnchorDirection,
  moveOrthogonalSegment,
  projectPointOntoPolyline,
  simplifyOrthogonalWaypoints,
  type EdgeAnchorDirection,
  type ReconnectAnchorHit,
} from './waypoint-path-utils';
import {
  computeOverlapStrokeWidth,
  pickOverlapRepresentative,
  type EdgeOverlapSegment,
} from './edge-overlap-utils';
import { useFlowStore, getViewportZoom } from '../../../stores/flow-store';
import { usePresentationStore } from '../../presentation';
import { useEdgeRoutingManager, type ComputedEdgeRoute } from './edge-routing-manager';
import {
  useCanvasEdgeFocusState,
  useCanvasEdgeGroupOverlapState,
  useCanvasFocusMarkerId,
} from '../context/canvas-focus-store';
import { InlineTextEditor } from '../custom-nodes/inline-text-editor';

export const FLOW_DOT_SPEED_PX_PER_SEC = 160;
export const FLOW_DOT_INTERVAL_SEC = 0.5;
export const FLOW_DOT_MAX_COUNT = 20;
export const FLOW_DOT_RENDER_MAX_DOTS = 12;
export const FlowDotEdgeIdsContext = React.createContext<ReadonlySet<string> | null>(null);

export interface FlowDotAnimationSpec {
  dotCount: number;
  travelDur: number;
  cycleDur: number;
  step: number;
  activeRatio: number;
}

export function computeFlowDotAnimationSpec(totalLength: number): FlowDotAnimationSpec {
  const travelDur = Math.max(FLOW_DOT_INTERVAL_SEC, totalLength / FLOW_DOT_SPEED_PX_PER_SEC);
  const rawCount = Math.max(1, Math.ceil(travelDur / FLOW_DOT_INTERVAL_SEC));
  if (rawCount <= FLOW_DOT_MAX_COUNT) {
    const dotCount = rawCount;
    const cycleDur = Number((dotCount * FLOW_DOT_INTERVAL_SEC).toFixed(4));
    return {
      dotCount,
      travelDur,
      cycleDur,
      step: FLOW_DOT_INTERVAL_SEC,
      activeRatio: Math.min(1, travelDur / cycleDur),
    };
  }
  const dotCount = FLOW_DOT_MAX_COUNT;
  const cycleDur = Number(travelDur.toFixed(4));
  return {
    dotCount,
    travelDur,
    cycleDur,
    step: Number((cycleDur / dotCount).toFixed(4)),
    activeRatio: 1,
  };
}

export const TERMINAL_ARROW_DOCKING_GAP = 2.5;

export function getDockingEndpoint(
  x: number,
  y: number,
  position: Position | string | undefined,
  offset: number = TERMINAL_ARROW_DOCKING_GAP
): XYPosition {
  switch (position) {
    case Position.Top:
    case 'top':
      return { x, y: y - offset };
    case Position.Bottom:
    case 'bottom':
      return { x, y: y + offset };
    case Position.Left:
    case 'left':
      return { x: x - offset, y };
    case Position.Right:
    case 'right':
      return { x: x + offset, y };
    default:
      return { x, y };
  }
}

export function calcStepOffset(
  sX: number,
  sY: number,
  sPos: Position | string | undefined,
  tX: number,
  tY: number,
  tPos: Position | string | undefined
): number {
  const isVertical =
    (sPos === Position.Top || sPos === Position.Bottom || sPos === 'top' || sPos === 'bottom') &&
    (tPos === Position.Top || tPos === Position.Bottom || tPos === 'top' || tPos === 'bottom');
  const isHorizontal =
    (sPos === Position.Left || sPos === Position.Right || sPos === 'left' || sPos === 'right') &&
    (tPos === Position.Left || tPos === Position.Right || tPos === 'left' || tPos === 'right');

  const dist = isVertical
    ? Math.abs(tY - sY)
    : isHorizontal
    ? Math.abs(tX - sX)
    : Math.min(Math.abs(tX - sX), Math.abs(tY - sY));

  if (dist > 0 && dist < 40) {
    return Math.max(4, Math.floor(dist / 2));
  }
  return 20;
}

interface DraggableSegment {
  index: number;
  a: XYPosition;
  b: XYPosition;
  axis: 'h' | 'v';
}

interface SegmentHandle {
  index: number;
  axis: 'h' | 'v';
  x: number;
  y: number;
  qx: number;
  qy: number;
}

interface EndpointDragState {
  end: 'source' | 'target';
  cursor: XYPosition;
  snapped: ReconnectAnchorHit | null;
}

const EMPTY_OVERLAPS: EdgeOverlapSegment[] = [];
const EMPTY_DRAG_SEGMENTS: DraggableSegment[] = [];
const EMPTY_SEGMENT_HANDLES: SegmentHandle[] = [];

function useEdgeChromeState(
  props: EdgeProps<Edge<FlowEdgeData>>,
  onLockCleanup?: () => void,
  onUnmountCleanup?: () => void
) {
  const {
    id,
    source,
    target,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    style = {},
    markerEnd,
    markerStart,
    data,
    selected,
  } = props;

  const { screenToFlowPosition } = useReactFlow();
  const [endpointDrag, setEndpointDrag] = useState<EndpointDragState | null>(null);
  const endpointDragEndRef = useRef<() => void>(() => {});
  const edgeUiFlags = useFlowStore((s) =>
    (s.isSpacePanning ? 1 : 0) |
    (s.activeTool === 'pan' ? 2 : 0) |
    (s.editingEdgeLabelId === id ? 4 : 0) |
    (s.selectedEdgeLabelId === id ? 8 : 0)
  );
  const isSpacePanning = (edgeUiFlags & 1) !== 0;
  const isPanTool = (edgeUiFlags & 2) !== 0;
  const isEditingLabel = (edgeUiFlags & 4) !== 0;
  const isLabelSelected = (edgeUiFlags & 8) !== 0;
  const setEditingEdgeLabelId = useCallback((nextId: string | null) => {
    useFlowStore.getState().setEditingEdgeLabelId(nextId);
  }, []);
  const setSelectedEdgeLabelId = useCallback((nextId: string | null) => {
    useFlowStore.getState().setSelectedEdgeLabelId(nextId);
  }, []);
  const edgeFocusState = useCanvasEdgeFocusState(id);
  const groupOverlapState = useCanvasEdgeGroupOverlapState(id);
  const isGroupOverlapBlurred = groupOverlapState === 'blur';
  const isActiveGroupOwnEdge = groupOverlapState === 'own';
  const focusMarkerId = useCanvasFocusMarkerId();
  const flowDotEdgeIds = React.useContext(FlowDotEdgeIdsContext);
  const isFocusEdge = edgeFocusState === 'focus-smil' || edgeFocusState === 'focus-clean';
  const isDimmedByFocus = edgeFocusState === 'dim';
  const flowDotMode: 'none' | 'smil' = isGroupOverlapBlurred
    ? 'none'
    : edgeFocusState === 'focus-smil' || (edgeFocusState === 'none' && Boolean(flowDotEdgeIds?.has(id)))
    ? 'smil'
    : 'none';
  const isReadOnly = usePresentationStore((s) => s.isReadOnly);
  const isPanOrLocked = isSpacePanning || isReadOnly || isPanTool;
  const [labelDraft, setLabelDraft] = useState(data?.label || '');

  useEffect(() => {
    if (isEditingLabel) {
      setLabelDraft(data?.label || '');
    }
  }, [isEditingLabel, data?.label]);

  const edgeStyleData = data?.style;
  const incomingStroke = typeof style?.stroke === 'string' ? style.stroke : undefined;
  const isTransientHighlightStroke =
    incomingStroke === '#6366f1' || Boolean(incomingStroke?.includes('--fs-selection-ring'));
  const hasCustomColor = Boolean(
    edgeStyleData?.strokeColor ||
      (incomingStroke && !isTransientHighlightStroke && incomingStroke !== 'var(--fs-edge-focus-stroke)')
  );
  const focusStroke = 'var(--fs-edge-focus-stroke, #475569)';
  const baseStrokeWidth = typeof edgeStyleData?.strokeWidth === 'number' ? edgeStyleData.strokeWidth : 1.5;
  const incomingWidth = typeof style?.strokeWidth === 'number' ? style.strokeWidth : baseStrokeWidth;
  const strokeColor =
    selected && incomingStroke !== '#6366f1'
      ? 'var(--fs-selection-ring)'
      : isTransientHighlightStroke
      ? incomingStroke!
      : isFocusEdge && !hasCustomColor
      ? focusStroke
      : edgeStyleData?.strokeColor
      ? String(edgeStyleData.strokeColor)
      : incomingStroke || 'var(--fs-edge-stroke)';
  const strokeWidth = isFocusEdge
    ? Math.max(incomingWidth + 1.2, 2.8)
    : selected
    ? Math.max(baseStrokeWidth, 2)
    : baseStrokeWidth;
  const strokeDasharray = getEdgeDashArray(edgeStyleData?.strokeStyle);
  const isHoverFocusedEdge =
    isFocusEdge || incomingStroke === 'var(--fs-edge-focus-stroke)' || (!selected && strokeWidth >= 2.8);

  const mergedStyle: React.CSSProperties = {
    ...style,
    stroke: strokeColor,
    strokeWidth,
    strokeDasharray,
    ...(isGroupOverlapBlurred
      ? { opacity: 0.3, pointerEvents: 'none' as const }
      : isFocusEdge
      ? { opacity: 1 }
      : isDimmedByFocus
      ? { opacity: style.opacity ?? 0.45 }
      : {}),
    ...(edgeStyleData?.strokeStyle === 'dotted' ? { strokeLinecap: 'round' as const } : {}),
  };

  const effectiveMarkerEnd =
    isFocusEdge && !selected && !isTransientHighlightStroke && !hasCustomColor && markerEnd
      ? `url(#${focusMarkerId})`
      : markerEnd;

  const resolvedMarkerEnd = markerEnd
    ? typeof markerEnd === 'object' && markerEnd !== null
      ? {
          ...(markerEnd as Record<string, unknown>),
          color: (markerEnd as Record<string, unknown>).color || strokeColor,
        }
      : markerEnd
    : {
        type: MarkerType.ArrowClosed,
        color: strokeColor,
      };

  const resolvedMarkerStart = markerStart
    ? typeof markerStart === 'object' && markerStart !== null
      ? {
          ...(markerStart as Record<string, unknown>),
          color: (markerStart as Record<string, unknown>).color || strokeColor,
        }
      : markerStart
    : undefined;

  const isDraggingSourceEnd = endpointDrag?.end === 'source';
  const isDraggingTargetEnd = endpointDrag?.end === 'target';

  const activeSourcePos: XYPosition = isDraggingSourceEnd
    ? endpointDrag.snapped?.position ?? endpointDrag.cursor
    : { x: sourceX, y: sourceY };
  const activeTargetPos: XYPosition = isDraggingTargetEnd
    ? endpointDrag.snapped?.position ?? endpointDrag.cursor
    : { x: targetX, y: targetY };

  const activeSourceDirection = isDraggingSourceEnd
    ? endpointDrag.snapped?.side ?? inferAnchorDirection(activeSourcePos, activeTargetPos)
    : (sourcePosition as EdgeAnchorDirection);
  const activeTargetDirection = isDraggingTargetEnd
    ? endpointDrag.snapped?.side ?? inferAnchorDirection(activeTargetPos, activeSourcePos)
    : (targetPosition as EdgeAnchorDirection);

  const dockTarget = Boolean(resolvedMarkerEnd)
    ? getDockingEndpoint(activeTargetPos.x, activeTargetPos.y, activeTargetDirection, TERMINAL_ARROW_DOCKING_GAP)
    : activeTargetPos;

  const dockSource = Boolean(resolvedMarkerStart)
    ? getDockingEndpoint(activeSourcePos.x, activeSourcePos.y, activeSourceDirection, TERMINAL_ARROW_DOCKING_GAP)
    : activeSourcePos;

  const handleEndpointPointerDown = useCallback(
    (end: 'source' | 'target', e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || isPanOrLocked) return;
      e.preventDefault();
      e.stopPropagation();

      const oppositeNodeId = end === 'source' ? target : source;
      const startFlow = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      let latestHit: ReconnectAnchorHit | null = findNearestNodeBorderAnchor(
        startFlow,
        useFlowStore.getState().nodes,
        oppositeNodeId,
        { disableBorderSnap: e.altKey }
      );

      useFlowStore.getState().setReconnectingEdge(true);
      setEndpointDrag({ end, cursor: startFlow, snapped: latestHit });

      const onPointerMove = (moveEvent: PointerEvent) => {
        const cur = screenToFlowPosition({ x: moveEvent.clientX, y: moveEvent.clientY });
        latestHit = findNearestNodeBorderAnchor(cur, useFlowStore.getState().nodes, oppositeNodeId, {
          disableBorderSnap: moveEvent.altKey,
        });
        setEndpointDrag({ end, cursor: cur, snapped: latestHit });
      };

      let detach = () => {};
      const cleanup = () => {
        detach();
        setEndpointDrag(null);
        useFlowStore.getState().setReconnectingEdge(false);
      };

      const finish = () => {
        const hit = latestHit;
        cleanup();
        if (!hit) return;
        const store = useFlowStore.getState();
        const currentEdge = store.edges.find((item) => item.id === id);
        if (!currentEdge) return;
        store.reconnectEdge(currentEdge, {
          source: end === 'source' ? hit.nodeId : currentEdge.source,
          target: end === 'target' ? hit.nodeId : currentEdge.target,
          sourceHandle: end === 'source' ? hit.handleId : (currentEdge.sourceHandle ?? null),
          targetHandle: end === 'target' ? hit.handleId : (currentEdge.targetHandle ?? null),
        });
      };

      detach = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', cleanup);
      };
      endpointDragEndRef.current = cleanup;

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', cleanup);
    },
    [isPanOrLocked, source, target, screenToFlowPosition, id]
  );

  const onLockRef = useRef(onLockCleanup);
  onLockRef.current = onLockCleanup;
  const onUnmountRef = useRef(onUnmountCleanup);
  onUnmountRef.current = onUnmountCleanup;

  useEffect(() => {
    if (isPanOrLocked) {
      endpointDragEndRef.current();
      onLockRef.current?.();
    }
  }, [isPanOrLocked]);

  useEffect(
    () => () => {
      endpointDragEndRef.current();
      onUnmountRef.current?.();
    },
    [id]
  );

  return {
    screenToFlowPosition,
    endpointDrag,
    isDraggingSourceEnd,
    isDraggingTargetEnd,
    activeSourcePos,
    activeTargetPos,
    activeSourceDirection,
    activeTargetDirection,
    dockSource,
    dockTarget,
    effectiveMarkerEnd,
    flowDotMode,
    isPanOrLocked,
    isEditingLabel,
    isLabelSelected,
    labelDraft,
    setLabelDraft,
    setEditingEdgeLabelId,
    setSelectedEdgeLabelId,
    baseStrokeWidth,
    strokeColor,
    strokeWidth,
    strokeDasharray,
    mergedStyle,
    isHoverFocusedEdge,
    isGroupOverlapBlurred,
    isActiveGroupOwnEdge,
    handleEndpointPointerDown,
  };
}

interface EdgeChromeViewProps {
  edgeProps: EdgeProps<Edge<FlowEdgeData>>;
  chrome: ReturnType<typeof useEdgeChromeState>;
  computedRoute: ComputedEdgeRoute;
  polylinePoints: XYPosition[];
  overlapSegments: EdgeOverlapSegment[];
  draggableSegments: DraggableSegment[];
  segmentHandles: SegmentHandle[];
  onSegmentPointerDown?: (
    index: number,
    axis: 'h' | 'v',
    e: React.PointerEvent<SVGLineElement | HTMLDivElement>
  ) => void;
  onResetWaypoints?: (e: React.MouseEvent | React.PointerEvent) => void;
}

const EdgeChromeView: React.FC<EdgeChromeViewProps> = React.memo(({
  edgeProps,
  chrome,
  computedRoute,
  polylinePoints,
  overlapSegments,
  draggableSegments,
  segmentHandles,
  onSegmentPointerDown,
  onResetWaypoints,
}) => {
  const { id, markerStart, data, selected, interactionWidth } = edgeProps;
  const {
    screenToFlowPosition,
    endpointDrag,
    isDraggingSourceEnd,
    isDraggingTargetEnd,
    activeSourcePos,
    activeTargetPos,
    effectiveMarkerEnd,
    flowDotMode,
    isPanOrLocked,
    isEditingLabel,
    isLabelSelected,
    labelDraft,
    setLabelDraft,
    setEditingEdgeLabelId,
    setSelectedEdgeLabelId,
    baseStrokeWidth,
    strokeColor,
    strokeWidth,
    strokeDasharray,
    mergedStyle,
    isGroupOverlapBlurred,
    isActiveGroupOwnEdge,
    handleEndpointPointerDown,
  } = chrome;

  const [dragLabelRatio, setDragLabelRatio] = useState<number | null>(null);
  const labelDragEndRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (isPanOrLocked) labelDragEndRef.current();
  }, [isPanOrLocked]);

  useEffect(() => () => labelDragEndRef.current(), [id]);

  const edgePath = computedRoute.path;

  const totalPathLength = useMemo(() => {
    let total = 0;
    for (let i = 1; i < polylinePoints.length; i++) {
      total += Math.hypot(
        polylinePoints[i].x - polylinePoints[i - 1].x,
        polylinePoints[i].y - polylinePoints[i - 1].y
      );
    }
    return total;
  }, [polylinePoints]);

  const flowDotSpec = useMemo(() => {
    if (flowDotMode !== 'smil' || totalPathLength <= 4) return null;
    return computeFlowDotAnimationSpec(totalPathLength);
  }, [flowDotMode, totalPathLength]);

  const activeRatio = dragLabelRatio ?? (typeof data?.labelRatio === 'number' ? data.labelRatio : null);
  const resolvedLabelPos = useMemo(
    () =>
      activeRatio !== null
        ? getPointAtPolylineRatio(polylinePoints, activeRatio)
        : computedRoute.labelPosition,
    [activeRatio, polylinePoints, computedRoute.labelPosition]
  );
  const labelX = resolvedLabelPos.x;
  const labelY = resolvedLabelPos.y;

  const commitLabel = useCallback(() => {
    if (!isEditingLabel) return;
    setEditingEdgeLabelId(null);
    const trimmed = labelDraft.trim();
    const prev = (data?.label || '').trim();
    if (trimmed !== prev) {
      useFlowStore.getState().updateEdgeData(id, { label: trimmed || undefined });
    }
  }, [isEditingLabel, setEditingEdgeLabelId, labelDraft, data?.label, id]);

  const handleLabelPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || isEditingLabel || isPanOrLocked) return;
      e.stopPropagation();
      setSelectedEdgeLabelId(id);
      const startClient = { x: e.clientX, y: e.clientY };
      let moved = false;
      let latestRatio: number | null = null;

      const onMove = (moveEvent: PointerEvent) => {
        if (!moved && Math.hypot(moveEvent.clientX - startClient.x, moveEvent.clientY - startClient.y) < 3) {
          return;
        }
        moved = true;
        const cursor = screenToFlowPosition({ x: moveEvent.clientX, y: moveEvent.clientY });
        const { ratio } = projectPointOntoPolyline(polylinePoints, cursor);
        latestRatio = ratio;
        setDragLabelRatio(ratio);
      };

      let detach = () => {};
      const finish = () => {
        detach();
        setDragLabelRatio(null);
        if (moved && latestRatio !== null) {
          useFlowStore.getState().updateEdgeData(id, { labelRatio: latestRatio });
        }
        setSelectedEdgeLabelId(id);
      };

      detach = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
      };
      labelDragEndRef.current = () => {
        detach();
        setDragLabelRatio(null);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [isEditingLabel, isPanOrLocked, screenToFlowPosition, polylinePoints, id, setSelectedEdgeLabelId]
  );

  return (
    <>
      {isGroupOverlapBlurred && (
        <path
          d={edgePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth + 5}
          strokeLinecap="round"
          style={{ opacity: 0.14, pointerEvents: 'none' }}
        />
      )}
      <BaseEdge
        id={id}
        path={edgePath}
        style={mergedStyle}
        markerEnd={effectiveMarkerEnd}
        markerStart={markerStart}
        interactionWidth={mergedStyle?.pointerEvents === 'none' ? 0 : interactionWidth}
      />

      {overlapSegments.map((seg) => (
        <path
          key={seg.key}
          d={`M ${seg.start.x} ${seg.start.y} L ${seg.end.x} ${seg.end.y}`}
          fill="none"
          stroke={strokeColor}
          strokeWidth={Math.max(strokeWidth, computeOverlapStrokeWidth(baseStrokeWidth, seg.count))}
          strokeLinecap="round"
          strokeDasharray={strokeDasharray}
          style={{ opacity: mergedStyle.opacity, pointerEvents: 'none' }}
        />
      ))}

      {flowDotMode === 'smil' && flowDotSpec && !endpointDrag && (
        <g className="fs-edge-flow-dot" style={{ pointerEvents: 'none' }}>
          {(() => {
            const renderDotCount = Math.min(flowDotSpec.dotCount, FLOW_DOT_RENDER_MAX_DOTS);
            const renderStep =
              renderDotCount < flowDotSpec.dotCount
                ? Number((flowDotSpec.cycleDur / renderDotCount).toFixed(4))
                : flowDotSpec.step;
            return Array.from({ length: renderDotCount }, (_, i) => {
              const beginSec = `${Number((i * renderStep).toFixed(3))}s`;
              const durSec = `${flowDotSpec.cycleDur}s`;
              const tActive = Number(flowDotSpec.activeRatio.toFixed(4));
              const tFade = Math.min(0.9999, Number((tActive + 0.0005).toFixed(4)));
              const useHoldPhase = tActive < 0.999;
              return (
                <circle
                  key={`${id}-${edgePath}-${i}`}
                  r={3.5}
                  fill="var(--fs-selection-ring, #2563eb)"
                  stroke="var(--fs-surface, #ffffff)"
                  strokeWidth={1.2}
                  opacity={0}
                >
                  <animateMotion
                    dur={durSec}
                    begin={beginSec}
                    repeatCount="indefinite"
                    path={edgePath}
                    calcMode="linear"
                    {...(useHoldPhase ? { keyPoints: '0;1;1', keyTimes: `0;${tActive};1` } : {})}
                  />
                  <animate
                    attributeName="opacity"
                    dur={durSec}
                    begin={beginSec}
                    repeatCount="indefinite"
                    values={useHoldPhase ? '1;1;0;0' : '1;1'}
                    keyTimes={useHoldPhase ? `0;${tActive};${tFade};1` : '0;1'}
                  />
                </circle>
              );
            });
          })()}
        </g>
      )}

      {selected && !isEditingLabel && !isPanOrLocked && !endpointDrag && draggableSegments.length > 0 && (
        <g>
          {draggableSegments.map((seg) => (
            <line
              key={`drag-seg-${seg.index}`}
              x1={seg.a.x}
              y1={seg.a.y}
              x2={seg.b.x}
              y2={seg.b.y}
              stroke="transparent"
              strokeWidth={14}
              className="nodrag nopan"
              style={{
                cursor: seg.axis === 'h' ? 'ns-resize' : 'ew-resize',
                pointerEvents: 'stroke',
              }}
              onPointerDown={(e) => onSegmentPointerDown?.(seg.index, seg.axis, e)}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={onResetWaypoints}
            />
          ))}
        </g>
      )}

      {(isEditingLabel || Boolean(data?.label) || (selected && !isPanOrLocked)) && (
      <EdgeLabelRenderer>
        {isEditingLabel ? (
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: 'all',
              ...(isActiveGroupOwnEdge ? { zIndex: 3370 } : {}),
            }}
            className="nodrag nopan z-30"
          >
            <InlineTextEditor
              value={labelDraft}
              onChange={setLabelDraft}
              onCommit={commitLabel}
              onCancel={() => setEditingEdgeLabelId(null)}
              placeholder="输入连线标签…"
              wrapperClassName="min-w-16 px-1.5 py-0.5 rounded bg-[var(--fs-surface)] border border-[var(--fs-selection-ring)] shadow-md"
              className="text-center text-xs text-[var(--fs-text)]"
            />
          </div>
        ) : data?.label ? (
          <div
            onPointerDown={handleLabelPointerDown}
            onClick={(e) => {
              if (!isPanOrLocked) e.stopPropagation();
            }}
            onDoubleClick={(e) => {
              if (isPanOrLocked) return;
              e.stopPropagation();
              setEditingEdgeLabelId(id);
            }}
            title={isPanOrLocked ? undefined : '按住沿连线拖动位置，双击编辑标签'}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: isGroupOverlapBlurred ? 'none' : 'all',
              ...(isActiveGroupOwnEdge
                ? { zIndex: dragLabelRatio !== null || (isLabelSelected && !isPanOrLocked) ? 3360 : 3350 }
                : {}),
            }}
            className={`fs-edge-label ${isGroupOverlapBlurred ? 'fs-edge-group-overlap-blur ' : ''}${isPanOrLocked ? '' : 'nodrag nopan '}relative whitespace-pre-wrap text-center leading-[17px] px-1.5 py-0.5 rounded text-xs bg-[var(--fs-surface)] border text-[var(--fs-text)] shadow-xs select-none touch-none ${
              dragLabelRatio !== null || (isLabelSelected && !isPanOrLocked)
                ? 'z-20 border-[var(--fs-selection-ring)] ring-2 ring-[var(--fs-selection-ring)] shadow-md'
                : isPanOrLocked
                ? 'z-10 border-[var(--fs-border)]'
                : 'z-10 border-[var(--fs-border)] hover:border-[var(--fs-selection-ring)]'
            }`}
          >
            {data.label}
            {isLabelSelected && !isEditingLabel && !isPanOrLocked && (
              <button
                type="button"
                aria-label="删除连线标签"
                title="删除连线标签 (Delete)"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  useFlowStore.getState().deleteEdgeLabel(id);
                }}
                className="nodrag nopan absolute -top-2 -right-2 w-4 h-4 rounded-full bg-rose-500 hover:bg-rose-600 text-white text-[10px] leading-none flex items-center justify-center shadow-sm cursor-pointer z-30"
              >
                ×
              </button>
            )}
          </div>
        ) : null}

        {selected && !isEditingLabel && !isPanOrLocked && (
          <>
            <div
              role="button"
              aria-label="拖动连线起点"
              title="按住拖动连线起点到任意元素边框"
              onPointerDown={(e) => handleEndpointPointerDown('source', e)}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                width: 22,
                height: 22,
                transform: `translate(-50%, -50%) translate(${activeSourcePos.x}px,${activeSourcePos.y}px)`,
                pointerEvents: 'all',
                ...(isActiveGroupOwnEdge ? { zIndex: 3365 } : {}),
              }}
              className="nodrag nopan touch-none flex items-center justify-center cursor-crosshair select-none z-40 group/end"
            >
              <span
                className={`rounded-full border-2 border-[var(--fs-selection-ring)] shadow-sm transition-transform ${
                  isDraggingSourceEnd
                    ? 'w-3.5 h-3.5 bg-[var(--fs-selection-ring)] scale-110'
                    : 'w-2.5 h-2.5 bg-[var(--fs-surface,#ffffff)] group-hover/end:scale-125 group-hover/end:bg-[var(--fs-selection-ring)]'
                }`}
              />
            </div>
            <div
              role="button"
              aria-label="拖动连线终点"
              title="按住拖动连线终点到任意元素边框"
              onPointerDown={(e) => handleEndpointPointerDown('target', e)}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                width: 22,
                height: 22,
                transform: `translate(-50%, -50%) translate(${activeTargetPos.x}px,${activeTargetPos.y}px)`,
                pointerEvents: 'all',
                ...(isActiveGroupOwnEdge ? { zIndex: 3365 } : {}),
              }}
              className="nodrag nopan touch-none flex items-center justify-center cursor-crosshair select-none z-40 group/end"
            >
              <span
                className={`rounded-full border-2 border-[var(--fs-selection-ring)] shadow-sm transition-transform ${
                  isDraggingTargetEnd
                    ? 'w-3.5 h-3.5 bg-[var(--fs-selection-ring)] scale-110'
                    : 'w-2.5 h-2.5 bg-[var(--fs-surface,#ffffff)] group-hover/end:scale-125 group-hover/end:bg-[var(--fs-selection-ring)]'
                }`}
              />
            </div>
            {!endpointDrag &&
              segmentHandles.map((seg) => {
                const nearLabel = Math.hypot(seg.x - labelX, seg.y - labelY) < 28;
                const hx = nearLabel ? seg.qx : seg.x;
                const hy = nearLabel ? seg.qy : seg.y;
                return (
                  <div
                    key={`seg-${seg.index}`}
                    onPointerDown={(e) => onSegmentPointerDown?.(seg.index, seg.axis, e)}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={onResetWaypoints}
                    title={seg.axis === 'h' ? '按住上下拖动线段，双击恢复自动走线' : '按住左右拖动线段，双击恢复自动走线'}
                    style={{
                      position: 'absolute',
                      width: seg.axis === 'h' ? 26 : 14,
                      height: seg.axis === 'h' ? 14 : 26,
                      transform: `translate(-50%, -50%) translate(${hx}px,${hy}px)`,
                      pointerEvents: 'all',
                      ...(isActiveGroupOwnEdge ? { zIndex: 3365 } : {}),
                    }}
                    className={`nodrag nopan touch-none flex items-center justify-center select-none z-20 ${
                      seg.axis === 'h' ? 'cursor-ns-resize' : 'cursor-ew-resize'
                    }`}
                  >
                    <span
                      className={`rounded-full bg-[var(--fs-selection-ring)] opacity-80 hover:opacity-100 shadow-sm ${
                        seg.axis === 'h' ? 'w-4 h-1.5' : 'w-1.5 h-4'
                      }`}
                    />
                  </div>
                );
              })}
          </>
        )}
      </EdgeLabelRenderer>
      )}
    </>
  );
});

function startSegmentPointerDrag(
  e: React.PointerEvent<SVGLineElement | HTMLDivElement>,
  dragEndRef: React.MutableRefObject<() => void>,
  setDragWaypoints: React.Dispatch<React.SetStateAction<XYPosition[] | null>>,
  onMove: (moveEvent: PointerEvent) => { latest: XYPosition[]; preview?: XYPosition[] },
  onFinish: (latest: XYPosition[]) => void,
): void {
  e.preventDefault();
  e.stopPropagation();
  const startClient = { x: e.clientX, y: e.clientY };
  let moved = false;
  let latest: XYPosition[] = [];

  const onPointerMove = (moveEvent: PointerEvent) => {
    if (!moved && Math.hypot(moveEvent.clientX - startClient.x, moveEvent.clientY - startClient.y) < 3) return;
    moved = true;
    const res = onMove(moveEvent);
    latest = res.latest;
    setDragWaypoints(res.preview ?? res.latest);
  };

  let detach = () => {};
  const finish = () => {
    detach();
    setDragWaypoints(null);
    if (!moved) return;
    onFinish(latest);
  };

  detach = () => {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
  };
  dragEndRef.current = () => {
    detach();
    setDragWaypoints(null);
  };

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}

const StraightEdgeView: React.FC<EdgeProps<Edge<FlowEdgeData>>> = React.memo((props) => {
  const { id } = props;
  const [dragWaypoints, setDragWaypoints] = useState<XYPosition[] | null>(null);
  const dragEndRef = useRef<() => void>(() => {});
  const onLockCleanup = useCallback(() => dragEndRef.current(), []);
  const onUnmountCleanup = useCallback(() => dragEndRef.current(), []);
  const chrome = useEdgeChromeState(props, onLockCleanup, onUnmountCleanup);
  const { dockSource, dockTarget, screenToFlowPosition, isPanOrLocked } = chrome;

  const computedRoute = useMemo<ComputedEdgeRoute>(() => {
    if (dragWaypoints && dragWaypoints.length > 0) {
      const pts = [dockSource, ...dragWaypoints, dockTarget];
      const segments = pts.slice(0, -1).map((a, index) => {
        const b = pts[index + 1];
        return { index, start: a, end: b, midpoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      });
      const midSeg = segments[Math.floor(segments.length / 2)] ?? segments[0];
      return {
        path: pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' '),
        waypoints: dragWaypoints,
        labelPosition: midSeg.midpoint,
        segments,
      };
    }
    return buildStraightEdgePath(dockSource, dockTarget);
  }, [dockSource.x, dockSource.y, dockTarget.x, dockTarget.y, dragWaypoints]);

  const polylinePoints = useMemo(
    () => (dragWaypoints ? [dockSource, ...dragWaypoints, dockTarget] : [dockSource, dockTarget]),
    [dockSource.x, dockSource.y, dockTarget.x, dockTarget.y, dragWaypoints]
  );

  const straightAxis: 'h' | 'v' = Math.abs(dockTarget.x - dockSource.x) >= Math.abs(dockTarget.y - dockSource.y) ? 'h' : 'v';
  const straightLen = Math.hypot(dockTarget.x - dockSource.x, dockTarget.y - dockSource.y);

  const draggableSegments = useMemo<DraggableSegment[]>(() => {
    if (dragWaypoints || straightLen < 8) return EMPTY_DRAG_SEGMENTS;
    return [{ index: 0, a: dockSource, b: dockTarget, axis: straightAxis }];
  }, [dockSource.x, dockSource.y, dockTarget.x, dockTarget.y, dragWaypoints, straightLen, straightAxis]);

  const segmentHandles = useMemo<SegmentHandle[]>(() => {
    if (dragWaypoints || straightLen < 24) return EMPTY_SEGMENT_HANDLES;
    return [
      {
        index: 0,
        axis: straightAxis,
        x: (dockSource.x + dockTarget.x) / 2,
        y: (dockSource.y + dockTarget.y) / 2,
        qx: (3 * dockSource.x + dockTarget.x) / 4,
        qy: (3 * dockSource.y + dockTarget.y) / 4,
      },
    ];
  }, [dockSource.x, dockSource.y, dockTarget.x, dockTarget.y, dragWaypoints, straightLen, straightAxis]);

  const handleSegmentPointerDown = useCallback(
    (_index: number, axis: 'h' | 'v', e: React.PointerEvent<SVGLineElement | HTMLDivElement>) => {
      if (e.button !== 0 || isPanOrLocked) return;
      const src = { ...dockSource };
      const tgt = { ...dockTarget };
      const start = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      startSegmentPointerDrag(
        e,
        dragEndRef,
        setDragWaypoints,
        (moveEvent) => {
          const cur = screenToFlowPosition({ x: moveEvent.clientX, y: moveEvent.clientY });
          const offset = axis === 'h' ? cur.y - start.y : cur.x - start.x;
          return { latest: moveOrthogonalSegment(src, tgt, [], 0, offset, 0, cur) };
        },
        (latest) => {
          const next = simplifyOrthogonalWaypoints(src, tgt, latest);
          useFlowStore.getState().updateEdgeData(id, {
            routingType: 'orthogonal',
            waypoints: next,
            manualRoute: true,
          });
        },
      );
    },
    [id, isPanOrLocked, dockSource.x, dockSource.y, dockTarget.x, dockTarget.y, screenToFlowPosition]
  );

  return (
    <EdgeChromeView
      edgeProps={props}
      chrome={chrome}
      computedRoute={computedRoute}
      polylinePoints={polylinePoints}
      overlapSegments={EMPTY_OVERLAPS}
      draggableSegments={draggableSegments}
      segmentHandles={segmentHandles}
      onSegmentPointerDown={handleSegmentPointerDown}
    />
  );
});

const OrthogonalEdgeView: React.FC<EdgeProps<Edge<FlowEdgeData>>> = React.memo((props) => {
  const { id, source, target, data } = props;
  const { manager, isScoped } = useEdgeRoutingManager();
  if (!isScoped && !manager.hasObstacles()) {
    const currentNodes = useFlowStore.getState().nodes;
    if (currentNodes.length > 0) manager.updateNodes(currentNodes);
  }

  const [overlapVer, setOverlapVer] = useState(() => manager.getOverlapVersion());
  useEffect(() => manager.subscribeEdgeOverlaps(id, () => setOverlapVer((v) => v + 1)), [manager, id]);

  const [dragWaypoints, setDragWaypoints] = useState<XYPosition[] | null>(null);
  const dragEndRef = useRef<() => void>(() => {});
  const onLockCleanup = useCallback(() => dragEndRef.current(), []);
  const onUnmountCleanup = useCallback(() => {
    dragEndRef.current();
    if (isScoped) manager.unregisterEdge(id);
  }, [manager, isScoped, id]);

  const chrome = useEdgeChromeState(props, onLockCleanup, onUnmountCleanup);
  const {
    screenToFlowPosition,
    endpointDrag,
    isDraggingSourceEnd,
    isDraggingTargetEnd,
    activeSourceDirection,
    activeTargetDirection,
    dockSource,
    dockTarget,
    isPanOrLocked,
    isHoverFocusedEdge,
  } = chrome;

  const waypoints = dragWaypoints ?? data?.waypoints;
  const effectiveSourceNodeId = isDraggingSourceEnd ? endpointDrag?.snapped?.nodeId : source;
  const effectiveTargetNodeId = isDraggingTargetEnd ? endpointDrag?.snapped?.nodeId : target;
  const routeManualWaypoints = endpointDrag ? undefined : waypoints;
  const routeManualFlag = endpointDrag ? false : Boolean(dragWaypoints !== null || data?.manualRoute);
  const labelSize = useMemo(() => {
    if (!data?.label) return undefined;
    const box = measureEdgeLabelBox(data.label);
    return box.width > 0 && box.height > 0 ? { width: box.width, height: box.height } : undefined;
  }, [data?.label]);

  const computedRoute = useMemo(
    () =>
      manager.routeEdge({
        id,
        source: dockSource,
        target: dockTarget,
        sourcePosition: activeSourceDirection,
        targetPosition: activeTargetDirection,
        sourceNodeId: effectiveSourceNodeId,
        targetNodeId: effectiveTargetNodeId,
        manualWaypoints: routeManualWaypoints,
        manualRoute: routeManualFlag,
        label: data?.label,
        labelSize,
      }),
    [
      manager,
      id,
      dockSource.x,
      dockSource.y,
      dockTarget.x,
      dockTarget.y,
      activeSourceDirection,
      activeTargetDirection,
      effectiveSourceNodeId,
      effectiveTargetNodeId,
      routeManualWaypoints,
      routeManualFlag,
      data?.label,
      labelSize?.width,
      labelSize?.height,
    ]
  );

  const polylinePoints = useMemo(
    () => [dockSource, ...(computedRoute.waypoints || []), dockTarget],
    [dockSource.x, dockSource.y, dockTarget.x, dockTarget.y, computedRoute.waypoints]
  );

  const rawOverlaps = useMemo(
    () => manager.getCommittedOverlapsForEdge(id),
    [manager, id, overlapVer, computedRoute.path]
  );
  const hasOverlaps = rawOverlaps.length > 0;
  const overlapPrioritySelected = useFlowStore((s) =>
    hasOverlaps && s.selectedEdgeId ? s.selectedEdgeId : null
  );

  const overlapSegments = useMemo(() => {
    if (!hasOverlaps) return EMPTY_OVERLAPS;
    const priorityIds = overlapPrioritySelected ? new Set([overlapPrioritySelected]) : undefined;
    return rawOverlaps.filter(
      (seg) => isHoverFocusedEdge || pickOverlapRepresentative(seg.edgeIds, priorityIds) === id
    );
  }, [rawOverlaps, hasOverlaps, overlapPrioritySelected, id, isHoverFocusedEdge]);

  const segmentHandles = useMemo<SegmentHandle[]>(() => {
    if (polylinePoints.length < 2) return EMPTY_SEGMENT_HANDLES;
    const lastSeg = polylinePoints.length - 2;
    const simpleShape = polylinePoints.length <= 3;
    return polylinePoints.slice(0, -1).flatMap((a, i) => {
      const b = polylinePoints[i + 1];
      const axis = getSegmentAxis(a, b);
      if (!axis) return [];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const isEnd = i === 0 || i === lastSeg;
      const minLen = simpleShape ? 24 : isEnd ? 36 : 16;
      if (len < minLen) return [];
      return [
        {
          index: i,
          axis,
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
          qx: (3 * a.x + b.x) / 4,
          qy: (3 * a.y + b.y) / 4,
        },
      ];
    });
  }, [polylinePoints]);

  const draggableSegments = useMemo<DraggableSegment[]>(() => {
    if (polylinePoints.length < 2) return EMPTY_DRAG_SEGMENTS;
    return polylinePoints.slice(0, -1).flatMap((a, i) => {
      const b = polylinePoints[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 2) return [];
      const axis = getSegmentAxis(a, b);
      if (!axis) return [];
      return [{ index: i, a, b, axis }];
    });
  }, [polylinePoints]);

  const handleSegmentPointerDown = useCallback(
    (index: number, axis: 'h' | 'v', e: React.PointerEvent<SVGLineElement | HTMLDivElement>) => {
      if (e.button !== 0 || isPanOrLocked) return;
      const src = { ...dockSource };
      const tgt = { ...dockTarget };
      const base = (computedRoute.waypoints || []).map((p) => ({ ...p }));
      const start = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      startSegmentPointerDrag(
        e,
        dragEndRef,
        setDragWaypoints,
        (moveEvent) => {
          const cur = screenToFlowPosition({ x: moveEvent.clientX, y: moveEvent.clientY });
          const offset = axis === 'h' ? cur.y - start.y : cur.x - start.x;
          const zoom = getViewportZoom() || 1;
          const snapThreshold = moveEvent.altKey
            ? 0
            : Math.min(7, Math.max(4, SEGMENT_MERGE_SNAP_THRESHOLD / 2 / Math.max(0.25, zoom)));
          const latest = moveOrthogonalSegment(src, tgt, base, index, offset, snapThreshold, cur);
          const preview =
            latest.length === 0 && (Math.abs(src.x - tgt.x) < 1 || Math.abs(src.y - tgt.y) < 1)
              ? [{ x: (src.x + tgt.x) / 2, y: (src.y + tgt.y) / 2 }]
              : latest;
          return { latest, preview };
        },
        (latest) => {
          const next = simplifyOrthogonalWaypoints(src, tgt, latest);
          useFlowStore.getState().updateEdgeData(id, { waypoints: next, manualRoute: true });
        },
      );
    },
    [
      isPanOrLocked,
      dockSource.x,
      dockSource.y,
      dockTarget.x,
      dockTarget.y,
      computedRoute.waypoints,
      screenToFlowPosition,
      id,
    ]
  );

  const handleResetWaypoints = useCallback(
    (e: React.MouseEvent | React.PointerEvent) => {
      if (isPanOrLocked) return;
      e.stopPropagation();
      dragEndRef.current();
      useFlowStore.getState().updateEdgeData(id, { waypoints: undefined, manualRoute: undefined });
    },
    [id, isPanOrLocked]
  );

  return (
    <EdgeChromeView
      edgeProps={props}
      chrome={chrome}
      computedRoute={computedRoute}
      polylinePoints={polylinePoints}
      overlapSegments={overlapSegments}
      draggableSegments={draggableSegments}
      segmentHandles={segmentHandles}
      onSegmentPointerDown={handleSegmentPointerDown}
      onResetWaypoints={handleResetWaypoints}
    />
  );
});

const BraceEdgeView: React.FC<EdgeProps<Edge<FlowEdgeData>>> = React.memo((props) => {
  const chrome = useEdgeChromeState(props);
  const { dockSource, dockTarget, activeSourceDirection, activeTargetDirection } = chrome;

  const computedRoute = useMemo(
    () => buildBraceEdgePath(dockSource, dockTarget, activeSourceDirection, activeTargetDirection),
    [dockSource.x, dockSource.y, dockTarget.x, dockTarget.y, activeSourceDirection, activeTargetDirection]
  );

  return (
    <EdgeChromeView
      edgeProps={props}
      chrome={chrome}
      computedRoute={computedRoute}
      polylinePoints={computedRoute.polylinePoints}
      overlapSegments={EMPTY_OVERLAPS}
      draggableSegments={EMPTY_DRAG_SEGMENTS}
      segmentHandles={EMPTY_SEGMENT_HANDLES}
    />
  );
});

export const OrthogonalEdge: React.FC<EdgeProps<Edge<FlowEdgeData>>> = React.memo((props) => {
  const edgeLike = { type: props.type, data: props.data };
  if (isStraightEdge(edgeLike)) return <StraightEdgeView {...props} />;
  if (isBraceEdge(edgeLike)) return <BraceEdgeView {...props} />;
  return <OrthogonalEdgeView {...props} />;
});
