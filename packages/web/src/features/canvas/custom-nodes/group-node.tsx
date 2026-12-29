import React, { useState, useEffect, useMemo } from 'react';
import type { NodeProps, Node } from '@xyflow/react';
import { ChevronUp, Maximize2, PictureInPicture2 } from 'lucide-react';
import type { FlowNodeData, HandlePosition } from '@flowstudio/shared';
import { resolveNodeTitle } from '@flowstudio/shared';
import { BaseNodeWrapper } from './base-node-wrapper';
import { InlineTextEditor } from './inline-text-editor';
import { useFlowStore } from '../../../stores/flow-store';
import { useGroupViewStore } from '../../../stores/group-view-store';
import { usePresentationStore } from '../../presentation';
import { useGroupNodeView } from '../context/group-view-context';
import { useCanvasIsActiveGroup } from '../context/canvas-focus-store';

const COLLAPSED_GROUP_HANDLES: HandlePosition[] = ['top', 'right', 'bottom', 'left'];

export const GroupNode: React.FC<NodeProps<Node<FlowNodeData>>> = React.memo((props) => {
  const isFrame = Boolean(props.data.isFrame);
  const titleText = resolveNodeTitle(props.data);
  const {
    isCollapsed,
    childCount,
    decisionCount,
    extraHandleKey,
    onToggleCollapse,
    onOpenPip,
  } = useGroupNodeView(props.id);
  const isPipActive = useGroupViewStore((s) => s.activePipGroupId === props.id);
  const isActiveGroup = useCanvasIsActiveGroup(props.id);
  const extraHandleIds = useMemo(
    () => (extraHandleKey ? extraHandleKey.split(',') : undefined),
    [extraHandleKey],
  );
  const summaryText =
    (typeof props.data.content === 'string' && props.data.content.trim()) ||
    (typeof props.data.description === 'string' && props.data.description.trim()) ||
    `含 ${childCount} 个步骤 · ${decisionCount} 个判断`;
  const headerColor =
    typeof props.data.headerColor === 'string' && props.data.headerColor.trim()
      ? props.data.headerColor.trim()
      : '';

  const [isEditing, setIsEditing] = useState(false);
  const [labelValue, setLabelValue] = useState(titleText);

  useEffect(() => {
    if (!isEditing) {
      setLabelValue(titleText);
    }
  }, [titleText, isEditing]);

  const handleHeaderDoubleClick = (e: React.MouseEvent) => {
    const { activeTool, isSpacePanning } = useFlowStore.getState();
    const { isReadOnly } = usePresentationStore.getState();
    if (isReadOnly || isSpacePanning || activeTool === 'pan') return;
    e.stopPropagation();
    setIsEditing(true);
  };

  const handleSave = () => {
    if (!isEditing) return;
    setIsEditing(false);
    const trimmed = labelValue.trim();
    if (trimmed !== titleText) {
      useFlowStore.getState().updateNodeData(props.id, { title: trimmed, label: trimmed });
    }
  };

  if (isCollapsed) {
    return (
      <BaseNodeWrapper
        {...props}
        customContent
        customHandles={COLLAPSED_GROUP_HANDLES}
        extraHandleIds={extraHandleIds}
        className={`rounded-xl border-2 border-[var(--fs-border)] bg-[var(--fs-surface)] shadow-md flex flex-col overflow-hidden transition-shadow ${
          isPipActive
            ? 'ring-2 ring-[var(--fs-primary)] shadow-lg'
            : props.selected
            ? 'ring-2 ring-[var(--fs-selection-ring)]'
            : 'hover:shadow-lg'
        }`}
      >
        <div
          onDoubleClick={(e) => {
            e.stopPropagation();
            onOpenPip(props.id);
          }}
          className="w-full h-full flex flex-col cursor-pointer"
        >
          <div
            className="h-1.5 w-full shrink-0"
            style={{ backgroundColor: headerColor || 'var(--fs-primary)' }}
          />
          <div className="px-3.5 py-1.5 bg-[var(--fs-bg)]/60 border-b border-[var(--fs-border)]/70 flex items-start justify-between gap-2 min-w-0 shrink-0">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              {headerColor && (
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 mt-1"
                  style={{ backgroundColor: headerColor }}
                />
              )}
              <span className="text-[13px] font-semibold leading-snug text-[var(--fs-text)] line-clamp-2 break-words">
                {titleText || '分组'}
              </span>
            </div>
            <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--fs-surface)] border border-[var(--fs-border)]/70 text-[var(--fs-text-muted)] tabular-nums">
              {childCount} 节点
            </span>
          </div>
          <div className="px-3.5 py-1.5 flex-1 text-xs leading-normal text-[var(--fs-text-muted)] line-clamp-3 break-words overflow-hidden">
            {summaryText}
          </div>
          <div className="px-3.5 pb-2 pt-0.5 flex items-center justify-end gap-1.5 shrink-0">
            <button
              type="button"
              data-testid={`group-pip-btn-${props.id}`}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenPip(props.id);
              }}
              className="nodrag nopan inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-medium bg-[var(--fs-primary)] text-white hover:opacity-90 transition-opacity cursor-pointer"
            >
              <PictureInPicture2 className="w-3 h-3" />
              <span>画中画查看</span>
            </button>
            <button
              type="button"
              data-testid={`group-expand-btn-${props.id}`}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse(props.id, true);
              }}
              className="nodrag nopan inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium border border-[var(--fs-border)] bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
            >
              <Maximize2 className="w-2.5 h-2.5" />
              <span>展开</span>
            </button>
          </div>
        </div>
      </BaseNodeWrapper>
    );
  }

  if (isFrame) {
    return (
      <BaseNodeWrapper
        {...props}
        customContent
        className={`rounded-xl border flex flex-col justify-start items-stretch ${
          isActiveGroup
            ? 'border-[var(--fs-selection-ring)]/70 !bg-[var(--fs-surface)]/92 shadow-xl'
            : 'border-[var(--fs-border)] !bg-[var(--fs-surface)]/25'
        } ${
          isPipActive
            ? 'ring-2 ring-[var(--fs-primary)]'
            : props.selected
            ? 'ring-2 ring-[var(--fs-selection-ring)]'
            : ''
        }`}
      >
        <div
          onDoubleClick={handleHeaderDoubleClick}
          className="h-9 px-3 flex items-center justify-between gap-2 border-b border-[var(--fs-border)] bg-[var(--fs-surface)]/85 rounded-t-xl text-xs font-semibold text-[var(--fs-text-muted)]"
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {headerColor && (
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: headerColor }}
              />
            )}
            {isEditing ? (
              <InlineTextEditor
                value={labelValue}
                onChange={setLabelValue}
                onCommit={handleSave}
                onCancel={() => {
                  setIsEditing(false);
                  setLabelValue(titleText);
                }}
                wrapperClassName="min-w-16 rounded ring-1 ring-[var(--fs-selection-ring)]/60"
                className="text-xs font-semibold text-[var(--fs-text)]"
              />
            ) : (
              <span className="truncate text-[var(--fs-text)]">{titleText || '容器框'}</span>
            )}
          </div>
          {childCount > 0 && (
            <div className="flex items-center gap-1 shrink-0">
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-[var(--fs-bg)] text-[var(--fs-text-muted)] tabular-nums">
                {childCount} 节点
              </span>
              <button
                type="button"
                title="画中画查看"
                aria-label="画中画查看"
                data-testid={`group-pip-btn-${props.id}`}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenPip(props.id);
                }}
                className="nodrag nopan p-1 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-primary)] transition-colors cursor-pointer"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="折叠分组"
                aria-label="折叠分组"
                data-testid={`group-collapse-btn-${props.id}`}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCollapse(props.id, false);
                }}
                className="nodrag nopan p-1 rounded hover:bg-[var(--fs-bg)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
        <div className="flex-1 w-full pointer-events-none" />
      </BaseNodeWrapper>
    );
  }

  return (
    <BaseNodeWrapper
      {...props}
      customContent
      className={`rounded-lg border-2 border-dashed ${
        isPipActive
          ? 'border-[var(--fs-primary)] !bg-[var(--fs-primary)]/5'
          : isActiveGroup
          ? 'border-[var(--fs-selection-ring)] !bg-[var(--fs-surface)]/85 shadow-lg'
          : props.selected
          ? 'border-[var(--fs-selection-ring)] !bg-[var(--fs-selection-ring)]/5'
          : 'border-[var(--fs-border)]/50 !bg-transparent'
      } transition-colors`}
    >
      {props.selected && (
        <div className="absolute -top-5 left-0 flex items-center gap-1.5 text-[10px] text-[var(--fs-selection-ring)] font-medium select-none">
          <span className="pointer-events-none">{titleText || '组合'}</span>
          {childCount > 0 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenPip(props.id);
                }}
                className="nodrag nopan px-1 py-0.5 rounded bg-[var(--fs-surface)] border border-[var(--fs-border)] hover:text-[var(--fs-primary)] cursor-pointer"
              >
                画中画
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCollapse(props.id, false);
                }}
                className="nodrag nopan px-1 py-0.5 rounded bg-[var(--fs-surface)] border border-[var(--fs-border)] cursor-pointer"
              >
                折叠
              </button>
            </>
          )}
        </div>
      )}
    </BaseNodeWrapper>
  );
});
