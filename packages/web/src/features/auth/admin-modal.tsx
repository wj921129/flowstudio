import React, { useCallback, useEffect, useState } from 'react';
import type { AdminSignatureItem } from '@flowstudio/shared';
import { Shield, X, LogOut, KeyRound, Plus, Copy, Check, Ban, RotateCcw } from 'lucide-react';
import { apiClient } from '../../lib/api-client.js';
import { useAdminStore } from './admin-store.js';
import { useUserSignStore } from './user-sign-store.js';

export const AdminModal: React.FC = () => {
  const isAdmin = useAdminStore((s) => s.isAdmin);
  const expiresAt = useAdminStore((s) => s.expiresAt);
  const isModalOpen = useAdminStore((s) => s.isModalOpen);
  const openModal = useAdminStore((s) => s.openModal);
  const closeModal = useAdminStore((s) => s.closeModal);
  const login = useAdminStore((s) => s.login);
  const logout = useAdminStore((s) => s.logout);
  const verifySession = useAdminStore((s) => s.verifySession);

  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [signatures, setSignatures] = useState<AdminSignatureItem[]>([]);
  const [sigLoading, setSigLoading] = useState(false);
  const [issueLabel, setIssueLabel] = useState('');
  const [issuedSign, setIssuedSign] = useState<string | null>(null);
  const [copiedIssued, setCopiedIssued] = useState(false);
  const [sigError, setSigError] = useState<string | null>(null);

  const loadSignatures = useCallback(async () => {
    setSigLoading(true);
    setSigError(null);
    try {
      setSignatures(await apiClient.listAdminSignatures());
    } catch (err: any) {
      setSigError(err?.message || '加载签名列表失败');
    } finally {
      setSigLoading(false);
    }
  }, []);

  useEffect(() => {
    verifySession();
  }, [verifySession]);

  useEffect(() => {
    if (isModalOpen && isAdmin) {
      void loadSignatures();
    }
  }, [isModalOpen, isAdmin, loadSignatures]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        if (useAdminStore.getState().isModalOpen) closeModal();
        else openModal();
      } else if (e.key === 'Escape' && useAdminStore.getState().isModalOpen) {
        closeModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [openModal, closeModal]);

  useEffect(() => {
    if (isModalOpen) {
      setPassword('');
      setError(null);
      setIssueLabel('');
      setIssuedSign(null);
      setCopiedIssued(false);
      setSigError(null);
    }
  }, [isModalOpen]);

  if (!isModalOpen) return null;

  const handleAdminIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigError(null);
    try {
      const res = await apiClient.adminIssueUserSignature(issueLabel.trim() || undefined);
      setIssuedSign(res.sign);
      setIssueLabel('');
      await loadSignatures();
    } catch (err: any) {
      setSigError(err?.message || '派发签名失败');
    }
  };

  const handleToggleStatus = async (item: AdminSignatureItem) => {
    setSigError(null);
    try {
      if (item.status === 'active') await apiClient.revokeUserSignature(item.id);
      else await apiClient.restoreUserSignature(item.id);
      await loadSignatures();
      const wasValid = useUserSignStore.getState().isVerified;
      const nextValid = await useUserSignStore.getState().verifySign();
      if (wasValid !== nextValid) {
        useUserSignStore.setState((s) => ({ authVersion: s.authVersion + 1 }));
      }
    } catch (err: any) {
      setSigError(err?.message || '操作失败');
    }
  };

  const handleCopyIssued = async () => {
    if (!issuedSign) return;
    try {
      await navigator.clipboard.writeText(issuedSign);
      setCopiedIssued(true);
      window.setTimeout(() => setCopiedIssued(false), 1800);
    } catch {}
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || submitting) return;
    setSubmitting(true);
    setError(null);
    const res = await login(password);
    setSubmitting(false);
    if (res.ok) {
      setPassword('');
      closeModal();
    } else {
      setError(res.error);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-xs"
      onClick={closeModal}
    >
      <div
        className={`w-full ${isAdmin ? 'max-w-xl' : 'max-w-sm'} mx-4 rounded-xl p-5 shadow-2xl border max-h-[85vh] overflow-y-auto`}
        style={{
          backgroundColor: 'var(--fs-surface)',
          borderColor: 'var(--fs-border)',
          color: 'var(--fs-text)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-fs-primary" />
            <h3 className="text-sm font-semibold">
              {isAdmin ? '管理员模式' : '权限校验'}
            </h3>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="p-1 rounded-md text-[var(--fs-text-muted)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isAdmin ? (
          <div className="space-y-4 text-xs">
            <p className="text-[var(--fs-text-muted)] leading-5">
              当前已处于超级管理员模式，可编辑任意图表并管理全平台个人签名。
              {expiresAt && (
                <span className="block mt-1">
                  会话到期：{new Date(expiresAt).toLocaleString('zh-CN')}
                </span>
              )}
            </p>

            <div className="pt-3 border-t space-y-3" style={{ borderColor: 'var(--fs-border)' }}>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-xs">
                  <KeyRound className="w-3.5 h-3.5 text-fs-primary" />
                  <span>个人签名管理（{signatures.length}）</span>
                </span>
              </div>
              <form onSubmit={handleAdminIssue} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={40}
                  value={issueLabel}
                  onChange={(e) => setIssueLabel(e.target.value)}
                  placeholder="备注名（可选，如张三）"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border text-xs outline-none focus:ring-2 focus:ring-fs-primary/25"
                  style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)', color: 'var(--fs-text)' }}
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-fs-primary text-white text-xs font-medium cursor-pointer hover:opacity-90 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>派发新签名</span>
                </button>
              </form>

              {issuedSign && (
                <div
                  className="rounded-lg border border-emerald-500/35 bg-emerald-500/8 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <code className="font-mono text-[11px] break-all text-emerald-700 dark:text-emerald-300 select-all">{issuedSign}</code>
                  <button
                    type="button"
                    onClick={handleCopyIssued}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 cursor-pointer shrink-0"
                  >
                    {copiedIssued ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedIssued ? '已复制' : '复制'}</span>
                  </button>
                </div>
              )}

              {sigError && <p className="text-xs text-rose-500">{sigError}</p>}

              <div className="rounded-lg border overflow-hidden" style={{ borderColor: 'var(--fs-border)' }}>
                {sigLoading ? (
                  <div className="p-4 text-center text-[var(--fs-text-muted)]">加载中...</div>
                ) : signatures.length === 0 ? (
                  <div className="p-4 text-center text-[var(--fs-text-muted)]">暂无已派发签名</div>
                ) : (
                  <div className="divide-y max-h-56 overflow-y-auto" style={{ borderColor: 'var(--fs-border)' }}>
                    {signatures.map((item) => (
                      <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2" style={{ borderColor: 'var(--fs-border)' }}>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-medium truncate">{item.label || '未命名'}</span>
                            <span className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 text-[10px] text-[var(--fs-text-muted)]">
                              {item.source === 'admin' ? '派发' : '自助'}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                item.status === 'active'
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {item.status === 'active' ? '有效' : '已吊销'}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-[var(--fs-text-muted)] truncate">
                            {item.signPrefix} · {item.diagramCount} 张图
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(item)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer shrink-0 ${
                            item.status === 'active'
                              ? 'border-rose-500/40 text-rose-600 hover:bg-rose-500/10'
                              : 'border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10'
                          }`}
                        >
                          {item.status === 'active' ? <Ban className="w-3 h-3" /> : <RotateCcw className="w-3 h-3" />}
                          <span>{item.status === 'active' ? '吊销' : '恢复'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={closeModal}
                className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                style={{ borderColor: 'var(--fs-border)' }}
              >
                关闭
              </button>
              <button
                type="button"
                onClick={() => logout()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>退出管理员模式</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入管理员密码"
              autoComplete="current-password"
              className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-fs-primary/30"
              style={{
                backgroundColor: 'var(--fs-bg)',
                borderColor: 'var(--fs-border)',
                color: 'var(--fs-text)',
              }}
            />
            {error && <p className="text-xs text-rose-500">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={closeModal}
                className="px-3 py-1.5 rounded-lg border text-xs cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                style={{ borderColor: 'var(--fs-border)', color: 'var(--fs-text-muted)' }}
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!password || submitting}
                className="px-3.5 py-1.5 rounded-lg bg-fs-primary text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {submitting ? '验证中...' : '进入编辑模式'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
