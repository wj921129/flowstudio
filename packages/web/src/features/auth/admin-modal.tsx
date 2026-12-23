import React, { useEffect, useState } from 'react';
import { Shield, X, LogOut } from 'lucide-react';
import { useAdminStore } from './admin-store.js';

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

  useEffect(() => {
    verifySession();
  }, [verifySession]);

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
    }
  }, [isModalOpen]);

  if (!isModalOpen) return null;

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
        className="w-full max-w-sm mx-4 rounded-xl p-5 shadow-2xl border"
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
              当前已处于超级管理员模式，可编辑任意图表并重新生成签名。
              {expiresAt && (
                <span className="block mt-1">
                  会话到期：{new Date(expiresAt).toLocaleString('zh-CN')}
                </span>
              )}
            </p>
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
