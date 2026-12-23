import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import * as Y from 'yjs';
import type {
  AdminSignatureItem,
  AiBatchEntityDiff,
  AiBatchRecord,
  AiBatchStatus,
  CreateDiagramResult,
  DiagramSummary,
  FolderSummary,
  RotateSignResult,
  SnapshotSummary,
  UserSignatureSource,
  UserSignatureStatus,
} from '@flowstudio/shared';

export interface UserSignatureRecord {
  id: string;
  signHash: string;
  signPrefix: string;
  label: string;
  source: UserSignatureSource;
  status: UserSignatureStatus;
  createdAt: string;
  lastUsedAt: string | null;
}

interface UserSignatureRow {
  id: string;
  sign_hash: string;
  sign_prefix: string;
  label: string;
  source: string;
  status: string;
  created_at: string;
  last_used_at: string | null;
}

interface AdminSignatureRow extends Omit<UserSignatureRow, 'sign_hash'> {
  diagram_count: number;
}

export function generateEditSign(): string {
  return crypto.randomBytes(16).toString('base64url');
}

interface SnapshotRow {
  id: string;
  diagram_id: string;
  label: string;
  trigger_type: string;
  ydoc_state: Buffer;
  created_at: string;
}

interface DiagramRow {
  id: string;
  title: string;
  description: string;
  thumbnail: string;
  folder_id: string | null;
  ydoc_state: Buffer | null;
  created_at: string;
  updated_at: string;
}

interface FolderRow {
  id: string;
  name: string;
  sort_order: number;
  diagram_count: number;
  created_at: string;
  updated_at: string;
}

function createRepoError(code: 'DUPLICATE_FOLDER_NAME' | 'FOLDER_NOT_FOUND', message: string): Error {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

interface AiBatchRow {
  batch_id: string;
  diagram_id: string;
  agent_name: string | null;
  summary: string;
  status: string;
  diffs: string;
  created_at: string;
}

export class DiagramRepository {
  constructor(private db: Database.Database) {}

  /**
   * 查询所有图表列表，支持按标题模糊搜索与分页
   */
  listDiagrams(
    searchQuery?: string,
    options?: { limit?: number; offset?: number; folderId?: string | null; ownerSignHash?: string },
  ): DiagramSummary[] {
    if (options?.ownerSignHash !== undefined && options.ownerSignHash.length === 0) return [];
    const limit = options?.limit ?? -1;
    const offset = options?.offset ?? 0;
    const trimmed = searchQuery?.trim();
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (trimmed && trimmed.length > 0) {
      const escaped = trimmed.replace(/[\\%_]/g, (ch) => `\\${ch}`);
      where.push(`title LIKE ? ESCAPE '\\'`);
      params.push(`%${escaped}%`);
    }
    if (options?.folderId === null || options?.folderId === 'uncategorized') {
      where.push(`folder_id IS NULL`);
    } else if (typeof options?.folderId === 'string' && options.folderId.length > 0) {
      where.push(`folder_id = ?`);
      params.push(options.folderId);
    }
    if (options?.ownerSignHash !== undefined) {
      where.push(`owner_sign_hash = ?`);
      params.push(options.ownerSignHash);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    params.push(limit, offset);
    const rows = this.db
      .prepare<Array<string | number>, DiagramRow>(`
        SELECT id, title, description, thumbnail, folder_id, created_at, updated_at
        FROM diagrams
        ${whereClause}
        ORDER BY updated_at DESC
        LIMIT ? OFFSET ?
      `)
      .all(...params);

    return rows.map((r) => this.mapRowToSummary(r));
  }

  /**
   * 根据 ID 查询图表元数据
   */
  getDiagramById(id: string): DiagramSummary | null {
    const stmt = this.db.prepare<[string], DiagramRow>(`
      SELECT id, title, description, thumbnail, folder_id, created_at, updated_at
      FROM diagrams
      WHERE id = ?
    `);
    const row = stmt.get(id);
    return row ? this.mapRowToSummary(row) : null;
  }

  /**
   * 创建新图表
   */
  createDiagram(input: {
    id?: string;
    title: string;
    description?: string;
    thumbnail?: string;
    editSign?: string;
    ownerSignHash?: string;
  }): CreateDiagramResult {
    const id = input.id ?? `diag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const title = input.title.trim();
    const description = input.description?.trim() ?? '';
    const thumbnail = input.thumbnail ?? '';
    const editSign = input.editSign ?? generateEditSign();
    const ownerSignHash = input.ownerSignHash ?? '';

    // 初始化一个空的 Y.Doc 并写入初始标题
    const doc = new Y.Doc();
    doc.getMap('meta').set('title', title);
    const initialUpdate = Buffer.from(Y.encodeStateAsUpdate(doc));

    const stmt = this.db.prepare(`
      INSERT INTO diagrams (id, title, description, thumbnail, ydoc_state, edit_sign, owner_sign_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(id, title, description, thumbnail, initialUpdate, editSign, ownerSignHash, now, now);

    return {
      id,
      title,
      description,
      thumbnail,
      folderId: null,
      createdAt: now,
      updatedAt: now,
      editSign,
    };
  }

  /**
   * 更新图表元数据（标题、描述、缩略图）
   */
  updateDiagram(
    id: string,
    input: { title?: string; description?: string; thumbnail?: string },
    options: { syncYDocTitle?: boolean } = {},
  ): DiagramSummary | null {
    const existing = this.getDiagramById(id);
    if (!existing) return null;

    const title = input.title !== undefined ? input.title.trim() : existing.title;
    const description = input.description !== undefined ? input.description.trim() : existing.description;
    const thumbnail = input.thumbnail !== undefined ? input.thumbnail : existing.thumbnail;
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      UPDATE diagrams
      SET title = ?, description = ?, thumbnail = ?, updated_at = ?
      WHERE id = ?
    `);
    stmt.run(title, description, thumbnail, now, id);

    // 如果标题变动且存在 Y.Doc 二进制状态，同步更新内部 Y.Doc 的 meta.title。
    // 在线文档存在时必须由调用方经 DocumentWriter 写入 Live Doc，跳过此处冷写，
    // 否则冷/热两份状态会并发 set 同名键，合并结果不可预期。
    if (options.syncYDocTitle !== false && input.title !== undefined && input.title.trim() !== existing.title) {
      const rawState = this.getYDocState(id);
      if (rawState) {
        const doc = new Y.Doc();
        Y.applyUpdate(doc, rawState);
        doc.getMap('meta').set('title', title);
        // 走增量合并落库，避免在线协同期间被整包覆盖
        this.saveYDocState(id, Y.encodeStateAsUpdate(doc));
      }
    }

    return {
      id,
      title,
      description,
      thumbnail,
      folderId: existing.folderId ?? null,
      createdAt: existing.createdAt,
      updatedAt: now,
    };
  }

  /**
   * 删除指定图表
   */
  deleteDiagram(id: string): boolean {
    const stmt = this.db.prepare(`DELETE FROM diagrams WHERE id = ?`);
    const info = stmt.run(id);
    return info.changes > 0;
  }

  /**
   * 复制图表（深拷贝 Y.Doc 状态，标题追加“ (副本)”）
   */
  duplicateDiagram(sourceId: string, options?: { ownerSignHash?: string }): CreateDiagramResult | null {
    const src = this.getDiagramById(sourceId);
    if (!src) return null;

    const newId = `diag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const newTitle = `${src.title} (副本)`;
    const editSign = generateEditSign();
    const ownerSignHash = options?.ownerSignHash ?? '';

    let nextUpdateBuffer: Buffer;
    const srcState = this.getYDocState(sourceId);
    if (srcState) {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, srcState);
      doc.getMap('meta').set('title', newTitle);
      nextUpdateBuffer = Buffer.from(Y.encodeStateAsUpdate(doc));
    } else {
      const doc = new Y.Doc();
      doc.getMap('meta').set('title', newTitle);
      nextUpdateBuffer = Buffer.from(Y.encodeStateAsUpdate(doc));
    }

    const stmt = this.db.prepare(`
      INSERT INTO diagrams (id, title, description, thumbnail, folder_id, ydoc_state, edit_sign, owner_sign_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const folderId = src.folderId ?? null;
    stmt.run(newId, newTitle, src.description, src.thumbnail, folderId, nextUpdateBuffer, editSign, ownerSignHash, now, now);

    return {
      id: newId,
      title: newTitle,
      description: src.description,
      thumbnail: src.thumbnail,
      folderId,
      createdAt: now,
      updatedAt: now,
      editSign,
    };
  }

  listFolders(): FolderSummary[] {
    const rows = this.db
      .prepare<[], FolderRow>(`
        SELECT f.id, f.name, f.sort_order, f.created_at, f.updated_at, COUNT(d.id) AS diagram_count
        FROM folders f
        LEFT JOIN diagrams d ON d.folder_id = f.id
        GROUP BY f.id
        ORDER BY f.sort_order ASC, f.created_at ASC
      `)
      .all();
    return rows.map((r) => this.mapFolderRow(r));
  }

  countUncategorizedDiagrams(): number {
    const row = this.db
      .prepare<[], { cnt: number }>(`SELECT COUNT(*) AS cnt FROM diagrams WHERE folder_id IS NULL`)
      .get();
    return Number(row?.cnt ?? 0);
  }

  getFolderById(id: string): FolderSummary | null {
    const row = this.db
      .prepare<[string], FolderRow>(`
        SELECT f.id, f.name, f.sort_order, f.created_at, f.updated_at, COUNT(d.id) AS diagram_count
        FROM folders f
        LEFT JOIN diagrams d ON d.folder_id = f.id
        WHERE f.id = ?
        GROUP BY f.id
      `)
      .get(id);
    return row ? this.mapFolderRow(row) : null;
  }

  createFolder(name: string): FolderSummary {
    const cleanName = name.trim();
    const id = `fld-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const maxRow = this.db
      .prepare<[], { next_order: number }>(`SELECT COALESCE(MAX(sort_order) + 1, 0) AS next_order FROM folders`)
      .get();
    const sortOrder = maxRow?.next_order ?? 0;
    try {
      this.db
        .prepare(`INSERT INTO folders (id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
        .run(id, cleanName, sortOrder, now, now);
    } catch (err: any) {
      if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        throw createRepoError('DUPLICATE_FOLDER_NAME', '文件夹名称已存在');
      }
      throw err;
    }
    return { id, name: cleanName, sortOrder, diagramCount: 0, createdAt: now, updatedAt: now };
  }

  renameFolder(id: string, name: string): FolderSummary | null {
    const existing = this.getFolderById(id);
    if (!existing) return null;
    const cleanName = name.trim();
    const now = new Date().toISOString();
    try {
      this.db
        .prepare(`UPDATE folders SET name = ?, updated_at = ? WHERE id = ?`)
        .run(cleanName, now, id);
    } catch (err: any) {
      if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        throw createRepoError('DUPLICATE_FOLDER_NAME', '文件夹名称已存在');
      }
      throw err;
    }
    return { ...existing, name: cleanName, updatedAt: now };
  }

  deleteFolder(id: string): boolean {
    return this.db.transaction(() => {
      this.db.prepare(`UPDATE diagrams SET folder_id = NULL WHERE folder_id = ?`).run(id);
      return this.db.prepare(`DELETE FROM folders WHERE id = ?`).run(id).changes > 0;
    })();
  }

  moveDiagramToFolder(diagramId: string, folderId: string | null): DiagramSummary | null {
    const existing = this.getDiagramById(diagramId);
    if (!existing) return null;
    if (folderId !== null && !this.getFolderById(folderId)) {
      throw createRepoError('FOLDER_NOT_FOUND', '目标文件夹不存在');
    }
    this.db.prepare(`UPDATE diagrams SET folder_id = ? WHERE id = ?`).run(folderId, diagramId);
    return { ...existing, folderId };
  }

  getDiagramEditSign(id: string): string | null {
    const row = this.db
      .prepare<[string], { edit_sign: string }>(`SELECT edit_sign FROM diagrams WHERE id = ?`)
      .get(id);
    return row ? row.edit_sign : null;
  }

  getDiagramOwnerSignHash(id: string): string | null {
    const row = this.db
      .prepare<[string], { owner_sign_hash: string }>(`SELECT owner_sign_hash FROM diagrams WHERE id = ?`)
      .get(id);
    return row ? row.owner_sign_hash : null;
  }

  getDiagramAuthFields(id: string): { editSign: string; ownerSignHash: string } | null {
    const row = this.db
      .prepare<[string], { edit_sign: string; owner_sign_hash: string }>(
        `SELECT edit_sign, owner_sign_hash FROM diagrams WHERE id = ?`,
      )
      .get(id);
    return row ? { editSign: row.edit_sign, ownerSignHash: row.owner_sign_hash } : null;
  }

  listDiagramOwnerHashes(ids: string[]): Map<string, string> {
    const result = new Map<string, string>();
    if (ids.length === 0) return result;
    const placeholders = ids.map(() => '?').join(', ');
    const rows = this.db
      .prepare<string[], { id: string; owner_sign_hash: string }>(
        `SELECT id, owner_sign_hash FROM diagrams WHERE id IN (${placeholders})`,
      )
      .all(...ids);
    for (const row of rows) result.set(row.id, row.owner_sign_hash);
    return result;
  }

  listDiagramIdsByOwnerHash(ownerSignHash: string): string[] {
    if (!ownerSignHash) return [];
    const rows = this.db
      .prepare<[string], { id: string }>(`SELECT id FROM diagrams WHERE owner_sign_hash = ?`)
      .all(ownerSignHash);
    return rows.map((r) => r.id);
  }

  createUserSignature(input: {
    signHash: string;
    signPrefix: string;
    label?: string;
    source: UserSignatureSource;
  }): UserSignatureRecord {
    const id = crypto.randomUUID();
    const label = input.label?.trim() ?? '';
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO user_signatures (id, sign_hash, sign_prefix, label, source, status, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, NULL)`,
      )
      .run(id, input.signHash, input.signPrefix, label, input.source, now);
    return {
      id,
      signHash: input.signHash,
      signPrefix: input.signPrefix,
      label,
      source: input.source,
      status: 'active',
      createdAt: now,
      lastUsedAt: null,
    };
  }

  getUserSignatureByHash(signHash: string): UserSignatureRecord | null {
    if (!signHash) return null;
    const row = this.db
      .prepare<[string], UserSignatureRow>(
        `SELECT id, sign_hash, sign_prefix, label, source, status, created_at, last_used_at
         FROM user_signatures WHERE sign_hash = ?`,
      )
      .get(signHash);
    return row ? this.mapUserSignatureRow(row) : null;
  }

  getUserSignatureById(id: string): UserSignatureRecord | null {
    const row = this.db
      .prepare<[string], UserSignatureRow>(
        `SELECT id, sign_hash, sign_prefix, label, source, status, created_at, last_used_at
         FROM user_signatures WHERE id = ?`,
      )
      .get(id);
    return row ? this.mapUserSignatureRow(row) : null;
  }

  listUserSignatures(): AdminSignatureItem[] {
    const rows = this.db
      .prepare<[], AdminSignatureRow>(`
        SELECT s.id, s.sign_prefix, s.label, s.source, s.status, s.created_at, s.last_used_at,
               COUNT(d.id) AS diagram_count
        FROM user_signatures s
        LEFT JOIN diagrams d ON d.owner_sign_hash = s.sign_hash
        GROUP BY s.id
        ORDER BY s.created_at DESC
      `)
      .all();
    return rows.map((r) => ({
      id: r.id,
      signPrefix: r.sign_prefix,
      label: r.label,
      source: r.source as UserSignatureSource,
      status: r.status as UserSignatureStatus,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
      diagramCount: Number(r.diagram_count ?? 0),
    }));
  }

  touchUserSignatureLastUsed(id: string, nowMs = Date.now(), minIntervalMs = 60_000): boolean {
    const row = this.db
      .prepare<[string], { last_used_at: string | null }>(`SELECT last_used_at FROM user_signatures WHERE id = ?`)
      .get(id);
    if (!row) return false;
    if (row.last_used_at) {
      const prev = Date.parse(row.last_used_at);
      if (Number.isFinite(prev) && nowMs - prev < minIntervalMs) return false;
    }
    this.db
      .prepare(`UPDATE user_signatures SET last_used_at = ? WHERE id = ?`)
      .run(new Date(nowMs).toISOString(), id);
    return true;
  }

  updateUserSignatureLabel(signHash: string, label: string): UserSignatureRecord | null {
    const existing = this.getUserSignatureByHash(signHash);
    if (!existing) return null;
    const clean = label.trim();
    this.db.prepare(`UPDATE user_signatures SET label = ? WHERE id = ?`).run(clean, existing.id);
    return { ...existing, label: clean };
  }

  setUserSignatureStatus(id: string, status: UserSignatureStatus): AdminSignatureItem | null {
    const existing = this.getUserSignatureById(id);
    if (!existing) return null;
    this.db.prepare(`UPDATE user_signatures SET status = ? WHERE id = ?`).run(status, id);
    const countRow = this.db
      .prepare<[string], { cnt: number }>(`SELECT COUNT(*) AS cnt FROM diagrams WHERE owner_sign_hash = ?`)
      .get(existing.signHash);
    return {
      id: existing.id,
      signPrefix: existing.signPrefix,
      label: existing.label,
      source: existing.source,
      status,
      createdAt: existing.createdAt,
      lastUsedAt: existing.lastUsedAt,
      diagramCount: Number(countRow?.cnt ?? 0),
    };
  }

  private mapUserSignatureRow(row: UserSignatureRow): UserSignatureRecord {
    return {
      id: row.id,
      signHash: row.sign_hash,
      signPrefix: row.sign_prefix,
      label: row.label,
      source: row.source as UserSignatureSource,
      status: row.status as UserSignatureStatus,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
    };
  }

  rotateDiagramEditSign(id: string): RotateSignResult | null {
    const existing = this.getDiagramById(id);
    if (!existing) return null;
    const editSign = generateEditSign();
    const rotatedAt = new Date().toISOString();
    this.db.prepare(`UPDATE diagrams SET edit_sign = ?, updated_at = ? WHERE id = ?`).run(editSign, rotatedAt, id);
    return { editSign, rotatedAt };
  }

  insertAdminSession(tokenHash: string, expiresAt: number): void {
    this.db
      .prepare(`INSERT OR REPLACE INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)`)
      .run(tokenHash, expiresAt, new Date().toISOString());
  }

  getAdminSession(tokenHash: string): { tokenHash: string; expiresAt: number; createdAt: string } | null {
    const row = this.db
      .prepare<[string], { token_hash: string; expires_at: number; created_at: string }>(
        `SELECT token_hash, expires_at, created_at FROM admin_sessions WHERE token_hash = ?`,
      )
      .get(tokenHash);
    if (!row) return null;
    return { tokenHash: row.token_hash, expiresAt: row.expires_at, createdAt: row.created_at };
  }

  deleteAdminSession(tokenHash: string): boolean {
    return this.db.prepare(`DELETE FROM admin_sessions WHERE token_hash = ?`).run(tokenHash).changes > 0;
  }

  purgeExpiredAdminSessions(now = Date.now()): number {
    return this.db.prepare(`DELETE FROM admin_sessions WHERE expires_at <= ?`).run(now).changes;
  }

  /**
   * 读取 Y.Doc 二进制状态
   */
  getYDocState(id: string): Uint8Array | null {
    const stmt = this.db.prepare<[string], { ydoc_state: Buffer | null }>(`
      SELECT ydoc_state FROM diagrams WHERE id = ?
    `);
    const row = stmt.get(id);
    if (!row || !row.ydoc_state) return null;
    return new Uint8Array(row.ydoc_state);
  }

  /**
   * 保存 Y.Doc 二进制状态更新（CRDT 增量合并写回）
   *
   * 防覆盖关键点：若库中已有状态，必须通过 `Y.mergeUpdates` 合并后再落库，
   * 严禁整包 `SET ydoc_state = excluded.ydoc_state`，否则在线同事未落库的改动会被静默冲掉。
   * 同时若图表已被删除（行不存在），直接丢弃这次残余防抖写入，杜绝“删图复活”。
   */
  saveYDocState(id: string, update: Uint8Array, titleFromMeta?: string): boolean {
    const existing = this.db
      .prepare<[string], { ydoc_state: Buffer | null }>(`SELECT ydoc_state FROM diagrams WHERE id = ?`)
      .get(id);

    if (!existing) {
      // 图表已删除：忽略尚未落库的防抖残余更新
      return false;
    }

    const merged =
      existing.ydoc_state && existing.ydoc_state.byteLength > 0
        ? Y.mergeUpdates([new Uint8Array(existing.ydoc_state), update])
        : update;

    const now = new Date().toISOString();
    const cleanTitle = titleFromMeta?.trim();

    if (cleanTitle && cleanTitle.length > 0) {
      this.db
        .prepare(
          `UPDATE diagrams SET ydoc_state = ?, title = ?, updated_at = ? WHERE id = ?`,
        )
        .run(Buffer.from(merged), cleanTitle, now, id);
    } else {
      this.db
        .prepare(`UPDATE diagrams SET ydoc_state = ?, updated_at = ? WHERE id = ?`)
        .run(Buffer.from(merged), now, id);
    }
    return true;
  }

  /**
   * 仅替换二进制状态，不触碰 updated_at。
   * 供加载期压缩使用：维护动作不应伪装成用户的协作编辑记录。
   */
  replaceYDocState(id: string, update: Uint8Array): void {
    this.db
      .prepare(`UPDATE diagrams SET ydoc_state = ? WHERE id = ?`)
      .run(Buffer.from(update), id);
  }

  /**
   * 列出全部图表的缩略图与二进制状态，供数据卫生定向迁移扫描
   */
  listDiagramStates(): Array<{ id: string; thumbnail: string; ydocState: Uint8Array | null }> {
    const stmt = this.db.prepare<[], { id: string; thumbnail: string | null; ydoc_state: Buffer | null }>(`
      SELECT id, thumbnail, ydoc_state FROM diagrams
    `);
    return stmt.all().map((r) => ({
      id: r.id,
      thumbnail: r.thumbnail ?? '',
      ydocState: r.ydoc_state ? new Uint8Array(r.ydoc_state) : null,
    }));
  }

  /**
   * 仅清空缩略图，不触碰 updated_at（数据卫生动作不应改变看板排序）
   */
  clearThumbnail(id: string): boolean {
    const info = this.db
      .prepare(`UPDATE diagrams SET thumbnail = '' WHERE id = ? AND thumbnail <> ''`)
      .run(id);
    return info.changes > 0;
  }

  /**
   * 为指定图表创建历史版本快照（冷文档路径，直接读取 SQLite 状态）
   *
   * 在线文档享有 500ms~2s 的落库防抖窗口，此时 SQLite 可能落后于 Live Doc。
   * 服务端在线场景请改用 `DocumentWriter.createSnapshot`，由它优先截取 Live Doc 最新状态。
   */
  createSnapshot(
    diagramId: string,
    label: string,
    triggerType: 'manual' | 'ai_batch' | 'auto' | 'timer' = 'manual'
  ): SnapshotSummary | null {
    const currentState = this.getYDocState(diagramId);
    if (!currentState) return null;
    return this.createSnapshotFromState(diagramId, currentState, label, triggerType);
  }

  /**
   * 使用调用方提供的 Y.Doc 状态创建快照（供在线优先路径复用）
   */
  createSnapshotFromState(
    diagramId: string,
    state: Uint8Array,
    label: string,
    triggerType: 'manual' | 'ai_batch' | 'auto' | 'timer' = 'manual'
  ): SnapshotSummary {
    const snapshotId = `snap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const cleanLabel = label.trim() || '版本快照';

    const stmt = this.db.prepare(`
      INSERT INTO snapshots (id, diagram_id, ydoc_state, label, trigger_type, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(snapshotId, diagramId, Buffer.from(state), cleanLabel, triggerType, now);

    return {
      id: snapshotId,
      diagramId,
      label: cleanLabel,
      triggerType,
      createdAt: now,
    };
  }

  /**
   * 查询指定图表的所有历史快照列表 (按时间倒序，支持分页)
   */
  listSnapshots(diagramId: string, options?: { limit?: number; offset?: number }): SnapshotSummary[] {
    const limit = options?.limit ?? -1;
    const offset = options?.offset ?? 0;
    const stmt = this.db.prepare<[string, number, number], SnapshotRow>(`
      SELECT id, diagram_id, label, trigger_type, created_at
      FROM snapshots
      WHERE diagram_id = ?
      ORDER BY created_at DESC
      LIMIT ? OFFSET ?
    `);
    const rows = stmt.all(diagramId, limit, offset);
    return rows.map((r) => ({
      id: r.id,
      diagramId: r.diagram_id,
      label: r.label,
      triggerType: r.trigger_type as 'manual' | 'ai_batch' | 'auto' | 'timer',
      createdAt: r.created_at,
    }));
  }

  /**
   * 读取指定快照的二进制 Y.Doc 状态
   */
  getSnapshotState(snapshotId: string): Uint8Array | null {
    const stmt = this.db.prepare<[string], { ydoc_state: Buffer }>(`
      SELECT ydoc_state FROM snapshots WHERE id = ?
    `);
    const row = stmt.get(snapshotId);
    if (!row || !row.ydoc_state) return null;
    return new Uint8Array(row.ydoc_state);
  }

  /**
   * 查询快照归属的图表 ID（跨图恢复校验）
   */
  getSnapshotDiagramId(snapshotId: string): string | null {
    const stmt = this.db.prepare<[string], { diagram_id: string }>(`
      SELECT diagram_id FROM snapshots WHERE id = ?
    `);
    const row = stmt.get(snapshotId);
    return row?.diagram_id ?? null;
  }

  /**
   * 写入一条 AI 批次账本记录（已存在则覆盖）
   */
  insertAiBatch(record: AiBatchRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO ai_batches (batch_id, diagram_id, agent_name, summary, status, diffs, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(batch_id) DO UPDATE SET
        agent_name = excluded.agent_name,
        summary = excluded.summary,
        status = excluded.status,
        diffs = excluded.diffs
    `);
    stmt.run(
      record.batchId,
      record.diagramId,
      record.agentName ?? null,
      record.summary,
      record.status,
      JSON.stringify(record.diffs),
      record.createdAt,
    );
  }

  /**
   * 查询指定图表最近的 AI 批次（含实体级 Diff 明细）
   *
   * 保留策略：账本表按图永久保留全部批次，查询端只取最近 `limit` 条；
   * 历史行不会自动清理（撤回能力依赖账本），如需回收空间由运维按图/按时间归档。
   */
  listAiBatches(diagramId: string, limit = 20): AiBatchRecord[] {
    const stmt = this.db.prepare<[string, number], AiBatchRow>(`
      SELECT batch_id, diagram_id, agent_name, summary, status, diffs, created_at
      FROM ai_batches
      WHERE diagram_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `);
    return stmt.all(diagramId, limit).map((row) => this.mapAiBatchRow(row));
  }

  /**
   * 查询指定图表的单个 AI 批次
   */
  getAiBatch(diagramId: string, batchId: string): AiBatchRecord | null {
    const stmt = this.db.prepare<[string, string], AiBatchRow>(`
      SELECT batch_id, diagram_id, agent_name, summary, status, diffs, created_at
      FROM ai_batches
      WHERE diagram_id = ? AND batch_id = ?
    `);
    const row = stmt.get(diagramId, batchId);
    return row ? this.mapAiBatchRow(row) : null;
  }

  /**
   * 更新批次状态与 Diff 明细（撤回后回写账本）
   */
  updateAiBatch(batchId: string, status: AiBatchStatus, diffs: AiBatchEntityDiff[]): void {
    this.db
      .prepare(`UPDATE ai_batches SET status = ?, diffs = ? WHERE batch_id = ?`)
      .run(status, JSON.stringify(diffs), batchId);
  }

  private mapAiBatchRow(row: AiBatchRow): AiBatchRecord {
    let diffs: AiBatchEntityDiff[] = [];
    try {
      const parsed = JSON.parse(row.diffs);
      if (Array.isArray(parsed)) diffs = parsed as AiBatchEntityDiff[];
    } catch {
      diffs = [];
    }
    return {
      batchId: row.batch_id,
      diagramId: row.diagram_id,
      agentName: row.agent_name ?? undefined,
      summary: row.summary,
      status: (row.status as AiBatchStatus) ?? 'active',
      diffs,
      createdAt: row.created_at,
    };
  }

  private mapFolderRow(row: FolderRow): FolderSummary {
    return {
      id: row.id,
      name: row.name,
      sortOrder: row.sort_order,
      diagramCount: Number(row.diagram_count ?? 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapRowToSummary(row: DiagramRow): DiagramSummary {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      thumbnail: row.thumbnail,
      folderId: row.folder_id ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
