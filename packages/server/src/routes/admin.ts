import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Hocuspocus } from '@hocuspocus/server';
import { adminLoginInputSchema, issueSignatureInputSchema } from '@flowstudio/shared';
import type { PermissionService } from '../auth/permission-service.js';

interface AdminRouteOptions {
  permissionService: PermissionService;
  hocuspocus?: Hocuspocus;
}

export const adminRoutes: FastifyPluginAsync<AdminRouteOptions> = async (fastify, opts) => {
  const { permissionService } = opts;

  const ensureAdmin = (request: FastifyRequest, reply: FastifyReply): boolean => {
    const { adminToken } = permissionService.extractCredentialsFromHeaders(request.headers);
    if (!permissionService.verifyAdminToken(adminToken).valid) {
      reply.status(401).send({ error: '需要管理员权限' });
      return false;
    }
    return true;
  };

  fastify.post('/login', async (request, reply) => {
    const parsed = adminLoginInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '请求参数校验失败' });
    }
    const result = permissionService.loginAdmin(parsed.data.password, request.ip);
    if (!result.ok) {
      if (result.retryAfterSec) {
        reply.header('Retry-After', String(result.retryAfterSec));
      }
      return reply.status(result.status).send({ error: result.error });
    }
    return { token: result.token, expiresAt: result.expiresAt };
  });

  fastify.get('/session', async (request) => {
    const { adminToken } = permissionService.extractCredentialsFromHeaders(request.headers);
    const verified = permissionService.verifyAdminToken(adminToken);
    return verified.valid ? { isAdmin: true, expiresAt: verified.expiresAt } : { isAdmin: false };
  });

  fastify.post('/logout', async (request) => {
    const { adminToken } = permissionService.extractCredentialsFromHeaders(request.headers);
    permissionService.logoutAdmin(adminToken);
    return { success: true };
  });

  fastify.get('/signatures', async (request, reply) => {
    if (!ensureAdmin(request, reply)) return;
    return { signatures: permissionService.listAdminSignatures() };
  });

  fastify.post('/signatures', async (request, reply) => {
    if (!ensureAdmin(request, reply)) return;
    const parsed = issueSignatureInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '请求参数校验失败' });
    }
    const result = permissionService.issueUserSignature(parsed.data.label, 'admin', request.ip);
    if (!result.ok) {
      return reply.status(result.status).send({ error: result.error });
    }
    return reply.status(201).send(result.data);
  });

  fastify.post('/signatures/:id/revoke', async (request, reply) => {
    if (!ensureAdmin(request, reply)) return;
    const { id } = request.params as { id: string };
    const result = permissionService.revokeUserSignature(id);
    if (!result) return reply.status(404).send({ error: '签名不存在' });
    for (const diagramId of result.diagramIds) {
      opts.hocuspocus?.closeConnections(diagramId);
    }
    return result.item;
  });

  fastify.post('/signatures/:id/restore', async (request, reply) => {
    if (!ensureAdmin(request, reply)) return;
    const { id } = request.params as { id: string };
    const item = permissionService.restoreUserSignature(id);
    if (!item) return reply.status(404).send({ error: '签名不存在' });
    return item;
  });
};
