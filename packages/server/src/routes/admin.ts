import type { FastifyPluginAsync } from 'fastify';
import { adminLoginInputSchema } from '@flowstudio/shared';
import type { PermissionService } from '../auth/permission-service.js';

interface AdminRouteOptions {
  permissionService: PermissionService;
}

export const adminRoutes: FastifyPluginAsync<AdminRouteOptions> = async (fastify, opts) => {
  const { permissionService } = opts;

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
};
