/**
 * @fileoverview 双模组合节点组件 (GroupNode)
 * @description 支持逻辑组合框 (Logical Group) 与显式容器框 (Container Frame) 双模态呈现
 */

import React, { useState, useEffect } from 'react';
import type { NodeProps, Node } from '@xyflow/react';
import type { FlowNodeData } from '@flowstudio/shared';
import { resolveNodeTitle } from '@flowstudio/shared';
import { BaseNodeWrapper } from './base-node-wrapper';
import { InlineTextEditor } from './inline-text-editor';
import { useFlowStore } from '../../../stores/flow-store';
import { usePresentationStore } from '../../presentation';

export const GroupNode: React.FC<NodeProps<Node<FlowNodeData>>> = (props) => {
  const isFrame = Boolean(props.data.isFrame);
  const titleText = resolveNodeTitle(props.data);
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

  if (isFrame) {
    return (
      <BaseNodeWrapper
        {...props}
        customContent
        className={`rounded-xl border border-[var(--fs-border)] !bg-[var(--fs-surface)]/25 flex flex-col justify-start items-stretch backdrop-blur-xs ${props.selected ? 'ring-2 ring-[var(--fs-selection-ring)]' : ''}`}
      >
        <div
          onDoubleClick={handleHeaderDoubleClick}
          className="h-8 px-3 flex items-center justify-between border-b border-[var(--fs-border)] bg-[var(--fs-surface)]/80 rounded-t-xl text-xs font-semibold text-[var(--fs-text-muted)]"
        >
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
            <span className="truncate">{titleText || '容器框'}</span>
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
      className={`rounded-lg border-2 border-dashed ${props.selected ? 'border-[var(--fs-selection-ring)] !bg-[var(--fs-selection-ring)]/5' : 'border-[var(--fs-border)]/50 !bg-transparent'} transition-colors`}
    >
      {props.selected && (
        <div className="absolute -top-5 left-0 text-[10px] text-[var(--fs-selection-ring)] font-medium select-none pointer-events-none">
          {titleText || '组合'}
        </div>
      )}
    </BaseNodeWrapper>
  );
};
