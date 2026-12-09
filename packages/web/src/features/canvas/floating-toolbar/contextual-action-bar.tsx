import React from 'react';
import {
  Group as GroupIcon,
  Ungroup as UngroupIcon,
  AlignLeft,
  AlignCenterHorizontal,
  AlignRight,
  Layers,
} from 'lucide-react';
import { useFlowStore } from '../../../stores/flow-store';

export const ContextualActionBar: React.FC = () => {
  const nodes = useFlowStore((s) => s.nodes);
  const selectedNodeIds = useFlowStore((s) => s.selectedNodeIds);
  const groupSelectedNodes = useFlowStore((s) => s.groupSelectedNodes);
  const ungroupNodes = useFlowStore((s) => s.ungroupNodes);
  const alignSelectedNodes = useFlowStore((s) => s.alignSelectedNodes);
  const aiBatchBannerVisible = useFlowStore((s) => s.aiBatchBannerVisible);

  const selectedSet = new Set(selectedNodeIds);
  const targetNodes = nodes.filter((n) => selectedSet.has(n.id) || n.selected);

  const hasGroupSelected = targetNodes.some((n) => n.type === 'group');
  const isMultiSelection = targetNodes.length >= 2;

  if (!isMultiSelection && !hasGroupSelected) {
    return null;
  }

  return (
    <div
      data-testid="contextual-action-bar"
      className={`nodrag nopan absolute ${
        aiBatchBannerVisible ? 'top-16 left-1/2 -translate-x-1/2' : 'top-4 left-1/2 -translate-x-1/2'
      } z-40 flex items-center gap-1 px-2 py-1.5 rounded-xl bg-[var(--fs-surface)]/95 backdrop-blur-md border border-[var(--fs-border)] shadow-lg select-none text-[var(--fs-text)]`}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {isMultiSelection && (
        <>
          <button
            type="button"
            title="组合成组 (Ctrl+G)"
            onClick={() => groupSelectedNodes({ asFrame: false })}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
          >
            <GroupIcon className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="创建为容器框 (Frame)"
            onClick={() => groupSelectedNodes({ asFrame: true })}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
          >
            <Layers className="w-4 h-4" />
          </button>
        </>
      )}

      {hasGroupSelected && (
        <>
          {isMultiSelection && <div className="w-px h-4 bg-[var(--fs-border)] mx-0.5" />}
          <button
            type="button"
            title="解散组合 (Ctrl+Shift+G)"
            onClick={() => ungroupNodes()}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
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
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
          >
            <AlignLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="水平居中"
            onClick={() => alignSelectedNodes('center')}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
          >
            <AlignCenterHorizontal className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="右对齐"
            onClick={() => alignSelectedNodes('right')}
            className="p-1.5 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
          >
            <AlignRight className="w-4 h-4" />
          </button>
        </>
      )}
    </div>
  );
};
