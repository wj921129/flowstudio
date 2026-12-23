import {
  ADMIN_TOKEN_HEADER,
  EDIT_SIGN_HEADER,
  type AdminLoginResult,
  type AdminSessionSummary,
  type CreateDiagramResult,
  type DiagramPermissionSummary,
  type DiagramSummary,
  type FlowEdge,
  type FlowNode,
  type FolderSummary,
  type RotateSignResult,
  type SaveStatusSummary,
  type SnapshotSummary,
} from '@flowstudio/shared';
import {
  getAdminToken,
  getDiagramSign,
  removeDiagramSign,
  setDiagramSign,
} from '../features/auth/auth-storage.js';

const API_BASE = '/api/diagrams';
const FOLDER_BASE = '/api/folders';
const ADMIN_BASE = '/api/admin';

export function buildAuthHeaders(
  diagramId?: string,
  extra?: Record<string, string>,
  explicitSign?: string,
): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const adminToken = getAdminToken();
  if (adminToken) headers[ADMIN_TOKEN_HEADER] = adminToken;
  const sign = explicitSign !== undefined ? explicitSign : diagramId ? getDiagramSign(diagramId) : null;
  if (sign) headers[EDIT_SIGN_HEADER] = sign;
  return headers;
}

function handleForbidden(diagramId: string, status: number): void {
  if (status === 403 && !getAdminToken()) {
    removeDiagramSign(diagramId);
  }
}

async function throwApiError(res: Response, fallback: string): Promise<never> {
  const data = await res.json().catch(() => ({}));
  throw new Error(data.error || `${fallback}: ${res.statusText}`);
}

export const apiClient = {
  async listDiagrams(query?: string, folderId?: string | null): Promise<DiagramSummary[]> {
    const params = new URLSearchParams();
    if (query && query.trim()) params.set('q', query.trim());
    if (folderId === null) params.set('folderId', 'uncategorized');
    else if (typeof folderId === 'string' && folderId.length > 0) params.set('folderId', folderId);
    const qs = params.toString();
    const url = qs ? `${API_BASE}?${qs}` : API_BASE;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`获取图表列表失败: ${res.statusText}`);
    const data = await res.json();
    return data.diagrams || [];
  },

  async listFoldersData(): Promise<{ folders: FolderSummary[]; uncategorizedCount: number }> {
    const res = await fetch(FOLDER_BASE);
    if (!res.ok) await throwApiError(res, '获取文件夹列表失败');
    const data = await res.json();
    return {
      folders: data.folders || [],
      uncategorizedCount: Number(data.uncategorizedCount ?? 0),
    };
  },

  async listFolders(): Promise<FolderSummary[]> {
    return (await this.listFoldersData()).folders;
  },

  async createFolder(name: string): Promise<FolderSummary> {
    const res = await fetch(FOLDER_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) await throwApiError(res, '创建文件夹失败');
    return res.json();
  },

  async renameFolder(id: string, name: string): Promise<FolderSummary> {
    const res = await fetch(`${FOLDER_BASE}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) await throwApiError(res, '重命名文件夹失败');
    return res.json();
  },

  async deleteFolder(id: string): Promise<void> {
    const res = await fetch(`${FOLDER_BASE}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!res.ok) await throwApiError(res, '删除文件夹失败');
  },

  async moveDiagramToFolder(diagramId: string, folderId: string | null): Promise<DiagramSummary> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(diagramId)}/folder`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderId }),
    });
    if (!res.ok) await throwApiError(res, '移动流程图失败');
    return res.json();
  },

  async getDiagram(id: string): Promise<DiagramSummary> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error(`获取图表失败: ${res.statusText}`);
    return res.json();
  },

  async getDiagramPermission(id: string, explicitSign?: string): Promise<DiagramPermissionSummary> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}/permission`, {
      headers: buildAuthHeaders(id, undefined, explicitSign),
    });
    if (!res.ok) throw new Error(`获取图表权限失败: ${res.statusText}`);
    return res.json();
  },

  async rotateDiagramSign(id: string): Promise<RotateSignResult> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}/sign/rotate`, {
      method: 'POST',
      headers: buildAuthHeaders(id),
    });
    if (!res.ok) {
      handleForbidden(id, res.status);
      throw new Error(res.status === 403 ? '无编辑权限，无法重置签名' : `重置签名失败: ${res.statusText}`);
    }
    const data = (await res.json()) as RotateSignResult;
    if (data.editSign) setDiagramSign(id, data.editSign);
    return data;
  },

  async createDiagram(input: { title: string; description?: string }): Promise<CreateDiagramResult> {
    const res = await fetch(API_BASE, {
      method: 'POST',
      headers: buildAuthHeaders(undefined, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error(`创建图表失败: ${res.statusText}`);
    const created = (await res.json()) as CreateDiagramResult;
    if (created.id && created.editSign) setDiagramSign(created.id, created.editSign);
    return created;
  },

  async updateDiagram(
    id: string,
    input: { title?: string; description?: string; thumbnail?: string }
  ): Promise<DiagramSummary> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: buildAuthHeaders(id, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      handleForbidden(id, res.status);
      throw new Error(res.status === 403 ? '无编辑权限' : `更新图表失败: ${res.statusText}`);
    }
    return res.json();
  },

  async duplicateDiagram(id: string): Promise<CreateDiagramResult> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}/duplicate`, {
      method: 'POST',
      headers: buildAuthHeaders(),
    });
    if (!res.ok) throw new Error(`复制图表失败: ${res.statusText}`);
    const duplicated = (await res.json()) as CreateDiagramResult;
    if (duplicated.id && duplicated.editSign) setDiagramSign(duplicated.id, duplicated.editSign);
    return duplicated;
  },

  async deleteDiagram(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildAuthHeaders(id),
    });
    if (!res.ok) {
      handleForbidden(id, res.status);
      throw new Error(res.status === 403 ? '无编辑权限' : `删除图表失败: ${res.statusText}`);
    }
    removeDiagramSign(id);
  },

  async listSnapshots(diagramId: string): Promise<SnapshotSummary[]> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(diagramId)}/snapshots`);
    if (!res.ok) throw new Error(`获取快照列表失败: ${res.statusText}`);
    return res.json();
  },

  async getSnapshot(diagramId: string, snapshotId: string): Promise<{ id: string; diagramId: string; nodes: FlowNode[]; edges: FlowEdge[]; meta?: Record<string, unknown> }> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(diagramId)}/snapshots/${encodeURIComponent(snapshotId)}`);
    if (!res.ok) throw new Error(`获取快照详情失败: ${res.statusText}`);
    return res.json();
  },

  async createSnapshot(
    diagramId: string,
    label: string,
    triggerType: 'manual' | 'ai_batch' | 'auto' | 'timer' = 'manual'
  ): Promise<SnapshotSummary> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(diagramId)}/snapshots`, {
      method: 'POST',
      headers: buildAuthHeaders(diagramId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ label, triggerType }),
    });
    if (!res.ok) {
      handleForbidden(diagramId, res.status);
      throw new Error(res.status === 403 ? '无编辑权限' : `创建快照失败: ${res.statusText}`);
    }
    return res.json();
  },

  async restoreSnapshot(diagramId: string, snapshotId: string, options?: { mode?: 'apply' | 'delta' }): Promise<{ success: boolean; message?: string; mode?: 'apply' | 'delta'; update?: string }> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(diagramId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`, {
      method: 'POST',
      headers: buildAuthHeaders(diagramId, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(options ?? {}),
    });
    if (!res.ok) {
      handleForbidden(diagramId, res.status);
      throw new Error(res.status === 403 ? '无编辑权限' : `恢复快照失败: ${res.statusText}`);
    }
    return res.json();
  },

  async getSaveStatus(diagramId: string): Promise<SaveStatusSummary> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(diagramId)}/save-status`);
    if (!res.ok) throw new Error(`获取保存状态失败: ${res.statusText}`);
    return res.json();
  },

  async forceSave(diagramId: string): Promise<{ success: boolean; flushed: boolean; status: SaveStatusSummary }> {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(diagramId)}/save`, {
      method: 'POST',
      headers: buildAuthHeaders(diagramId),
    });
    if (!res.ok) {
      handleForbidden(diagramId, res.status);
      throw new Error(res.status === 403 ? '无编辑权限' : `手动保存失败: ${res.statusText}`);
    }
    return res.json();
  },

  async loginAdmin(password: string): Promise<AdminLoginResult> {
    const res = await fetch(`${ADMIN_BASE}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `管理员登录失败: ${res.statusText}`);
    }
    return data as AdminLoginResult;
  },

  async getAdminSession(): Promise<AdminSessionSummary> {
    const res = await fetch(`${ADMIN_BASE}/session`, {
      headers: buildAuthHeaders(),
    });
    if (!res.ok) return { isAdmin: false };
    return res.json();
  },

  async logoutAdmin(): Promise<void> {
    await fetch(`${ADMIN_BASE}/logout`, {
      method: 'POST',
      headers: buildAuthHeaders(),
    });
  },
};

export { generateMiniSvgThumbnail } from './mini-thumbnail.js';
