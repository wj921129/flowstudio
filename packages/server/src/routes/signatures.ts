import type { FastifyPluginAsync } from 'fastify';
import { issueSignatureInputSchema, updateSignatureLabelInputSchema } from '@flowstudio/shared';
import type { PermissionService } from '../auth/permission-service.js';

interface SignatureRouteOptions {
  permissionService: PermissionService;
}

export const signatureRoutes: FastifyPluginAsync<SignatureRouteOptions> = async (fastify, opts) => {
  const { permissionService } = opts;

  fastify.post('/', async (request, reply) => {
    const parsed = issueSignatureInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '请求参数校验失败' });
    }
    const result = permissionService.issueUserSignature(parsed.data.label, 'self', request.ip);
    if (!result.ok) {
      reply.header('Retry-After', String(result.retryAfterSec));
      return reply.status(result.status).send({ error: result.error });
    }
    return reply.status(201).send(result.data);
  });

  fastify.get('/verify', async (request) => {
    const { userSign } = permissionService.extractCredentialsFromHeaders(request.headers);
    const verified = permissionService.verifyUserSignature(userSign, { touch: true });
    return {
      valid: verified.valid,
      ...(verified.id ? { id: verified.id } : {}),
      ...(verified.signPrefix ? { signPrefix: verified.signPrefix } : {}),
      ...(verified.label !== undefined ? { label: verified.label } : {}),
      status: verified.status,
      ...(verified.createdAt ? { createdAt: verified.createdAt } : {}),
      ...(verified.lastUsedAt !== undefined ? { lastUsedAt: verified.lastUsedAt } : {}),
    };
  });

  fastify.patch('/me', async (request, reply) => {
    const parsed = updateSignatureLabelInputSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '请求参数校验失败' });
    }
    const { userSign } = permissionService.extractCredentialsFromHeaders(request.headers);
    const result = permissionService.updateMySignatureLabel(userSign, parsed.data.label);
    if (!result.ok) {
      return reply.status(result.status).send({ error: result.error });
    }
    return result;
  });
};
