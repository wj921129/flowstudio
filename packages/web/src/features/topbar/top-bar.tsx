/**
 * @fileoverview 顶部导航栏组件 (TopBar)
 * @description 48px 高度毛玻璃风格顶部导航栏，包含返回看板、可编辑图表标题、在线协作者头像、分享链接、统计徽标、导出菜单与主题切换
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ArrowLeft,
  Download,
  ChevronDown,
  Image,
  FileCode,
  FileJson,
  FileOutput,
  Globe,
  Check,
  Share2,
  Sparkles,
  History,
  Compass,
  Upload,
  Code2,
  Bot,
  Tv,
  Shield,
  Lock,
  KeyRound,
  RotateCcw,
  MoreHorizontal,
} from 'lucide-react';
import { DEFAULT_DIAGRAM_TITLE, parseDrawioXml, parseBpmnXml, diagramToBpmnXml } from '@flowstudio/shared';
import { useFlowStore } from '../../stores/flow-store';
import { useCommentsStore } from '../comments';
import { usePresentationStore } from '../presentation';
import { useCollaboration } from '../collaboration/collaboration-provider';
import {
  buildEditShareUrl,
  buildReadOnlyShareUrl,
  useAdminStore,
  useSecretTrigger,
  useUserSignStore,
} from '../auth';
import { BrandLogo } from '../../components/brand-logo';
import { ThemeToggle } from '../theme/theme-toggle';
import { Tooltip } from '../../components/tooltip';
import { sanitizeNodes, sanitizeEdges } from '../../lib/storage';
import { CollaboratorAvatars } from '../collaboration/collaborator-avatars';
import { apiClient } from '../../lib/api-client';
import { SaveStatusIndicator } from './save-status-indicator';
import { layoutDiagram } from '../canvas/layout/elk-layout';
import { SnapshotDrawer } from '../snapshot/snapshot-drawer';
import { MermaidDrawer } from '../mermaid/mermaid-drawer';
import { buildStandaloneHtml } from '../../lib/standalone-html';
import {
  exportToPng,
  exportToSvg,
  exportToJson,
  downloadFile,
  validateAndParseDiagramJson,
} from '../../lib/export-utils';

export interface TopBarProps {
  /** 当前图表 ID */
  diagramId?: string;
  /** 附加样式类名 */
  className?: string;
}

export const TopBar: React.FC<TopBarProps> = ({ diagramId, className = '' }) => {
  const nodeCount = useFlowStore((s) => s.nodes.length);
  const edgeCount = useFlowStore((s) => s.edges.length);
  const storeTitle = useFlowStore((s) => s.diagramTitle);
  const setDiagramTitle = useFlowStore((s) => s.setDiagramTitle);
  const setDiagramMeta = useFlowStore((s) => s.setDiagramMeta);
  const diagramEdgeRouting = useFlowStore((s) => s.diagramEdgeRouting);
  const setDiagram = useFlowStore((s) => s.setDiagram);
  const spotlightActive = useFlowStore((s) => s.spotlightActive);
  const toggleSpotlightMode = useFlowStore((s) => s.toggleSpotlightMode);
  const mermaidDrawerOpen = useFlowStore((s) => s.mermaidDrawerOpen);
  const setMermaidDrawerOpen = useFlowStore((s) => s.setMermaidDrawerOpen);
  const copilotOpen = useFlowStore((s) => s.copilotOpen);
  const setCopilotOpen = useFlowStore((s) => s.setCopilotOpen);

  const isReadOnly = usePresentationStore((s) => s.isReadOnly);
  const isUrlReadOnly = usePresentationStore((s) => s.isUrlReadOnly);
  const isWatermarkEnabled = usePresentationStore((s) => s.isWatermarkEnabled);
  const toggleWatermark = usePresentationStore((s) => s.toggleWatermark);
  const startPresentation = usePresentationStore((s) => s.startPresentation);
  const collab = useCollaboration();
  const isAdmin = useAdminStore((s) => s.isAdmin);
  const openAdminModal = useAdminStore((s) => s.openModal);
  const triggerSecretAdmin = useSecretTrigger(openAdminModal);
  const userSign = useUserSignStore((s) => s.userSign);
  const userSignProfile = useUserSignStore((s) => s.profile);
  const userSignRevoked = useUserSignStore((s) => s.isRevoked);
  const userSignInvalid = useUserSignStore((s) => s.isInvalid);
  const openUserSignModal = useUserSignStore((s) => s.openModal);
  const canManageDiagram = isAdmin || collab?.permissionRole === 'owner';

  const [editingTitle, setEditingTitle] = useState(storeTitle);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const isHistoryOpen = useFlowStore((s) => s.historyDrawerOpen);
  const setIsHistoryOpen = useFlowStore((s) => s.setHistoryDrawerOpen);
  const [isLayouting, setIsLayouting] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const isReviewDrawerOpen = useCommentsStore((s) => s.isReviewDrawerOpen);
  const setReviewDrawerOpen = useCommentsStore((s) => s.setReviewDrawerOpen);

  useEffect(() => {
    if (!copilotOpen) return;
    setMermaidDrawerOpen(false);
    setIsHistoryOpen(false);
    setReviewDrawerOpen(false);
  }, [copilotOpen, setMermaidDrawerOpen, setReviewDrawerOpen]);

  useEffect(() => {
    if (!mermaidDrawerOpen) return;
    setCopilotOpen(false);
    setIsHistoryOpen(false);
    setReviewDrawerOpen(false);
  }, [mermaidDrawerOpen, setCopilotOpen, setReviewDrawerOpen]);

  useEffect(() => {
    if (!isHistoryOpen) return;
    setCopilotOpen(false);
    setMermaidDrawerOpen(false);
    setReviewDrawerOpen(false);
  }, [isHistoryOpen, setCopilotOpen, setMermaidDrawerOpen, setReviewDrawerOpen]);

  useEffect(() => {
    if (!isReviewDrawerOpen) return;
    setCopilotOpen(false);
    setMermaidDrawerOpen(false);
    setIsHistoryOpen(false);
  }, [isReviewDrawerOpen, setCopilotOpen, setMermaidDrawerOpen]);

  const exportDropdownRef = useRef<HTMLDivElement>(null);
  const shareDropdownRef = useRef<HTMLDivElement>(null);
  const moreDropdownRef = useRef<HTMLDivElement>(null);
  const moreCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const jsonFileInputRef = useRef<HTMLInputElement>(null);
  const isEscapingRef = useRef(false);

  const openMoreMenu = useCallback(() => {
    if (moreCloseTimerRef.current) {
      clearTimeout(moreCloseTimerRef.current);
      moreCloseTimerRef.current = null;
    }
    setIsMoreOpen(true);
  }, []);

  const scheduleCloseMoreMenu = useCallback(() => {
    if (moreCloseTimerRef.current) {
      clearTimeout(moreCloseTimerRef.current);
    }
    moreCloseTimerRef.current = setTimeout(() => {
      moreCloseTimerRef.current = null;
      setIsMoreOpen(false);
    }, 120);
  }, []);

  // 当外部/远端 storeTitle 变化时同步更新编辑缓存
  useEffect(() => {
    setEditingTitle(storeTitle);
  }, [storeTitle]);

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setEditingTitle(e.target.value);
  };

  const handleTitleBlur = async () => {
    if (isReadOnly) return;
    if (isEscapingRef.current) {
      isEscapingRef.current = false;
      return;
    }
    const finalTitle = editingTitle.trim() || DEFAULT_DIAGRAM_TITLE;
    setEditingTitle(finalTitle);
    setDiagramTitle(finalTitle);

    if (diagramId) {
      try {
        await apiClient.updateDiagram(diagramId, { title: finalTitle });
      } catch (err) {
        console.error('[TopBar] 同步标题失败:', err);
        collab?.refreshPermission();
      }
    }
  };

  const handleTitleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      titleInputRef.current?.blur();
    } else if (e.key === 'Escape') {
      isEscapingRef.current = true;
      setEditingTitle(storeTitle);
      titleInputRef.current?.blur();
    }
  };

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 2500);
  }, []);

  const handleCopyEditLink = async () => {
    if (!diagramId || !collab?.editSign) return;
    try {
      await navigator.clipboard.writeText(buildEditShareUrl(diagramId, collab.editSign));
      showToast('已复制可编辑授权链接');
      setIsShareOpen(false);
    } catch {
      showToast('复制失败，请检查浏览器剪贴板权限');
    }
  };

  const handleCopyReadOnlyLink = async () => {
    if (!diagramId) return;
    try {
      await navigator.clipboard.writeText(buildReadOnlyShareUrl(diagramId));
      showToast('已复制只读分享链接');
      setIsShareOpen(false);
    } catch {
      showToast('复制失败，请检查浏览器剪贴板权限');
    }
  };

  const handleRotateSign = async () => {
    if (!collab?.canEdit) return;
    const isFirstSign = !collab.hasSign;
    const ok = isFirstSign
      ? true
      : window.confirm('重置后此前发出的所有可编辑链接将立即失效，在线协作者将降级为只读。确定重置吗？');
    if (!ok) return;
    try {
      await collab.rotateSign();
      showToast(isFirstSign ? '已生成编辑签名' : '已重置编辑签名，旧链接已失效');
      setIsShareOpen(false);
    } catch (err: any) {
      showToast(err?.message || '操作失败');
    }
  };

  const handleAutoLayout = async (mode: 'circuit' | 'layered' | 'tree' = 'layered', direction?: 'DOWN' | 'RIGHT') => {
    const { nodes, edges } = useFlowStore.getState();
    if (nodes.length === 0 || isLayouting) return;
    try {
      setIsLayouting(true);
      const res = await layoutDiagram(nodes, edges, { mode, ...(direction ? { direction } : {}), ...(diagramEdgeRouting ? { edgeRouting: diagramEdgeRouting } : {}) });
      setDiagram(res.nodes, res.edges);
      const hasPoolOrLane = nodes.some((n) => n.type === 'pool' || n.type === 'lane');
      if (!hasPoolOrLane) {
        if (mode === 'circuit') {
          setDiagramMeta({ paradigm: 'circuit-flow', orientation: direction === 'RIGHT' ? 'horizontal' : 'vertical' });
        } else if (mode === 'tree') {
          setDiagramMeta({ paradigm: 'tree', orientation: 'vertical' });
        }
      }
      showToast(mode === 'circuit' ? '电路流排版已完成' : mode === 'tree' ? '树状排版已完成' : '自动排版已完成');
    } catch (err) {
      console.error('[TopBar] 自动排版失败:', err);
      showToast('自动排版异常，已保留原样');
    } finally {
      setIsLayouting(false);
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isReadOnly) {
      showToast('当前处于只读安全模式，禁止导入修改画布');
      e.target.value = '';
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = event.target?.result as string;
      const lowerName = file.name.toLowerCase();

      try {
        if (lowerName.endsWith('.drawio') || /<mxfile|<mxGraphModel/i.test(content)) {
          const res = await parseDrawioXml(content);
          const { nodes } = useFlowStore.getState();
          if (nodes.length > 0) {
            const ok = window.confirm(
              `当前画布已有 ${nodes.length} 个节点。\n点击「确定」将覆盖当前画布内容；点击「取消」中止操作。`
            );
            if (!ok) return;
          }
          setDiagram(res.nodes, res.edges);
          showToast(`已成功从 Draw.io 导入 ${res.nodes.length} 个节点`);
          return;
        }

        if (lowerName.endsWith('.bpmn') || (/<(?:bpmn:)?definitions/i.test(content) && /<process/i.test(content))) {
          const res = parseBpmnXml(content);
          const { nodes } = useFlowStore.getState();
          if (nodes.length > 0) {
            const ok = window.confirm(
              `当前画布已有 ${nodes.length} 个节点。\n点击「确定」将覆盖当前画布内容；点击「取消」中止操作。`
            );
            if (!ok) return;
          }
          setDiagram(res.nodes, res.edges);
          showToast(`已成功从 BPMN 导入 ${res.nodes.length} 个节点`);
          return;
        }

        const res = validateAndParseDiagramJson(content);
        if (res.success) {
          const { nodes } = useFlowStore.getState();
          if (nodes.length > 0) {
            const ok = window.confirm(
              `当前画布已有 ${nodes.length} 个节点。\n点击「确定」将覆盖当前画布内容并导入；点击「取消」中止操作。`
            );
            if (!ok) return;
          }

          setDiagram(res.nodes || [], res.edges || []);
          if (res.title) {
            setDiagramTitle(res.title);
          }
          showToast('已成功导入图表工程');
          return;
        }

        showToast(res.error || '未识别的文件格式，仅支持 JSON / Draw.io / BPMN 2.0');
      } catch (err: any) {
        showToast(`导入失败: ${err?.message || '文件解析错误'}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        exportDropdownRef.current &&
        !exportDropdownRef.current.contains(event.target as Node)
      ) {
        setIsExportOpen(false);
      }
      if (
        shareDropdownRef.current &&
        !shareDropdownRef.current.contains(event.target as Node)
      ) {
        setIsShareOpen(false);
      }
      if (
        moreDropdownRef.current &&
        !moreDropdownRef.current.contains(event.target as Node)
      ) {
        setIsMoreOpen(false);
      }
    };

    if (isExportOpen || isShareOpen || isMoreOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isExportOpen, isShareOpen, isMoreOpen]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      if (moreCloseTimerRef.current) {
        clearTimeout(moreCloseTimerRef.current);
      }
    };
  }, []);

  const handleExport = async (format: 'png' | 'svg' | 'json' | 'bpmn' | 'html') => {
    setIsExportOpen(false);
    const { nodes, edges } = useFlowStore.getState();

    try {
      if (format === 'json') {
        exportToJson(nodes, edges, storeTitle);
        showToast('已成功导出 JSON 图表文件');
      } else if (format === 'svg') {
        exportToSvg(nodes, edges, storeTitle);
        showToast('已成功导出无损矢量 SVG');
      } else if (format === 'png') {
        showToast('正在生成 Retina 超清 PNG...');
        await exportToPng(nodes, edges, storeTitle, 2);
        showToast('已成功导出高清 PNG 图片');
      } else if (format === 'bpmn') {
        const xml = diagramToBpmnXml(nodes, edges, storeTitle);
        downloadFile(`${storeTitle || 'diagram'}.bpmn`, xml, 'application/xml');
        showToast('已成功导出 BPMN 2.0 规范 XML');
      } else if (format === 'html') {
        const html = buildStandaloneHtml(nodes, edges, storeTitle);
        downloadFile(`${storeTitle || 'diagram'}.html`, html, 'text/html');
        showToast('已成功导出单文件交互式离线 HTML');
      }
    } catch (error: any) {
      console.error('[TopBar] 导出失败:', error);
      showToast(`导出失败: ${error?.message || '请检查浏览器下载权限'}`);
    }
  };

  return (
    <header
      className={`h-12 border-b border-fs-border bg-fs-surface/95 px-4 flex items-center justify-between gap-2 select-none z-50 shrink-0 ${className}`}
    >
      {/* 左侧：返回图列表 + 分隔线 + 可编辑图表标题 */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 overflow-hidden">
        <div
          onClick={triggerSecretAdmin}
          className="flex items-center justify-center w-6 h-6 rounded-md bg-fs-primary/10 text-fs-primary shrink-0 select-none"
        >
          <BrandLogo className="w-3.5 h-3.5" />
        </div>
        <button
          type="button"
          onClick={() => {
            window.location.hash = '#/';
          }}
          className="flex items-center gap-1.5 px-2 py-1 rounded-lg border border-fs-border bg-fs-surface text-fs-text-muted hover:text-fs-text hover:bg-fs-bg transition-colors cursor-pointer text-xs font-medium shrink-0"
          title="返回图表列表"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">图表列表</span>
        </button>

        <div className="h-4 w-px bg-fs-border shrink-0" />

        <div className="relative flex items-center gap-2 min-w-0 flex-1">
          <input
            ref={titleInputRef}
            type="text"
            readOnly={isReadOnly}
            disabled={isReadOnly}
            value={editingTitle}
            onChange={handleTitleChange}
            onBlur={handleTitleBlur}
            onKeyDown={handleTitleKeyDown}
            aria-label="图表标题"
            placeholder={DEFAULT_DIAGRAM_TITLE}
            className={`px-2 py-0.5 text-xs sm:text-sm font-medium rounded-md bg-transparent min-w-0 flex-1 max-w-[80px] sm:max-w-[140px] md:max-w-[180px] lg:max-w-[260px] truncate transition-colors ${
              isReadOnly
                ? 'cursor-default text-fs-text opacity-90 border border-transparent'
                : 'hover:bg-fs-bg/60 focus:bg-fs-surface border border-transparent hover:border-fs-border focus:border-fs-primary focus:outline-none focus:ring-1 focus:ring-fs-primary text-fs-text'
            }`}
          />
          {isReadOnly && (
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 font-medium select-none whitespace-nowrap shrink-0">
              <Lock className="w-3 h-3 shrink-0" />
              <span className="hidden md:inline">{isUrlReadOnly ? '只读模式' : '仅可查看'}</span>
            </span>
          )}

          <SaveStatusIndicator
            diagramId={diagramId}
            isReadOnly={isReadOnly}
            onToast={showToast}
          />
        </div>
      </div>

      <div className="flex items-center gap-1.5 lg:gap-2 xl:gap-2.5 shrink-0">
        <button
          type="button"
          onClick={() => openUserSignModal()}
          title={userSign ? '管理我的个人签名' : '绑定或生成个人签名'}
          className={`relative inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
            userSignRevoked || userSignInvalid
              ? 'border-rose-500/50 bg-rose-500/10 text-rose-600 dark:text-rose-400'
              : userSign
                ? 'border-fs-border bg-fs-surface text-fs-text hover:bg-fs-bg'
                : 'border-fs-primary/40 bg-fs-primary/10 text-fs-primary hover:bg-fs-primary/15'
          }`}
        >
          <KeyRound className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden lg:inline max-w-[76px] truncate">
            {userSign ? userSignProfile?.label || '我的签名' : '绑定签名'}
          </span>
          {(userSignRevoked || userSignInvalid) && (
            <span className="w-2 h-2 rounded-full bg-rose-500 absolute -top-0.5 -right-0.5" />
          )}
        </button>

        {isAdmin && (
          <button
            type="button"
            onClick={openAdminModal}
            aria-label="管理员模式"
            title="管理员模式"
            className="inline-flex items-center justify-center w-7 h-7 rounded-lg border border-fs-primary/40 bg-fs-primary/10 text-fs-primary hover:bg-fs-primary/20 transition-colors cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5" />
          </button>
        )}
        <CollaboratorAvatars />

        <div className="relative" ref={shareDropdownRef}>
          <Tooltip label="分享协作或只读链接" placement="bottom">
            <button
              type="button"
              onClick={() => setIsShareOpen(!isShareOpen)}
              aria-label="分享协作或只读链接"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border bg-fs-primary text-white border-fs-primary hover:opacity-90 transition-opacity cursor-pointer shadow-xs"
            >
              <Share2 className="w-3.5 h-3.5 text-white" />
              <span className="hidden sm:inline">分享</span>
              <ChevronDown className={`w-3 h-3 text-white/80 transition-transform duration-150 ${isShareOpen ? 'rotate-180' : ''}`} />
            </button>
          </Tooltip>

          {isShareOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-56 rounded-xl border border-fs-border bg-fs-surface shadow-xl py-1.5 z-50 text-xs animate-in fade-in zoom-in-95 duration-100 select-text">
              <div className="px-3 py-1 text-[11px] font-medium text-fs-text-muted border-b border-fs-border mb-1">
                分享此图表
              </div>
              <button
                type="button"
                onClick={handleCopyReadOnlyLink}
                className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-fs-bg transition-colors cursor-pointer text-fs-text"
              >
                <div className="flex flex-col">
                  <span className="font-semibold text-xs">复制只读链接</span>
                  <span className="text-[10px] text-fs-text-muted">默认仅允许查看，无写权限</span>
                </div>
                <Lock className="w-3.5 h-3.5 text-fs-text-muted" />
              </button>
              {collab?.canEdit && (
                <>
                  <button
                    type="button"
                    disabled={!collab.editSign}
                    onClick={handleCopyEditLink}
                    className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-fs-bg transition-colors cursor-pointer text-fs-text disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <div className="flex flex-col">
                      <span className="font-semibold text-xs text-fs-primary">复制可编辑链接</span>
                      <span className="text-[10px] text-fs-text-muted">
                        {collab.editSign ? '含签名，授权对方协作编辑' : '旧图尚未生成签名'}
                      </span>
                    </div>
                    <KeyRound className="w-3.5 h-3.5 text-fs-primary" />
                  </button>
                  {canManageDiagram && (
                    <>
                      <div className="h-px bg-fs-border my-1" />
                      <button
                        type="button"
                        onClick={handleRotateSign}
                        className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-fs-bg transition-colors cursor-pointer text-amber-600 dark:text-amber-400"
                      >
                        <div className="flex flex-col">
                          <span className="font-semibold text-xs">
                            {collab.hasSign ? '重置分享链接' : '生成分享签名'}
                          </span>
                          <span className="text-[10px] text-fs-text-muted">
                            {collab.hasSign ? '收回临时链接，不影响个人签名' : '为旧图启用协作分享链接'}
                          </span>
                        </div>
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <Tooltip label="全屏演讲演示" placement="bottom">
          <button
            type="button"
            onClick={() => startPresentation(useFlowStore.getState().nodes)}
            disabled={nodeCount === 0}
            aria-label="开启全屏演讲演示模式"
            className="inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1 text-xs font-medium rounded-lg border border-fs-border bg-fs-surface text-fs-text hover:bg-fs-bg transition-colors cursor-pointer shadow-xs disabled:opacity-50"
          >
            <Tv className="w-3.5 h-3.5 text-fs-text-muted" />
            <span className="hidden lg:inline">演示</span>
          </button>
        </Tooltip>

        {!isReadOnly && (
          <Tooltip label="AI Copilot" shortcut="Ctrl+J" placement="bottom">
            <button
              type="button"
              onClick={() => setCopilotOpen(!copilotOpen)}
              aria-label="打开画布内置 AI Copilot 对话交互面板"
              className={`inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer shadow-xs ${
                copilotOpen
                  ? 'bg-purple-600 text-white border-purple-600 shadow-purple-500/20'
                  : 'border-fs-border bg-fs-surface text-fs-text hover:bg-fs-bg hover:border-purple-500/50'
              }`}
            >
              <Bot className={`w-3.5 h-3.5 ${copilotOpen ? 'text-white' : 'text-fs-text-muted'}`} />
              <span className="hidden xl:inline">AI Copilot</span>
            </button>
          </Tooltip>
        )}

        {/* 导出菜单 */}
        <div className="relative" ref={exportDropdownRef}>
          <Tooltip label="导出或导入图表" placement="bottom">
            <button
              type="button"
              onClick={() => setIsExportOpen(!isExportOpen)}
              aria-expanded={isExportOpen}
              aria-haspopup="true"
              aria-label="导出或导入图表"
              className="inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1 text-xs font-medium rounded-lg border border-fs-border bg-fs-surface text-fs-text hover:bg-fs-bg hover:border-fs-primary/50 transition-colors cursor-pointer shadow-xs"
            >
              <Download className="w-3.5 h-3.5 text-fs-text-muted" />
              <span className="hidden sm:inline">导出</span>
              <ChevronDown
                className={`w-3 h-3 text-fs-text-muted transition-transform duration-150 ${
                  isExportOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
          </Tooltip>

          {isExportOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-48 rounded-xl border border-fs-border bg-fs-surface shadow-lg py-1.5 z-50 text-xs animate-in fade-in zoom-in-95 duration-100">
              <div className="px-3 py-1 text-[11px] font-medium text-fs-text-muted border-b border-fs-border mb-1">
                导出图表格式
              </div>
              <button
                type="button"
                onClick={() => handleExport('png')}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
              >
                <Image className="w-4 h-4 text-fs-text-muted shrink-0" />
                <div className="flex flex-col">
                  <span className="font-medium">导出为 PNG</span>
                  <span className="text-[10px] text-fs-text-muted">高分辨率位图图片</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => handleExport('svg')}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
              >
                <FileCode className="w-4 h-4 text-fs-text-muted shrink-0" />
                <div className="flex flex-col">
                  <span className="font-medium">导出为 SVG</span>
                  <span className="text-[10px] text-fs-text-muted">无损矢量图形文件</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => handleExport('json')}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
              >
                <FileJson className="w-4 h-4 text-fs-text-muted shrink-0" />
                <div className="flex flex-col">
                  <span className="font-medium">导出为 JSON</span>
                  <span className="text-[10px] text-fs-text-muted">完整画布工程文件</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => handleExport('bpmn')}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
              >
                <FileOutput className="w-4 h-4 text-fs-text-muted shrink-0" />
                <div className="flex flex-col">
                  <span className="font-medium">导出为 BPMN 2.0</span>
                  <span className="text-[10px] text-fs-text-muted">标准流程建模 XML</span>
                </div>
              </button>
              <button
                type="button"
                onClick={() => handleExport('html')}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
              >
                <Globe className="w-4 h-4 text-fs-text-muted shrink-0" />
                <div className="flex flex-col">
                  <span className="font-medium">导出离线 HTML</span>
                  <span className="text-[10px] text-fs-text-muted">单文件交互式独立查看</span>
                </div>
              </button>

              {/* 导入外部图表（只读模式下隐藏） */}
              {!isReadOnly && (
                <>
                  <div className="h-px bg-fs-border my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      setIsExportOpen(false);
                      jsonFileInputRef.current?.click();
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-fs-primary shrink-0" />
                    <div className="flex flex-col">
                      <span className="font-medium text-fs-primary">导入外部图表</span>
                      <span className="text-[10px] text-fs-text-muted">支持 JSON / Draw.io / BPMN</span>
                    </div>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* 隐藏的文件选择器 */}
        <input
          ref={jsonFileInputRef}
          type="file"
          accept=".json,.drawio,.bpmn,.xml"
          className="hidden"
          onChange={handleImportFile}
        />

        <div
          className="relative"
          ref={moreDropdownRef}
          onMouseEnter={openMoreMenu}
          onMouseLeave={scheduleCloseMoreMenu}
        >
          {(() => {
            const moreBtn = (
              <button
                type="button"
                onClick={() => setIsMoreOpen((v) => !v)}
                aria-label="更多功能"
                aria-expanded={isMoreOpen}
                aria-haspopup="true"
                className="relative inline-flex items-center justify-center p-1.5 text-xs font-medium rounded-lg border border-fs-border bg-fs-surface text-fs-text-muted hover:text-fs-text hover:bg-fs-bg transition-colors cursor-pointer shadow-xs"
              >
                <MoreHorizontal className="w-4 h-4" />
                {(spotlightActive || isWatermarkEnabled || mermaidDrawerOpen || isHistoryOpen) && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-fs-primary" />
                )}
              </button>
            );
            return isMoreOpen ? moreBtn : (
              <Tooltip label="更多功能" placement="bottom">
                {moreBtn}
              </Tooltip>
            );
          })()}

          {isMoreOpen && (
            <div className="absolute right-0 top-full pt-1.5 z-50">
              <div className="w-56 rounded-xl border border-fs-border bg-fs-surface shadow-lg py-1.5 text-xs animate-in fade-in zoom-in-95 duration-100">
              <button
                type="button"
                onClick={() => {
                  toggleSpotlightMode();
                  setIsMoreOpen(false);
                }}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Compass className="w-4 h-4 text-fs-text-muted shrink-0" />
                  <div className="flex flex-col min-w-0">
                    <span className="font-medium">链路走查</span>
                    <span className="text-[10px] text-fs-text-muted truncate">高亮连通链路与上下游</span>
                  </div>
                </div>
                {spotlightActive && <Check className="w-3.5 h-3.5 text-fs-primary shrink-0" />}
              </button>

              {!isReadOnly && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreOpen(false);
                      handleAutoLayout('circuit', 'DOWN');
                    }}
                    disabled={isLayouting || nodeCount === 0}
                    className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Sparkles className={`w-4 h-4 text-fs-primary shrink-0 ${isLayouting ? 'animate-spin' : ''}`} />
                    <div className="flex flex-col">
                      <span className="font-medium">电路流排版（纵）</span>
                      <span className="text-[10px] text-fs-text-muted">入口出口共轴、分支对称汇合</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreOpen(false);
                      handleAutoLayout('circuit', 'RIGHT');
                    }}
                    disabled={isLayouting || nodeCount === 0}
                    className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Sparkles className={`w-4 h-4 text-fs-primary shrink-0 ${isLayouting ? 'animate-spin' : ''}`} />
                    <div className="flex flex-col">
                      <span className="font-medium">电路流排版（横）</span>
                      <span className="text-[10px] text-fs-text-muted">自左向右电路式控制流排版</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreOpen(false);
                      handleAutoLayout('layered');
                    }}
                    disabled={isLayouting || nodeCount === 0}
                    className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Sparkles className={`w-4 h-4 text-fs-text-muted shrink-0 ${isLayouting ? 'animate-spin' : ''}`} />
                    <div className="flex flex-col">
                      <span className="font-medium">{isLayouting ? '排版中...' : '自动排版'}</span>
                      <span className="text-[10px] text-fs-text-muted">整图与泳道自动正交排版</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreOpen(false);
                      handleAutoLayout('tree');
                    }}
                    disabled={isLayouting || nodeCount === 0}
                    className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Sparkles className={`w-4 h-4 text-fs-text-muted shrink-0 ${isLayouting ? 'animate-spin' : ''}`} />
                    <div className="flex flex-col">
                      <span className="font-medium">树状排版（自上而下）</span>
                      <span className="text-[10px] text-fs-text-muted">从上到下对称展开树与汇聚节点</span>
                    </div>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setMermaidDrawerOpen(!mermaidDrawerOpen);
                  setIsMoreOpen(false);
                }}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Code2 className="w-4 h-4 text-fs-text-muted shrink-0" />
                  <div className="flex flex-col min-w-0">
                    <span className="font-medium">Mermaid 代码</span>
                    <span className="text-[10px] text-fs-text-muted truncate">语义双向同频编辑</span>
                  </div>
                </div>
                {mermaidDrawerOpen && <Check className="w-3.5 h-3.5 text-fs-primary shrink-0" />}
              </button>

              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => {
                    setIsHistoryOpen(!isHistoryOpen);
                    setIsMoreOpen(false);
                  }}
                  aria-expanded={isHistoryOpen}
                  aria-label="历史版本"
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <History className="w-4 h-4 text-fs-text-muted shrink-0" />
                    <div className="flex flex-col min-w-0">
                      <span className="font-medium">历史版本</span>
                      <span className="text-[10px] text-fs-text-muted truncate">快照与无损差异恢复</span>
                    </div>
                  </div>
                  {isHistoryOpen && <Check className="w-3.5 h-3.5 text-fs-primary shrink-0" />}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  toggleWatermark();
                  setIsMoreOpen(false);
                }}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-fs-text hover:bg-fs-bg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Shield className="w-4 h-4 text-fs-text-muted shrink-0" />
                  <div className="flex flex-col min-w-0">
                    <span className="font-medium">防泄密水印</span>
                    <span className="text-[10px] text-fs-text-muted truncate">画布动态安全水印</span>
                  </div>
                </div>
                {isWatermarkEnabled && <Check className="w-3.5 h-3.5 text-fs-primary shrink-0" />}
              </button>

              <div className="h-px bg-fs-border my-1" />
              <div className="px-3 py-1.5 text-[11px] text-fs-text-muted select-none">
                {nodeCount} 节点 · {edgeCount} 连线
              </div>
              </div>
            </div>
          )}
        </div>

        <div className="h-4 w-px bg-fs-border" />

        <Tooltip label="切换亮/暗主题" placement="bottom">
          <ThemeToggle />
        </Tooltip>
      </div>

      {/* 悬浮 Toast 提示 */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-14 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-fs-surface text-fs-text border border-fs-border shadow-lg text-xs font-medium animate-in fade-in slide-in-from-top-2 duration-200 select-none"
        >
          <Check className="w-3.5 h-3.5 text-fs-primary shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* 历史版本快照抽屉 */}
      <SnapshotDrawer
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        diagramId={diagramId}
        onToast={showToast}
      />

      {/* Mermaid 语义双向同频抽屉 */}
      <MermaidDrawer
        isOpen={mermaidDrawerOpen}
        onClose={() => setMermaidDrawerOpen(false)}
      />
    </header>
  );
};
