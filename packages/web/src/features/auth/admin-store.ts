import { create } from 'zustand';
import { apiClient } from '../../lib/api-client.js';
import { clearAdminToken, getAdminToken, setAdminToken } from './auth-storage.js';

interface AdminStoreState {
  isAdmin: boolean;
  adminToken: string | null;
  expiresAt: string | null;
  isModalOpen: boolean;
  authVersion: number;
  openModal: () => void;
  closeModal: () => void;
  verifySession: () => Promise<boolean>;
  login: (password: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  logout: () => Promise<void>;
}

export const useAdminStore = create<AdminStoreState>((set, get) => ({
  isAdmin: false,
  adminToken: getAdminToken(),
  expiresAt: null,
  isModalOpen: false,
  authVersion: 0,

  openModal: () => set({ isModalOpen: true }),
  closeModal: () => set({ isModalOpen: false }),

  verifySession: async () => {
    const token = getAdminToken();
    if (!token) {
      set({ isAdmin: false, adminToken: null, expiresAt: null });
      return false;
    }
    try {
      const res = await apiClient.getAdminSession();
      if (res.isAdmin) {
        set({ isAdmin: true, adminToken: token, expiresAt: res.expiresAt ?? null });
        return true;
      }
      clearAdminToken();
      set((s) => ({ isAdmin: false, adminToken: null, expiresAt: null, authVersion: s.authVersion + 1 }));
      return false;
    } catch {
      return get().isAdmin;
    }
  },

  login: async (password: string) => {
    try {
      const res = await apiClient.loginAdmin(password);
      setAdminToken(res.token);
      set((s) => ({
        isAdmin: true,
        adminToken: res.token,
        expiresAt: res.expiresAt,
        authVersion: s.authVersion + 1,
      }));
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || '管理员验证失败' };
    }
  },

  logout: async () => {
    try {
      await apiClient.logoutAdmin();
    } catch {}
    clearAdminToken();
    set((s) => ({
      isAdmin: false,
      adminToken: null,
      expiresAt: null,
      isModalOpen: false,
      authVersion: s.authVersion + 1,
    }));
  },
}));
