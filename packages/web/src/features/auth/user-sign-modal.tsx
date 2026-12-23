import React, { useEffect, useState } from 'react';
import { KeyRound, X, Copy, Check, Eye, EyeOff, Sparkles, LogOut, Bot, AlertTriangle } from 'lucide-react';
import { useUserSignStore } from './user-sign-store.js';

export interface UserSignModalProps {
  onGoAiGuide?: () => void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

export const UserSignModal: React.FC<UserSignModalProps> = ({ onGoAiGuide }) => {
  const userSign = useUserSignStore((s) => s.userSign);
  const profile = useUserSignStore((s) => s.profile);
  const isVerified = useUserSignStore((s) => s.isVerified);
  const isRevoked = useUserSignStore((s) => s.isRevoked);
  const isInvalid = useUserSignStore((s) => s.isInvalid);
  const isModalOpen = useUserSignStore((s) => s.isModalOpen);
  const modalReason = useUserSignStore((s) => s.modalReason);
  const newlyIssuedSign = useUserSignStore((s) => s.newlyIssuedSign);
  const closeModal = useUserSignStore((s) => s.closeModal);
  const skipPrompt = useUserSignStore((s) => s.skipPrompt);
  const bindSign = useUserSignStore((s) => s.bindSign);
  const issueSign = useUserSignStore((s) => s.issueSign);
  const updateLabel = useUserSignStore((s) => s.updateLabel);
  const clearSign = useUserSignStore((s) => s.clearSign);

  const [inputSign, setInputSign] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [editLabel, setEditLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'bind' | 'issue' | 'label' | null>(null);
  const [copied, setCopied] = useState(false);
  const [showPlain, setShowPlain] = useState(false);
  const [labelSaved, setLabelSaved] = useState(false);
  const [showSwitchForm, setShowSwitchForm] = useState(false);

  const handleDismiss = () => {
    if (!userSign && !newlyIssuedSign) skipPrompt();
    else closeModal();
  };

  useEffect(() => {
    if (!isModalOpen) return;
    setInputSign('');
    setNewLabel('');
    setEditLabel(useUserSignStore.getState().profile?.label ?? '');
    setError(null);
    setCopied(false);
    setShowPlain(false);
    setLabelSaved(false);
    setShowSwitchForm(false);
  }, [isModalOpen]);

  useEffect(() => {
    if (isModalOpen && !labelSaved) {
      setEditLabel(profile?.label ?? '');
    }
  }, [profile?.label, isModalOpen, labelSaved]);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const s = useUserSignStore.getState();
        if (!s.userSign && !s.newlyIssuedSign) s.skipPrompt();
        else s.closeModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isModalOpen]);

  if (!isModalOpen) return null;

  const handleCopy = async (val: string) => {
    if (await copyText(val)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleBind = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputSign.trim() || busy) return;
    setBusy('bind');
    setError(null);
    const res = await bindSign(inputSign);
    setBusy(null);
    if (!res.ok) setError(res.error);
  };

  const handleIssue = async () => {
    if (busy) return;
    setBusy('issue');
    setError(null);
    const res = await issueSign(newLabel);
    setBusy(null);
    if (!res.ok) setError(res.error);
  };

  const handleSaveLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy('label');
    setError(null);
    const res = await updateLabel(editLabel);
    setBusy(null);
    if (!res.ok) setError(res.error);
    else {
      setLabelSaved(true);
      window.setTimeout(() => setLabelSaved(false), 1500);
    }
  };

  const handleGoMcp = () => {
    closeModal();
    onGoAiGuide?.();
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 backdrop-blur-xs"
      onClick={handleDismiss}
    >
      <div
        className="w-full max-w-md mx-4 rounded-2xl p-6 shadow-2xl border space-y-4"
        style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)', color: 'var(--fs-text)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-fs-primary/12 text-fs-primary flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold leading-5">
                {newlyIssuedSign ? '签名已生成' : userSign ? '我的个人签名' : '绑定或领取个人签名'}
              </h3>
              <p className="text-xs text-[var(--fs-text-muted)]">
                网页与 MCP 共用同一签名，维护自己名下的全部图表
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="关闭"
            className="p-1.5 rounded-lg text-[var(--fs-text-muted)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {newlyIssuedSign ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/8 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300 leading-relaxed flex gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>服务端仅存储签名哈希，明文只展示这一次。请立即复制并妥善保管，换设备或配置 MCP 时直接使用。</span>
            </div>
            <div
              className="rounded-xl border p-3 flex items-center justify-between gap-2"
              style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
            >
              <code className="font-mono text-xs break-all text-fs-primary select-all">{newlyIssuedSign}</code>
              <button
                type="button"
                onClick={() => handleCopy(newlyIssuedSign)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-fs-primary text-white text-xs font-medium shrink-0 cursor-pointer hover:opacity-90"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? '已复制' : '复制'}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {onGoAiGuide && (
                <button
                  type="button"
                  onClick={handleGoMcp}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer hover:border-fs-primary/50 hover:text-fs-primary"
                  style={{ borderColor: 'var(--fs-border)' }}
                >
                  <Bot className="w-3.5 h-3.5" />
                  <span>去配置 MCP</span>
                </button>
              )}
              <button
                type="button"
                onClick={closeModal}
                className="px-4 py-2 rounded-lg bg-fs-primary text-white text-xs font-medium cursor-pointer hover:opacity-90"
              >
                我已保存，开始使用
              </button>
            </div>
          </div>
        ) : userSign ? (
          <div className="space-y-4">
            <div
              className="rounded-xl border p-3.5 space-y-2.5"
              style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--fs-text-muted)]">当前状态</span>
                <span
                  className={`px-2 py-0.5 rounded-full font-medium ${
                    isRevoked || isInvalid
                      ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                      : isVerified
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-black/8 dark:bg-white/10 text-[var(--fs-text-muted)]'
                  }`}
                >
                  {isRevoked ? '已吊销' : isInvalid ? '签名无效' : isVerified ? '有效' : '待核验'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <code className="font-mono text-xs break-all text-fs-primary">
                  {showPlain ? userSign : profile?.signPrefix || `${userSign.slice(0, 11)}...${userSign.slice(-4)}`}
                </code>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowPlain((v) => !v)}
                    aria-label={showPlain ? '隐藏签名' : '显示签名'}
                    className="p-1.5 rounded-md border text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] cursor-pointer"
                    style={{ borderColor: 'var(--fs-border)' }}
                  >
                    {showPlain ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(userSign)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border text-xs cursor-pointer hover:border-fs-primary/50"
                    style={{ borderColor: 'var(--fs-border)' }}
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? '已复制' : '复制'}</span>
                  </button>
                </div>
              </div>
            </div>

            {isVerified && (
              <form onSubmit={handleSaveLabel} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={40}
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                  placeholder="备注名（可选，如张三）"
                  className="flex-1 px-3 py-1.5 rounded-lg border text-xs outline-none focus:ring-2 focus:ring-fs-primary/25"
                  style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)', color: 'var(--fs-text)' }}
                />
                <button
                  type="submit"
                  disabled={busy === 'label'}
                  className="px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer hover:border-fs-primary/50 shrink-0 disabled:opacity-50"
                  style={{ borderColor: 'var(--fs-border)' }}
                >
                  {labelSaved ? '已保存' : '保存备注'}
                </button>
              </form>
            )}

            {showSwitchForm && (
              <div className="space-y-3 pt-2 border-t" style={{ borderColor: 'var(--fs-border)' }}>
                <form onSubmit={handleBind} className="flex gap-2">
                  <input
                    type="text"
                    value={inputSign}
                    onChange={(e) => setInputSign(e.target.value)}
                    placeholder="粘贴新个人签名 (fs_sig_...)"
                    className="flex-1 px-3 py-1.5 rounded-lg border font-mono text-xs outline-none focus:ring-2 focus:ring-fs-primary/25"
                    style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)', color: 'var(--fs-text)' }}
                  />
                  <button
                    type="submit"
                    disabled={!inputSign.trim() || busy !== null}
                    className="px-3 py-1.5 rounded-lg bg-fs-primary text-white text-xs font-medium cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    绑定
                  </button>
                </form>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={40}
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="新签名备注（可选）"
                    className="flex-1 px-3 py-1.5 rounded-lg border text-xs outline-none focus:ring-2 focus:ring-fs-primary/25"
                    style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)', color: 'var(--fs-text)' }}
                  />
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={handleIssue}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-fs-primary/40 text-fs-primary text-xs font-medium cursor-pointer hover:bg-fs-primary/10 shrink-0 disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>生成新签名</span>
                  </button>
                </div>
              </div>
            )}

            {error && <p className="text-xs text-rose-500">{error}</p>}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t" style={{ borderColor: 'var(--fs-border)' }}>
              <button
                type="button"
                onClick={() => setShowSwitchForm((v) => !v)}
                className="text-xs text-fs-primary hover:underline cursor-pointer"
              >
                {showSwitchForm ? '收起切换' : '切换 / 重新生成签名'}
              </button>
              <div className="flex items-center gap-2">
                {onGoAiGuide && (
                  <button
                    type="button"
                    onClick={handleGoMcp}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer hover:border-fs-primary/50"
                    style={{ borderColor: 'var(--fs-border)' }}
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>配置 MCP</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    clearSign();
                    closeModal();
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>解除绑定</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {modalReason && (
              <div className="rounded-xl bg-fs-primary/10 px-3.5 py-2.5 text-xs text-fs-primary leading-relaxed">
                {modalReason}
              </div>
            )}
            <form onSubmit={handleBind} className="space-y-2.5">
              <label className="block text-xs font-medium text-[var(--fs-text-muted)]">已有个人签名？直接绑定</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  autoFocus
                  value={inputSign}
                  onChange={(e) => setInputSign(e.target.value)}
                  placeholder="粘贴个人签名 (fs_sig_...)"
                  className="flex-1 px-3 py-2 rounded-lg border font-mono text-xs outline-none focus:ring-2 focus:ring-fs-primary/30"
                  style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)', color: 'var(--fs-text)' }}
                />
                <button
                  type="submit"
                  disabled={!inputSign.trim() || busy !== null}
                  className="px-4 py-2 rounded-lg bg-fs-primary text-white text-xs font-medium cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {busy === 'bind' ? '校验中...' : '绑定'}
                </button>
              </div>
            </form>

            <div className="pt-3 border-t space-y-2.5" style={{ borderColor: 'var(--fs-border)' }}>
              <label className="block text-xs font-medium text-[var(--fs-text-muted)]">还没有签名？一键免费领取</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={40}
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="备注名（可选，如张三）"
                  className="flex-1 px-3 py-2 rounded-lg border text-xs outline-none focus:ring-2 focus:ring-fs-primary/30"
                  style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)', color: 'var(--fs-text)' }}
                />
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleIssue}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-fs-primary/40 bg-fs-primary/10 text-fs-primary text-xs font-semibold cursor-pointer hover:bg-fs-primary/15 shrink-0 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{busy === 'issue' ? '生成中...' : '生成我的签名'}</span>
                </button>
              </div>
            </div>

            {error && <p className="text-xs text-rose-500">{error}</p>}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={skipPrompt}
                className="px-3 py-1.5 rounded-lg text-xs text-[var(--fs-text-muted)] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              >
                暂不输入，仅浏览
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
