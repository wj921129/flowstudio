import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  clearAdminToken,
  extractSignFromLocation,
  getAdminToken,
  getDiagramSign,
  removeDiagramSign,
  setAdminToken,
  setDiagramSign,
  stripSignFromLocation,
  buildWsAuthToken,
} from '../src/features/auth/auth-storage';
import { usePresentationStore } from '../src/features/presentation/presentation-store';
import { apiClient, buildAuthHeaders } from '../src/lib/api-client';
import { revertAiBatch } from '../src/features/copilot/copilot-api';
import { ADMIN_TOKEN_HEADER, EDIT_SIGN_HEADER } from '@flowstudio/shared';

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

describe('Web auth storage, URL sign stripping, and permission readonly state', () => {
  const originalWindow = (globalThis as any).window;
  const originalLocal = (globalThis as any).localStorage;
  const originalSession = (globalThis as any).sessionStorage;

  beforeEach(() => {
    vi.restoreAllMocks();
    (globalThis as any).localStorage = createMemoryStorage();
    (globalThis as any).sessionStorage = createMemoryStorage();
    usePresentationStore.setState({
      isReadOnly: false,
      isUrlReadOnly: false,
      isPermissionReadOnly: false,
      isWatermarkEnabled: false,
    });
  });

  afterEach(() => {
    (globalThis as any).window = originalWindow;
    (globalThis as any).localStorage = originalLocal;
    (globalThis as any).sessionStorage = originalSession;
  });

  it('按图隔离存储 editSign，adminToken 优先构建 WS token 与 REST header', () => {
    setDiagramSign('d1', 'sig-1');
    setDiagramSign('d2', 'sig-2');
    expect(getDiagramSign('d1')).toBe('sig-1');
    expect(getDiagramSign('d2')).toBe('sig-2');
    expect(buildWsAuthToken('d1')).toBe('sign:sig-1');
    expect(buildWsAuthToken('d3')).toBe('');

    expect(buildAuthHeaders('d1')).toEqual({ [EDIT_SIGN_HEADER]: 'sig-1' });
    setAdminToken('adm-tok');
    expect(getAdminToken()).toBe('adm-tok');
    expect(buildWsAuthToken('d1')).toBe('admin:adm-tok');
    expect(buildAuthHeaders('d1')).toEqual({
      [ADMIN_TOKEN_HEADER]: 'adm-tok',
      [EDIT_SIGN_HEADER]: 'sig-1',
    });

    clearAdminToken();
    removeDiagramSign('d1');
    expect(getAdminToken()).toBeNull();
    expect(getDiagramSign('d1')).toBeNull();
    expect(getDiagramSign('d2')).toBe('sig-2');
  });

  it('extractSignFromLocation 与 stripSignFromLocation 支持 hash/search 并保留 readonly 参数', () => {
    const replaceState = vi.fn();
    (globalThis as any).window = {
      location: {
        pathname: '/',
        search: '',
        hash: '#/diagram/d1?readonly=true&sign=abc123',
      },
      history: { replaceState },
    };
    expect(extractSignFromLocation()).toBe('abc123');
    stripSignFromLocation();
    expect(replaceState).toHaveBeenCalledWith(null, '', '/#/diagram/d1?readonly=true');

    replaceState.mockClear();
    (globalThis as any).window.location = {
      pathname: '/',
      search: '?sign=xyz&foo=bar',
      hash: '#/diagram/d2',
    };
    expect(extractSignFromLocation()).toBe('xyz');
    stripSignFromLocation();
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?foo=bar#/diagram/d2');
  });

  it('setPermissionReadOnly 不强制开启水印，并与 isUrlReadOnly 正确求并集', () => {
    const store = usePresentationStore.getState();
    store.setPermissionReadOnly(true);
    expect(usePresentationStore.getState().isReadOnly).toBe(true);
    expect(usePresentationStore.getState().isWatermarkEnabled).toBe(false);

    store.setReadOnly(true);
    expect(usePresentationStore.getState().isReadOnly).toBe(true);
    expect(usePresentationStore.getState().isWatermarkEnabled).toBe(true);

    store.setPermissionReadOnly(false);
    expect(usePresentationStore.getState().isReadOnly).toBe(true);

    store.setReadOnly(false);
    expect(usePresentationStore.getState().isReadOnly).toBe(false);
  });

  it('createDiagram 自动缓存 editSign，写操作返回 403 时自动清除失效本地签名', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ id: 'diag-99', title: '新图', editSign: 'owner-sig' }),
    } as Response);

    const created = await apiClient.createDiagram({ title: '新图' });
    expect(created.editSign).toBe('owner-sig');
    expect(getDiagramSign('diag-99')).toBe('owner-sig');

    fetchSpy.mockResolvedValueOnce({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
    } as Response);
    await expect(apiClient.updateDiagram('diag-99', { title: '被拒' })).rejects.toThrow('无编辑权限');
    expect(getDiagramSign('diag-99')).toBeNull();
  });

  it('copilot revertAiBatch 自动携带 x-edit-sign 与 x-admin-token 鉴权头', async () => {
    setDiagramSign('diag-cp', 'cp-sig');
    setAdminToken('cp-adm');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, message: '已撤回' }),
    } as Response);

    const res = await revertAiBatch('diag-cp', 'batch-1');
    expect(res.success).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/diagrams/diag-cp/ai-batches/batch-1/revert',
      expect.objectContaining({
        method: 'POST',
        headers: {
          [ADMIN_TOKEN_HEADER]: 'cp-adm',
          [EDIT_SIGN_HEADER]: 'cp-sig',
        },
      }),
    );
  });
});
