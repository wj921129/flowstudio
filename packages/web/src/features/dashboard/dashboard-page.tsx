import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import type { DiagramSummary, FolderSummary, UserIdentity } from '@flowstudio/shared';
import { DragDropProvider, DragOverlay } from '@dnd-kit/react';
import { Plus, Search, Sun, Moon, X, AlertTriangle, FolderKanban, Clock, LayoutTemplate, ArrowRight, Sparkles, Shield, Bot, GripVertical, Folder, KeyRound, UserCheck } from 'lucide-react';
import { apiClient } from '../../lib/api-client.js';
import { DiagramCard } from './diagram-card.js';
import { TemplateCard } from './template-card.js';
import { CreateDiagramModal } from './create-diagram-modal.js';
import { FolderSidebar, resolveDropFolderId } from './folder-sidebar.js';
import { AiGuidePanel } from './ai-guide-panel.js';
import { getOrCreateUserIdentity, saveUserNickname } from '../collaboration/user-identity.js';
import { NicknameModal } from '../collaboration/nickname-modal.js';
import { BrandLogo } from '../../components/brand-logo.js';
import { useAdminStore, useSecretTrigger, useUserSignStore } from '../auth/index.js';
import { TEMPLATES_REGISTRY, type DiagramTemplate, type TemplateCategory } from '../sidebar/templates/index.js';

type DashboardView = 'all' | 'mine' | 'recent' | 'templates' | 'ai-guide' | 'folder' | 'uncategorized';

const TEMPLATE_CATEGORY_ORDER: readonly TemplateCategory[] = ['flowchart', 'swimlane', 'topology', 'org-chart'];

const TEMPLATE_CATEGORY_LABELS: Record<'all' | TemplateCategory, string> = {
  all: '全部',
  flowchart: '流程图',
  swimlane: '泳道图',
  topology: '拓扑图',
  'org-chart': '组织架构',
};

export const DashboardPage: React.FC = () => {
  const [diagrams, setDiagrams] = useState<DiagramSummary[]>([]);
  const [mineDiagrams, setMineDiagrams] = useState<DiagramSummary[]>([]);
  const loadReqIdRef = useRef(0);
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [uncategorizedCount, setUncategorizedCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [deletingDiagram, setDeletingDiagram] = useState<DiagramSummary | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<FolderSummary | null>(null);

  const [currentUser, setCurrentUser] = useState<UserIdentity>(() => getOrCreateUserIdentity());
  const [nicknameModalOpen, setNicknameModalOpen] = useState(false);
  const [activeView, setActiveView] = useState<DashboardView>(() => {
    if (typeof window !== 'undefined' && window.location.hash.includes('view=ai-guide')) return 'ai-guide';
    return 'all';
  });
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [templateCategory, setTemplateCategory] = useState<'all' | TemplateCategory>('all');
  const [creatingTemplateId, setCreatingTemplateId] = useState<string | null>(null);
  const [draggingDiagramId, setDraggingDiagramId] = useState<string | null>(null);
  const [hoveredDropLabel, setHoveredDropLabel] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const isAdmin = useAdminStore((s) => s.isAdmin);
  const adminAuthVersion = useAdminStore((s) => s.authVersion);
  const openAdminModal = useAdminStore((s) => s.openModal);
  const triggerSecretAdmin = useSecretTrigger(openAdminModal);
  const userSign = useUserSignStore((s) => s.userSign);
  const userSignProfile = useUserSignStore((s) => s.profile);
  const userSignRevoked = useUserSignStore((s) => s.isRevoked);
  const userSignInvalid = useUserSignStore((s) => s.isInvalid);
  const userSignAuthVersion = useUserSignStore((s) => s.authVersion);
  const openUserSignModal = useUserSignStore((s) => s.openModal);
  const requireUserSign = useUserSignStore((s) => s.requireUserSign);
  const combinedAuthVersion = `${adminAuthVersion}:${userSignAuthVersion}`;

  useEffect(() => {
    const onOpenAiGuide = () => {
      setActiveView('ai-guide');
      setSelectedFolderId(null);
    };
    window.addEventListener('fs:open-ai-guide', onOpenAiGuide);
    return () => window.removeEventListener('fs:open-ai-guide', onOpenAiGuide);
  }, []);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const isDark = document.documentElement.classList.contains('dark');
    setTheme(isDark ? 'dark' : 'light');
  }, []);

  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(nextTheme);
    if (nextTheme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  };

  const loadFolders = useCallback(async () => {
    try {
      const data = await apiClient.listFoldersData();
      setFolders(data.folders);
      setUncategorizedCount(data.uncategorizedCount);
    } catch (err) {
      console.error('[DashboardPage] 加载文件夹失败:', err);
    }
  }, []);

  const loadDiagrams = useCallback(async (query?: string) => {
    const reqId = ++loadReqIdRef.current;
    try {
      setLoading(true);
      const list = await apiClient.listDiagrams(query);
      if (reqId !== loadReqIdRef.current) return;
      setDiagrams(list);
      if (useUserSignStore.getState().userSign) {
        const mine = await apiClient.listDiagrams(query, undefined, 'mine');
        if (reqId === loadReqIdRef.current) setMineDiagrams(mine);
      } else {
        setMineDiagrams([]);
      }
    } catch (err) {
      if (reqId === loadReqIdRef.current) console.error('[DashboardPage] 加载图表失败:', err);
    } finally {
      if (reqId === loadReqIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFolders();
  }, [loadFolders]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadDiagrams(searchQuery);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, loadDiagrams, combinedAuthVersion]);

  const handleOpenCreateModal = () => {
    if (!requireUserSign('新建流程图前，请先绑定或生成个人签名')) return;
    setCreateModalOpen(true);
  };

  const handleCreate = async (data: { title: string; description: string }) => {
    if (!requireUserSign('新建流程图前，请先绑定或生成个人签名')) return;
    try {
      const created = await apiClient.createDiagram(data);
      if (activeView === 'folder' && selectedFolderId) {
        try {
          await apiClient.moveDiagramToFolder(created.id, selectedFolderId);
        } catch {
          showToast('图表已创建，但归入当前文件夹失败', 'error');
        }
      }
      window.location.hash = `#/diagram/${created.id}`;
    } catch (err: any) {
      if (err?.code === 'USER_SIGN_REQUIRED') {
        setCreateModalOpen(false);
        openUserSignModal(err.message);
        return;
      }
      throw err;
    }
  };

  const handleInlineRename = async (id: string, newTitle: string) => {
    try {
      await apiClient.updateDiagram(id, { title: newTitle });
    } catch (err: any) {
      showToast(err?.message || '重命名失败', 'error');
    }
    loadDiagrams(searchQuery);
  };

  const handleDuplicate = async (id: string) => {
    if (!requireUserSign('创建副本前，请先绑定或生成个人签名')) return;
    try {
      await apiClient.duplicateDiagram(id);
      loadDiagrams(searchQuery);
      loadFolders();
    } catch (err: any) {
      if (err?.code === 'USER_SIGN_REQUIRED') {
        openUserSignModal(err.message);
        return;
      }
      showToast(err?.message || '复制失败', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiClient.deleteDiagram(id);
    } catch (err: any) {
      showToast(err?.message || '删除失败', 'error');
    }
    loadDiagrams(searchQuery);
    loadFolders();
  };

  const handleConfirmDelete = async () => {
    if (!deletingDiagram) return;
    const id = deletingDiagram.id;
    setDeletingDiagram(null);
    try {
      await apiClient.deleteDiagram(id);
    } catch (err: any) {
      showToast(err?.message || '删除失败', 'error');
    }
    loadDiagrams(searchQuery);
    loadFolders();
  };

  const handleCreateFolder = async (name: string) => {
    if (!requireUserSign('管理文件夹前，请先绑定或生成个人签名')) {
      throw new Error('请先绑定或生成个人签名');
    }
    try {
      const created = await apiClient.createFolder(name);
      setFolders((prev) => [...prev, created]);
      showToast(`已创建文件夹「${created.name}」`);
    } catch (err: any) {
      if (err?.code === 'USER_SIGN_REQUIRED') openUserSignModal(err.message);
      showToast(err?.message || '创建文件夹失败', 'error');
      throw err;
    }
  };

  const handleRenameFolder = async (id: string, name: string) => {
    if (!requireUserSign('管理文件夹前，请先绑定或生成个人签名')) {
      throw new Error('请先绑定或生成个人签名');
    }
    try {
      const updated = await apiClient.renameFolder(id, name);
      setFolders((prev) => prev.map((f) => (f.id === id ? { ...f, name: updated.name, updatedAt: updated.updatedAt } : f)));
      showToast(`已重命名为「${updated.name}」`);
    } catch (err: any) {
      if (err?.code === 'USER_SIGN_REQUIRED') openUserSignModal(err.message);
      showToast(err?.message || '重命名文件夹失败', 'error');
      throw err;
    }
  };

  const handleConfirmDeleteFolder = async () => {
    if (!deletingFolder) return;
    const target = deletingFolder;
    setDeletingFolder(null);
    try {
      await apiClient.deleteFolder(target.id);
      setFolders((prev) => prev.filter((f) => f.id !== target.id));
      setUncategorizedCount((prev) => prev + target.diagramCount);
      setDiagrams((prev) => prev.map((d) => (d.folderId === target.id ? { ...d, folderId: null } : d)));
      if (activeView === 'folder' && selectedFolderId === target.id) {
        setActiveView('all');
        setSelectedFolderId(null);
      }
      showToast(`已删除「${target.name}」，图表已归入未分类`);
      void loadFolders();
    } catch (err: any) {
      showToast(err?.message || '删除文件夹失败', 'error');
    }
  };

  const handleMoveDiagramToFolder = useCallback(async (diagramId: string, targetFolderId: string | null) => {
    const prevDiagram = diagrams.find((d) => d.id === diagramId);
    if (!prevDiagram) return;
    if (!isAdmin && prevDiagram.accessRole !== 'owner') return;
    const prevFolderId = prevDiagram.folderId ?? null;
    if (prevFolderId === targetFolderId) return;

    const targetFolderName = targetFolderId ? folders.find((f) => f.id === targetFolderId)?.name : '未分类';
    setDiagrams((prev) => prev.map((d) => (d.id === diagramId ? { ...d, folderId: targetFolderId } : d)));
    if (prevFolderId === null && targetFolderId !== null) setUncategorizedCount((prev) => Math.max(0, prev - 1));
    if (prevFolderId !== null && targetFolderId === null) setUncategorizedCount((prev) => prev + 1);
    setFolders((prev) =>
      prev.map((f) => {
        if (f.id === prevFolderId) return { ...f, diagramCount: Math.max(0, f.diagramCount - 1) };
        if (f.id === targetFolderId) return { ...f, diagramCount: f.diagramCount + 1 };
        return f;
      }),
    );

    try {
      await apiClient.moveDiagramToFolder(diagramId, targetFolderId);
      showToast(`已移入「${targetFolderName ?? '文件夹'}」`);
    } catch (err: any) {
      await Promise.all([loadDiagrams(searchQuery), loadFolders()]);
      showToast(err?.message || '移动流程图失败', 'error');
    }
  }, [diagrams, folders, isAdmin, showToast, loadDiagrams, loadFolders, searchQuery]);

  const handleOpenDiagram = (id: string) => {
    window.location.hash = `#/diagram/${id}`;
  };

  const handleSaveNickname = (name: string) => {
    const updated = saveUserNickname(name);
    setCurrentUser(updated);
  };

  const handleCreateFromTemplate = async (tpl: DiagramTemplate) => {
    if (creatingTemplateId) return;
    if (!requireUserSign('从模板创建前，请先绑定或生成个人签名')) return;
    try {
      setCreatingTemplateId(tpl.id);
      const created = await apiClient.createDiagram({
        title: tpl.title,
        description: tpl.description,
      });
      window.location.hash = `#/diagram/${created.id}?template=${encodeURIComponent(tpl.id)}`;
    } catch (err: any) {
      if (err?.code === 'USER_SIGN_REQUIRED') openUserSignModal(err.message);
      else showToast(err?.message || '从模板创建失败', 'error');
      setCreatingTemplateId(null);
    }
  };

  const recentDiagrams = useMemo(
    () => [...diagrams].sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)).slice(0, 8),
    [diagrams]
  );

  const selectedFolder = useMemo(
    () => (selectedFolderId ? folders.find((f) => f.id === selectedFolderId) ?? null : null),
    [folders, selectedFolderId],
  );

  const visibleDiagrams = useMemo(() => {
    if (activeView === 'mine') return mineDiagrams;
    if (activeView === 'recent') return recentDiagrams;
    if (activeView === 'uncategorized') return diagrams.filter((d) => !d.folderId);
    if (activeView === 'folder' && selectedFolderId) {
      return diagrams.filter((d) => d.folderId === selectedFolderId);
    }
    return diagrams;
  }, [activeView, mineDiagrams, recentDiagrams, diagrams, selectedFolderId]);

  const draggingDiagram = useMemo(
    () => (draggingDiagramId ? diagrams.find((d) => d.id === draggingDiagramId) ?? null : null),
    [draggingDiagramId, diagrams],
  );

  const resolveDropLabel = useCallback(
    (targetId: string | number | undefined) => {
      const resolved = resolveDropFolderId(targetId);
      if (!resolved.valid) return null;
      if (resolved.folderId === null) return '未分类';
      return folders.find((f) => f.id === resolved.folderId)?.name ?? '文件夹';
    },
    [folders],
  );

  const currentHeading = useMemo(() => {
    if (activeView === 'mine') return '我的流程图';
    if (activeView === 'recent') return '最近编辑';
    if (activeView === 'uncategorized') return '未分类';
    if (activeView === 'folder') return selectedFolder?.name ?? '文件夹';
    return '所有流程图';
  }, [activeView, selectedFolder]);

  const featuredTemplates = useMemo(() => {
    const buckets = TEMPLATE_CATEGORY_ORDER.map((cat) =>
      TEMPLATES_REGISTRY.filter((tpl) => tpl.category === cat)
    );
    const picked: DiagramTemplate[] = [];
    const seen = new Set<string>();
    let round = 0;
    while (picked.length < 6 && buckets.some((b) => round < b.length)) {
      for (const bucket of buckets) {
        const tpl = bucket[round];
        if (tpl && !seen.has(tpl.id)) {
          seen.add(tpl.id);
          picked.push(tpl);
          if (picked.length >= 6) break;
        }
      }
      round += 1;
    }
    return picked;
  }, []);

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return TEMPLATES_REGISTRY.filter((tpl) => {
      if (templateCategory !== 'all' && tpl.category !== templateCategory) return false;
      if (!q) return true;
      return tpl.title.toLowerCase().includes(q) || tpl.description.toLowerCase().includes(q);
    });
  }, [templateCategory, searchQuery]);

  return (
    <div
      className="min-h-screen flex flex-col transition-colors duration-150"
      style={{
        backgroundColor: 'var(--fs-bg)',
        color: 'var(--fs-text)',
      }}
    >
      <header
        className="h-16 border-b flex items-center sticky top-0 z-20 backdrop-blur-md"
        style={{
          backgroundColor: 'var(--fs-surface)',
          borderColor: 'var(--fs-border)',
        }}
      >
        <div
          className="md:w-60 xl:w-64 md:border-r md:px-5 px-3 shrink-0 h-full flex items-center gap-2.5"
          style={{ borderColor: 'var(--fs-border)' }}
        >
          <div
            onClick={triggerSecretAdmin}
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center font-bold text-white shadow-md bg-fs-primary shrink-0 select-none"
          >
            <BrandLogo className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold tracking-tight truncate">FlowStudio</h1>
            <p className="hidden sm:block text-xs -mt-0.5 text-[var(--fs-text-muted)] font-medium truncate">
              局域网协同流程图
            </p>
          </div>
        </div>

        <div className="flex-1 min-w-0 h-full px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex-1 min-w-0 max-w-xl relative">
            <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 text-[var(--fs-text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索流程图或模板..."
              className="w-full pl-8 sm:pl-9 pr-7 sm:pr-8 py-1.5 rounded-lg border text-sm outline-none transition-all focus:ring-2 focus:ring-fs-primary/20"
              style={{
                backgroundColor: 'var(--fs-bg)',
                borderColor: 'var(--fs-border)',
                color: 'var(--fs-text)',
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-[var(--fs-text-muted)] cursor-pointer"
                title="清除搜索"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={openAdminModal}
                aria-label="管理员模式"
                title="管理员模式"
                className="p-1.5 sm:p-2 rounded-lg border border-fs-primary/40 bg-fs-primary/10 text-fs-primary hover:bg-fs-primary/20 transition-colors cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'light' ? '切换暗色' : '切换亮色'}
              className="p-1.5 sm:p-2 rounded-lg border text-[var(--fs-text-muted)] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
              style={{ borderColor: 'var(--fs-border)' }}
            >
              {theme === 'light' ? <Moon className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> : <Sun className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setNicknameModalOpen(true)}
              className="flex items-center gap-1.5 px-2 py-1 sm:px-2.5 sm:py-1 rounded-lg border transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              style={{ borderColor: 'var(--fs-border)' }}
              title="点击修改昵称"
            >
              <div
                className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white shadow-xs shrink-0"
                style={{ backgroundColor: currentUser.color }}
              >
                {currentUser.nickname.slice(0, 1)}
              </div>
              <span className="hidden sm:inline text-sm font-medium max-w-[112px] truncate text-[var(--fs-text)]">
                {currentUser.nickname}
              </span>
            </button>

            <button
              type="button"
              onClick={() => openUserSignModal()}
              className={`relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                userSignRevoked || userSignInvalid
                  ? 'border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                  : userSign
                    ? 'border-[var(--fs-border)] text-[var(--fs-text)] hover:bg-black/5 dark:hover:bg-white/5'
                    : 'border-fs-primary/40 bg-fs-primary/10 text-fs-primary hover:bg-fs-primary/15'
              }`}
              title={userSign ? '管理我的个人签名' : '绑定或生成个人签名'}
            >
              <KeyRound className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="hidden md:inline max-w-[96px] truncate">
                {userSign ? userSignProfile?.label || '我的签名' : '绑定签名'}
              </span>
              {(userSignRevoked || userSignInvalid) && (
                <span className="w-2 h-2 rounded-full bg-rose-500 absolute -top-0.5 -right-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleOpenCreateModal}
              className="flex items-center gap-1.5 px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-lg text-sm font-medium text-white shadow-sm transition-transform active:scale-95 cursor-pointer bg-fs-primary hover:opacity-90"
            >
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span className="hidden sm:inline">新建流程图</span>
            </button>
          </div>
        </div>
      </header>

      <DragDropProvider
        onDragStart={(event) => {
          const sourceId = event.operation.source?.id;
          setDraggingDiagramId(sourceId !== undefined ? String(sourceId) : null);
          setHoveredDropLabel(null);
        }}
        onDragOver={(event) => {
          setHoveredDropLabel(resolveDropLabel(event.operation.target?.id));
        }}
        onDragEnd={(event) => {
          setDraggingDiagramId(null);
          setHoveredDropLabel(null);
          if (event.canceled || !event.operation.source || !event.operation.target) return;
          const resolved = resolveDropFolderId(event.operation.target.id);
          if (!resolved.valid) return;
          void handleMoveDiagramToFolder(String(event.operation.source.id), resolved.folderId);
        }}
      >
      <div className="flex-1 w-full flex flex-col md:flex-row">
        <aside
          className="md:w-60 xl:w-64 shrink-0 border-b md:border-b-0 md:border-r md:sticky md:top-16 md:h-[calc(100vh-4rem)] md:overflow-y-auto px-3 py-2.5 md:p-4 flex md:flex-col gap-1.5 overflow-x-auto"
          style={{
            backgroundColor: 'var(--fs-surface)',
            borderColor: 'var(--fs-border)',
          }}
        >
          {[
            { id: 'all' as const, label: '全部流程图', icon: FolderKanban, badge: String(diagrams.length) },
            { id: 'mine' as const, label: '我的流程图', icon: UserCheck, badge: String(mineDiagrams.length) },
            { id: 'recent' as const, label: '最近编辑', icon: Clock, badge: String(recentDiagrams.length) },
            { id: 'templates' as const, label: '模板库', icon: LayoutTemplate, badge: String(TEMPLATES_REGISTRY.length) },
            { id: 'ai-guide' as const, label: 'AI 接入说明', icon: Bot, badge: 'MCP' },
          ].map((nav) => {
            const Icon = nav.icon;
            const isActive = activeView === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => {
                  setActiveView(nav.id);
                  setSelectedFolderId(null);
                }}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer shrink-0 ${
                  isActive
                    ? 'bg-fs-primary/10 text-fs-primary font-semibold'
                    : 'text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{nav.label}</span>
                </span>
                <span
                  className={
                    nav.id === 'ai-guide'
                      ? 'px-1.5 py-0.5 rounded text-xs font-mono font-semibold bg-fs-primary/15 text-fs-primary'
                      : 'text-xs font-mono tabular-nums opacity-75'
                  }
                >
                  {nav.badge}
                </span>
              </button>
            );
          })}

          <FolderSidebar
            folders={folders}
            uncategorizedCount={uncategorizedCount}
            activeView={activeView}
            selectedFolderId={selectedFolderId}
            isDraggingAny={Boolean(draggingDiagramId)}
            onSelectUncategorized={() => {
              setActiveView('uncategorized');
              setSelectedFolderId(null);
            }}
            onSelectFolder={(folderId) => {
              setActiveView('folder');
              setSelectedFolderId(folderId);
            }}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onRequestDeleteFolder={(folder) => {
              if (!requireUserSign('删除文件夹前，请先绑定或生成个人签名')) return;
              setDeletingFolder(folder);
            }}
          />
        </aside>

        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 xl:px-10 py-6">
          {activeView === 'ai-guide' ? (
            <AiGuidePanel />
          ) : activeView === 'templates' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-xl font-semibold tracking-tight">模板库</h2>
                  <span className="text-sm text-[var(--fs-text-muted)] tabular-nums">
                    共 {filteredTemplates.length} 套模板
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['all', ...TEMPLATE_CATEGORY_ORDER] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setTemplateCategory(cat)}
                      className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                        templateCategory === cat
                          ? 'bg-fs-primary text-white'
                          : 'bg-[var(--fs-surface)] border border-[var(--fs-border)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)]'
                      }`}
                    >
                      {TEMPLATE_CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
              </div>

              {filteredTemplates.length === 0 ? (
                <div className="rounded-2xl border border-dashed p-12 text-center text-sm text-[var(--fs-text-muted)]" style={{ borderColor: 'var(--fs-border)' }}>
                  未找到匹配的模板
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(260px,1fr))] 2xl:grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-5">
                  {filteredTemplates.map((tpl) => (
                    <TemplateCard
                      key={tpl.id}
                      template={tpl}
                      categoryLabel={TEMPLATE_CATEGORY_LABELS[tpl.category]}
                      variant="default"
                      isCreating={creatingTemplateId === tpl.id}
                      disabled={Boolean(creatingTemplateId)}
                      onSelect={handleCreateFromTemplate}
                    />
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              {activeView === 'all' && !searchQuery && featuredTemplates.length > 0 && (
                <section className="mb-8">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--fs-text-muted)]">
                      <Sparkles className="w-4 h-4 text-fs-primary" />
                      <span>快速从模板开始</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveView('templates')}
                      className="inline-flex items-center gap-1 text-sm font-medium text-fs-primary hover:opacity-80 cursor-pointer"
                    >
                      <span>查看全部模板</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 min-[1920px]:grid-cols-6 gap-4">
                    {featuredTemplates.map((tpl, idx) => (
                      <div
                        key={tpl.id}
                        className={
                          idx === 4
                            ? 'hidden xl:block'
                            : idx === 5
                              ? 'hidden min-[1920px]:block'
                              : ''
                        }
                      >
                        <TemplateCard
                          template={tpl}
                          categoryLabel={TEMPLATE_CATEGORY_LABELS[tpl.category]}
                          variant="compact"
                          isCreating={creatingTemplateId === tpl.id}
                          disabled={Boolean(creatingTemplateId)}
                          className="w-full h-full"
                          onSelect={handleCreateFromTemplate}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <div className="flex items-center justify-between mb-5">
                <h2 className="text-xl font-semibold tracking-tight flex items-center gap-2">
                  {activeView === 'folder' && <Folder className="w-5 h-5 text-fs-primary" />}
                  <span>{currentHeading}</span>
                </h2>
                <span className="text-sm text-[var(--fs-text-muted)] tabular-nums">
                  共 {visibleDiagrams.length} 张图
                </span>
              </div>

              {loading ? (
                <div className="flex items-center justify-center h-64 text-sm text-[var(--fs-text-muted)]">
                  正在载入图表...
                </div>
              ) : visibleDiagrams.length === 0 ? (
                <div
                  className="rounded-2xl border border-dashed p-12 text-center flex flex-col items-center justify-center"
                  style={{ borderColor: 'var(--fs-border)' }}
                >
                  <div className="w-12 h-12 rounded-xl flex items-center justify-center bg-fs-primary/10 text-fs-primary mb-4">
                    <BrandLogo className="w-6 h-6" />
                  </div>
                  <h3 className="text-lg font-semibold mb-1">
                    {searchQuery
                      ? '未找到相关流程图'
                      : activeView === 'folder' || activeView === 'uncategorized'
                        ? '该分类下暂无流程图'
                        : '暂无流程图'}
                  </h3>
                  <p className="text-sm text-[var(--fs-text-muted)] mb-4 max-w-sm">
                    {searchQuery
                      ? `未找到与「${searchQuery}」相关的图表，可尝试更换关键词或清除搜索条件`
                      : activeView === 'folder' || activeView === 'uncategorized'
                        ? '可拖动任意流程图右上角标记归类到此，或点击新建流程图'
                        : '立即创建一个新图表，并与局域网内的同事一同实时协同绘制'}
                  </p>
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="px-4 py-2 rounded-lg text-sm font-medium border transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                      style={{
                        borderColor: 'var(--fs-border)',
                        backgroundColor: 'var(--fs-surface)',
                        color: 'var(--fs-text)',
                      }}
                    >
                      清除搜索条件
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleOpenCreateModal}
                      className="px-4 py-2 rounded-lg text-sm font-medium text-white shadow-sm bg-fs-primary hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      创建第一个流程图
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(260px,1fr))] 2xl:grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-5">
                  {visibleDiagrams.map((d) => (
                    <DiagramCard
                      key={d.id}
                      diagram={d}
                      folders={folders}
                      canManage={isAdmin || d.accessRole === 'owner'}
                      isOwner={d.accessRole === 'owner'}
                      onOpen={handleOpenDiagram}
                      onRenameTitle={handleInlineRename}
                      onDuplicate={handleDuplicate}
                      onDelete={handleDelete}
                      onRequestDelete={(diag) => setDeletingDiagram(diag)}
                      onMoveToFolder={isAdmin || d.accessRole === 'owner' ? handleMoveDiagramToFolder : undefined}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </main>
      </div>

      <DragOverlay
        dropAnimation={{ duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
        style={{ pointerEvents: 'none', zIndex: 60 }}
      >
        {() =>
          draggingDiagram ? (
            <div
              className="w-52 rounded-xl border p-2.5 shadow-2xl ring-2 ring-fs-primary/50 backdrop-blur-md rotate-[1.5deg] scale-[1.03] transition-transform"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--fs-surface) 94%, transparent)',
                borderColor: 'var(--fs-primary)',
                color: 'var(--fs-text)',
              }}
            >
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-md bg-fs-primary/15 text-fs-primary flex items-center justify-center shrink-0">
                  <GripVertical className="w-3.5 h-3.5" />
                </div>
                <span className="text-sm font-semibold truncate">{draggingDiagram.title}</span>
              </div>
              <div className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-fs-primary/12 text-fs-primary">
                <Folder className="w-3 h-3" />
                <span>{hoveredDropLabel ? `松手移入「${hoveredDropLabel}」` : '拖至左侧文件夹归类'}</span>
              </div>
            </div>
          ) : null
        }
      </DragOverlay>
      </DragDropProvider>

      <CreateDiagramModal
        isOpen={createModalOpen}
        onSave={handleCreate}
        onClose={() => setCreateModalOpen(false)}
      />

      <NicknameModal
        isOpen={nicknameModalOpen}
        currentUser={currentUser}
        onSave={handleSaveNickname}
        onClose={() => setNicknameModalOpen(false)}
      />

      {deletingDiagram && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs">
          <div
            className="w-full max-w-md mx-4 rounded-xl p-6 shadow-2xl border transition-all animate-in fade-in zoom-in-95 duration-150"
            style={{
              backgroundColor: 'var(--fs-surface)',
              borderColor: 'var(--fs-border)',
              color: 'var(--fs-text)',
            }}
          >
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950/60 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-lg font-semibold leading-6 mb-1">
                  删除流程图
                </h3>
                <p className="text-sm leading-relaxed text-[var(--fs-text-muted)]">
                  确定要永久删除流程图「<span className="font-semibold text-[var(--fs-text)]">{deletingDiagram.title}</span>」吗？此操作无法撤销，所有画布节点、连线与协同历史将被彻底清除。
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-5">
              <button
                type="button"
                onClick={() => setDeletingDiagram(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium border transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                style={{
                  borderColor: 'var(--fs-border)',
                  color: 'var(--fs-text-muted)',
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg text-sm font-medium text-white shadow-xs bg-rose-600 hover:bg-rose-700 transition-colors cursor-pointer"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}
      {deletingFolder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs">
          <div
            className="w-full max-w-md mx-4 rounded-xl p-6 shadow-2xl border transition-all animate-in fade-in zoom-in-95 duration-150"
            style={{
              backgroundColor: 'var(--fs-surface)',
              borderColor: 'var(--fs-border)',
              color: 'var(--fs-text)',
            }}
          >
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950/60 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-lg font-semibold leading-6 mb-1">删除文件夹</h3>
                <p className="text-sm leading-relaxed text-[var(--fs-text-muted)]">
                  确定要删除文件夹「<span className="font-semibold text-[var(--fs-text)]">{deletingFolder.name}</span>」吗？文件夹内的{' '}
                  <span className="font-semibold text-[var(--fs-text)]">{deletingFolder.diagramCount}</span> 张流程图不会被删除，将自动移至「未分类」。
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-5">
              <button
                type="button"
                onClick={() => setDeletingFolder(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium border transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                style={{
                  borderColor: 'var(--fs-border)',
                  color: 'var(--fs-text-muted)',
                }}
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteFolder}
                className="px-4 py-2 rounded-lg text-sm font-medium text-white shadow-xs bg-rose-600 hover:bg-rose-700 transition-colors cursor-pointer"
              >
                确认删除
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div
          className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl border text-sm font-medium shadow-xl backdrop-blur-md transition-all ${
            toast.type === 'error'
              ? 'bg-rose-600 text-white border-rose-500'
              : 'bg-[var(--fs-surface)] text-[var(--fs-text)] border-fs-primary/40'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
};
