import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { resolveNodeContent, resolveNodeTitle } from '@flowstudio/shared';
import { FileText, Pencil, X } from 'lucide-react';
import { useFlowStore } from '../../stores/flow-store';
import { usePresentationStore } from '../presentation';
import { getNodeDimensions } from './utils/group-calculator';
import { getNodeWorldPosition } from './utils/split-insert-manager';
import { isNodeLocked } from './utils/node-lock-manager';

const CONTAINER_NODE_TYPE_SET = new Set(['pool', 'lane', 'group']);
const CARD_WIDTH = 288;
const EDGE_MARGIN = 12;
const NODE_GAP = 12;

export interface NodeContentPopoverProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export const NodeContentPopover: React.FC<NodeContentPopoverProps> = ({ containerRef }) => {
  const nodes = useFlowStore((s) => s.nodes);
  const selectedNodeIds = useFlowStore((s) => s.selectedNodeIds);
  const contentPopoverNodeId = useFlowStore((s) => s.contentPopoverNodeId);
  const contentPopoverDismissedNodeId = useFlowStore((s) => s.contentPopoverDismissedNodeId);
  const activeTool = useFlowStore((s) => s.activeTool);
  const isSpacePanning = useFlowStore((s) => s.isSpacePanning);
  const updateNodeData = useFlowStore((s) => s.updateNodeData);
  const dismissContentPopover = useFlowStore((s) => s.dismissContentPopover);
  const isReadOnly = usePresentationStore((s) => s.isReadOnly);
  const isPresenting = usePresentationStore((s) => s.isPresenting);

  useViewport();
  const { flowToScreenPosition } = useReactFlow();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [cardHeight, setCardHeight] = useState(180);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const explicitNode = contentPopoverNodeId ? nodes.find((n) => n.id === contentPopoverNodeId) : undefined;
  const singleSelected =
    !isReadOnly && !isPresenting && selectedNodeIds.length === 1
      ? nodes.find((n) => n.id === selectedNodeIds[0])
      : undefined;
  const autoOpenSingle =
    singleSelected &&
    !CONTAINER_NODE_TYPE_SET.has(singleSelected.type ?? '') &&
    Boolean(resolveNodeContent(singleSelected.data).trim()) &&
    contentPopoverDismissedNodeId !== singleSelected.id;
  const targetNode =
    isSpacePanning || activeTool === 'pan'
      ? undefined
      : explicitNode ?? (autoOpenSingle ? singleSelected : undefined);

  const targetId = targetNode?.id ?? null;
  const content = targetNode ? resolveNodeContent(targetNode.data) : '';
  const title = targetNode ? resolveNodeTitle(targetNode.data) : '';
  const canEdit = Boolean(targetNode && !isReadOnly && !isPresenting && !isNodeLocked(targetNode, 'content'));

  useEffect(() => {
    setEditing(false);
    setDraft(content);
  }, [targetId, content]);

  useLayoutEffect(() => {
    if (cardRef.current) {
      setCardHeight(cardRef.current.offsetHeight || 180);
    }
  }, [targetId, content, editing]);

  useEffect(() => {
    if (!targetId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editing) {
        setEditing(false);
        setDraft(content);
      } else {
        dismissContentPopover(targetId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [targetId, editing, content, dismissContentPopover]);

  if (!targetNode) return null;

  const containerEl = containerRef.current;
  const containerRect = containerEl?.getBoundingClientRect();
  const cw = containerRect?.width || (typeof window !== 'undefined' ? window.innerWidth : 1024);
  const ch = containerRect?.height || (typeof window !== 'undefined' ? window.innerHeight : 768);
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const worldPos = getNodeWorldPosition(targetNode, nodeMap);
  const dims = getNodeDimensions(targetNode);
  const tl = flowToScreenPosition({ x: worldPos.x, y: worldPos.y });
  const br = flowToScreenPosition({ x: worldPos.x + dims.width, y: worldPos.y + dims.height });
  const relLeft = tl.x - (containerRect?.left ?? 0);
  const relRight = br.x - (containerRect?.left ?? 0);
  const relTop = tl.y - (containerRect?.top ?? 0);
  const relBottom = br.y - (containerRect?.top ?? 0);

  let left = relRight + NODE_GAP;
  if (left + CARD_WIDTH > cw - EDGE_MARGIN) {
    left = relLeft - NODE_GAP - CARD_WIDTH;
  }
  left = Math.max(EDGE_MARGIN, Math.min(left, Math.max(EDGE_MARGIN, cw - CARD_WIDTH - EDGE_MARGIN)));

  let top = relTop;
  if (top + cardHeight > ch - EDGE_MARGIN) {
    top = relBottom - cardHeight;
  }
  top = Math.max(EDGE_MARGIN, Math.min(top, Math.max(EDGE_MARGIN, ch - cardHeight - EDGE_MARGIN)));

  const commitEdit = () => {
    setEditing(false);
    if (draft !== content) {
      updateNodeData(targetNode.id, { content: draft });
    }
  };

  return (
    <div
      ref={cardRef}
      role="region"
      aria-label="节点详细说明"
      data-testid="node-content-popover"
      style={{ left: Math.round(left), top: Math.round(top), width: CARD_WIDTH }}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="nodrag nopan nowheel absolute z-[45] rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface)]/96 backdrop-blur-md shadow-xl text-[var(--fs-text)] motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-reduce:transition-none"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--fs-border)]/80">
        <div className="flex items-center gap-1.5 min-w-0">
          <FileText className="w-3.5 h-3.5 text-[var(--fs-primary)] shrink-0" />
          <span className="text-xs font-semibold truncate">{title || targetNode.id}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {canEdit && !editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              title="编辑详细说明"
              aria-label="编辑详细说明"
              className="p-1 rounded-md text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-bg)] transition-colors cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => dismissContentPopover(targetNode.id)}
            title="关闭详情"
            aria-label="关闭详情"
            className="p-1 rounded-md text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-bg)] transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="p-3">
        {editing ? (
          <div className="space-y-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  commitEdit();
                } else if (e.key === 'Escape') {
                  e.stopPropagation();
                  setEditing(false);
                  setDraft(content);
                }
              }}
              rows={5}
              autoFocus
              placeholder="输入该节点的详细业务逻辑、条件表达式或代码路径..."
              className="w-full px-2.5 py-1.5 text-xs leading-relaxed rounded-lg bg-[var(--fs-bg)] border border-[var(--fs-border)] text-[var(--fs-text)] outline-none focus:border-[var(--fs-primary)] resize-y"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setDraft(content);
                }}
                className="px-2 py-1 text-[11px] rounded-md border border-[var(--fs-border)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={commitEdit}
                className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-[var(--fs-primary)] text-white hover:opacity-90 cursor-pointer"
              >
                保存
              </button>
            </div>
          </div>
        ) : (
          <div className="max-h-60 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--fs-text)]">
            {content ? (
              content
            ) : (
              <span className="text-[var(--fs-text-muted)]">暂无详细说明</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
