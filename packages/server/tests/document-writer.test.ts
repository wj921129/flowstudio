import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as Y from 'yjs';
import WebSocket from 'ws';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { initDatabase } from '../src/db/database.js';
import { DiagramRepository } from '../src/db/diagram-repository.js';
import { DocumentWriter } from '../src/collaboration/document-writer.js';
import { buildServer } from '../src/server.js';

function loadDoc(repo: DiagramRepository, diagramId: string): Y.Doc {
  const state = repo.getYDocState(diagramId);
  if (!state) throw new Error('文档状态不存在');
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return doc;
}

function addNode(doc: Y.Doc, id: string, label: string): void {
  const node = new Y.Map<unknown>();
  node.set('id', id);
  node.set('type', 'process');
  node.set('data', { label, type: 'process' });
  doc.getMap('nodes').set(id, node);
}

describe('DocumentWriter 与 CRDT 增量合并落库', () => {
  let tmpDbPath: string;

  beforeEach(() => {
    tmpDbPath = path.join(os.tmpdir(), `flowstudio-writer-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
  });

  afterEach(() => {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(tmpDbPath + suffix)) {
          fs.unlinkSync(tmpDbPath + suffix);
        }
      } catch {
        // ignore
      }
    }
  });

  it('saveYDocState 以 mergeUpdates 合并并发增量，绝不整包覆盖丢失改动', () => {
    const db = initDatabase(tmpDbPath);
    const repo = new DiagramRepository(db);
    const diag = repo.createDiagram({ title: '并发合并图' });

    const base = repo.getYDocState(diag.id)!;

    // 客户端 A、B 均基于同一基线离线编辑后先后落库
    const docA = new Y.Doc();
    Y.applyUpdate(docA, base);
    addNode(docA, 'node-a', 'A 的节点');
    repo.saveYDocState(diag.id, Y.encodeStateAsUpdate(docA));

    const docB = new Y.Doc();
    Y.applyUpdate(docB, base);
    addNode(docB, 'node-b', 'B 的节点');
    repo.saveYDocState(diag.id, Y.encodeStateAsUpdate(docB));

    const merged = loadDoc(repo, diag.id);
    const nodes = merged.getMap('nodes');
    expect(nodes.has('node-a')).toBe(true);
    expect(nodes.has('node-b')).toBe(true);

    db.close();
  });

  it('updateDiagram 重命名通过增量合并同步 meta.title 且不丢节点', () => {
    const db = initDatabase(tmpDbPath);
    const repo = new DiagramRepository(db);
    const diag = repo.createDiagram({ title: '原标题' });

    const doc = loadDoc(repo, diag.id);
    addNode(doc, 'node-keep', '保留节点');
    repo.saveYDocState(diag.id, Y.encodeStateAsUpdate(doc));

    const updated = repo.updateDiagram(diag.id, { title: '新标题' });
    expect(updated?.title).toBe('新标题');

    const reloaded = loadDoc(repo, diag.id);
    expect(reloaded.getMap('meta').get('title')).toBe('新标题');
    expect(reloaded.getMap('nodes').has('node-keep')).toBe(true);

    db.close();
  });

  it('图表删除后的残余防抖写入被丢弃，绝不复活已删图', () => {
    const db = initDatabase(tmpDbPath);
    const repo = new DiagramRepository(db);
    const diag = repo.createDiagram({ title: '待删除图' });

    const doc = loadDoc(repo, diag.id);
    addNode(doc, 'node-x', '残留节点');
    repo.saveYDocState(diag.id, Y.encodeStateAsUpdate(doc));

    expect(repo.deleteDiagram(diag.id)).toBe(true);

    const staleDoc = new Y.Doc();
    addNode(staleDoc, 'node-stale', '防抖残余');
    repo.saveYDocState(diag.id, Y.encodeStateAsUpdate(staleDoc));

    expect(repo.getDiagramById(diag.id)).toBeNull();
    expect(repo.getYDocState(diag.id)).toBeNull();
    expect(repo.listDiagrams().length).toBe(0);

    db.close();
  });

  it('restoreSnapshot 以差量方式恢复节点集合并保留其他元数据', async () => {
    const db = initDatabase(tmpDbPath);
    const repo = new DiagramRepository(db);
    const writer = new DocumentWriter(repo);
    const diag = repo.createDiagram({ title: '快照差量图' });

    const v1 = loadDoc(repo, diag.id);
    v1.getMap('meta').set('owner', 'team-a');
    addNode(v1, 'node-a', 'A');
    addNode(v1, 'node-b', 'B');
    repo.saveYDocState(diag.id, Y.encodeStateAsUpdate(v1));
    const snap = repo.createSnapshot(diag.id, 'V1 基线', 'manual')!;

    const v2 = loadDoc(repo, diag.id);
    v2.getMap('nodes').delete('node-b');
    addNode(v2, 'node-c', 'C');
    v2.getMap('meta').set('title', 'V2 标题');
    v2.getMap('meta').set('owner', 'team-b');
    v2.getMap('meta').set('memo', '未提交草稿');
    repo.saveYDocState(diag.id, Y.encodeStateAsUpdate(v2));

    const result = await writer.restoreSnapshot(diag.id, snap.id);
    expect(result.success).toBe(true);

    const restored = loadDoc(repo, diag.id);
    const nodes = restored.getMap('nodes');
    expect(nodes.has('node-a')).toBe(true);
    expect(nodes.has('node-b')).toBe(true);
    expect(nodes.has('node-c')).toBe(false);

    // 差量恢复同步快照中的全部 meta 键，当前文档独有的扩展键保留
    expect(restored.getMap('meta').get('title')).toBe('快照差量图');
    expect(restored.getMap('meta').get('owner')).toBe('team-a');
    expect(restored.getMap('meta').get('memo')).toBe('未提交草稿');

    db.close();
  });

  it('computeSnapshotRestoreUpdate 拒绝跨图快照且不写入当前文档', () => {
    const db = initDatabase(tmpDbPath);
    const repo = new DiagramRepository(db);
    const writer = new DocumentWriter(repo);

    const diagA = repo.createDiagram({ title: '图A' });
    const diagB = repo.createDiagram({ title: '图B' });
    const docA = loadDoc(repo, diagA.id);
    addNode(docA, 'a-node', 'A 节点');
    repo.saveYDocState(diagA.id, Y.encodeStateAsUpdate(docA));
    const docB = loadDoc(repo, diagB.id);
    addNode(docB, 'b-node', 'B 节点');
    repo.saveYDocState(diagB.id, Y.encodeStateAsUpdate(docB));

    const snapA = repo.createSnapshot(diagA.id, 'A 快照', 'manual')!;
    const cross = writer.computeSnapshotRestoreUpdate(diagB.id, snapA.id);
    expect(cross.success).toBe(false);
    expect(cross.error).toContain('不属于当前图表');
    expect(cross.update).toBeUndefined();

    const missing = writer.computeSnapshotRestoreUpdate(diagA.id, 'snap-not-exist');
    expect(missing.success).toBe(false);
    expect(missing.error).toContain('快照不存在');

    const afterB = loadDoc(repo, diagB.id);
    expect(afterB.getMap('nodes').has('b-node')).toBe(true);
    expect(afterB.getMap('nodes').has('a-node')).toBe(false);

    db.close();
  });

  it('恢复不存在的快照返回明确失败而非抛异常', async () => {
    const db = initDatabase(tmpDbPath);
    const repo = new DiagramRepository(db);
    const writer = new DocumentWriter(repo);
    const diag = repo.createDiagram({ title: '无效快照图' });

    const result = await writer.restoreSnapshot(diag.id, 'snap-not-exist');
    expect(result.success).toBe(false);
    expect(result.error).toContain('快照不存在');

    db.close();
  });

  it('同图并发 mutate 通过按 diagramId 串行队列严格排队，不同图并行且重入不死锁', async () => {
    const db = initDatabase(tmpDbPath);
    const repo = new DiagramRepository(db);
    const diagA = repo.createDiagram({ title: '图A' });
    const diagB = repo.createDiagram({ title: '图B' });

    const events: string[] = [];
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    let inFlightA = 0;
    let maxInFlightA = 0;

    const fakeHocuspocus = {
      documents: new Map<string, Y.Doc>(),
      async openDirectConnection(diagramId: string) {
        events.push(`open:${diagramId}`);
        if (diagramId === diagA.id) {
          inFlightA++;
          maxInFlightA = Math.max(maxInFlightA, inFlightA);
        }
        await new Promise((r) => setTimeout(r, 30));
        return {
          document: diagramId === diagA.id ? docA : docB,
          async disconnect() {
            await new Promise((r) => setTimeout(r, 20));
            if (diagramId === diagA.id) inFlightA--;
            events.push(`close:${diagramId}`);
          },
        };
      },
    };

    const writer = new DocumentWriter(repo, fakeHocuspocus as any);

    await Promise.all([
      writer.mutate(diagA.id, 'ai:1', (d) => addNode(d, 'n1', '1')),
      writer.mutate(diagA.id, 'ai:2', (d) => addNode(d, 'n2', '2')),
      writer.mutate(diagB.id, 'ai:b1', (d) => addNode(d, 'nb', 'B')),
    ]);

    expect(maxInFlightA).toBe(1);
    const aEvents = events.filter((e) => e.endsWith(`:${diagA.id}`));
    expect(aEvents).toEqual([
      `open:${diagA.id}`,
      `close:${diagA.id}`,
      `open:${diagA.id}`,
      `close:${diagA.id}`,
    ]);
    expect(docA.getMap('nodes').has('n1')).toBe(true);
    expect(docA.getMap('nodes').has('n2')).toBe(true);
    expect(docB.getMap('nodes').has('nb')).toBe(true);

    // 同一图表在 runSerialized 内重入 mutate 不自死锁
    await writer.runSerialized(diagA.id, async () => {
      await writer.mutate(diagA.id, 'ai:reentrant', (d) => addNode(d, 'n3', '3'));
    });
    expect(docA.getMap('nodes').has('n3')).toBe(true);

    docA.destroy();
    docB.destroy();
    db.close();
  });

  it('离线 mutate 与 restoreSnapshot 在正常与异常路径下均确定性销毁临时 Y.Doc', async () => {
    const db = initDatabase(tmpDbPath);
    const repo = new DiagramRepository(db);
    const writer = new DocumentWriter(repo);
    const diag = repo.createDiagram({ title: '销毁测试图' });
    const snap = repo.createSnapshot(diag.id, '初始快照', 'manual')!;

    const origDestroy = Y.Doc.prototype.destroy;
    const destroySpy = vi.spyOn(Y.Doc.prototype, 'destroy').mockImplementation(function (this: Y.Doc) {
      return origDestroy.call(this);
    });

    const beforeCalls = destroySpy.mock.calls.length;
    await writer.mutate(diag.id, 'ai:ok', (d) => addNode(d, 'n1', '1'));
    expect(destroySpy.mock.calls.length).toBe(beforeCalls + 1);

    const beforeErrCalls = destroySpy.mock.calls.length;
    await expect(
      writer.mutate(diag.id, 'ai:fail', () => {
        throw new Error('回调失败');
      }),
    ).rejects.toThrow('回调失败');
    expect(destroySpy.mock.calls.length).toBe(beforeErrCalls + 1);

    const beforeRestoreCalls = destroySpy.mock.calls.length;
    const res = await writer.restoreSnapshot(diag.id, snap.id);
    expect(res.success).toBe(true);
    // restoreSnapshot 创建 1 个 snapDoc，内部离线 mutate 创建 1 个临时 doc，共销毁 2 个
    expect(destroySpy.mock.calls.length).toBe(beforeRestoreCalls + 2);

    destroySpy.mockRestore();
    db.close();
  });
});

async function waitUntil(predicate: () => boolean, timeout = 3000, interval = 25): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  return predicate();
}

describe('DocumentWriter 在线路径', () => {
  let tmpDbPath: string;

  beforeEach(() => {
    tmpDbPath = path.join(os.tmpdir(), `flowstudio-writer-live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
  });

  afterEach(() => {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(tmpDbPath + suffix)) {
          fs.unlinkSync(tmpDbPath + suffix);
        }
      } catch {
        // ignore
      }
    }
  });

  it('事务回调中途抛错时补偿回滚，在线画布与落库均不残留半截修改', async () => {
    const server = await buildServer({ dbPath: tmpDbPath });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = server.app.server.address() as { port: number };

    const diag = server.repo.createDiagram({ title: '事务回滚图' });

    const clientDoc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: `ws://127.0.0.1:${addr.port}/collaboration`,
      name: diag.id,
      document: clientDoc,
      WebSocketPolyfill: WebSocket as any,
    });
    await new Promise<void>((resolve) => {
      if (provider.isSynced) resolve();
      else provider.on('synced', () => resolve());
    });

    await expect(
      server.writer.mutate(diag.id, 'ai:rollback-test', (live) => {
        const ghost = new Y.Map<unknown>();
        ghost.set('id', 'ghost-node');
        live.getMap('nodes').set('ghost-node', ghost);
        throw new Error('模拟事务中途异常');
      }),
    ).rejects.toThrow('模拟事务中途异常');

    // 服务端 Live Doc 已同步回滚
    const liveDoc = server.writer.getLiveDocument(diag.id);
    expect(liveDoc?.getMap('nodes').has('ghost-node')).toBe(false);

    // 在线客户端最终也看不到脏节点（补偿事务会广播）
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(clientDoc.getMap('nodes').has('ghost-node')).toBe(false);

    // 防抖落库后持久化状态同样干净
    await new Promise((resolve) => setTimeout(resolve, 700));
    const persisted = loadDoc(server.repo, diag.id);
    expect(persisted.getMap('nodes').has('ghost-node')).toBe(false);

    provider.destroy();
    await server.app.close();
  }, 20000);

  it('REST 重命名会实时同步到在线 Live Doc 的 meta.title', async () => {
    const server = await buildServer({ dbPath: tmpDbPath });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = server.app.server.address() as { port: number };

    const diag = server.repo.createDiagram({ title: '旧标题' });

    const clientDoc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: `ws://127.0.0.1:${addr.port}/collaboration`,
      name: diag.id,
      document: clientDoc,
      WebSocketPolyfill: WebSocket as any,
    });
    await new Promise<void>((resolve) => {
      if (provider.isSynced) resolve();
      else provider.on('synced', () => resolve());
    });

    const patchRes = await server.app.inject({
      method: 'PATCH',
      url: `/api/diagrams/${diag.id}`,
      headers: { 'x-edit-sign': diag.editSign },
      payload: { title: '在线新标题' },
    });
    expect(patchRes.statusCode).toBe(200);

    expect(server.writer.getLiveDocument(diag.id)?.getMap('meta').get('title')).toBe(
      '在线新标题',
    );

    const synced = await waitUntil(
      () => clientDoc.getMap('meta').get('title') === '在线新标题',
      2000,
    );
    expect(synced).toBe(true);

    provider.destroy();
    await server.app.close();
  }, 20000);
});
