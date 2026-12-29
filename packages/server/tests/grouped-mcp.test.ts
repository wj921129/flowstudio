import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { DiagramSpec } from '@flowstudio/shared';
import { initDatabase } from '../src/db/database.js';
import { DiagramRepository } from '../src/db/diagram-repository.js';
import { AiBatchManager } from '../src/collaboration/ai-batch-manager.js';
import { DocumentWriter } from '../src/collaboration/document-writer.js';
import { executeScaffoldDiagram } from '../src/mcp/diagram-scaffolder.js';
import { executeApplyOps } from '../src/mcp/op-executor.js';
import { inspectDiagramSemantics } from '../src/mcp/diagram-inspector.js';

function createHarness() {
  const db = initDatabase(':memory:');
  const repo = new DiagramRepository(db);
  const batchManager = new AiBatchManager(repo);
  const writer = new DocumentWriter(repo);
  let seq = 0;
  const ctx = {
    repo,
    writer,
    batchManager,
    serverBaseUrl: 'http://127.0.0.1:3000',
    withAiAwareness: async <T>(_id: string, _a: string | undefined, _s: string, _t: string[], action: () => Promise<T>) => action(),
    newBatchId: (prefix = 'batch') => `${prefix}-${++seq}`,
    newEntityId: (prefix = 'entity') => `${prefix}-${++seq}`,
  };
  return { repo, writer, ctx };
}

describe('grouped circuit-flow MCP integration', () => {
  it('scaffolds groups and cleans removed group fields and parentId on rerender', async () => {
    const { repo, writer, ctx } = createHarness();
    const diagram = repo.createDiagram({ title: 'Grouped Test' });
    const spec1: DiagramSpec = {
      paradigm: 'circuit-flow',
      groups: [
        { id: 'grp-1', title: '第一阶段', summary: '概览', collapsed: true, headerColor: '#0ea5e9' },
        { id: 'grp-2', title: '第二阶段' },
      ],
      nodes: [
        { id: 'n1', title: '入口检查', type: 'start-end', groupId: 'grp-1' },
        { id: 'n2', title: '执行处理', groupId: 'grp-2' },
      ],
      edges: [{ from: 'n1', to: 'n2' }],
    };

    const res1 = await executeScaffoldDiagram(ctx, { diagramId: diagram.id, spec: spec1 });
    expect(res1.success).toBe(true);
    expect(res1.warnings).toEqual([]);

    const snap1 = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      return {
        g1Data: nodes.get('grp-1')?.get('data') as Record<string, unknown>,
        n1Parent: nodes.get('n1')?.get('parentId'),
        n1Extent: nodes.get('n1')?.get('extent'),
      };
    });
    expect(snap1.g1Data.isCollapsed).toBe(true);
    expect(snap1.g1Data.headerColor).toBe('#0ea5e9');
    expect(snap1.n1Parent).toBe('grp-1');
    expect(snap1.n1Extent).toBe('parent');

    const spec2: DiagramSpec = {
      paradigm: 'circuit-flow',
      groups: [
        { id: 'grp-1', title: '第一阶段' },
        { id: 'grp-2', title: '第二阶段' },
      ],
      nodes: [
        { id: 'n1', title: '入口检查', type: 'start-end' },
        { id: 'n3', title: '补充步骤', groupId: 'grp-1' },
        { id: 'n2', title: '执行处理', groupId: 'grp-2' },
      ],
      edges: [
        { from: 'n1', to: 'n3' },
        { from: 'n3', to: 'n2' },
      ],
    };

    const res2 = await executeScaffoldDiagram(ctx, { diagramId: diagram.id, spec: spec2 });
    expect(res2.success).toBe(true);

    const snap2 = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const g1Data = nodes.get('grp-1')?.get('data') as Record<string, unknown>;
      const n1 = nodes.get('n1')!;
      return {
        hasCollapsed: 'isCollapsed' in g1Data,
        hasColor: 'headerColor' in g1Data,
        hasParent: n1.has('parentId'),
        hasExtent: n1.has('extent'),
      };
    });
    expect(snap2.hasCollapsed).toBe(false);
    expect(snap2.hasColor).toBe(false);
    expect(snap2.hasParent).toBe(false);
    expect(snap2.hasExtent).toBe(false);
  });

  it('supports add_node and update_node groupId with world coordinate preservation', async () => {
    const { repo, writer, ctx } = createHarness();
    const diagram = repo.createDiagram({ title: 'ApplyOps Group' });
    await executeScaffoldDiagram(ctx, {
      diagramId: diagram.id,
      spec: {
        paradigm: 'circuit-flow',
        groups: [{ id: 'grp-1', title: '主分组' }],
        nodes: [
          { id: 'a', title: '节点A', groupId: 'grp-1' },
          { id: 'b', title: '节点B' },
        ],
        edges: [{ from: 'a', to: 'b' }],
      },
    });

    await expect(
      executeApplyOps(ctx, {
        diagramId: diagram.id,
        atomic: true,
        ops: [{ op: 'add_node', id: 'bad', title: '冲突', laneId: 'l1', groupId: 'grp-1' }],
      }),
    ).rejects.toThrow(/同时指定/);

    await expect(
      executeApplyOps(ctx, {
        diagramId: diagram.id,
        atomic: true,
        ops: [{ op: 'add_node', id: 'bad2', title: '非法组', groupId: 'missing' }],
      }),
    ).rejects.toThrow(/不存在/);

    const addRes = await executeApplyOps(ctx, {
      diagramId: diagram.id,
      atomic: true,
      ops: [{ op: 'add_node', id: 'c', title: '节点C', groupId: 'grp-1' }],
    });
    expect(addRes.appliedCount).toBe(1);

    const beforeMove = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const g = nodes.get('grp-1')!;
      const b = nodes.get('b')!;
      return {
        gPos: g.get('position') as { x: number; y: number },
        bPos: b.get('position') as { x: number; y: number },
        cParent: nodes.get('c')?.get('parentId'),
      };
    });
    expect(beforeMove.cParent).toBe('grp-1');

    await executeApplyOps(ctx, {
      diagramId: diagram.id,
      atomic: true,
      ops: [{ op: 'update_node', id: 'b', groupId: 'grp-1' }],
    });
    const movedIn = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const g = nodes.get('grp-1')!;
      const b = nodes.get('b')!;
      const gPos = g.get('position') as { x: number; y: number };
      const bPos = b.get('position') as { x: number; y: number };
      return {
        parentId: b.get('parentId'),
        worldX: gPos.x + bPos.x,
        worldY: gPos.y + bPos.y,
      };
    });
    expect(movedIn.parentId).toBe('grp-1');
    expect(movedIn.worldX).toBe(beforeMove.bPos.x);
    expect(movedIn.worldY).toBe(beforeMove.bPos.y);

    await executeApplyOps(ctx, {
      diagramId: diagram.id,
      atomic: true,
      ops: [{ op: 'update_node', id: 'b', groupId: null }],
    });
    const movedOut = await writer.readDocument(diagram.id, (doc) => {
      const b = doc.getMap<Y.Map<unknown>>('nodes').get('b')!;
      return {
        hasParent: b.has('parentId'),
        pos: b.get('position') as { x: number; y: number },
      };
    });
    expect(movedOut.hasParent).toBe(false);
    expect(movedOut.pos.x).toBe(beforeMove.bPos.x);
    expect(movedOut.pos.y).toBe(beforeMove.bPos.y);

    await executeApplyOps(ctx, {
      diagramId: diagram.id,
      atomic: true,
      ops: [
        { op: 'add_node', id: 'top-left', title: '左上游离' },
        { op: 'move_node', id: 'top-left', position: { x: 10, y: 10 } },
        { op: 'update_node', id: 'top-left', groupId: 'grp-1' },
      ],
    });
    const clampedMove = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const g = nodes.get('grp-1')!;
      const tl = nodes.get('top-left')!;
      const gPos = g.get('position') as { x: number; y: number };
      const tlPos = tl.get('position') as { x: number; y: number };
      return { gPos, tlPos };
    });
    expect(clampedMove.gPos.x).toBeGreaterThanOrEqual(0);
    expect(clampedMove.gPos.y).toBeGreaterThanOrEqual(0);
    expect(clampedMove.tlPos.x).toBeGreaterThanOrEqual(28);
    expect(clampedMove.tlPos.y).toBeGreaterThanOrEqual(60);

    await writer.mutate(diagram.id, 'test-lock', (doc) => {
      const b = doc.getMap<Y.Map<unknown>>('nodes').get('b')!;
      const d = (b.get('data') as Record<string, unknown>) ?? {};
      b.set('data', { ...d, lockMode: 'position' });
    });
    await expect(
      executeApplyOps(ctx, {
        diagramId: diagram.id,
        atomic: true,
        ops: [{ op: 'update_node', id: 'b', groupId: 'grp-1' }],
      }),
    ).rejects.toThrow(/锁定坐标/);
  });

  it('reports overlapping groups and out-of-bounds group children in inspector', () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const edges = doc.getMap<Y.Map<unknown>>('edges');
    const put = (id: string, type: string, position: { x: number; y: number }, width: number, height: number, extra?: Record<string, unknown>) => {
      const m = new Y.Map<unknown>();
      m.set('id', id);
      m.set('type', type);
      m.set('position', position);
      m.set('width', width);
      m.set('height', height);
      m.set('data', { label: id, title: id, type });
      if (extra) for (const [k, v] of Object.entries(extra)) m.set(k, v);
      nodes.set(id, m);
    };
    put('g1', 'group', { x: 50, y: 50 }, 300, 200);
    put('g2', 'group', { x: 200, y: 100 }, 300, 200);
    put('n1', 'process', { x: 260, y: 80 }, 160, 60, { parentId: 'g1', extent: 'parent' });
    put('n2', 'process', { x: 80, y: 80 }, 160, 60, { parentId: 'g2', extent: 'parent' });

    const warnings = inspectDiagramSemantics(nodes, edges);
    expect(warnings.some((w) => w.includes('分组容器物理重叠'))).toBe(true);
    expect(warnings.some((w) => w.includes('分组子节点越界'))).toBe(true);
  });
});
