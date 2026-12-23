import React, { useState, useRef, useEffect } from 'react';
import type { FolderSummary } from '@flowstudio/shared';
import { useDroppable } from '@dnd-kit/react';
import { Folder, FolderOpen, FolderPlus, Inbox, Pencil, Trash2, Check, X } from 'lucide-react';

export const FOLDER_DROP_PREFIX = 'folder-drop:';
export const UNCATEGORIZED_DROP_KEY = 'uncategorized';

export function getFolderDropTargetId(folderId: string | null): string {
  return `${FOLDER_DROP_PREFIX}${folderId ?? UNCATEGORIZED_DROP_KEY}`;
}

export function resolveDropFolderId(
  targetId: string | number | undefined,
): { valid: boolean; folderId: string | null } {
  if (typeof targetId !== 'string' || !targetId.startsWith(FOLDER_DROP_PREFIX)) {
    return { valid: false, folderId: null };
  }
  const raw = targetId.slice(FOLDER_DROP_PREFIX.length);
  if (!raw) return { valid: false, folderId: null };
  if (raw === UNCATEGORIZED_DROP_KEY) return { valid: true, folderId: null };
  return { valid: true, folderId: raw };
}

interface DroppableFolderRowProps {
  dropId: string;
  label: string;
  count: number;
  isActive: boolean;
  isDraggingAny: boolean;
  isUncategorized?: boolean;
  onSelect: () => void;
  onStartRename?: () => void;
  onRequestDelete?: () => void;
}

const DroppableFolderRow: React.FC<DroppableFolderRowProps> = ({
  dropId,
  label,
  count,
  isActive,
  isDraggingAny,
  isUncategorized = false,
  onSelect,
  onStartRename,
  onRequestDelete,
}) => {
  const { ref, isDropTarget } = useDroppable({ id: dropId });

  return (
    <div
      ref={ref}
      className={`group flex items-center justify-between gap-1 px-2.5 py-2 rounded-lg text-xs font-medium transition-all duration-150 shrink-0 ${
        isDropTarget
          ? 'bg-fs-primary/15 text-fs-primary ring-2 ring-fs-primary/60 scale-[1.02] shadow-xs'
          : isActive
            ? 'bg-fs-primary/10 text-fs-primary font-semibold'
            : isDraggingAny
              ? 'text-[var(--fs-text)] border border-dashed border-fs-primary/40 bg-fs-primary/5'
              : 'text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:bg-black/5 dark:hover:bg-white/5'
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
        title={label}
      >
        {isUncategorized ? (
          <Inbox className="w-3.5 h-3.5 shrink-0" />
        ) : isActive || isDropTarget ? (
          <FolderOpen className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Folder className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="truncate">{label}</span>
      </button>

      <div className="flex items-center gap-0.5 shrink-0">
        {!isUncategorized && onStartRename && onRequestDelete && (
          <div className="hidden group-hover:flex items-center gap-0.5 mr-0.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onStartRename();
              }}
              className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] cursor-pointer"
              title="重命名文件夹"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRequestDelete();
              }}
              className="p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-950/50 text-[var(--fs-text-muted)] hover:text-rose-600 cursor-pointer"
              title="删除文件夹"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}
        <span
          className={`text-[11px] font-mono transition-opacity ${
            isDropTarget ? 'text-fs-primary font-semibold' : 'opacity-75'
          }`}
        >
          {isDropTarget ? '松手' : count}
        </span>
      </div>
    </div>
  );
};

export interface FolderSidebarProps {
  folders: FolderSummary[];
  uncategorizedCount: number;
  activeView: string;
  selectedFolderId: string | null;
  isDraggingAny: boolean;
  onSelectUncategorized: () => void;
  onSelectFolder: (folderId: string) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (id: string, name: string) => Promise<void>;
  onRequestDeleteFolder: (folder: FolderSummary) => void;
}

export const FolderSidebar: React.FC<FolderSidebarProps> = ({
  folders,
  uncategorizedCount,
  activeView,
  selectedFolderId,
  isDraggingAny,
  onSelectUncategorized,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onRequestDeleteFolder,
}) => {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const createInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (creating) createInputRef.current?.focus();
  }, [creating]);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  const submitCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed || submitting) {
      setCreating(false);
      setNewName('');
      return;
    }
    try {
      setSubmitting(true);
      await onCreateFolder(trimmed);
      setNewName('');
      setCreating(false);
    } catch {
    } finally {
      setSubmitting(false);
    }
  };

  const submitRename = async (folder: FolderSummary) => {
    const trimmed = editName.trim();
    if (!trimmed || trimmed === folder.name || submitting) {
      setEditingId(null);
      setEditName('');
      return;
    }
    try {
      setSubmitting(true);
      await onRenameFolder(folder.id, trimmed);
      setEditingId(null);
      setEditName('');
    } catch {
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="flex md:flex-col gap-1 md:mt-2 md:pt-3 md:border-t md:border-l-0 border-l pl-2 md:pl-0 shrink-0"
      style={{ borderColor: 'var(--fs-border)' }}
    >
      <div className="hidden md:flex items-center justify-between px-2.5 mb-1">
        <span className="text-[11px] font-semibold tracking-wide text-[var(--fs-text-muted)]">
          {isDraggingAny ? '拖入文件夹归类' : '文件夹分类'}
        </span>
        <button
          type="button"
          onClick={() => {
            setEditingId(null);
            setCreating(true);
          }}
          className="p-1 rounded-md text-[var(--fs-text-muted)] hover:text-fs-primary hover:bg-fs-primary/10 transition-colors cursor-pointer"
          title="新建文件夹"
        >
          <FolderPlus className="w-3.5 h-3.5" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => {
          setEditingId(null);
          setCreating(true);
        }}
        className="md:hidden flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-medium text-fs-primary border border-dashed border-fs-primary/40 shrink-0 cursor-pointer"
        title="新建文件夹"
      >
        <FolderPlus className="w-3.5 h-3.5" />
        <span>新建</span>
      </button>

      <DroppableFolderRow
        dropId={getFolderDropTargetId(null)}
        label="未分类"
        count={uncategorizedCount}
        isActive={activeView === 'uncategorized'}
        isDraggingAny={isDraggingAny}
        isUncategorized
        onSelect={onSelectUncategorized}
      />

      {folders.map((folder) =>
        editingId === folder.id ? (
          <div
            key={folder.id}
            className="flex items-center gap-1 px-2 py-1.5 rounded-lg border border-fs-primary/50 bg-[var(--fs-bg)] shrink-0"
          >
            <input
              ref={editInputRef}
              type="text"
              value={editName}
              maxLength={40}
              disabled={submitting}
              onChange={(e) => setEditName(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') submitRename(folder);
                else if (e.key === 'Escape') {
                  setEditingId(null);
                  setEditName('');
                }
              }}
              className="flex-1 min-w-[72px] bg-transparent text-xs outline-none text-[var(--fs-text)]"
            />
            <button
              type="button"
              onClick={() => submitRename(folder)}
              className="p-0.5 rounded text-emerald-600 hover:bg-emerald-500/10 cursor-pointer"
              title="保存"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setEditName('');
              }}
              className="p-0.5 rounded text-[var(--fs-text-muted)] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
              title="取消"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <DroppableFolderRow
            key={folder.id}
            dropId={getFolderDropTargetId(folder.id)}
            label={folder.name}
            count={folder.diagramCount}
            isActive={activeView === 'folder' && selectedFolderId === folder.id}
            isDraggingAny={isDraggingAny}
            onSelect={() => onSelectFolder(folder.id)}
            onStartRename={() => {
              setCreating(false);
              setEditingId(folder.id);
              setEditName(folder.name);
            }}
            onRequestDelete={() => onRequestDeleteFolder(folder)}
          />
        ),
      )}

      {creating && (
        <div className="flex items-center gap-1 px-2 py-1.5 rounded-lg border border-fs-primary/50 bg-[var(--fs-bg)] shrink-0">
          <input
            ref={createInputRef}
            type="text"
            value={newName}
            maxLength={40}
            disabled={submitting}
            placeholder="输入文件夹名"
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') submitCreate();
              else if (e.key === 'Escape') {
                setCreating(false);
                setNewName('');
              }
            }}
            className="flex-1 min-w-[84px] bg-transparent text-xs outline-none text-[var(--fs-text)]"
          />
          <button
            type="button"
            onClick={submitCreate}
            className="p-0.5 rounded text-emerald-600 hover:bg-emerald-500/10 cursor-pointer"
            title="创建"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setNewName('');
            }}
            className="p-0.5 rounded text-[var(--fs-text-muted)] hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
            title="取消"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
