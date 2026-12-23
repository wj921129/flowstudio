import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createFolderInputSchema, updateFolderInputSchema } from '@flowstudio/shared';
import type { DiagramRepository } from '../db/diagram-repository.js';
import type { PermissionService } from '../auth/permission-service.js';

interface FolderRouteOptions {
  repo: DiagramRepository;
  permissionService?: PermissionService;
}

export const folderRoutes: FastifyPluginAsync<FolderRouteOptions> = async (fastify, opts) => {
  const { repo, permissionService } = opts;

  const ensureFolderWrite = (request: FastifyRequest, reply: FastifyReply): boolean => {
    if (!permissionService) return true;
    const creds = permissionService.extractCredentialsFromHeaders(request.headers);
    if (!permissionService.canCreateOrManageFolders(creds)) {
      reply.status(403).send({
        error: '请先绑定或生成个人签名后再管理文件夹',
        code: 'USER_SIGN_REQUIRED',
      });
      return false;
    }
    return true;
  };

  fastify.get('/', async () => ({
    folders: repo.listFolders(),
    uncategorizedCount: repo.countUncategorizedDiagrams(),
  }));

  fastify.post('/', async (request, reply) => {
    if (!ensureFolderWrite(request, reply)) return;
    const parsed = createFolderInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: parsed.error.issues[0]?.message || '请求参数校验失败',
        details: parsed.error.issues,
      });
    }
    try {
      const created = repo.createFolder(parsed.data.name);
      return reply.status(201).send(created);
    } catch (err: any) {
      if (err?.code === 'DUPLICATE_FOLDER_NAME') {
        return reply.status(409).send({ error: '文件夹名称已存在' });
      }
      throw err;
    }
  });

  fastify.patch('/:id', async (request, reply) => {
    if (!ensureFolderWrite(request, reply)) return;
    const { id } = request.params as { id: string };
    const parsed = updateFolderInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: parsed.error.issues[0]?.message || '请求参数校验失败',
        details: parsed.error.issues,
      });
    }
    try {
      const updated = repo.renameFolder(id, parsed.data.name);
      if (!updated) return reply.status(404).send({ error: '文件夹不存在' });
      return updated;
    } catch (err: any) {
      if (err?.code === 'DUPLICATE_FOLDER_NAME') {
        return reply.status(409).send({ error: '文件夹名称已存在' });
      }
      throw err;
    }
  });

  fastify.delete('/:id', async (request, reply) => {
    if (!ensureFolderWrite(request, reply)) return;
    const { id } = request.params as { id: string };
    const deleted = repo.deleteFolder(id);
    if (!deleted) return reply.status(404).send({ error: '文件夹不存在' });
    return reply.status(204).send();
  });
};
