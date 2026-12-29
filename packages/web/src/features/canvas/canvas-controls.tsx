/**
 * @fileoverview 画布辅助控制组件 (CanvasControls)
 * @description 位于画布左下角与右上角，提供缩放、自适应视口以及小地图 MiniMap 导航定位控制
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Panel, useReactFlow, useStore, MiniMap, type MiniMapNodeProps } from '@xyflow/react';
import { ZoomIn, ZoomOut, Maximize2, Map as MapIcon, MessagesSquare, X, SlidersHorizontal, RotateCcw, FoldVertical, UnfoldVertical } from 'lucide-react';
import { useCommentsStore } from '../comments';
import { usePresentationStore } from '../presentation';
import { useFlowStore } from '../../stores/flow-store';
import { useGroupViewStore } from '../../stores/group-view-store';
import { Tooltip } from '../../components/tooltip';
import {
  NODE_SPACING_MAX_SCALE,
  NODE_SPACING_MIN_SCALE,
  NODE_SPACING_STEP,
} from './utils/node-spacing';
import {
  computeCanvasTranslateExtent,
  computeNodesBounds,
  resolveMiniMapFlowPosition,
  type MiniMapRectLike,
  type MiniMapViewBoxLike,
} from './utils/canvas-bounds';
import type { FlowNode, FlowNodeData } from '@flowstudio/shared';

function readMiniMapSvgMetrics(
  container: HTMLElement
): { rect: MiniMapRectLike; viewBox: MiniMapViewBoxLike } | null {
  const svg = container.querySelector('.react-flow__minimap-svg') as SVGSVGElement | null;
  if (!svg) return null;
  const rect = svg.getBoundingClientRect();
  const baseVal = svg.viewBox?.baseVal;
  if (baseVal && baseVal.width > 0 && baseVal.height > 0) {
    return {
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      viewBox: { x: baseVal.x, y: baseVal.y, width: baseVal.width, height: baseVal.height },
    };
  }
  const rawViewBox = svg.getAttribute('viewBox');
  if (!rawViewBox) return null;
  const parts = rawViewBox.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  return {
    rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    viewBox: { x: parts[0], y: parts[1], width: parts[2], height: parts[3] },
  };
}

const MiniMapFocusNode = React.memo<MiniMapNodeProps>(
  ({
    id,
    x,
    y,
    width,
    height,
    style,
    color,
    strokeColor,
    strokeWidth,
    className,
    borderRadius,
    shapeRendering,
    selected,
    onClick,
  }) => {
    const fill = color || style?.background || style?.backgroundColor;
    const pad = Math.min(20, Math.max(10, Math.min(width, height) * 0.2));
    return (
      <g>
        <rect
          className={`react-flow__minimap-node${selected ? ' selected' : ''}${className ? ` ${className}` : ''}`}
          x={x}
          y={y}
          rx={borderRadius}
          ry={borderRadius}
          width={width}
          height={height}
          style={{
            fill: typeof fill === 'string' ? fill : undefined,
            stroke: strokeColor,
            strokeWidth,
          }}
          shapeRendering={shapeRendering}
          onClick={onClick ? (event) => onClick(event, id) : undefined}
        />
        {selected && (
          <rect
            className="fs-minimap-focus-ring"
            x={x - pad}
            y={y - pad}
            width={width + pad * 2}
            height={height + pad * 2}
            rx={borderRadius + 4}
            ry={borderRadius + 4}
            fill="none"
            stroke="var(--fs-primary)"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            shapeRendering="geometricPrecision"
            pointerEvents="none"
          />
        )}
      </g>
    );
  }
);

const ZoomPercentButton = React.memo<{ onReset: () => void }>(({ onReset }) => {
  const zoom = useStore((s) => s.transform[2]);
  return (
    <Tooltip label="重置为 100%" placement="top">
      <button
        type="button"
        aria-label="重置为 100%"
        onClick={onReset}
        className="min-w-[44px] px-1 py-1 rounded-lg hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] text-xs font-medium tabular-nums transition-colors cursor-pointer"
      >
        {Math.round(zoom * 100)}%
      </button>
    </Tooltip>
  );
});

export const CanvasControls: React.FC = () => {
  const { zoomIn, zoomOut, zoomTo, fitBounds, getNodes, setCenter, getZoom } = useReactFlow();
  const handleResetZoom = useCallback(() => zoomTo(1, { duration: 200 }), [zoomTo]);
  const handleFitView = useCallback(
    (padding: number, duration: number) => {
      const bounds = computeNodesBounds(getNodes() as FlowNode[]);
      if (bounds) fitBounds(bounds, { padding, duration });
    },
    [getNodes, fitBounds]
  );
  const [showMiniMap, setShowMiniMap] = useState(true);
  const miniMapContainerRef = useRef<HTMLDivElement>(null);
  const miniMapDragCleanupRef = useRef<() => void>(() => {});
  const isReviewDrawerOpen = useCommentsStore((s) => s.isReviewDrawerOpen);
  const setReviewDrawerOpen = useCommentsStore((s) => s.setReviewDrawerOpen);
  const isReadOnly = usePresentationStore((s) => s.isReadOnly);
  const hasNodes = useFlowStore((s) => s.nodes.length > 0);
  const collapsedOverrides = useGroupViewStore((s) => s.collapsedOverrides);
  const collapseAllGroups = useGroupViewStore((s) => s.collapseAllGroups);
  const expandAllGroups = useGroupViewStore((s) => s.expandAllGroups);
  const groupSig = useFlowStore((s) =>
    s.nodes
      .filter((n) => n.type === 'group')
      .map((n) => `${n.id}:${n.data?.isCollapsed ? 1 : 0}`)
      .join('|')
  );
  const groupEntries = React.useMemo(() => {
    if (!groupSig) return [];
    return groupSig.split('|').map((item) => {
      const idx = item.lastIndexOf(':');
      return { id: item.slice(0, idx), defaultCollapsed: item.slice(idx + 1) === '1' };
    });
  }, [groupSig]);
  const groupIds = React.useMemo(() => groupEntries.map((g) => g.id), [groupEntries]);
  const allGroupsCollapsed = React.useMemo(() => {
    if (groupEntries.length === 0) return false;
    return groupEntries.every((g) =>
      Object.prototype.hasOwnProperty.call(collapsedOverrides, g.id)
        ? collapsedOverrides[g.id]
        : g.defaultCollapsed
    );
  }, [groupEntries, collapsedOverrides]);
  const spacingScale = useFlowStore((s) => s.spacingScale);
  const previewDiagramSpacing = useFlowStore((s) => s.previewDiagramSpacing);
  const commitDiagramSpacing = useFlowStore((s) => s.commitDiagramSpacing);
  const resetDiagramSpacing = useFlowStore((s) => s.resetDiagramSpacing);
  const [spacingOpen, setSpacingOpen] = useState(false);
  const spacingCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spacingDraggingRef = useRef(false);
  const spacingDragCleanupRef = useRef<() => void>(() => {});

  const openSpacingPopover = useCallback(() => {
    if (spacingCloseTimerRef.current) {
      clearTimeout(spacingCloseTimerRef.current);
      spacingCloseTimerRef.current = null;
    }
    setSpacingOpen(true);
  }, []);

  const scheduleCloseSpacingPopover = useCallback(() => {
    if (spacingDraggingRef.current) return;
    if (spacingCloseTimerRef.current) {
      clearTimeout(spacingCloseTimerRef.current);
    }
    spacingCloseTimerRef.current = setTimeout(() => {
      spacingCloseTimerRef.current = null;
      if (!spacingDraggingRef.current) setSpacingOpen(false);
    }, 150);
  }, []);

  useEffect(() => () => {
    miniMapDragCleanupRef.current();
    spacingDragCleanupRef.current();
    if (spacingCloseTimerRef.current) clearTimeout(spacingCloseTimerRef.current);
  }, []);
  useEffect(() => {
    if (!showMiniMap) miniMapDragCleanupRef.current();
  }, [showMiniMap]);

  const handleMiniMapPointerDownCapture = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const container = miniMapContainerRef.current;
      if (!container) return;
      const metrics = readMiniMapSvgMetrics(container);
      if (!metrics) return;

      e.preventDefault();
      e.stopPropagation();

      const { rect, viewBox } = metrics;
      const storeState = useFlowStore.getState();
      if (storeState.followingUserId) {
        storeState.setFollowingUser(null);
      }
      const extent = computeCanvasTranslateExtent(storeState.nodes);

      const panToClient = (clientX: number, clientY: number) => {
        const target = resolveMiniMapFlowPosition(clientX, clientY, rect, viewBox, extent);
        setCenter(target.x, target.y, { zoom: getZoom(), duration: 0 });
      };

      panToClient(e.clientX, e.clientY);

      const onMove = (moveEvent: PointerEvent) => {
        panToClient(moveEvent.clientX, moveEvent.clientY);
      };

      const detach = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', detach);
        window.removeEventListener('pointercancel', detach);
        miniMapDragCleanupRef.current = () => {};
      };

      miniMapDragCleanupRef.current();
      miniMapDragCleanupRef.current = detach;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', detach);
      window.addEventListener('pointercancel', detach);
    },
    [setCenter, getZoom]
  );

  const resolveMiniMapNodeColor = useCallback((node: { type?: string; data?: unknown }) => {
    const data = (node.data ?? {}) as Partial<FlowNodeData>;
    switch (node.type) {
      case 'pool':
      case 'lane':
      case 'group':
        return 'rgba(148, 163, 184, 0.16)';
      case 'start-end':
        return data.role === 'end' ? 'var(--fs-palette-4)' : 'var(--fs-palette-2)';
      case 'decision':
        return 'var(--fs-palette-3)';
      case 'comment':
        return 'var(--fs-note-border)';
      default:
        return 'var(--fs-palette-1)';
    }
  }, []);

  const resolveMiniMapNodeStrokeColor = useCallback((node: { type?: string }) => {
    if (node.type === 'pool' || node.type === 'lane' || node.type === 'group') {
      return 'rgba(148, 163, 184, 0.4)';
    }
    return 'transparent';
  }, []);

  return (
    <>
      {showMiniMap && (
        <Panel
          position="top-right"
          className={
            isReviewDrawerOpen
              ? '!mt-3 !mr-[332px] transition-all duration-200'
              : '!mt-3 !mr-3 transition-all duration-200'
          }
        >
          <div
            ref={miniMapContainerRef}
            onPointerDownCapture={handleMiniMapPointerDownCapture}
            onMouseDownCapture={(e) => e.stopPropagation()}
            title="点击或拖动缩略图快速定位画布视角"
            className="group relative nodrag nopan touch-none rounded-2xl bg-[var(--fs-surface)]/95 shadow-[0_8px_30px_rgb(0,0,0,0.08)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.35)] ring-1 ring-black/[0.06] dark:ring-white/[0.08] overflow-hidden cursor-pointer select-none"
          >
            <div className="pointer-events-none absolute top-1.5 left-2 z-10 flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--fs-surface)]/92 text-[10px] font-medium text-[var(--fs-text-muted)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--fs-primary)]" />
              <span>导航</span>
            </div>
            <button
              type="button"
              aria-label="收起小地图"
              title="收起小地图"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setShowMiniMap(false);
              }}
              className="absolute top-1.5 right-1.5 z-10 w-5 h-5 rounded-full flex items-center justify-center bg-[var(--fs-surface)]/80 text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-bg)] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
            <MiniMap
              className="!relative !m-0 !w-[184px] !h-[124px] !bg-transparent !border-0 !shadow-none"
              nodeColor={resolveMiniMapNodeColor}
              nodeStrokeColor={resolveMiniMapNodeStrokeColor}
              nodeStrokeWidth={1}
              nodeBorderRadius={6}
              nodeComponent={MiniMapFocusNode}
              maskColor="var(--fs-minimap-mask)"
              maskStrokeColor="transparent"
              maskStrokeWidth={0}
              style={{
                width: 184,
                height: 124,
                backgroundColor: 'transparent',
              }}
              zoomable
              pannable={false}
            />
          </div>
        </Panel>
      )}

      {/* 底部快捷缩放控制栏 */}
      <Panel position="bottom-left" className="!mb-3 !ml-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--fs-surface)] border border-[var(--fs-border)] shadow-md select-none text-[var(--fs-text)]">
          <Tooltip label="放大视口" placement="top">
            <button
              type="button"
              aria-label="放大视口"
              onClick={() => zoomIn({ duration: 200 })}
              className="p-1.5 rounded-lg hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </Tooltip>
          <Tooltip label="缩小视口" placement="top">
            <button
              type="button"
              aria-label="缩小视口"
              onClick={() => zoomOut({ duration: 200 })}
              className="p-1.5 rounded-lg hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
          </Tooltip>
          <ZoomPercentButton onReset={handleResetZoom} />
          <div className="w-px h-4 bg-[var(--fs-border)] mx-0.5" />
          <Tooltip label="自适应画布" placement="top">
            <button
              type="button"
              aria-label="自适应画布全部内容"
              onClick={() => handleFitView(0.2, 250)}
              className="p-1.5 rounded-lg hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </Tooltip>
          {groupIds.length > 0 && (
            <Tooltip label={allGroupsCollapsed ? '全部展开分组' : '全部折叠分组'} placement="top">
              <button
                type="button"
                aria-label={allGroupsCollapsed ? '全部展开分组' : '全部折叠分组'}
                onClick={() => {
                  if (allGroupsCollapsed) expandAllGroups(groupIds);
                  else collapseAllGroups(groupIds);
                  requestAnimationFrame(() => requestAnimationFrame(() => handleFitView(0.18, 220)));
                }}
                className="p-1.5 rounded-lg hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
              >
                {allGroupsCollapsed ? (
                  <UnfoldVertical className="w-4 h-4" />
                ) : (
                  <FoldVertical className="w-4 h-4" />
                )}
              </button>
            </Tooltip>
          )}
          <div className="w-px h-4 bg-[var(--fs-border)] mx-0.5" />
          <Tooltip label={showMiniMap ? '收起小地图' : '展开小地图'} placement="top">
            <button
              type="button"
              aria-label={showMiniMap ? '收起小地图' : '展开小地图'}
              onClick={() => setShowMiniMap((v) => !v)}
              className={`p-1.5 rounded-lg transition-colors ${
                showMiniMap
                  ? 'bg-[var(--fs-primary)] text-white'
                  : 'hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)]'
              }`}
            >
              <MapIcon className="w-4 h-4" />
            </button>
          </Tooltip>
          <div className="w-px h-4 bg-[var(--fs-border)] mx-0.5" />
          <Tooltip label={isReviewDrawerOpen ? '收起评审抽屉' : '展开批注评审抽屉'} placement="top">
            <button
              type="button"
              aria-label={isReviewDrawerOpen ? '收起评审抽屉' : '展开批注评审抽屉'}
              onClick={() => setReviewDrawerOpen(!isReviewDrawerOpen)}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isReviewDrawerOpen
                  ? 'bg-fs-bg text-fs-text'
                  : 'hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)]'
              }`}
            >
              <MessagesSquare className="w-4 h-4" />
            </button>
          </Tooltip>
          {!isReadOnly && (
            <>
              <div className="w-px h-4 bg-[var(--fs-border)] mx-0.5" />
              <div
                className="relative flex items-center"
                onMouseEnter={() => hasNodes && openSpacingPopover()}
                onMouseLeave={scheduleCloseSpacingPopover}
              >
                {(() => {
                  const btn = (
                    <button
                      type="button"
                      disabled={!hasNodes}
                      aria-label="调整元素间距"
                      aria-expanded={spacingOpen}
                      onClick={() => {
                        if (hasNodes) setSpacingOpen((v) => !v);
                      }}
                      className={`p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        spacingOpen || spacingScale !== 1
                          ? 'bg-[var(--fs-primary)]/15 text-[var(--fs-primary)]'
                          : 'hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)]'
                      }`}
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                    </button>
                  );
                  return spacingOpen ? btn : (
                    <Tooltip label="调整元素间距" placement="top">
                      {btn}
                    </Tooltip>
                  );
                })()}

                {spacingOpen && hasNodes && (
                  <div
                    className="nodrag nopan absolute bottom-full left-1/2 -translate-x-1/2 pb-2 z-50"
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <div className="w-56 p-3 rounded-xl backdrop-blur-md bg-[var(--fs-surface)]/95 border border-[var(--fs-border)] shadow-xl flex flex-col gap-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--fs-text)]">元素间距</span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] tabular-nums text-[var(--fs-primary)] font-semibold">
                            {Math.round(spacingScale * 100)}%
                          </span>
                          <button
                            type="button"
                            onClick={resetDiagramSpacing}
                            disabled={spacingScale === 1}
                            title="恢复默认间距 (100%)"
                            aria-label="重置元素间距"
                            className="p-0.5 rounded text-[var(--fs-text-muted)] hover:text-[var(--fs-primary)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <input
                        type="range"
                        aria-label="元素间距比例"
                        min={NODE_SPACING_MIN_SCALE}
                        max={NODE_SPACING_MAX_SCALE}
                        step={NODE_SPACING_STEP}
                        value={spacingScale}
                        onPointerDown={() => {
                          spacingDraggingRef.current = true;
                          spacingDragCleanupRef.current();
                          const finish = () => {
                            spacingDraggingRef.current = false;
                            commitDiagramSpacing();
                            window.removeEventListener('pointerup', finish);
                            window.removeEventListener('pointercancel', finish);
                            spacingDragCleanupRef.current = () => {};
                          };
                          spacingDragCleanupRef.current = () => {
                            window.removeEventListener('pointerup', finish);
                            window.removeEventListener('pointercancel', finish);
                          };
                          window.addEventListener('pointerup', finish);
                          window.addEventListener('pointercancel', finish);
                        }}
                        onChange={(e) => previewDiagramSpacing(Number(e.target.value))}
                        onKeyUp={() => commitDiagramSpacing()}
                        onBlur={() => {
                          if (!spacingDraggingRef.current) commitDiagramSpacing();
                        }}
                        className="w-full accent-[var(--fs-primary)] cursor-pointer h-1.5"
                      />
                      <div className="flex items-center justify-between text-[10px] text-[var(--fs-text-muted)] font-mono tabular-nums">
                        <span>50%</span>
                        <span>100%</span>
                        <span>250%</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </Panel>
    </>
  );
};
