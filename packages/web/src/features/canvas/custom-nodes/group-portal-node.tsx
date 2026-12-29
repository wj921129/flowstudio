import React from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react';
import { useGroupViewStore } from '../../../stores/group-view-store';
import { useCanvasNodeFocusState } from '../context/canvas-focus-store';
import type { GroupPortalData } from '../utils/group-pip-projection';

export const GroupPortalNode: React.FC<NodeProps<Node<GroupPortalData>>> = React.memo(({ id, data }) => {
  const hoverFocusState = useCanvasNodeFocusState(id);
  const hoverFocusClass =
    hoverFocusState === 'focus'
      ? 'fs-node-hover-focus'
      : hoverFocusState === 'dim'
      ? 'fs-node-hover-dim'
      : '';
  const isInlet = data.portalKind === 'inlet';
  const canJump = Boolean(data.targetGroupId);
  const labelHint =
    data.edgeLabels.length > 0
      ? data.edgeLabels[0] + (data.edgeCount > 1 ? ` 等${data.edgeCount}条` : '')
      : data.edgeCount > 1
      ? `${data.edgeCount}条连线`
      : '';

  return (
    <div
      onClick={() => {
        if (data.targetGroupId) {
          useGroupViewStore.getState().openPip(data.targetGroupId);
        }
      }}
      title={canJump ? `点击跳转至「${data.ownerTitle}」画中画` : data.ownerTitle}
      className={`fs-node-shell fs-node-surface relative w-full h-full rounded-full border border-dashed px-3 flex items-center gap-1.5 text-[11px] bg-[var(--fs-surface)]/95 shadow-xs select-none ${hoverFocusClass} ${
        isInlet
          ? 'border-sky-500/60 text-sky-700 dark:text-sky-300'
          : 'border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
      } ${canJump ? 'cursor-pointer hover:shadow-md hover:border-solid transition-all' : 'cursor-default'}`}
    >
      <Handle id="top" type="source" position={Position.Top} className="!w-1.5 !h-1.5 !opacity-0 !pointer-events-none" />
      <Handle id="right" type="source" position={Position.Right} className="!w-1.5 !h-1.5 !opacity-0 !pointer-events-none" />
      <Handle id="bottom" type="source" position={Position.Bottom} className="!w-1.5 !h-1.5 !opacity-0 !pointer-events-none" />
      <Handle id="left" type="source" position={Position.Left} className="!w-1.5 !h-1.5 !opacity-0 !pointer-events-none" />
      {isInlet ? <ArrowLeft className="w-3 h-3 shrink-0" /> : <ArrowRight className="w-3 h-3 shrink-0" />}
      <div className="min-w-0 flex-1 flex flex-col leading-tight">
        <span className="truncate font-semibold">
          {isInlet ? `来自：${data.ownerTitle}` : `去往：${data.ownerTitle}`}
        </span>
        {labelHint && <span className="truncate text-[9px] opacity-75">{labelHint}</span>}
      </div>
      {canJump && <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />}
    </div>
  );
});
