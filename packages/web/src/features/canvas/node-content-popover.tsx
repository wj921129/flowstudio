import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import { type FlowNode, resolveNodeDetail, resolveNodeTitle, type NodeCodeRef } from '@flowstudio/shared';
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
const EMPTY_NODES: FlowNode[] = [];
const BASE_CARD_WIDTH = 340;
const RICH_CARD_WIDTH = 400;
const EDGE_MARGIN = 12;
const NODE_GAP = 12;

export interface NodeContentPopoverProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  nodesOverride?: FlowNode[];
  activeNodeIdOverride?: string | null;
  onDismissOverride?: (nodeId: string) => void;
  suppress?: boolean;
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

interface CodeRefCopyButtonProps {
  refItem: NodeCodeRef;
  isCopied: boolean;
  onCopy: () => void;
  compact?: boolean;
}

const CodeRefCopyButton: React.FC<CodeRefCopyButtonProps> = ({
  refItem,
  isCopied,
  onCopy,
  compact = false,
}) => {
  const fullLabel = `${refItem.bizLabel ? `[${refItem.bizLabel}] ` : ''}${refItem.copyText}`;
  return (
    <button
      type="button"
      data-testid="node-code-copy-btn"
      data-copy-text={refItem.copyText}
      onClick={onCopy}
      title={isCopied ? '已复制' : `${fullLabel}（点击复制）`}
      aria-label={`复制代码位置 ${refItem.copyText}`}
      className={`group max-w-full inline-flex items-center gap-1 rounded-md text-[var(--fs-text-muted)] hover:text-[var(--fs-primary)] hover:bg-[var(--fs-surface)] border border-transparent hover:border-[var(--fs-border)]/80 transition-colors cursor-pointer ${
        compact ? 'px-1 py-0.5 text-[10px]' : 'px-1.5 py-0.5 text-[11px]'
      }`}
    >
      {refItem.bizLabel && (
        <span className="shrink-0 px-1 py-0 rounded bg-[var(--fs-primary)]/10 text-[var(--fs-primary)] text-[10px] font-medium leading-4">
          {refItem.bizLabel}
        </span>
      )}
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
      <span className="min-w-0 font-mono text-[11px] truncate">{refItem.filePart}</span>
      {refItem.linePart && (
        <span className="shrink-0 font-mono text-[11px] font-medium">{refItem.linePart}</span>
      )}
      {isCopied && (
        <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
          已复制
        </span>
      )}
    </button>
  );
};

interface NodeContentPopoverInnerProps extends NodeContentPopoverProps {
  contentPopoverNodeId: string;
}

export const NodeContentPopover: React.FC<NodeContentPopoverProps> = (props) => {
  const { activeNodeIdOverride, suppress = false } = props;
  const storeContentPopoverNodeId = useFlowStore((s) =>
    activeNodeIdOverride === undefined ? s.contentPopoverNodeId : null
  );
  const isSpacePanning = useFlowStore((s) => s.isSpacePanning);
  const isPresenting = usePresentationStore((s) => s.isPresenting);
  const contentPopoverNodeId =
    activeNodeIdOverride !== undefined ? activeNodeIdOverride : storeContentPopoverNodeId;

  if (suppress || isSpacePanning || isPresenting || !contentPopoverNodeId) return null;
  return (
    <NodeContentPopoverInner
      {...props}
      contentPopoverNodeId={contentPopoverNodeId}
    />
  );
};

const NodeContentPopoverInner: React.FC<NodeContentPopoverInnerProps> = ({
  containerRef,
  onMouseEnter,
  onMouseLeave,
  nodesOverride,
  onDismissOverride,
  contentPopoverNodeId,
}) => {
  const storeNodes = useFlowStore((s) => (nodesOverride ? EMPTY_NODES : s.nodes));
  const storeDismissContentPopover = useFlowStore((s) => s.dismissContentPopover);
  const nodes = nodesOverride ?? storeNodes;
  const dismissContentPopover = onDismissOverride ?? storeDismissContentPopover;

  useViewport();
  const rf = useReactFlow();
  const { flowToScreenPosition } = rf;
  const cardRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [cardHeight, setCardHeight] = useState(140);
  const [isTechOpen, setIsTechOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const candidate = nodes.find((n) => n.id === contentPopoverNodeId);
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
  }, [targetId, targetNode?.data, isTechOpen]);

  useEffect(() => {
    if (!targetId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        dismissContentPopover(targetId);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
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
  const preferredWidth = detail.detailItems.length > 0 || detail.keyRules.length > 0 ? RICH_CARD_WIDTH : BASE_CARD_WIDTH;
  const cardWidth = Math.min(preferredWidth, Math.max(240, cw - EDGE_MARGIN * 2));
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const internalNode = typeof rf.getInternalNode === 'function' ? rf.getInternalNode(targetNode.id) : undefined;
  const worldPos = internalNode?.internals?.positionAbsolute ?? getNodeWorldPosition(targetNode, nodeMap);
  const fallbackDims = getNodeDimensions(targetNode);
  const dims = {
    width: internalNode?.measured?.width && internalNode.measured.width > 0 ? internalNode.measured.width : fallbackDims.width,
    height: internalNode?.measured?.height && internalNode.measured.height > 0 ? internalNode.measured.height : fallbackDims.height,
  };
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

  const maxCardHeight = Math.max(200, Math.min(520, ch - EDGE_MARGIN * 2));
  const effectiveHeight = Math.min(cardHeight, maxCardHeight);

  let top = relTop;
  if (top + effectiveHeight > ch - EDGE_MARGIN) {
    top = relBottom - effectiveHeight;
  }
  top = Math.max(EDGE_MARGIN, Math.min(top, Math.max(EDGE_MARGIN, ch - effectiveHeight - EDGE_MARGIN)));

  const hasBody = Boolean(
    detail.businessText ||
    detail.keyRules.length > 0 ||
    detail.detailItems.length > 0 ||
    detail.techDetail,
  );

  return (
    <div
      ref={cardRef}
      role="region"
      aria-label="节点详细说明"
      data-testid="node-content-popover"
      style={{ left: Math.round(left), top: Math.round(top), width: cardWidth, maxHeight: maxCardHeight }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className="nodrag nopan nowheel absolute z-[45] flex flex-col rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface)]/96 backdrop-blur-md shadow-xl text-[var(--fs-text)] motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-reduce:transition-none"
    >
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--fs-border)]/80">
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

      {hasBody && (
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-2.5">
          {detail.businessText && (
            <div className="text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--fs-text)]">
              {detail.businessText}
            </div>
          )}

          {detail.keyRules.length > 0 && (
            <div data-testid="node-key-rules" className="flex flex-wrap gap-1.5">
              {detail.keyRules.map((rule, idx) => (
                <div
                  key={`${rule.label}:${rule.value}:${idx}`}
                  className="inline-flex items-baseline gap-1 max-w-full rounded-md border border-[var(--fs-primary)]/20 bg-[var(--fs-primary)]/6 px-2 py-0.5 text-[11px] leading-snug"
                >
                  <span className="shrink-0 text-[var(--fs-text-muted)]">{rule.label}:</span>
                  <span className="font-semibold break-words text-[var(--fs-text)]">{rule.value}</span>
                </div>
              ))}
            </div>
          )}

          {detail.detailItems.length > 0 && (
            <div data-testid="node-detail-items" className="space-y-2">
              {detail.detailItems.map((item, idx) => (
                <div
                  key={`${item.title ?? ''}:${idx}`}
                  data-testid="node-detail-item"
                  className="rounded-lg border border-[var(--fs-border)]/75 bg-[var(--fs-bg)]/45 px-2.5 py-2"
                >
                  <div className="flex items-start gap-1.5">
                    <span className="mt-0.5 shrink-0 inline-flex items-center justify-center w-4 h-4 rounded-full bg-[var(--fs-primary)]/12 text-[var(--fs-primary)] text-[10px] font-semibold tabular-nums">
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      {(item.title || item.condition) && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.title && (
                            <span className="text-xs font-semibold text-[var(--fs-text)] break-words">
                              {item.title}
                            </span>
                          )}
                          {item.condition && (
                            <span className="inline-flex items-center rounded px-1.5 py-0 bg-amber-500/12 text-amber-700 dark:text-amber-300 text-[10px] font-medium leading-4">
                              {item.condition}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--fs-text)]/90">
                        {item.summary}
                      </div>
                    </div>
                  </div>

                  {item.codeRefs.length > 0 && (
                    <div
                      data-testid="node-detail-item-refs"
                      className="flex flex-col items-end gap-0.5 pt-1.5 mt-1.5 border-t border-[var(--fs-border)]/50"
                    >
                      {item.codeRefs.map((refItem, refIdx) => {
                        const key = `item:${idx}:${refItem.kind}:${refItem.copyText}:${refIdx}`;
                        return (
                          <CodeRefCopyButton
                            key={key}
                            refItem={refItem}
                            isCopied={copiedKey === key}
                            onCopy={() => void handleCopyCodeRef(refItem, key)}
                            compact
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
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
          className={`shrink-0 flex flex-col items-end gap-1 px-3 py-2 bg-[var(--fs-bg)]/40 rounded-b-xl ${
            hasBody ? 'border-t border-[var(--fs-border)]/70' : ''
          }`}
        >
          {detail.codeRefs.map((refItem, idx) => {
            const key = `node:${refItem.kind}:${refItem.bizLabel ?? ''}:${refItem.copyText}:${idx}`;
            return (
              <CodeRefCopyButton
                key={key}
                refItem={refItem}
                isCopied={copiedKey === key}
                onCopy={() => void handleCopyCodeRef(refItem, key)}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
