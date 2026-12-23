import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import { initDatabase } from '../src/db/database.js';
import { DiagramRepository } from '../src/db/diagram-repository.js';
import type Database from 'better-sqlite3';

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
});
