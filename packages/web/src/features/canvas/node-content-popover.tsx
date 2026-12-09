import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { resolveNodeContent, resolveNodeTitle } from '@flowstudio/shared';
import { FileText, X } from 'lucide-react';
import { useFlowStore } from '../../stores/flow-store';
import { usePresentationStore } from '../presentation';
import { getNodeDimensions } from './utils/group-calculator';
import { getNodeWorldPosition } from './utils/split-insert-manager';

const CONTAINER_NODE_TYPE_SET = new Set(['pool', 'lane', 'group']);
const CARD_WIDTH = 288;
const EDGE_MARGIN = 12;
const NODE_GAP = 12;

export interface NodeContentPopoverProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

export const NodeContentPopover: React.FC<NodeContentPopoverProps> = ({
  containerRef,
  onMouseEnter,
  onMouseLeave,
}) => {
  const nodes = useFlowStore((s) => s.nodes);
  const contentPopoverNodeId = useFlowStore((s) => s.contentPopoverNodeId);
  const isSpacePanning = useFlowStore((s) => s.isSpacePanning);
  const dismissContentPopover = useFlowStore((s) => s.dismissContentPopover);
  const isPresenting = usePresentationStore((s) => s.isPresenting);

  useViewport();
  const { flowToScreenPosition } = useReactFlow();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [cardHeight, setCardHeight] = useState(140);

  const candidate =
    isSpacePanning || isPresenting || !contentPopoverNodeId
      ? undefined
      : nodes.find((n) => n.id === contentPopoverNodeId);
  const targetNode =
    candidate &&
    !CONTAINER_NODE_TYPE_SET.has(candidate.type ?? '') &&
    Boolean(resolveNodeContent(candidate.data).trim())
      ? candidate
      : undefined;

  const targetId = targetNode?.id ?? null;
  const content = targetNode ? resolveNodeContent(targetNode.data) : '';
  const title = targetNode ? resolveNodeTitle(targetNode.data) : '';

  useLayoutEffect(() => {
    if (cardRef.current) {
      setCardHeight(cardRef.current.offsetHeight || 140);
    }
  }, [targetId, content]);

  useEffect(() => {
    if (!targetId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        dismissContentPopover(targetId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [targetId, dismissContentPopover]);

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

  return (
    <div
      ref={cardRef}
      role="region"
      aria-label="节点详细说明"
      data-testid="node-content-popover"
      style={{ left: Math.round(left), top: Math.round(top), width: CARD_WIDTH }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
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
        <button
          type="button"
          onClick={() => dismissContentPopover(targetNode.id)}
          title="关闭详情"
          aria-label="关闭详情"
          className="p-1 rounded-md text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:bg-[var(--fs-bg)] transition-colors cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3">
        <div className="max-h-60 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--fs-text)]">
          {content}
        </div>
      </div>
    </div>
  );
};
