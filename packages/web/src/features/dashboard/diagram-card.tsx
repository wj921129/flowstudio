import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import type { DiagramSummary, FolderSummary } from '@flowstudio/shared';
import { useDraggable } from '@dnd-kit/react';
import { Copy, Edit2, Trash2, MoreVertical, ExternalLink, GripVertical, FolderInput, Check } from 'lucide-react';

export interface DiagramCardProps {
  diagram: DiagramSummary;
  folders?: FolderSummary[];
  canManage?: boolean;
  isOwner?: boolean;
  onOpen: (id: string) => void;
  onRename?: (diagram: DiagramSummary, newTitle?: string) => void;
  onRenameTitle?: (id: string, newTitle: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onRequestDelete?: (diagram: DiagramSummary) => void;
  onMoveToFolder?: (diagramId: string, folderId: string | null) => void;
}

function sanitizeSvg(svg: string): string {
  if (!svg || typeof svg !== 'string') return '';
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(svg, 'image/svg+xml');
      if (!doc.querySelector('parsererror')) {
        const root = doc.documentElement;
        if (root && root.tagName.toLowerCase() === 'svg') {
          const dangerous = root.querySelectorAll('script, foreignObject, iframe, embed, object, link, style, animate, set');
          dangerous.forEach((el) => el.remove());
          const cleanAttrs = (el: Element) => {
            for (let i = el.attributes.length - 1; i >= 0; i--) {
              const attr = el.attributes[i];
              const name = attr.name.toLowerCase();
              const val = attr.value.trim().toLowerCase();
              if (name.startsWith('on') || val.startsWith('javascript:') || val.startsWith('data:') || val.startsWith('vbscript:')) {
                el.removeAttribute(attr.name);
              }
            }
          };
          cleanAttrs(root);
          root.querySelectorAll('*').forEach(cleanAttrs);
          return new XMLSerializer().serializeToString(root);
        }
      }
    } catch {}
  }
  return svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<(iframe|embed|object|link|style)[\s\S]*?>/gi, '')
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/\son\w+\s*=\s*[^>\s]+/gi, '')
    .replace(/href\s*=\s*(['"])\s*(javascript|data|vbscript):.*?\1/gi, '');
}

export const DiagramCard: React.FC<DiagramCardProps> = ({
  diagram,
  folders = [],
  canManage = false,
  isOwner = false,
  onOpen,
  onRename,
  onRenameTitle,
  onDuplicate,
  onDelete,
  onRequestDelete,
  onMoveToFolder,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [editTitle, setEditTitle] = useState(diagram.title);
  const inputRef = useRef<HTMLInputElement>(null);
  const { ref: dragRef, handleRef, isDragging } = useDraggable({
    id: diagram.id,
    data: { diagram },
    disabled: !onMoveToFolder,
  });
  const setHandleRefs = useCallback(
    (el: HTMLButtonElement | null) => {
      dragRef(el);
      handleRef(el);
    },
    [dragRef, handleRef],
  );

  useEffect(() => {
    setEditTitle(diagram.title);
  }, [diagram.title]);

  useEffect(() => {
    if (isEditingTitle) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditingTitle]);

  const safeThumbnail = useMemo(() => sanitizeSvg(diagram.thumbnail || ''), [diagram.thumbnail]);

  const formattedTime = new Date(diagram.updatedAt).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const handleSaveRename = () => {
    const trimmed = editTitle.trim();
    setIsEditingTitle(false);
    if (trimmed && trimmed !== diagram.title) {
      if (onRenameTitle) {
        onRenameTitle(diagram.id, trimmed);
      } else if (onRename) {
        onRename(diagram, trimmed);
      }
    } else {
      setEditTitle(diagram.title);
    }
  };

  const handleCancelRename = () => {
    setIsEditingTitle(false);
    setEditTitle(diagram.title);
  };

  const currentFolderName = useMemo(() => {
    if (!diagram.folderId) return null;
    return folders.find((f) => f.id === diagram.folderId)?.name ?? null;
  }, [diagram.folderId, folders]);

  return (
    <div
      onClick={() => onOpen(diagram.id)}
      className={`group relative flex flex-col rounded-xl border cursor-pointer transition-all duration-200 hover:shadow-lg ${
        isDragging ? 'opacity-35 scale-[0.98] ring-2 ring-fs-primary/40 border-fs-primary/50' : ''
      } ${
        menuOpen ? 'z-30' : 'hover:-translate-y-0.5'
      }`}
      style={{
        backgroundColor: 'var(--fs-surface)',
        borderColor: 'var(--fs-border)',
      }}
    >
      <div
        className="w-full aspect-[16/10] rounded-t-xl flex items-center justify-center p-3 relative overflow-hidden border-b transition-colors"
        style={{
          backgroundColor: 'var(--fs-bg)',
          borderColor: 'var(--fs-border)',
        }}
      >
        {safeThumbnail ? (
          <div
            className="w-full h-full flex items-center justify-center [&>svg]:w-full [&>svg]:h-full [&>svg]:max-w-full [&>svg]:max-h-full dark:opacity-90"
            dangerouslySetInnerHTML={{ __html: safeThumbnail }}
          />
        ) : (
          <div className="text-sm text-[var(--fs-text-muted)] flex items-center gap-1.5 select-none">
            <span>暂无预览</span>
          </div>
        )}

        <div className="absolute inset-0 bg-black/5 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
          <span className="px-3 py-1.5 rounded-full text-sm font-medium text-white bg-black/70 flex items-center gap-1 shadow-sm">
            <span>打开画布</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </span>
        </div>

        {onMoveToFolder && (
          <button
            ref={setHandleRefs}
            type="button"
            data-testid="diagram-drag-handle"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
            }}
            title="按住拖动归类到文件夹"
            aria-label="按住拖动归类到文件夹"
            className="absolute top-2 right-2 z-10 flex items-center justify-center w-7 h-7 rounded-lg border backdrop-blur-md shadow-xs cursor-grab active:cursor-grabbing touch-none transition-all duration-150 hover:scale-105 hover:border-fs-primary/60 hover:text-fs-primary hover:shadow-md text-[var(--fs-text-muted)]"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--fs-surface) 88%, transparent)',
              borderColor: 'var(--fs-border)',
            }}
          >
            <GripVertical className="w-4 h-4" />
          </button>
        )}

        {isOwner && (
          <span className="absolute top-2 left-2 z-10 px-2 py-0.5 rounded-md text-xs font-medium bg-fs-primary/15 text-fs-primary border border-fs-primary/30 backdrop-blur-md pointer-events-none">
            我的
          </span>
        )}

        {currentFolderName && (
          <span
            className="absolute bottom-2 left-2 z-10 max-w-[65%] truncate px-2 py-0.5 rounded-md text-xs font-medium border backdrop-blur-md text-[var(--fs-text-muted)] pointer-events-none"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--fs-surface) 88%, transparent)',
              borderColor: 'var(--fs-border)',
            }}
          >
            {currentFolderName}
          </span>
        )}
      </div>

      <div className="p-4 flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {isEditingTitle ? (
            <input
              ref={inputRef}
              type="text"
              value={editTitle}
              maxLength={100}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setEditTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveRename();
                else if (e.key === 'Escape') handleCancelRename();
              }}
              onBlur={handleSaveRename}
              className="w-full px-2 py-0.5 text-[15px] font-semibold rounded border outline-none ring-2 ring-blue-500/20"
              style={{
                backgroundColor: 'var(--fs-bg)',
                borderColor: 'var(--fs-primary)',
                color: 'var(--fs-text)',
              }}
            />
          ) : (
            <h4
              className="text-[15px] font-semibold truncate transition-colors group-hover:text-[var(--fs-primary)]"
              style={{ color: 'var(--fs-text)' }}
            >
              {diagram.title}
            </h4>
          )}
          <p
            className="text-sm mt-1 truncate"
            style={{ color: 'var(--fs-text-muted)' }}
          >
            {diagram.description || `最近更新: ${formattedTime}`}
          </p>
        </div>

        <div
          className="relative"
          onClick={(e) => {
            e.stopPropagation();
          }}
        >
          <button
            type="button"
            onClick={() => setMenuOpen(!menuOpen)}
            className="p-1 rounded-md transition-colors hover:bg-black/5 dark:hover:bg-white/5 text-[var(--fs-text-muted)] cursor-pointer"
          >
            <MoreVertical className="w-4 h-4" />
          </button>

          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-20"
                onClick={() => {
                  setMenuOpen(false);
                  setMoveMenuOpen(false);
                }}
              />
              <div
                className="absolute right-0 top-7 w-44 rounded-lg border py-1 shadow-xl z-30 animate-in fade-in zoom-in-95 duration-100 text-sm"
                style={{
                  backgroundColor: 'var(--fs-surface)',
                  borderColor: 'var(--fs-border)',
                  color: 'var(--fs-text)',
                }}
              >
                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setMoveMenuOpen(false);
                      setIsEditingTitle(true);
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>重命名</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setMoveMenuOpen(false);
                    onDuplicate(diagram.id);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>创建副本</span>
                </button>

                {onMoveToFolder && (
                  <>
                    <button
                      type="button"
                      onClick={() => setMoveMenuOpen((prev) => !prev)}
                      className="w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <FolderInput className="w-3.5 h-3.5" />
                        <span>移动到文件夹</span>
                      </span>
                    </button>
                    {moveMenuOpen && (
                      <div className="my-1 border-y py-1 max-h-40 overflow-y-auto" style={{ borderColor: 'var(--fs-border)' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            setMoveMenuOpen(false);
                            onMoveToFolder(diagram.id, null);
                          }}
                          className="w-full pl-6 pr-3 py-1 text-left flex items-center justify-between hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer text-[var(--fs-text-muted)]"
                        >
                          <span className="truncate">未分类</span>
                          {!diagram.folderId && <Check className="w-3 h-3 text-fs-primary shrink-0" />}
                        </button>
                        {folders.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => {
                              setMenuOpen(false);
                              setMoveMenuOpen(false);
                              onMoveToFolder(diagram.id, f.id);
                            }}
                            className="w-full pl-6 pr-3 py-1 text-left flex items-center justify-between hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                          >
                            <span className="truncate">{f.name}</span>
                            {diagram.folderId === f.id && <Check className="w-3 h-3 text-fs-primary shrink-0" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {canManage && (
                  <>
                    <div className="h-px bg-[var(--fs-border)] my-1" />

                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        setMoveMenuOpen(false);
                        if (onRequestDelete) {
                          onRequestDelete(diagram);
                        } else {
                          onDelete(diagram.id);
                        }
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>删除</span>
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
