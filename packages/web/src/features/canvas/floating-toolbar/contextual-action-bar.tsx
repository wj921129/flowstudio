import React from 'react';
import {
  Group as GroupIcon,
  Ungroup as UngroupIcon,
  AlignLeft,
  AlignCenterHorizontal,
  AlignRight,
  Trash2,
  Layers,
  Lock,
  Pin,
  Unlock,
} from 'lucide-react';
import { useFlowStore } from '../../../stores/flow-store';

export const ContextualActionBar: React.FC = () => {
  const nodes = useFlowStore((s) => s.nodes);
  const selectedNodeIds = useFlowStore((s) => s.selectedNodeIds);
  const groupSelectedNodes = useFlowStore((s) => s.groupSelectedNodes);
  const ungroupNodes = useFlowStore((s) => s.ungroupNodes);
  const alignSelectedNodes = useFlowStore((s) => s.alignSelectedNodes);
  const deleteSelected = useFlowStore((s) => s.deleteSelected);
  const toggleSelectedLockMode = useFlowStore((s) => s.toggleSelectedLockMode);
  const aiBatchBannerVisible = useFlowStore((s) => s.aiBatchBannerVisible);

  const selectedSet = new Set(selectedNodeIds);
  const targetNodes = nodes.filter((n) => selectedSet.has(n.id) || n.selected);

  if (targetNodes.length === 0) {
    return null;
  }

  const hasGroupSelected = targetNodes.some((n) => n.type === 'group');
  const isMultiSelection = targetNodes.length >= 2;
  const currentLockMode = targetNodes[0]?.data?.lockMode ?? 'none';

  return (
    <div
      data-testid="contextual-action-bar"
      className={`nodrag nopan absolute ${
        aiBatchBannerVisible ? 'top-16 left-1/2 -translate-x-1/2' : 'top-4 left-1/2 -translate-x-1/2'
      } z-40 flex items-center gap-1 px-2 py-1.5 rounded-xl bg-[var(--fs-surface)]/95 backdrop-blur-md border border-[var(--fs-border)] shadow-lg select-none text-[var(--fs-text)]`}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        title={
          currentLockMode === 'full'
            ? '完全锁定 🔒 (禁止移动/修改文案/删除) - 点击切换 (Ctrl+L)'
            : currentLockMode === 'position'
            ? '坐标锁定 📌 (禁止拖拽，排版固定原位) - 点击切换 (Ctrl+L)'
            : '未锁定 🔓 - 点击切换锁定模式 (Ctrl+L)'
        }
        onClick={() => toggleSelectedLockMode()}
        className="p-1.5 rounded hover:bg-[var(--fs-bg)] transition-colors flex items-center justify-center cursor-pointer"
      >
        {currentLockMode === 'full' ? (
          <Lock className="w-4 h-4 text-rose-500" />
        ) : currentLockMode === 'position' ? (
          <Pin className="w-4 h-4 text-amber-500" />
        ) : (
          <Unlock className="w-4 h-4 text-[var(--fs-text-muted)]" />
        )}
      </button>

      {isMultiSelection && (
        <>
          <div className="w-px h-4 bg-[var(--fs-border)] mx-0.5" />
          <button
            type="button"
            title="组合成组 (Ctrl+G)"
            onClick={() => groupSelectedNodes({ asFrame: false })}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors"
          >
            <GroupIcon className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="创建为容器框 (Frame)"
            onClick={() => groupSelectedNodes({ asFrame: true })}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors"
          >
            <Layers className="w-4 h-4" />
          </button>
        </>
      )}

      {hasGroupSelected && (
        <>
          {!isMultiSelection && <div className="w-px h-4 bg-[var(--fs-border)] mx-0.5" />}
          <button
            type="button"
            title="解散组合 (Ctrl+Shift+G)"
            onClick={() => ungroupNodes()}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors"
          >
            <UngroupIcon className="w-4 h-4" />
          </button>
        </>
      )}

      {isMultiSelection && (
        <>
          <div className="w-px h-4 bg-[var(--fs-border)] mx-0.5" />
          <button
            type="button"
            title="左对齐"
            onClick={() => alignSelectedNodes('left')}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors"
          >
            <AlignLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="水平居中"
            onClick={() => alignSelectedNodes('center')}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors"
          >
            <AlignCenterHorizontal className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="右对齐"
            onClick={() => alignSelectedNodes('right')}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors"
          >
            <AlignRight className="w-4 h-4" />
          </button>
        </>
      )}

      <div className="w-px h-4 bg-[var(--fs-border)] mx-0.5" />
      <button
        type="button"
        title="删除选中 (Delete)"
        onClick={() => deleteSelected()}
        className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-palette-4)] transition-colors"
      >
        <Trash2 className="w-4 h-4" />
      </button>
    </div>
  );
};
