import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { resolveNodeDetail, resolveNodeTitle, type NodeCodeRef } from '@flowstudio/shared';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  CornerDownRight,
  FileCode2,
  FileText,
  X,
} from 'lucide-react';
import { useFlowStore } from '../../stores/flow-store';
import { usePresentationStore } from '../presentation';
import { getNodeDimensions } from './utils/group-calculator';
import { getNodeWorldPosition } from './utils/split-insert-manager';

const CONTAINER_NODE_TYPE_SET = new Set(['pool', 'lane', 'group']);
const CARD_WIDTH = 320;
const EDGE_MARGIN = 12;
const NODE_GAP = 12;

export interface NodeContentPopoverProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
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
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [cardHeight, setCardHeight] = useState(140);
  const [isTechOpen, setIsTechOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const candidate =
    isSpacePanning || isPresenting || !contentPopoverNodeId
      ? undefined
      : nodes.find((n) => n.id === contentPopoverNodeId);
  const candidateDetail =
    candidate && !CONTAINER_NODE_TYPE_SET.has(candidate.type ?? '')
      ? resolveNodeDetail(candidate.data)
      : undefined;
  const targetNode = candidateDetail?.hasDetail ? candidate : undefined;
  const detail = targetNode ? candidateDetail! : undefined;

  const targetId = targetNode?.id ?? null;
  const title = targetNode ? resolveNodeTitle(targetNode.data) : '';

  useEffect(() => {
    setIsTechOpen(false);
    setCopiedKey(null);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [targetId]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (cardRef.current) {
      setCardHeight(cardRef.current.offsetHeight || 140);
    }
  }, [targetId, detail?.businessText, detail?.techDetail, detail?.codeRefs.length, isTechOpen]);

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

  if (!targetNode || !detail) return null;

  const handleCopyCodeRef = async (refItem: NodeCodeRef, key: string) => {
    const ok = await copyTextToClipboard(refItem.copyText);
    if (!ok) return;
    setCopiedKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedKey(null);
    }, 1500);
  };

  const containerEl = containerRef.current;
  const containerRect = containerEl?.getBoundingClientRect();
  const cw = containerRect?.width || (typeof window !== 'undefined' ? window.innerWidth : 1024);
  const ch = containerRect?.height || (typeof window !== 'undefined' ? window.innerHeight : 768);
  const cardWidth = Math.min(CARD_WIDTH, Math.max(220, cw - EDGE_MARGIN * 2));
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
  if (left + cardWidth > cw - EDGE_MARGIN) {
    left = relLeft - NODE_GAP - cardWidth;
  }
  left = Math.max(EDGE_MARGIN, Math.min(left, Math.max(EDGE_MARGIN, cw - cardWidth - EDGE_MARGIN)));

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
      style={{ left: Math.round(left), top: Math.round(top), width: cardWidth }}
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

      {(detail.businessText || detail.techDetail) && (
        <div className="px-3 py-2.5 space-y-2.5">
          {detail.businessText && (
            <div className="max-h-52 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--fs-text)]">
              {detail.businessText}
            </div>
          )}

          {detail.techDetail && (
            <div className="space-y-1.5">
              <button
                type="button"
                data-testid="node-tech-detail-toggle"
                aria-expanded={isTechOpen}
                onClick={() => setIsTechOpen((prev) => !prev)}
                className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-md border border-[var(--fs-border)]/70 bg-[var(--fs-bg)]/60 hover:bg-[var(--fs-bg)] text-[11px] font-medium text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-1 min-w-0">
                  {isTechOpen ? (
                    <ChevronDown className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3 h-3 shrink-0" />
                  )}
                  <Code2 className="w-3 h-3 shrink-0 text-[var(--fs-primary)]" />
                  <span>开发细节</span>
                </span>
                <span className="text-[10px] opacity-80 shrink-0">{isTechOpen ? '收起' : '展开'}</span>
              </button>

              {isTechOpen && (
                <div
                  data-testid="node-tech-detail-body"
                  className="max-h-40 overflow-y-auto rounded-lg border border-[var(--fs-border)]/70 bg-[var(--fs-bg)]/80 px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-[var(--fs-text-muted)]"
                >
                  {detail.techDetail}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {detail.codeRefs.length > 0 && (
        <div
          data-testid="node-code-refs"
          className={`flex flex-col items-end gap-1 px-3 py-2 bg-[var(--fs-bg)]/40 rounded-b-xl ${
            detail.businessText || detail.techDetail ? 'border-t border-[var(--fs-border)]/70' : ''
          }`}
        >
          {detail.codeRefs.map((refItem, idx) => {
            const key = `${refItem.kind}:${refItem.copyText}:${idx}`;
            const isCopied = copiedKey === key;
            return (
              <button
                key={key}
                type="button"
                data-testid="node-code-copy-btn"
                data-copy-text={refItem.copyText}
                onClick={() => void handleCopyCodeRef(refItem, key)}
                title={isCopied ? '已复制' : '点击复制代码位置'}
                aria-label={`复制代码位置 ${refItem.copyText}`}
                className="group max-w-full inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] text-[var(--fs-text-muted)] hover:text-[var(--fs-primary)] hover:bg-[var(--fs-surface)] border border-transparent hover:border-[var(--fs-border)]/80 transition-colors cursor-pointer"
              >
                {refItem.kind === 'impl' && (
                  <>
                    <CornerDownRight className="w-3 h-3 shrink-0 opacity-75" />
                    <span className="text-[10px] shrink-0 opacity-85">{refItem.label || '实现'}:</span>
                  </>
                )}
                {isCopied ? (
                  <Check className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <FileCode2 className="w-3 h-3 shrink-0 opacity-80 group-hover:text-[var(--fs-primary)]" />
                )}
                <span className="min-w-0 font-mono text-[11px] truncate">{refItem.text}</span>
                {isCopied && (
                  <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                    已复制
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
