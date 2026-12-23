import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import Database from 'better-sqlite3';
import {
  DEFAULT_DATABASE_MIGRATIONS,
  initDatabase,
  runDatabaseMigrations,
} from '../src/db/database.js';
import { DiagramRepository } from '../src/db/diagram-repository.js';

describe('DiagramRepository', () => {
  let db: Database.Database;
  let repo: DiagramRepository;

  beforeEach(() => {
    db = initDatabase(':memory:');
    repo = new DiagramRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  it('supports create, search list, update, and delete', () => {
    const d1 = repo.createDiagram({ title: '订单履约主流程', description: '核心链路' });
    repo.createDiagram({ title: '退货逆向流程' });

    expect(repo.listDiagrams().length).toBe(2);
    expect(repo.listDiagrams('退货').length).toBe(1);

    const updated = repo.updateDiagram(d1.id, { title: '订单履约 V2', thumbnail: '<svg></svg>' });
    expect(updated?.title).toBe('订单履约 V2');
    expect(updated?.thumbnail).toBe('<svg></svg>');

    expect(repo.deleteDiagram(d1.id)).toBe(true);
    expect(repo.getDiagramById(d1.id)).toBeNull();
  });

  it('persists Y.Doc state and duplicates diagram with deep-copied Y.Doc state', () => {
    const src = repo.createDiagram({ title: '原流程图', thumbnail: '<svg id="thumb"/>' });

    const doc = new Y.Doc();
    doc.getMap('meta').set('title', '原流程图');
    const nodes = doc.getMap('nodes');
    const n1 = new Y.Map();
    n1.set('id', 'node-1');
    n1.set('label', '开始');
    nodes.set('node-1', n1);

    repo.saveYDocState(src.id, Y.encodeStateAsUpdate(doc));

    const copy = repo.duplicateDiagram(src.id);
    expect(copy).not.toBeNull();
    expect(copy!.id).not.toBe(src.id);
    expect(copy!.title).toBe('原流程图 (副本)');
    expect(copy!.thumbnail).toBe('<svg id="thumb"/>');

    const copyUpdate = repo.getYDocState(copy!.id);
    expect(copyUpdate).not.toBeNull();
    const copyDoc = new Y.Doc();
    Y.applyUpdate(copyDoc, copyUpdate!);
    expect(copyDoc.getMap('meta').get('title')).toBe('原流程图 (副本)');
    expect(copyDoc.getMap('nodes').has('node-1')).toBe(true);
  });

  it('listDiagrams 转义 LIKE 通配符 %、_、\\ 并支持分页', () => {
    repo.createDiagram({ title: '增长率 100% 方案' });
    repo.createDiagram({ title: '增长率 1000 方案' });
    repo.createDiagram({ title: 'order_v1_flow' });
    repo.createDiagram({ title: 'orderXv1Xflow' });
    repo.createDiagram({ title: 'path\\to\\diagram' });

    const pctMatches = repo.listDiagrams('100%');
    expect(pctMatches.map((d) => d.title)).toEqual(['增长率 100% 方案']);

    const underscoreMatches = repo.listDiagrams('order_v1');
    expect(underscoreMatches.map((d) => d.title)).toEqual(['order_v1_flow']);

    const slashMatches = repo.listDiagrams('path\\to');
    expect(slashMatches.map((d) => d.title)).toEqual(['path\\to\\diagram']);

    const page1 = (repo as any).listDiagrams(undefined, { limit: 2, offset: 0 });
    const page2 = (repo as any).listDiagrams(undefined, { limit: 2, offset: 2 });
    expect(page1).toHaveLength(2);
    expect(page2).toHaveLength(2);
    expect(page1[0].id).not.toBe(page2[0].id);
  });

  it('生成唯一 editSign、读接口不泄露且支持重置签名与 admin_sessions 持久化清理', () => {
    const d1 = repo.createDiagram({ title: '权限图A' });
    const d2 = repo.duplicateDiagram(d1.id)!;
    expect(d1.editSign.length).toBeGreaterThanOrEqual(20);
    expect(d2.editSign.length).toBeGreaterThanOrEqual(20);
    expect(d2.editSign).not.toBe(d1.editSign);

    expect('editSign' in (repo.getDiagramById(d1.id) as any)).toBe(false);
    expect('edit_sign' in (repo.listDiagrams()[0] as any)).toBe(false);
    expect(repo.getDiagramEditSign(d1.id)).toBe(d1.editSign);
    expect(repo.getDiagramEditSign('missing')).toBeNull();

    const rotated = repo.rotateDiagramEditSign(d1.id)!;
    expect(rotated.editSign).not.toBe(d1.editSign);
    expect(repo.getDiagramEditSign(d1.id)).toBe(rotated.editSign);
    expect(repo.rotateDiagramEditSign('missing')).toBeNull();

    const now = Date.now();
    repo.insertAdminSession('hash-valid', now + 60_000);
    repo.insertAdminSession('hash-expired', now - 1_000);
    expect(repo.getAdminSession('hash-valid')?.expiresAt).toBe(now + 60_000);
    expect(repo.purgeExpiredAdminSessions(now)).toBe(1);
    expect(repo.getAdminSession('hash-expired')).toBeNull();
    expect(repo.deleteAdminSession('hash-valid')).toBe(true);
    expect(repo.getAdminSession('hash-valid')).toBeNull();
  });

  it('supports folder CRUD, diagram count, move without bumping updatedAt, duplicate inherit, and safe delete fallback', () => {
    const f1 = repo.createFolder('支付业务');
    const f2 = repo.createFolder('风控审计');
    expect(repo.listFolders().map((f) => [f.name, f.diagramCount])).toEqual([
      ['支付业务', 0],
      ['风控审计', 0],
    ]);
    expect(() => repo.createFolder('支付业务')).toThrow();

    const d1 = repo.createDiagram({ title: '收单主流程' });
    const prevUpdatedAt = d1.updatedAt;
    const moved = repo.moveDiagramToFolder(d1.id, f1.id);
    expect(moved?.folderId).toBe(f1.id);
    expect(moved?.updatedAt).toBe(prevUpdatedAt);
    expect(repo.listFolders().find((f) => f.id === f1.id)?.diagramCount).toBe(1);

    const copy = repo.duplicateDiagram(d1.id)!;
    expect(copy.folderId).toBe(f1.id);
    expect(repo.listFolders().find((f) => f.id === f1.id)?.diagramCount).toBe(2);

    const renamed = repo.renameFolder(f1.id, '交易支付');
    expect(renamed?.name).toBe('交易支付');
    expect(() => repo.renameFolder(f2.id, '交易支付')).toThrow();

    expect(repo.deleteFolder(f1.id)).toBe(true);
    expect(repo.getDiagramById(d1.id)?.folderId).toBeNull();
    expect(repo.getDiagramById(copy.id)?.folderId).toBeNull();
    expect(repo.moveDiagramToFolder(d1.id, f2.id)?.folderId).toBe(f2.id);
    expect(repo.moveDiagramToFolder(d1.id, null)?.folderId).toBeNull();
    expect(repo.countUncategorizedDiagrams()).toBe(2);
  });

  it('migrates an existing v2 SQLite database to v3 preserving diagrams as uncategorized', () => {
    const legacyDb = new Database(':memory:');
    try {
      legacyDb.pragma('foreign_keys = ON');
      runDatabaseMigrations(legacyDb, DEFAULT_DATABASE_MIGRATIONS.slice(0, 2));
      legacyDb
        .prepare(
          `INSERT INTO diagrams (id, title, description, thumbnail, ydoc_state, edit_sign, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`,
        )
        .run('diag-legacy', '存量图', '老数据', '', 'sign-1', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      expect(legacyDb.pragma('user_version', { simple: true })).toBe(2);

      runDatabaseMigrations(legacyDb);
      expect(legacyDb.pragma('user_version', { simple: true })).toBe(4);

      const legacyRepo = new DiagramRepository(legacyDb);
      const list = legacyRepo.listDiagrams();
      expect(list).toHaveLength(1);
      expect(list[0].id).toBe('diag-legacy');
      expect(list[0].folderId).toBeNull();
      expect(legacyRepo.getDiagramOwnerSignHash('diag-legacy')).toBe('');
      expect(legacyRepo.listFolders()).toEqual([]);
      expect(legacyRepo.countUncategorizedDiagrams()).toBe(1);
    } finally {
      legacyDb.close();
    }
  });

  it('supports user_signatures hash-only storage, owner filtering, label updates, and revoke/restore', () => {
    const sigA = repo.createUserSignature({
      signHash: 'hash-a',
      signPrefix: 'fs_sig_aaaa...1111',
      label: '张三',
      source: 'self',
    });
    const sigB = repo.createUserSignature({
      signHash: 'hash-b',
      signPrefix: 'fs_sig_bbbb...2222',
      label: '李四',
      source: 'admin',
    });
    expect(repo.getUserSignatureByHash('hash-a')?.status).toBe('active');
    expect(repo.getUserSignatureByHash('missing')).toBeNull();

    const dA = repo.createDiagram({ title: 'A图', ownerSignHash: 'hash-a' });
    repo.createDiagram({ title: 'B图', ownerSignHash: 'hash-b' });
    repo.createDiagram({ title: '无主图' });
    const copyA = repo.duplicateDiagram(dA.id, { ownerSignHash: 'hash-a' })!;

    expect(repo.listDiagrams(undefined, { ownerSignHash: 'hash-a' }).map((d) => d.id).sort()).toEqual(
      [dA.id, copyA.id].sort(),
    );
    expect(repo.listDiagramIdsByOwnerHash('hash-a').sort()).toEqual([dA.id, copyA.id].sort());
    expect(repo.listDiagrams(undefined, { ownerSignHash: '' })).toEqual([]);
    expect('owner_sign_hash' in (repo.getDiagramById(dA.id) as any)).toBe(false);
    expect('ownerSignHash' in (repo.getDiagramById(dA.id) as any)).toBe(false);

    expect(repo.updateUserSignatureLabel('hash-a', '张三-开发')?.label).toBe('张三-开发');
    const items = repo.listUserSignatures();
    expect(items.find((i) => i.id === sigA.id)?.diagramCount).toBe(2);
    expect(items.find((i) => i.id === sigB.id)?.diagramCount).toBe(1);
    expect('signHash' in (items[0] as any)).toBe(false);
    expect('sign_hash' in (items[0] as any)).toBe(false);

    const revoked = repo.setUserSignatureStatus(sigA.id, 'revoked');
    expect(revoked?.status).toBe('revoked');
    expect(repo.getUserSignatureByHash('hash-a')?.status).toBe('revoked');
    expect(repo.setUserSignatureStatus(sigA.id, 'active')?.status).toBe('active');
    expect(repo.touchUserSignatureLastUsed(sigA.id)).toBe(true);
    expect(repo.touchUserSignatureLastUsed(sigA.id)).toBe(false);
  });
});
