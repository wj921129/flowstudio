import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ADMIN_TOKEN_HEADER, EDIT_SIGN_HEADER, USER_SIGN_HEADER } from '@flowstudio/shared';
import {
  buildWsAuthToken,
  clearAdminToken,
  clearUserSign,
  getDiagramSign,
  getUserSign,
  hasPromptedUserSign,
  markUserSignPrompted,
  setAdminToken,
  setDiagramSign,
  setUserSign,
} from '../src/features/auth/auth-storage';
import { useUserSignStore } from '../src/features/auth/user-sign-store';
import { apiClient, buildAuthHeaders } from '../src/lib/api-client';
import { buildMcpConfigs, getClientConfigSnippet, PERSONAL_SIGN_PLACEHOLDER } from '../src/features/dashboard/ai-guide-panel';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe('Personal signature web storage, store, and MCP config injection', () => {
  const originalLocal = (globalThis as any).localStorage;
  const originalSession = (globalThis as any).sessionStorage;

  beforeEach(() => {
    vi.restoreAllMocks();
    (globalThis as any).localStorage = createMemoryStorage();
    (globalThis as any).sessionStorage = createMemoryStorage();
    useUserSignStore.setState({
      userSign: null,
      profile: null,
      isVerified: false,
      isRevoked: false,
      isInvalid: false,
      isChecking: false,
      isModalOpen: false,
      modalReason: null,
      newlyIssuedSign: null,
      authVersion: 0,
    });
  });

  afterEach(() => {
    (globalThis as any).localStorage = originalLocal;
    (globalThis as any).sessionStorage = originalSession;
  });

  it('构建复合 WS token 并同时携带三类 REST 鉴权头', () => {
    setUserSign('fs_sig_alice');
    setDiagramSign('d-other', 'share-xyz');
    expect(buildWsAuthToken('d-mine')).toBe('user:fs_sig_alice');
    expect(buildWsAuthToken('d-other')).toBe('user:fs_sig_alice;sign:share-xyz');
    expect(buildAuthHeaders('d-other')).toEqual({
      [USER_SIGN_HEADER]: 'fs_sig_alice',
      [EDIT_SIGN_HEADER]: 'share-xyz',
    });

    setAdminToken('adm-1');
    expect(buildWsAuthToken('d-other')).toBe('admin:adm-1');
    expect(buildAuthHeaders('d-other')).toEqual({
      [ADMIN_TOKEN_HEADER]: 'adm-1',
      [USER_SIGN_HEADER]: 'fs_sig_alice',
      [EDIT_SIGN_HEADER]: 'share-xyz',
    });
    clearAdminToken();
    clearUserSign();
    expect(getUserSign()).toBeNull();
  });

  it('其他图表返回 403 时不误删本人有效的个人签名，owner-only 403 不误删有效协作者 editSign', async () => {
    setUserSign('fs_sig_valid_me');
    setDiagramSign('d-other', 'valid-collab');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
    } as Response);

    await expect(apiClient.updateDiagram('d-other', { title: '无权' })).rejects.toThrow('无编辑权限');
    expect(getUserSign()).toBe('fs_sig_valid_me');

    setDiagramSign('d-collab', 'valid-collab');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
    } as Response);
    await expect(apiClient.rotateDiagramSign('d-collab')).rejects.toThrow('仅图表所属人或管理员');
    expect(getDiagramSign('d-collab')).toBe('valid-collab');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
    } as Response);
    await expect(apiClient.deleteDiagram('d-collab')).rejects.toThrow('仅图表所属人或管理员');
    expect(getDiagramSign('d-collab')).toBe('valid-collab');
  });

  it('首次访问弹窗与跳过持久化，以及 requireUserSign 写操作拦截', async () => {
    useUserSignStore.getState().maybePromptFirstVisit();
    expect(useUserSignStore.getState().isModalOpen).toBe(true);

    useUserSignStore.getState().skipPrompt();
    expect(hasPromptedUserSign()).toBe(true);
    expect(useUserSignStore.getState().isModalOpen).toBe(false);

    useUserSignStore.getState().maybePromptFirstVisit();
    expect(useUserSignStore.getState().isModalOpen).toBe(false);

    expect(useUserSignStore.getState().requireUserSign('新建前需绑定')).toBe(false);
    expect(useUserSignStore.getState().isModalOpen).toBe(true);
    expect(useUserSignStore.getState().modalReason).toBe('新建前需绑定');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({
        id: 'sig-1',
        sign: 'fs_sig_new123456',
        signPrefix: 'fs_sig_new1...3456',
        label: '张三',
        source: 'self',
        createdAt: '2026-12-23T00:00:00.000Z',
      }),
    } as Response);

    const issued = await useUserSignStore.getState().issueSign('张三');
    expect(issued).toEqual({ ok: true, sign: 'fs_sig_new123456' });
    expect(getUserSign()).toBe('fs_sig_new123456');
    expect(useUserSignStore.getState().newlyIssuedSign).toBe('fs_sig_new123456');
    expect(useUserSignStore.getState().canAttemptWrite()).toBe(true);

    useUserSignStore.getState().closeModal();
    expect(useUserSignStore.getState().newlyIssuedSign).toBeNull();
    expect(markUserSignPrompted).toBeTypeOf('function');
  });

  it('buildMcpConfigs 在已绑定/占位符两种模式下正确注入各客户端配置', () => {
    const withPlaceholder = buildMcpConfigs('https://flowd.fastutil.cc.cd', null);
    expect(JSON.parse(withPlaceholder.stdioJson).mcpServers.flowstudio.env.FLOWSTUDIO_USER_SIGN).toBe(
      PERSONAL_SIGN_PLACEHOLDER,
    );
    expect(JSON.parse(withPlaceholder.httpJson).mcpServers.flowstudio.headers['x-user-sign']).toBe(
      PERSONAL_SIGN_PLACEHOLDER,
    );

    const withSign = buildMcpConfigs('https://flowd.fastutil.cc.cd', 'fs_sig_abc123');
    expect(JSON.parse(withSign.stdioJson).mcpServers.flowstudio.env.FLOWSTUDIO_USER_SIGN).toBe('fs_sig_abc123');
    expect(JSON.parse(withSign.antigravityHttpJson).mcpServers.flowstudio.headers['x-user-sign']).toBe('fs_sig_abc123');
    expect(JSON.parse(withSign.claudeHttpJson).mcpServers.flowstudio.headers['x-user-sign']).toBe('fs_sig_abc123');
    expect(withSign.claudeCliCmd).toContain('--header "x-user-sign: fs_sig_abc123"');
    expect(getClientConfigSnippet('codex', 'http', withSign).content).toContain(
      'http_headers = { "x-user-sign" = "fs_sig_abc123" }',
    );
    expect(getClientConfigSnippet('codex', 'stdio', withSign).content).toContain(
      'env = { FLOWSTUDIO_USER_SIGN = "fs_sig_abc123" }',
    );
    expect(withSign.pingPowerShell).toContain('-H "x-user-sign: fs_sig_abc123"');
  });
});
