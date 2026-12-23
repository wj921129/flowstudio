import { create } from 'zustand';
import type { VerifyUserSignatureResult } from '@flowstudio/shared';
import { apiClient } from '../../lib/api-client.js';
import {
  clearUserSign,
  getAdminToken,
  getUserSign,
  hasPromptedUserSign,
  markUserSignPrompted,
  setUserSign,
} from './auth-storage.js';

interface UserSignStoreState {
  userSign: string | null;
  profile: VerifyUserSignatureResult | null;
  isVerified: boolean;
  isRevoked: boolean;
  isInvalid: boolean;
  isChecking: boolean;
  isModalOpen: boolean;
  modalReason: string | null;
  newlyIssuedSign: string | null;
  authVersion: number;
  openModal: (reason?: string) => void;
  closeModal: () => void;
  skipPrompt: () => void;
  maybePromptFirstVisit: () => void;
  verifySign: () => Promise<boolean>;
  bindSign: (rawSign: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  issueSign: (label?: string) => Promise<{ ok: true; sign: string } | { ok: false; error: string }>;
  updateLabel: (label: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  clearSign: () => void;
  canAttemptWrite: () => boolean;
  requireUserSign: (reason: string) => boolean;
}

export const useUserSignStore = create<UserSignStoreState>((set, get) => ({
  userSign: getUserSign(),
  profile: null,
  isVerified: false,
  isRevoked: false,
  isInvalid: false,
  isChecking: false,
  isModalOpen: false,
  modalReason: null,
  newlyIssuedSign: null,
  authVersion: 0,

  openModal: (reason) => set({ isModalOpen: true, modalReason: reason ?? null }),
  closeModal: () => set({ isModalOpen: false, modalReason: null, newlyIssuedSign: null }),

  skipPrompt: () => {
    markUserSignPrompted();
    set({ isModalOpen: false, modalReason: null, newlyIssuedSign: null });
  },

  maybePromptFirstVisit: () => {
    if (getUserSign() || getAdminToken() || hasPromptedUserSign()) return;
    set({ isModalOpen: true, modalReason: null });
  },

  verifySign: async () => {
    const sign = getUserSign();
    if (!sign) {
      set({ userSign: null, profile: null, isVerified: false, isRevoked: false, isInvalid: false, isChecking: false });
      return false;
    }
    set({ userSign: sign, isChecking: true });
    try {
      const res = await apiClient.verifyUserSignature(sign);
      if (getUserSign() !== sign) return false;
      set({
        profile: res,
        isVerified: res.valid,
        isRevoked: res.status === 'revoked',
        isInvalid: !res.valid && res.status === 'not_found',
        isChecking: false,
      });
      return res.valid;
    } catch {
      set({ isChecking: false });
      return get().isVerified;
    }
  },

  bindSign: async (rawSign) => {
    const trimmed = rawSign.trim();
    if (!trimmed) return { ok: false, error: '请输入个人签名' };
    try {
      const res = await apiClient.verifyUserSignature(trimmed);
      if (!res.valid) {
        return { ok: false, error: res.status === 'revoked' ? '该个人签名已被吊销，请重新生成' : '个人签名无效，请检查后重试' };
      }
      setUserSign(trimmed);
      markUserSignPrompted();
      set((s) => ({
        userSign: trimmed,
        profile: res,
        isVerified: true,
        isRevoked: false,
        isInvalid: false,
        isModalOpen: false,
        modalReason: null,
        newlyIssuedSign: null,
        authVersion: s.authVersion + 1,
      }));
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || '签名校验失败' };
    }
  },

  issueSign: async (label) => {
    try {
      const issued = await apiClient.issueUserSignature(label?.trim() || undefined);
      setUserSign(issued.sign);
      markUserSignPrompted();
      set((s) => ({
        userSign: issued.sign,
        profile: {
          valid: true,
          id: issued.id,
          signPrefix: issued.signPrefix,
          label: issued.label,
          status: 'active',
          createdAt: issued.createdAt,
          lastUsedAt: null,
        },
        isVerified: true,
        isRevoked: false,
        isInvalid: false,
        newlyIssuedSign: issued.sign,
        modalReason: null,
        authVersion: s.authVersion + 1,
      }));
      return { ok: true, sign: issued.sign };
    } catch (err: any) {
      return { ok: false, error: err?.message || '生成签名失败' };
    }
  },

  updateLabel: async (label) => {
    try {
      const res = await apiClient.updateMySignatureLabel(label.trim());
      set((s) => ({
        profile: s.profile ? { ...s.profile, label: res.label, signPrefix: res.signPrefix } : null,
      }));
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || '更新备注失败' };
    }
  },

  clearSign: () => {
    clearUserSign();
    set((s) => ({
      userSign: null,
      profile: null,
      isVerified: false,
      isRevoked: false,
      isInvalid: false,
      newlyIssuedSign: null,
      authVersion: s.authVersion + 1,
    }));
  },

  canAttemptWrite: () => {
    if (getAdminToken()) return true;
    const { isVerified, isRevoked, isInvalid } = get();
    return isVerified || (Boolean(getUserSign()) && !isRevoked && !isInvalid);
  },

  requireUserSign: (reason) => {
    if (get().canAttemptWrite()) return true;
    set({ isModalOpen: true, modalReason: reason });
    return false;
  },
}));
