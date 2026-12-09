/**
 * @fileoverview 画布主悬浮工具栏组件 (FloatingToolbar)
 * @description 采用毛玻璃质感置于画布底部居中，支持选择、平移、连线与便签模式切换、撤销重做历史控制与删除操作
 */

import React, { useEffect, useCallback, useState } from 'react';
import { Panel, useReactFlow } from '@xyflow/react';
import {
  MousePointer2,
  Hand,
  StickyNote,
  Undo2,
  Redo2,
  Trash2,
  Check,
  MessageSquare,
  Square,
  Diamond,
} from 'lucide-react';
import {
  EDGE_ROUTING_TYPES,
  EDGE_ROUTING_LABELS,
  EDGE_STROKE_STYLES,
  EDGE_STROKE_STYLE_LABELS,
  getDefaultNodeSize,
  getEdgeDashArray,
  resolveEdgeRoutingType,
  type EdgeStrokeStyle,
  type FlowNodeType,
  type SpecEdgeRouting,
} from '@flowstudio/shared';
import { useFlowStore } from '../../stores/flow-store';
import { useCommentsStore } from '../comments';
import { ToolbarButton } from './toolbar-button';

const EDGE_MODE_ICONS: Record<SpecEdgeRouting, React.FC<{ className?: string }>> = {
  orthogonal: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 6h7v12h9" />
      <path d="M17 15l3 3-3 3" />
    </svg>
  ),
  straight: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <line x1="4" y1="18" x2="20" y2="6" />
      <path d="M15 6h5v5" />
    </svg>
  ),
  brace: ({ className }) => (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12 C 13 12, 11 5, 19 5" />
      <path d="M5 12 C 13 12, 11 19, 19 19" />
      <circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  ),
};

const EDGE_MODE_OPTIONS: HoverMenuOption<SpecEdgeRouting>[] = EDGE_ROUTING_TYPES.map((rt) => ({
  value: rt,
  label: EDGE_ROUTING_LABELS[rt],
  icon: EDGE_MODE_ICONS[rt],
}));

const LINE_STYLE_ICONS = Object.fromEntries(
  EDGE_STROKE_STYLES.map((s) => [
    s,
    ({ className }: { className?: string }) => (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
        <line x1="3" y1="12" x2="21" y2="12" strokeDasharray={getEdgeDashArray(s)} />
      </svg>
    ),
  ])
) as Record<EdgeStrokeStyle, React.FC<{ className?: string }>>;

const LINE_STYLE_OPTIONS: HoverMenuOption<EdgeStrokeStyle>[] = EDGE_STROKE_STYLES.map((s) => ({
  value: s,
  label: EDGE_STROKE_STYLE_LABELS[s],
  icon: LINE_STYLE_ICONS[s] ?? LINE_STYLE_ICONS.solid,
}));

interface HoverMenuOption<T extends string> {
  value: T;
  label: string;
  icon: React.FC<{ className?: string }>;
}

function ToolbarHoverMenu<T extends string>({
  icon: Icon,
  label,
  shortcut,
  active,
  disabled = false,
  selectedValue,
  options,
  onButtonClick,
  onSelect,
}: {
  icon: React.FC<{ className?: string }>;
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  selectedValue: T;
  options: readonly HoverMenuOption<T>[];
  onButtonClick?: () => void;
  onSelect: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div
      className="relative flex items-center justify-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        aria-expanded={open}
        disabled={disabled}
        onClick={onButtonClick}
        className={`p-2 rounded-xl transition-all duration-150 flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-selection-ring)] ${
          disabled
            ? 'text-[var(--fs-text-muted)] opacity-35 cursor-not-allowed'
            : active
              ? 'bg-[var(--fs-primary)]/15 text-[var(--fs-primary)] font-semibold shadow-xs ring-1 ring-[var(--fs-primary)]/30'
              : 'text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-bg)]'
        }`}
      >
        <Icon className="w-4 h-4 shrink-0 transition-transform active:scale-95" />
      </button>

      {open && !disabled && (
        <div
          role="menu"
          aria-label={label}
          className="absolute bottom-full left-1/2 -translate-x-1/2 pb-2 z-50"
        >
          <div className="min-w-[124px] p-1 rounded-xl backdrop-blur-md bg-[var(--fs-surface)]/95 border border-[var(--fs-border)] shadow-xl flex flex-col gap-0.5">
            {options.map((opt) => {
              const OptIcon = opt.icon;
              const isSelected = opt.value === selectedValue;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isSelected}
                  onClick={() => onSelect(opt.value)}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--fs-primary)]/15 text-[var(--fs-primary)] font-medium'
                      : 'text-[var(--fs-text)] hover:bg-[var(--fs-bg)]'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <OptIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>{opt.label}</span>
                  </span>
                  {isSelected && <Check className="w-3 h-3 shrink-0" />}
                </button>
              );
            })}
            {shortcut && (
              <div className="mt-0.5 pt-1 border-t border-[var(--fs-border)]/70 px-2 flex items-center justify-between text-[10px] text-[var(--fs-text-muted)]">
                <span>激活连线</span>
                <kbd className="px-1 py-0.5 font-mono rounded bg-[var(--fs-bg)] border border-[var(--fs-border)]">{shortcut}</kbd>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export interface FloatingToolbarProps {
  /** 外部传入的附加样式类名 */
  className?: string;
}

export const FloatingToolbar: React.FC<FloatingToolbarProps> = ({ className = '' }) => {
  const activeTool = useFlowStore((s) => s.activeTool);
  const isSpacePanning = useFlowStore((s) => s.isSpacePanning);
  const setActiveTool = useFlowStore((s) => s.setActiveTool);
  const canUndo = useFlowStore((s) => s.canUndo);
  const canRedo = useFlowStore((s) => s.canRedo);
  const undo = useFlowStore((s) => s.undo);
  const redo = useFlowStore((s) => s.redo);
  const deleteSelected = useFlowStore((s) => s.deleteSelected);
  const selectedNodeIds = useFlowStore((s) => s.selectedNodeIds);
  const selectedEdgeId = useFlowStore((s) => s.selectedEdgeId);
  const selectedEdgeLabelId = useFlowStore((s) => s.selectedEdgeLabelId);
  const addNode = useFlowStore((s) => s.addNode);
  const setSelectedNodes = useFlowStore((s) => s.setSelectedNodes);
  const setSelectedEdge = useFlowStore((s) => s.setSelectedEdge);
  const isCommentMode = useCommentsStore((s) => s.isCommentMode);
  const setCommentMode = useCommentsStore((s) => s.setCommentMode);
  const commentsCount = useCommentsStore((s) => s.comments.length);

  const { screenToFlowPosition } = useReactFlow();

  // 是否有图元被选中（用于判断删除按钮状态）
  const hasSelection = selectedNodeIds.length > 0 || Boolean(selectedEdgeId) || Boolean(selectedEdgeLabelId);
  const isPanLocked = activeTool === 'pan' || isSpacePanning;

  const addNodeAtCenter = useCallback(
    (type: FlowNodeType) => {
      if (isPanLocked) return;
      const canvasEl = document.querySelector('.react-flow');
      let screenCenter = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      if (canvasEl) {
        const rect = canvasEl.getBoundingClientRect();
        screenCenter = {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      }

      const flowPos = screenToFlowPosition(screenCenter);
      const defaultSize = getDefaultNodeSize(type);
      const centeredPos = {
        x: flowPos.x - defaultSize.width / 2,
        y: flowPos.y - defaultSize.height / 2,
      };

      const newNode = addNode(type, centeredPos);
      if (newNode?.id) {
        setSelectedNodes([newNode.id]);
        setSelectedEdge(null);
      }
    },
    [isPanLocked, screenToFlowPosition, addNode, setSelectedNodes, setSelectedEdge]
  );

  const handleAddNote = useCallback(() => {
    if (isPanLocked) return;
    addNodeAtCenter('comment');
  }, [isPanLocked, addNodeAtCenter]);

  const handleActivateConnectTool = useCallback(() => {
    setActiveTool('connect');
  }, [setActiveTool]);

  const edgeConnectMode = useFlowStore((s) => s.edgeConnectMode);
  const selectedEdgeRouting = useFlowStore((s) => {
    if (!s.selectedEdgeId) return null;
    const edge = s.edges.find((e) => e.id === s.selectedEdgeId);
    if (!edge) return null;
    const rt = resolveEdgeRoutingType(edge);
    return rt === 'straight' || rt === 'brace' ? rt : 'orthogonal';
  });
  const displayEdgeMode: SpecEdgeRouting = (selectedEdgeRouting ?? edgeConnectMode) as SpecEdgeRouting;
  const handleSelectEdgeMode = useCallback(
    (mode: SpecEdgeRouting) => {
      if (isPanLocked) return;
      const { setEdgeConnectMode, updateEdgeData } = useFlowStore.getState();
      setEdgeConnectMode(mode);
      if (selectedEdgeId) updateEdgeData(selectedEdgeId, { routingType: mode });
    },
    [isPanLocked, selectedEdgeId]
  );

  const edgeLineStyle = useFlowStore((s) => s.edgeLineStyle);
  const selectedEdgeStyle = useFlowStore((s) =>
    s.selectedEdgeId ? (s.edges.find((e) => e.id === s.selectedEdgeId)?.data?.style?.strokeStyle ?? 'solid') : null
  );
  const displayLineStyle = (selectedEdgeStyle ?? edgeLineStyle) as EdgeStrokeStyle;
  const handleSelectLineStyle = useCallback(
    (style: EdgeStrokeStyle) => {
      if (isPanLocked) return;
      const { setEdgeLineStyle, updateEdgeData } = useFlowStore.getState();
      setEdgeLineStyle(style);
      if (selectedEdgeId) updateEdgeData(selectedEdgeId, { style: { strokeStyle: style } });
    },
    [isPanLocked, selectedEdgeId]
  );

  // 绑定全局工具模式快捷键 (V: 选择, H: 漫游平移, C: 连线, T: 便签)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 避免输入框、文本域与富文本编辑被拦截
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isInput) {
        return;
      }

      // 避免带修饰键（如 Ctrl/Cmd/Alt）时冲突
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        setActiveTool('select');
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setActiveTool('pan');
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        handleActivateConnectTool();
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        handleAddNote();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setActiveTool, handleActivateConnectTool, handleAddNote]);

  return (
    <Panel
      position="bottom-center"
      className={`!mb-6 !mx-0 z-30 pointer-events-auto ${className}`}
    >
      <div
        className="nodrag nopan flex items-center gap-1 px-2.5 py-1.5 rounded-2xl backdrop-blur-md bg-fs-surface/85 border border-fs-border shadow-xl select-none text-fs-text transition-colors"
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* 工具模式组 */}
        <ToolbarButton
          icon={MousePointer2}
          label="选择与移动"
          shortcut="V"
          active={activeTool === 'select' && !isSpacePanning}
          onClick={() => setActiveTool('select')}
        />
        <ToolbarButton
          icon={Hand}
          label="画布平移"
          shortcut="H"
          active={activeTool === 'pan' || isSpacePanning}
          onClick={() => setActiveTool('pan')}
        />
        <ToolbarHoverMenu
          icon={EDGE_MODE_ICONS[displayEdgeMode] ?? EDGE_MODE_ICONS.orthogonal}
          label={`连线方式：${EDGE_ROUTING_LABELS[displayEdgeMode] ?? '折线'}`}
          shortcut="C"
          active={activeTool === 'connect' && !isSpacePanning}
          disabled={isPanLocked}
          selectedValue={displayEdgeMode}
          options={EDGE_MODE_OPTIONS}
          onButtonClick={handleActivateConnectTool}
          onSelect={handleSelectEdgeMode}
        />
        <ToolbarHoverMenu
          icon={LINE_STYLE_ICONS[displayLineStyle] ?? LINE_STYLE_ICONS.solid}
          label={`连线线型：${EDGE_STROKE_STYLE_LABELS[displayLineStyle] ?? '实线'}`}
          active={displayLineStyle !== 'solid'}
          disabled={isPanLocked}
          selectedValue={displayLineStyle}
          options={LINE_STYLE_OPTIONS}
          onSelect={handleSelectLineStyle}
        />
        <ToolbarButton
          icon={Square}
          label="矩形节点"
          disabled={isPanLocked}
          onClick={() => addNodeAtCenter('process')}
        />
        <ToolbarButton
          icon={Diamond}
          label="判断节点"
          disabled={isPanLocked}
          onClick={() => addNodeAtCenter('decision')}
        />
        <ToolbarButton
          icon={StickyNote}
          label="快速便签"
          shortcut="T"
          disabled={isPanLocked}
          onClick={handleAddNote}
        />
        <div className="relative flex items-center justify-center">
          <ToolbarButton
            icon={MessageSquare}
            label="画布批注"
            shortcut="M"
            active={isCommentMode}
            onClick={() => setCommentMode(!isCommentMode)}
          />
          {commentsCount > 0 && (
            <span className="pointer-events-none absolute -top-1 -right-1 px-1 py-0.2 bg-fs-primary text-white rounded-full text-[8px] font-bold">
              {commentsCount}
            </span>
          )}
        </div>

        {/* 分隔线 */}
        <div className="w-px h-5 bg-fs-border mx-1 shrink-0" />

        {/* 历史记录组 */}
        <ToolbarButton
          icon={Undo2}
          label="撤销"
          shortcut="Ctrl+Z"
          disabled={!canUndo || isPanLocked}
          onClick={undo}
        />
        <ToolbarButton
          icon={Redo2}
          label="重做"
          shortcut="Ctrl+Shift+Z"
          disabled={!canRedo || isPanLocked}
          onClick={redo}
        />

        {/* 分隔线 */}
        <div className="w-px h-5 bg-fs-border mx-1 shrink-0" />

        {/* 快捷动作组 */}
        <ToolbarButton
          icon={Trash2}
          label="删除选中"
          shortcut="Delete"
          disabled={!hasSelection || isPanLocked}
          danger
          onClick={() => {
            if (!isPanLocked) deleteSelected();
          }}
        />
      </div>
    </Panel>
  );
};
