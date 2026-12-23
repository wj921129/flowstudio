import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Hocuspocus } from '@hocuspocus/server';
import * as Y from 'yjs';
import {
  createDiagramInputSchema,
  createSnapshotInputSchema,
  listQuerySchema,
  moveDiagramFolderInputSchema,
  restoreSnapshotInputSchema,
  revertBatchItemsRequestSchema,
  updateDiagramInputSchema,
  type DiagramPermissionRole,
  type FlowNode,
  type FlowEdge,
  type SaveStatusSummary,
} from '@flowstudio/shared';
import type { DiagramRepository } from '../db/diagram-repository.js';
import { safeEqualSecret, type PermissionService } from '../auth/permission-service.js';
import type { AiBatchManager } from '../collaboration/ai-batch-manager.js';
import type { DocumentWriter } from '../collaboration/document-writer.js';
import type { SaveStatusTracker } from '../collaboration/save-status.js';
import type { AutoSnapshotScheduler } from '../collaboration/auto-snapshot.js';

interface DiagramRouteOptions {
  repo: DiagramRepository;
  hocuspocus?: Hocuspocus;
  aiBatchManager?: AiBatchManager;
  writer?: DocumentWriter;
  saveStatus?: SaveStatusTracker;
  autoSnapshot?: AutoSnapshotScheduler;
  permissionService?: PermissionService;
}

export const diagramRoutes: FastifyPluginAsync<DiagramRouteOptions> = async (fastify, opts) => {
  const { repo, permissionService } = opts;

  const ensureDiagramRole = (
    id: string,
    request: FastifyRequest,
    reply: FastifyReply,
    allowCollaborator: boolean,
  ): boolean => {
    if (!repo.getDiagramById(id)) {
      reply.status(404).send({ error: '图表不存在' });
      return false;
    }
    if (!permissionService) return true;
    const creds = permissionService.extractCredentialsFromHeaders(request.headers);
    const perm = permissionService.resolveDiagramPermission(id, creds);
    const allowed =
      perm && (permissionService.canManageDiagram(perm.role) || (allowCollaborator && perm.role === 'collaborator'));
    if (!allowed) {
      reply.status(403).send({
        error: allowCollaborator
          ? '无编辑权限，请绑定本人签名、使用有效分享链接或进入管理员模式'
          : '仅图表所属人或管理员可执行此操作',
      });
      return false;
    }
    return true;
  };

  const resolveOwnerHashForWrite = (request: FastifyRequest, reply: FastifyReply): string | null => {
    if (!permissionService) return '';
    const creds = permissionService.extractCredentialsFromHeaders(request.headers);
    const verified = permissionService.verifyUserSignature(creds.userSign, { touch: true });
    if (verified.valid && verified.signHash) return verified.signHash;
    if (permissionService.verifyAdminToken(creds.adminToken).valid) return '';
    reply.status(403).send({
      error: verified.status === 'revoked' ? '个人签名已吊销，请更换或重新生成签名' : '请先绑定或生成个人签名后再创建图表',
      code: 'USER_SIGN_REQUIRED',
    });
    return null;
  };

  const buildSaveStatus = (diagramId: string): SaveStatusSummary => {
    const scheduler = opts.autoSnapshot?.getStatus();
    return {
      diagramId,
      lastSavedAt: opts.saveStatus?.getLastSavedAt(diagramId) ?? null,
      lastSnapshotAt: repo.listSnapshots(diagramId)[0]?.createdAt ?? null,
      nextSnapshotAt: scheduler?.nextRunAt ?? null,
      snapshotIntervalMs: scheduler?.intervalMs ?? null,
      serverTime: new Date().toISOString(),
    };
  };

  // 查询列表（支持关键字搜索与分页）
  fastify.get('/', async (request, reply) => {
    const parsed = listQuerySchema.safeParse(request.query ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: '请求参数校验失败',
        details: parsed.error.issues,
      });
    }
    const { q, folderId, scope, limit, offset } = parsed.data;
    const creds = permissionService?.extractCredentialsFromHeaders(request.headers) ?? {};
    const isAdmin = permissionService ? permissionService.verifyAdminToken(creds.adminToken).valid : false;
    const verifiedUser = permissionService?.verifyUserSignature(creds.userSign, { touch: true });
    let ownerSignHash: string | undefined;
    if (scope === 'mine') {
      if (!verifiedUser?.valid || !verifiedUser.signHash) return { diagrams: [] };
      ownerSignHash = verifiedUser.signHash;
    }
    const rawDiagrams = repo.listDiagrams(q, { limit, offset, folderId, ownerSignHash });
    const ownerHashes =
      permissionService && !isAdmin && verifiedUser?.valid && verifiedUser.signHash && rawDiagrams.length > 0
        ? repo.listDiagramOwnerHashes(rawDiagrams.map((d) => d.id))
        : null;
    const diagrams = rawDiagrams.map((d) => {
      if (!permissionService) return d;
      let accessRole: DiagramPermissionRole = 'readonly';
      if (isAdmin) {
        accessRole = 'admin';
      } else if (verifiedUser?.valid && verifiedUser.signHash && ownerHashes) {
        const storedOwnerHash = ownerHashes.get(d.id) ?? '';
        if (storedOwnerHash.length > 0 && safeEqualSecret(verifiedUser.signHash, storedOwnerHash)) {
          accessRole = 'owner';
        }
      }
      return { ...d, accessRole };
    });
    return { diagrams };
  });

  // 创建新图表
  fastify.post('/', async (request, reply) => {
    const ownerSignHash = resolveOwnerHashForWrite(request, reply);
    if (ownerSignHash === null) return;
    const parsed = createDiagramInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: '请求参数校验失败',
        details: parsed.error.issues,
      });
    }

    const created = repo.createDiagram({ ...parsed.data, ownerSignHash });
    return reply.status(201).send(created);
  });

  // 获取单个图表元数据
  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const diagram = repo.getDiagramById(id);
    if (!diagram) {
      return reply.status(404).send({ error: '图表不存在' });
    }
    if (!permissionService) return diagram;
    const creds = permissionService.extractCredentialsFromHeaders(request.headers);
    return { ...diagram, accessRole: permissionService.resolveDiagramAccessRole(id, creds) };
  });

  fastify.get('/:id/permission', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!permissionService) {
      if (!repo.getDiagramById(id)) return reply.status(404).send({ error: '图表不存在' });
      return { canEdit: true, role: 'owner', hasSign: false };
    }
    const creds = permissionService.extractCredentialsFromHeaders(request.headers);
    const perm = permissionService.resolveDiagramPermission(id, creds);
    if (!perm) return reply.status(404).send({ error: '图表不存在' });
    return perm;
  });

  fastify.post('/:id/sign/rotate', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!ensureDiagramRole(id, request, reply, false)) return;
    const rotated = repo.rotateDiagramEditSign(id);
    if (!rotated) return reply.status(404).send({ error: '图表不存在' });
    opts.hocuspocus?.closeConnections(id);
    return rotated;
  });

  // 更新图表元数据（重命名、修改描述、更新缩略图）
  fastify.patch('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!ensureDiagramRole(id, request, reply, true)) return;
    const parsed = updateDiagramInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: '请求参数校验失败',
        details: parsed.error.issues,
      });
    }

    // 在线文档存在时只经 Live Doc 同步标题，避免仓库对冷状态并发 set 同名键；
    // 冷路径仍由仓库直接同步 Y.Doc 元数据。
    const isLive = Boolean(opts.writer?.getLiveDocument(id));
    const updated = repo.updateDiagram(id, parsed.data, { syncYDocTitle: !isLive });
    if (!updated) {
      return reply.status(404).send({ error: '图表不存在' });
    }

    if (parsed.data.title !== undefined && isLive) {
      await opts.writer!.mutate(id, 'system:title-sync', (doc) => {
        const meta = doc.getMap<unknown>('meta');
        if (meta.get('title') !== updated.title) {
          meta.set('title', updated.title);
        }
      });
    }

    return updated;
  });

  fastify.patch('/:id/folder', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!ensureDiagramRole(id, request, reply, false)) return;
    const parsed = moveDiagramFolderInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: parsed.error.issues[0]?.message || '请求参数校验失败',
        details: parsed.error.issues,
      });
    }
    try {
      const updated = repo.moveDiagramToFolder(id, parsed.data.folderId);
      if (!updated) return reply.status(404).send({ error: '图表不存在' });
      return updated;
    } catch (err: any) {
      if (err?.code === 'FOLDER_NOT_FOUND') {
        return reply.status(404).send({ error: '目标文件夹不存在' });
      }
      throw err;
    }
  });

  // 保存状态信号（供前端保存指示器与定时快照可见性消费）
  fastify.get('/:id/save-status', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!repo.getDiagramById(id)) {
      return reply.status(404).send({ error: '图表不存在' });
    }
    return buildSaveStatus(id);
  });

  // 手动保存：跳过协同防抖窗口，立即将在线文档落库
  fastify.post('/:id/save', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!ensureDiagramRole(id, request, reply, true)) return;
    const flushed = opts.writer ? await opts.writer.flushDocument(id) : false;
    return { success: true, flushed, status: buildSaveStatus(id) };
  });

  // 复制图表
  fastify.post('/:id/duplicate', async (request, reply) => {
    const { id } = request.params as { id: string };
    const ownerSignHash = resolveOwnerHashForWrite(request, reply);
    if (ownerSignHash === null) return;
    const duplicated = repo.duplicateDiagram(id, { ownerSignHash });
    if (!duplicated) {
      return reply.status(404).send({ error: '原图表不存在，无法复制' });
    }
    return reply.status(201).send(duplicated);
  });

  // 删除图表
  fastify.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!ensureDiagramRole(id, request, reply, false)) return;
    const deleted = repo.deleteDiagram(id);
    if (!deleted) {
      return reply.status(404).send({ error: '图表不存在' });
    }
    opts.hocuspocus?.closeConnections(id);
    opts.saveStatus?.clear(id);
    return reply.status(204).send();
  });

  // 获取图表快照列表（支持可选分页）
  fastify.get('/:id/snapshots', async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = listQuerySchema.safeParse(request.query ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: '请求参数校验失败',
        details: parsed.error.issues,
      });
    }
    const diagram = repo.getDiagramById(id);
    if (!diagram) {
      return reply.status(404).send({ error: '图表不存在' });
    }
    const { limit, offset } = parsed.data;
    return repo.listSnapshots(id, { limit, offset });
  });

  fastify.get('/:id/snapshots/:snapshotId', async (request, reply) => {
    const { id, snapshotId } = request.params as { id: string; snapshotId: string };
    const diagram = repo.getDiagramById(id);
    if (!diagram) return reply.status(404).send({ error: '图表不存在' });
    const state = repo.getSnapshotState(snapshotId);
    if (!state) return reply.status(404).send({ error: '快照不存在' });
    if (repo.getSnapshotDiagramId(snapshotId) !== id) return reply.status(400).send({ error: '该快照不属于当前图表' });
    const snapDoc = new Y.Doc();
    try {
      Y.applyUpdate(snapDoc, state);
      const snapNodesMap = snapDoc.getMap<Y.Map<unknown>>('nodes');
      const snapEdgesMap = snapDoc.getMap<Y.Map<unknown>>('edges');
      const snapMetaMap = snapDoc.getMap<unknown>('meta');
      const nodes: FlowNode[] = [];
      snapNodesMap.forEach((m) => {
        if (m && typeof (m as any).toJSON === 'function') nodes.push((m as any).toJSON() as FlowNode);
        else if (m && typeof m === 'object') nodes.push(m as unknown as FlowNode);
      });
      const edges: FlowEdge[] = [];
      snapEdgesMap.forEach((m) => {
        if (m && typeof (m as any).toJSON === 'function') edges.push((m as any).toJSON() as FlowEdge);
        else if (m && typeof m === 'object') edges.push(m as unknown as FlowEdge);
      });
      const meta = snapMetaMap ? snapMetaMap.toJSON() : {};
      return { id: snapshotId, diagramId: id, nodes, edges, meta };
    } finally {
      snapDoc.destroy();
    }
  });

  // 创建新快照
  fastify.post('/:id/snapshots', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!ensureDiagramRole(id, request, reply, true)) return;
    const parsed = createSnapshotInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: '请求参数校验失败',
        details: parsed.error.issues,
      });
    }
    const label = parsed.data.label || '手动快照';
    const triggerType = parsed.data.triggerType ?? 'manual';
    // 在线优先：优先截取 Live Doc，避免漏掉落库防抖窗口内的最新协作编辑
    const snapshot = opts.writer
      ? opts.writer.createSnapshot(id, label, triggerType)
      : repo.createSnapshot(id, label, triggerType);
    if (!snapshot) {
      return reply.status(404).send({ error: '图表不存在，无法创建快照' });
    }
    return reply.status(201).send(snapshot);
  });

  // 恢复快照（在线优先无损差异写回）
  fastify.post('/:id/snapshots/:snapshotId/restore', async (request, reply) => {
    const { id, snapshotId } = request.params as { id: string; snapshotId: string };
    if (!ensureDiagramRole(id, request, reply, true)) return;
    if (!opts.writer) {
      return reply.status(500).send({ error: '文档写入引擎未配置' });
    }
    const parsed = restoreSnapshotInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: '请求参数校验失败',
        details: parsed.error.issues,
      });
    }
    const body = parsed.data;
    if (body.mode === 'delta' || body.applyLocal === true) {
      const delta = opts.writer.computeSnapshotRestoreUpdate(id, snapshotId);
      if (!delta.success) {
        return reply.status(400).send({ error: delta.error || '计算快照差量失败' });
      }
      return {
        success: true,
        mode: 'delta',
        snapshotId,
        update: Buffer.from(delta.update ?? new Uint8Array()).toString('base64'),
      };
    }
    const result = await opts.writer.restoreSnapshot(id, snapshotId);
    if (!result.success) {
      return reply.status(400).send({ error: result.error || '恢复快照失败' });
    }
    return { success: true, message: '快照已成功恢复' };
  });

  // 获取图表最近的有效 AI 批次（含实体级 diffs 明细）
  fastify.get('/:id/ai-batches', async (request) => {
    const { id } = request.params as { id: string };
    if (!opts.aiBatchManager) return [];
    return opts.aiBatchManager.getBatches(id);
  });

  // 撤回指定的 AI 批次（字段级防冲突）
  fastify.post('/:id/ai-batches/:batchId/revert', async (request, reply) => {
    const { id, batchId } = request.params as { id: string; batchId: string };
    if (!ensureDiagramRole(id, request, reply, true)) return;
    if (!opts.aiBatchManager) {
      return reply.status(400).send({ error: 'AI 批次管理器未配置' });
    }
    const res = await opts.aiBatchManager.revertBatch(id, batchId);
    if (!res.success) {
      return reply.status(400).send({ error: res.message });
    }
    return res;
  });

  // 单点/多点精细化撤回（Cherry-Pick）
  fastify.post('/:id/ai-batches/:batchId/revert-items', async (request, reply) => {
    const { id, batchId } = request.params as { id: string; batchId: string };
    if (!ensureDiagramRole(id, request, reply, true)) return;
    if (!opts.aiBatchManager) {
      return reply.status(400).send({ error: 'AI 批次管理器未配置' });
    }

    const parsed = revertBatchItemsRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: '请求参数校验失败',
        details: parsed.error.issues,
      });
    }

    const res = await opts.aiBatchManager.revertItems(id, batchId, parsed.data.entityIds);
    if (!res.success) {
      return reply.status(400).send({ error: res.message });
    }
    return res;
  });
};
