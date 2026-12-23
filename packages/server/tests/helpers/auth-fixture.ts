import type { FastifyInstance } from 'fastify';
import { ADMIN_TOKEN_HEADER, USER_SIGN_HEADER } from '@flowstudio/shared';
import { DEFAULT_ADMIN_PASSWORD } from '../../src/auth/permission-service.js';

export async function issueTestUserSign(app: FastifyInstance, label = '测试用户'): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/signatures',
    payload: { label },
  });
  return res.json().sign as string;
}

export async function loginTestAdmin(app: FastifyInstance, password = DEFAULT_ADMIN_PASSWORD): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/admin/login',
    payload: { password },
  });
  return res.json().token as string;
}

export function userSignHeaders(sign: string): Record<string, string> {
  return { [USER_SIGN_HEADER]: sign };
}

export function adminHeaders(token: string): Record<string, string> {
  return { [ADMIN_TOKEN_HEADER]: token };
}
