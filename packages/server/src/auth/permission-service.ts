import crypto from 'node:crypto';
import {
  ADMIN_TOKEN_HEADER,
  EDIT_SIGN_HEADER,
  USER_SIGN_HEADER,
  type AdminSignatureItem,
  type DiagramPermissionRole,
  type DiagramPermissionSummary,
  type IssueUserSignatureResult,
  type UserSignatureSource,
  type VerifyUserSignatureResult,
} from '@flowstudio/shared';
import type { DiagramRepository } from '../db/diagram-repository.js';

export const DEFAULT_ADMIN_PASSWORD = 'wj13141234';
export const PERSONAL_SIGN_PREFIX = 'fs_sig_';
const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_MAX_LOGIN_FAILURES = 5;
const DEFAULT_LOCK_DURATION_MS = 60 * 1000;
const DEFAULT_SIGNATURE_RATE_LIMIT_MAX = 10;
const DEFAULT_SIGNATURE_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURE_ENTRIES = 1000;

export interface PermissionCredentials {
  editSign?: string;
  adminToken?: string;
  userSign?: string;
}

export interface PermissionServiceOptions {
  adminPassword?: string;
  sessionTtlMs?: number;
  maxLoginFailures?: number;
  lockDurationMs?: number;
  signatureRateLimitMax?: number;
  signatureRateLimitWindowMs?: number;
}

export type AdminLoginOutcome =
  | { ok: true; token: string; expiresAt: string }
  | { ok: false; status: 401 | 429; error: string; retryAfterSec?: number };

export type IssueSignatureOutcome =
  | { ok: true; data: IssueUserSignatureResult }
  | { ok: false; status: 429; error: string; retryAfterSec: number };

export interface VerifiedUserSignature extends VerifyUserSignatureResult {
  signHash?: string;
}

interface LoginFailureState {
  count: number;
  lockedUntil: number;
}

interface RateLimitWindowState {
  count: number;
  resetAt: number;
}

export function generatePersonalSign(): string {
  return `${PERSONAL_SIGN_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
}

export function maskSignPrefix(rawSign: string): string {
  const body = rawSign.startsWith(PERSONAL_SIGN_PREFIX)
    ? rawSign.slice(PERSONAL_SIGN_PREFIX.length)
    : rawSign;
  if (body.length <= 8) return `${PERSONAL_SIGN_PREFIX}${body.slice(0, 4)}...`;
  return `${PERSONAL_SIGN_PREFIX}${body.slice(0, 4)}...${body.slice(-4)}`;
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

function readBearerToken(headers: Record<string, unknown>): string | undefined {
  const auth = readHeaderValue(headers, 'authorization');
  if (!auth) return undefined;
  const match = /^bearer\s+(.+)$/i.exec(auth);
  const token = match?.[1]?.trim();
  return token ? token : undefined;
}

export class PermissionService {
  private readonly adminPassword: string;
  private readonly sessionTtlMs: number;
  private readonly maxLoginFailures: number;
  private readonly lockDurationMs: number;
  private readonly signatureRateLimitMax: number;
  private readonly signatureRateLimitWindowMs: number;
  private readonly failureMap = new Map<string, LoginFailureState>();
  private readonly issueRateMap = new Map<string, RateLimitWindowState>();

  constructor(private readonly repo: DiagramRepository, options: PermissionServiceOptions = {}) {
    this.adminPassword =
      options.adminPassword || process.env.FLOWSTUDIO_ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;
    this.sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.maxLoginFailures = options.maxLoginFailures ?? DEFAULT_MAX_LOGIN_FAILURES;
    this.lockDurationMs = options.lockDurationMs ?? DEFAULT_LOCK_DURATION_MS;
    this.signatureRateLimitMax = options.signatureRateLimitMax ?? DEFAULT_SIGNATURE_RATE_LIMIT_MAX;
    this.signatureRateLimitWindowMs = options.signatureRateLimitWindowMs ?? DEFAULT_SIGNATURE_RATE_LIMIT_WINDOW_MS;
  }

  private pruneIssueRateMap(now: number): void {
    for (const [k, v] of this.issueRateMap) {
      if (v.resetAt <= now) this.issueRateMap.delete(k);
    }
    while (this.issueRateMap.size >= MAX_FAILURE_ENTRIES) {
      const oldestKey = this.issueRateMap.keys().next().value;
      if (oldestKey === undefined) break;
      this.issueRateMap.delete(oldestKey);
    }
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

  issueUserSignature(label: string | undefined, source: UserSignatureSource, clientIp: string): IssueSignatureOutcome {
    if (source === 'self') {
      const now = Date.now();
      this.pruneIssueRateMap(now);
      const key = clientIp || 'unknown';
      const current = this.issueRateMap.get(key);
      if (current && current.resetAt > now && current.count >= this.signatureRateLimitMax) {
        const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
        return {
          ok: false,
          status: 429,
          error: `签名生成过于频繁，请在 ${retryAfterSec} 秒后重试`,
          retryAfterSec,
        };
      }
      if (!current || current.resetAt <= now) {
        this.issueRateMap.set(key, { count: 1, resetAt: now + this.signatureRateLimitWindowMs });
      } else {
        current.count += 1;
      }
    }
    const sign = generatePersonalSign();
    const signHash = sha256Hex(sign);
    const signPrefix = maskSignPrefix(sign);
    const record = this.repo.createUserSignature({ signHash, signPrefix, label, source });
    return {
      ok: true,
      data: {
        id: record.id,
        sign,
        signPrefix: record.signPrefix,
        label: record.label,
        source: record.source,
        createdAt: record.createdAt,
      },
    };
  }

  verifyUserSignature(rawSign?: string | null, opts?: { touch?: boolean }): VerifiedUserSignature {
    if (!rawSign || typeof rawSign !== 'string') return { valid: false, status: 'not_found' };
    const trimmed = rawSign.trim();
    if (!trimmed) return { valid: false, status: 'not_found' };
    const signHash = sha256Hex(trimmed);
    const record = this.repo.getUserSignatureByHash(signHash);
    if (!record || !safeEqualSecret(signHash, record.signHash)) {
      return { valid: false, status: 'not_found' };
    }
    if (record.status !== 'active') {
      return {
        valid: false,
        id: record.id,
        signPrefix: record.signPrefix,
        label: record.label,
        status: 'revoked',
        createdAt: record.createdAt,
        lastUsedAt: record.lastUsedAt,
      };
    }
    if (opts?.touch) this.repo.touchUserSignatureLastUsed(record.id);
    return {
      valid: true,
      id: record.id,
      signPrefix: record.signPrefix,
      label: record.label,
      status: 'active',
      createdAt: record.createdAt,
      lastUsedAt: record.lastUsedAt,
      signHash: record.signHash,
    };
  }

  updateMySignatureLabel(
    rawSign: string | undefined,
    label: string,
  ): { ok: true; signPrefix: string; label: string } | { ok: false; status: 403; error: string } {
    const verified = this.verifyUserSignature(rawSign, { touch: true });
    if (!verified.valid || !verified.signHash) {
      return { ok: false, status: 403, error: verified.status === 'revoked' ? '个人签名已吊销' : '个人签名无效' };
    }
    const updated = this.repo.updateUserSignatureLabel(verified.signHash, label);
    if (!updated) return { ok: false, status: 403, error: '个人签名无效' };
    return { ok: true, signPrefix: updated.signPrefix, label: updated.label };
  }

  listAdminSignatures(): AdminSignatureItem[] {
    return this.repo.listUserSignatures();
  }

  revokeUserSignature(id: string): { item: AdminSignatureItem; diagramIds: string[] } | null {
    const record = this.repo.getUserSignatureById(id);
    if (!record) return null;
    const item = this.repo.setUserSignatureStatus(id, 'revoked');
    if (!item) return null;
    return { item, diagramIds: this.repo.listDiagramIdsByOwnerHash(record.signHash) };
  }

  restoreUserSignature(id: string): AdminSignatureItem | null {
    return this.repo.setUserSignatureStatus(id, 'active');
  }

  extractCredentialsFromHeaders(headers: Record<string, unknown>): PermissionCredentials {
    return {
      editSign: readHeaderValue(headers, EDIT_SIGN_HEADER),
      adminToken: readHeaderValue(headers, ADMIN_TOKEN_HEADER),
      userSign: readHeaderValue(headers, USER_SIGN_HEADER) ?? readBearerToken(headers),
    };
  }

  parseWsToken(rawToken?: string | null): PermissionCredentials {
    if (!rawToken || typeof rawToken !== 'string') return {};
    const trimmed = rawToken.trim();
    if (!trimmed) return {};
    if (trimmed.startsWith('admin:')) {
      const token = trimmed.slice('admin:'.length).trim();
      return token ? { adminToken: token } : {};
    }
    const creds: PermissionCredentials = {};
    for (const part of trimmed.split(';')) {
      const item = part.trim();
      if (item.startsWith('user:')) {
        const sign = item.slice('user:'.length).trim();
        if (sign) creds.userSign = sign;
      } else if (item.startsWith('sign:')) {
        const sign = item.slice('sign:'.length).trim();
        if (sign) creds.editSign = sign;
      }
    }
    return creds;
  }

  resolveDiagramAccessRole(diagramId: string, creds: PermissionCredentials): DiagramPermissionRole {
    return this.resolveDiagramPermission(diagramId, creds)?.role ?? 'readonly';
  }

  canManageDiagram(role: DiagramPermissionRole): boolean {
    return role === 'admin' || role === 'owner';
  }

  canCreateOrManageFolders(creds: PermissionCredentials): boolean {
    if (this.verifyAdminToken(creds.adminToken).valid) return true;
    return this.verifyUserSignature(creds.userSign, { touch: true }).valid;
  }

  resolveDiagramPermission(
    diagramId: string,
    creds: PermissionCredentials,
  ): DiagramPermissionSummary | null {
    const auth = this.repo.getDiagramAuthFields(diagramId);
    if (!auth) return null;
    const hasSign = auth.editSign.length > 0;
    if (this.verifyAdminToken(creds.adminToken).valid) {
      return hasSign
        ? { canEdit: true, role: 'admin', hasSign: true, editSign: auth.editSign }
        : { canEdit: true, role: 'admin', hasSign: false };
    }
    if (creds.userSign) {
      const verified = this.verifyUserSignature(creds.userSign, { touch: true });
      if (
        verified.valid &&
        verified.signHash &&
        auth.ownerSignHash.length > 0 &&
        safeEqualSecret(verified.signHash, auth.ownerSignHash)
      ) {
        return hasSign
          ? { canEdit: true, role: 'owner', hasSign: true, editSign: auth.editSign }
          : { canEdit: true, role: 'owner', hasSign: false };
      }
    }
    if (hasSign && creds.editSign && safeEqualSecret(creds.editSign, auth.editSign)) {
      return { canEdit: true, role: 'collaborator', hasSign: true, editSign: auth.editSign };
    }
    return { canEdit: false, role: 'readonly', hasSign };
  }

  canEditDiagram(diagramId: string, creds: PermissionCredentials): boolean {
    return Boolean(this.resolveDiagramPermission(diagramId, creds)?.canEdit);
  }
}
