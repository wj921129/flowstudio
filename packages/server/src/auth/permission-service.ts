import crypto from 'node:crypto';
import {
  ADMIN_TOKEN_HEADER,
  EDIT_SIGN_HEADER,
  type DiagramPermissionSummary,
} from '@flowstudio/shared';
import type { DiagramRepository } from '../db/diagram-repository.js';

export const DEFAULT_ADMIN_PASSWORD = 'wj13141234';
const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_MAX_LOGIN_FAILURES = 5;
const DEFAULT_LOCK_DURATION_MS = 60 * 1000;
const MAX_FAILURE_ENTRIES = 1000;

export interface PermissionCredentials {
  editSign?: string;
  adminToken?: string;
}

export interface PermissionServiceOptions {
  adminPassword?: string;
  sessionTtlMs?: number;
  maxLoginFailures?: number;
  lockDurationMs?: number;
}

export type AdminLoginOutcome =
  | { ok: true; token: string; expiresAt: string }
  | { ok: false; status: 401 | 429; error: string; retryAfterSec?: number };

interface LoginFailureState {
  count: number;
  lockedUntil: number;
}

export function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function safeEqualSecret(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

export function parseTrustProxy(raw?: string | boolean | string[]): boolean | string | string[] {
  if (typeof raw === 'boolean' || Array.isArray(raw)) return raw;
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === 'false' || trimmed === '0') return false;
  if (trimmed === 'true' || trimmed === '1') return true;
  if (trimmed.includes(',')) return trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  return trimmed;
}

function readHeaderValue(headers: Record<string, unknown>, key: string): string | undefined {
  const raw = headers[key] ?? headers[key.toLowerCase()];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (Array.isArray(raw) && typeof raw[0] === 'string') {
    const trimmed = raw[0].trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

export class PermissionService {
  private readonly adminPassword: string;
  private readonly sessionTtlMs: number;
  private readonly maxLoginFailures: number;
  private readonly lockDurationMs: number;
  private readonly failureMap = new Map<string, LoginFailureState>();

  constructor(private readonly repo: DiagramRepository, options: PermissionServiceOptions = {}) {
    this.adminPassword =
      options.adminPassword || process.env.FLOWSTUDIO_ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;
    this.sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.maxLoginFailures = options.maxLoginFailures ?? DEFAULT_MAX_LOGIN_FAILURES;
    this.lockDurationMs = options.lockDurationMs ?? DEFAULT_LOCK_DURATION_MS;
  }

  private pruneFailureMap(now: number): void {
    for (const [k, v] of this.failureMap) {
      if (v.lockedUntil > 0 && v.lockedUntil <= now) {
        this.failureMap.delete(k);
      }
    }
    while (this.failureMap.size >= MAX_FAILURE_ENTRIES) {
      const oldestKey = this.failureMap.keys().next().value;
      if (oldestKey === undefined) break;
      this.failureMap.delete(oldestKey);
    }
  }

  loginAdmin(password: string, clientIp: string): AdminLoginOutcome {
    const now = Date.now();
    this.pruneFailureMap(now);
    const key = clientIp || 'unknown';
    const state = this.failureMap.get(key);
    if (state && state.lockedUntil > now) {
      const retryAfterSec = Math.max(1, Math.ceil((state.lockedUntil - now) / 1000));
      return { ok: false, status: 429, error: `密码错误次数过多，请在 ${retryAfterSec} 秒后重试`, retryAfterSec };
    }

    if (!password || !safeEqualSecret(password, this.adminPassword)) {
      const nextCount = (state && state.lockedUntil > 0 && state.lockedUntil <= now ? 0 : state?.count ?? 0) + 1;
      if (nextCount >= this.maxLoginFailures) {
        const lockedUntil = now + this.lockDurationMs;
        this.failureMap.set(key, { count: nextCount, lockedUntil });
        const retryAfterSec = Math.max(1, Math.ceil(this.lockDurationMs / 1000));
        return { ok: false, status: 429, error: `密码错误次数过多，已锁定 ${retryAfterSec} 秒`, retryAfterSec };
      }
      this.failureMap.set(key, { count: nextCount, lockedUntil: 0 });
      return { ok: false, status: 401, error: '管理员密码错误' };
    }

    this.failureMap.delete(key);
    this.repo.purgeExpiredAdminSessions(now);
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAtMs = now + this.sessionTtlMs;
    this.repo.insertAdminSession(sha256Hex(token), expiresAtMs);
    return { ok: true, token, expiresAt: new Date(expiresAtMs).toISOString() };
  }

  verifyAdminToken(token?: string | null): { valid: boolean; expiresAt?: string } {
    if (!token || typeof token !== 'string') return { valid: false };
    const trimmed = token.trim();
    if (!trimmed) return { valid: false };
    const hash = sha256Hex(trimmed);
    const session = this.repo.getAdminSession(hash);
    if (!session) return { valid: false };
    if (session.expiresAt <= Date.now()) {
      this.repo.deleteAdminSession(hash);
      return { valid: false };
    }
    return { valid: true, expiresAt: new Date(session.expiresAt).toISOString() };
  }

  logoutAdmin(token?: string | null): boolean {
    if (!token || typeof token !== 'string' || !token.trim()) return false;
    return this.repo.deleteAdminSession(sha256Hex(token.trim()));
  }

  extractCredentialsFromHeaders(headers: Record<string, unknown>): PermissionCredentials {
    return {
      editSign: readHeaderValue(headers, EDIT_SIGN_HEADER),
      adminToken: readHeaderValue(headers, ADMIN_TOKEN_HEADER),
    };
  }

  parseWsToken(rawToken?: string | null): PermissionCredentials {
    if (!rawToken || typeof rawToken !== 'string') return {};
    if (rawToken.startsWith('admin:')) {
      const token = rawToken.slice('admin:'.length).trim();
      return token ? { adminToken: token } : {};
    }
    if (rawToken.startsWith('sign:')) {
      const sign = rawToken.slice('sign:'.length).trim();
      return sign ? { editSign: sign } : {};
    }
    return {};
  }

  resolveDiagramPermission(
    diagramId: string,
    creds: PermissionCredentials,
  ): DiagramPermissionSummary | null {
    const storedSign = this.repo.getDiagramEditSign(diagramId);
    if (storedSign === null) return null;
    const hasSign = storedSign.length > 0;
    if (this.verifyAdminToken(creds.adminToken).valid) {
      return hasSign
        ? { canEdit: true, role: 'admin', hasSign: true, editSign: storedSign }
        : { canEdit: true, role: 'admin', hasSign: false };
    }
    if (hasSign && creds.editSign && safeEqualSecret(creds.editSign, storedSign)) {
      return { canEdit: true, role: 'owner', hasSign: true, editSign: storedSign };
    }
    return { canEdit: false, role: 'readonly', hasSign };
  }

  canEditDiagram(diagramId: string, creds: PermissionCredentials): boolean {
    return Boolean(this.resolveDiagramPermission(diagramId, creds)?.canEdit);
  }
}
