import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import ELK from 'elkjs/lib/elk.bundled.js';
import type { DiagramSpec } from '@flowstudio/shared';
import { initDatabase } from '../src/db/database.js';
import { DiagramRepository } from '../src/db/diagram-repository.js';
import { AiBatchManager } from '../src/collaboration/ai-batch-manager.js';
import { DocumentWriter } from '../src/collaboration/document-writer.js';
import { AiCollaborator } from '../src/mcp/ai-collaborator.js';
import { executeAutoLayout } from '../src/mcp/diagram-auto-layout.js';
import { executeScaffoldDiagram } from '../src/mcp/diagram-scaffolder.js';
import { getDrawingTemplate } from '../src/mcp/drawing-templates.js';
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
    expect(res1.warnings.some((w) => w.includes('物理重叠') || w.includes('越界') || w.includes('断链'))).toBe(false);
    expect(res1.warnings.some((w) => w.includes('中小规模流程'))).toBe(true);
    expect(res1.warnings.some((w) => w.includes('碎片化或空分组'))).toBe(true);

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

  it('guides restrained group usage only for flowchart templates', () => {
    const swimlaneTpl = getDrawingTemplate({ diagramType: 'swimlane', edgeRouting: 'orthogonal' });
    expect(swimlaneTpl.rules.some((r) => r.includes('groups'))).toBe(false);

    const flowTpl = getDrawingTemplate({ diagramType: 'flowchart', edgeRouting: 'orthogonal' });
    expect(flowTpl.rules.some((r) => r.includes('四不原则') && r.includes('画布顶层') && r.includes('collapsed 默认 false'))).toBe(true);
  });

  it('checks group structure health warnings H1-H5 while passing a balanced 24-node grouped diagram', async () => {
    const { repo, ctx } = createHarness();
    const diagram = repo.createDiagram({ title: 'Balanced Grouped Flow' });
    const makeGroupChain = (prefix: string, gid: string) => ({
      nodes: Array.from({ length: 6 }, (_, i) => ({ id: `${prefix}-${i + 1}`, title: `${prefix}步骤${i + 1}`, groupId: gid })),
      edges: Array.from({ length: 5 }, (_, i) => ({ from: `${prefix}-${i + 1}`, to: `${prefix}-${i + 2}` })),
    });
    const ga = makeGroupChain('a', 'g-a');
    const gb = makeGroupChain('b', 'g-b');
    const gc = makeGroupChain('c', 'g-c');
    const balancedRes = await executeScaffoldDiagram(ctx, {
      diagramId: diagram.id,
      spec: {
        paradigm: 'circuit-flow',
        groups: [
          { id: 'g-a', title: '渠道A子流程' },
          { id: 'g-b', title: '渠道B子流程' },
          { id: 'g-c', title: '渠道C子流程' },
        ],
        nodes: [
          { id: 'start', title: '接收请求', type: 'start-end' },
          { id: 'init', title: '参数核验' },
          { id: 'route', title: '渠道路由', type: 'decision' },
          ...ga.nodes,
          ...gb.nodes,
          ...gc.nodes,
          { id: 'merge', title: '结果汇总', type: 'database' },
          { id: 'audit', title: '审计落痕' },
          { id: 'end', title: '返回响应', type: 'start-end' },
        ],
        edges: [
          { from: 'start', to: 'init' },
          { from: 'init', to: 'route' },
          { from: 'route', to: 'a-1', kind: 'branch', label: '通道A' },
          { from: 'route', to: 'b-1', kind: 'branch', label: '通道B' },
          { from: 'route', to: 'c-1', kind: 'branch', label: '通道C' },
          ...ga.edges,
          ...gb.edges,
          ...gc.edges,
          { from: 'a-6', to: 'merge' },
          { from: 'b-6', to: 'merge' },
          { from: 'c-6', to: 'merge' },
          { from: 'merge', to: 'audit' },
          { from: 'audit', to: 'end' },
        ],
      },
    });
    expect(balancedRes.warnings).toEqual([]);

    const buildDoc = (collapsed: boolean) => {
      const doc = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const edges = doc.getMap<Y.Map<unknown>>('edges');
      const putNode = (id: string, type: string, x: number, y: number, extra?: { parentId?: string; isCollapsed?: boolean }) => {
        const m = new Y.Map<unknown>();
        m.set('id', id);
        m.set('type', type);
        m.set('position', { x, y });
        m.set('width', type === 'group' ? 400 : 140);
        m.set('height', type === 'group' ? 600 : 50);
        m.set('data', { label: id, title: id, type, ...(extra?.isCollapsed ? { isCollapsed: true } : {}) });
        if (extra?.parentId) m.set('parentId', extra.parentId);
        nodes.set(id, m);
      };
      const putEdge = (id: string, source: string, target: string) => {
        const m = new Y.Map<unknown>();
        m.set('id', id);
        m.set('source', source);
        m.set('target', target);
        m.set('data', { kind: 'next' });
        edges.set(id, m);
      };
      putNode('s', 'start-end', 100, 20);
      putNode('e', 'start-end', 100, 1200);
      putNode('g-big', 'group', 20, 100, { isCollapsed: collapsed });
      for (let i = 0; i < 12; i++) {
        putNode(`m${i}`, 'process', 40, 60 + i * 70, { parentId: 'g-big' });
        if (i > 0) putEdge(`em-${i}`, `m${i - 1}`, `m${i}`);
      }
      putEdge('e-s', 's', 'm0');
      putEdge('e-e', 'm11', 'e');
      return { nodes, edges, putNode, putEdge };
    };

    const collapsedPack = buildDoc(true);
    const wCollapsed = inspectDiagramSemantics(collapsedPack.nodes, collapsedPack.edges);
    expect(wCollapsed.some((w) => w.includes('中小规模流程'))).toBe(true);
    expect(wCollapsed.some((w) => w.includes('分组过度集中'))).toBe(true);
    expect(wCollapsed.some((w) => w.includes('黑盒卡片串'))).toBe(true);

    const expandedPack = buildDoc(false);
    const wExpanded = inspectDiagramSemantics(expandedPack.nodes, expandedPack.edges);
    expect(wExpanded.some((w) => w.includes('顶层缺少核心主干/路由节点'))).toBe(true);

    const docH45 = new Y.Doc();
    const n45 = docH45.getMap<Y.Map<unknown>>('nodes');
    const e45 = docH45.getMap<Y.Map<unknown>>('edges');
    const addN = (id: string, type: string, x: number, y: number, parentId?: string) => {
      const m = new Y.Map<unknown>();
      m.set('id', id);
      m.set('type', type);
      m.set('position', { x, y });
      m.set('width', type === 'group' ? 360 : 120);
      m.set('height', type === 'group' ? 240 : 48);
      m.set('data', { label: id, title: id, type });
      if (parentId) m.set('parentId', parentId);
      n45.set(id, m);
    };
    const addE = (id: string, s: string, t: string) => {
      const m = new Y.Map<unknown>();
      m.set('id', id);
      m.set('source', s);
      m.set('target', t);
      m.set('data', { kind: 'next' });
      e45.set(id, m);
    };
    addN('g-tiny', 'group', 20, 20);
    addN('t1', 'process', 40, 60, 'g-tiny');
    addN('t2', 'process', 40, 140, 'g-tiny');
    addE('ti', 't1', 't2');
    for (let i = 0; i < 4; i++) {
      addN(`ext-${i}`, 'process', 500, 40 + i * 80);
      addE(`ec-${i}`, i < 2 ? 't1' : 't2', `ext-${i}`);
    }
    const w45 = inspectDiagramSemantics(n45, e45);
    expect(w45.some((w) => w.includes('碎片化或空分组'))).toBe(true);
    expect(w45.some((w) => w.includes('低内聚分组'))).toBe(true);

    const docEmpty = new Y.Doc();
    const nEmpty = docEmpty.getMap<Y.Map<unknown>>('nodes');
    const eEmpty = docEmpty.getMap<Y.Map<unknown>>('edges');
    const addEmptyNode = (id: string, type: string, x: number, y: number, parentId?: string) => {
      const m = new Y.Map<unknown>();
      m.set('id', id);
      m.set('type', type);
      m.set('position', { x, y });
      m.set('width', type === 'group' ? 360 : 120);
      m.set('height', type === 'group' ? 200 : 48);
      m.set('data', { label: id, title: id, type });
      if (parentId) m.set('parentId', parentId);
      nEmpty.set(id, m);
    };
    addEmptyNode('g-empty', 'group', 20, 20);
    addEmptyNode('g-comment', 'group', 440, 20);
    addEmptyNode('c-only', 'comment', 40, 60, 'g-comment');
    const wEmpty = inspectDiagramSemantics(nEmpty, eEmpty);
    expect(wEmpty.some((w) => w.includes('g-empty') && w.includes('[空分组]'))).toBe(true);
    expect(wEmpty.some((w) => w.includes('g-comment') && w.includes('[空分组]'))).toBe(true);

    const buildThresholdDiagram = async (groupSize: number) => {
      const d = repo.createDiagram({ title: `Threshold-${groupSize}` });
      const mk = (prefix: string, gid: string, len: number) => ({
        nodes: Array.from({ length: len }, (_, i) => ({ id: `${prefix}-${i + 1}`, title: `${prefix}步${i + 1}`, groupId: gid })),
        edges: Array.from({ length: len - 1 }, (_, i) => ({ from: `${prefix}-${i + 1}`, to: `${prefix}-${i + 2}` })),
      });
      const g1 = mk('p', 'g-p', groupSize);
      const g2 = mk('q', 'g-q', 7);
      return executeScaffoldDiagram(ctx, {
        diagramId: d.id,
        spec: {
          paradigm: 'circuit-flow',
          groups: [
            { id: 'g-p', title: '子通道P' },
            { id: 'g-q', title: '子通道Q' },
          ],
          nodes: [
            { id: 'start', title: '请求入口', type: 'start-end' },
            { id: 'init', title: '参数核验' },
            { id: 'route', title: '路由判断', type: 'decision' },
            ...g1.nodes,
            ...g2.nodes,
            { id: 'merge', title: '汇总落库', type: 'database' },
            { id: 'audit', title: '审计留痕' },
            { id: 'end', title: '响应返回', type: 'start-end' },
          ],
          edges: [
            { from: 'start', to: 'init' },
            { from: 'init', to: 'route' },
            { from: 'route', to: 'p-1', kind: 'branch', label: 'P' },
            { from: 'route', to: 'q-1', kind: 'branch', label: 'Q' },
            ...g1.edges,
            ...g2.edges,
            { from: `p-${groupSize}`, to: 'merge' },
            { from: 'q-7', to: 'merge' },
            { from: 'merge', to: 'audit' },
            { from: 'audit', to: 'end' },
          ],
        },
      });
    };
    const res19 = await buildThresholdDiagram(6);
    expect(res19.warnings.some((w) => w.includes('中小规模流程'))).toBe(true);
    const res20 = await buildThresholdDiagram(7);
    expect(res20.warnings).toEqual([]);
  });

  it('separates groups and groupId in get_diagram and supports search_nodes groupId filter', async () => {
    const { repo, writer, ctx } = createHarness();
    const collaborator = new AiCollaborator(repo, 'http://127.0.0.1:3000', ctx.batchManager, writer);
    const diagram = repo.createDiagram({ title: 'Compact Groups Test' });
    await executeScaffoldDiagram(ctx, {
      diagramId: diagram.id,
      spec: {
        paradigm: 'circuit-flow',
        groups: [{ id: 'grp-1', title: '渠道子域', summary: '独立处理', collapsed: true, headerColor: '#0ea5e9' }],
        nodes: [
          { id: 'start', title: '入口', type: 'start-end' },
          { id: 'n1', title: '校验', groupId: 'grp-1' },
          { id: 'n2', title: '提交', groupId: 'grp-1' },
        ],
        edges: [
          { from: 'start', to: 'n1' },
          { from: 'n1', to: 'n2' },
        ],
      },
    });

    const compact = await collaborator.getDiagram(diagram.id);
    expect(compact?.groups).toHaveLength(1);
    expect(compact?.groups[0]).toMatchObject({
      id: 'grp-1',
      title: '渠道子域',
      label: '渠道子域',
      summary: '独立处理',
      collapsed: true,
      headerColor: '#0ea5e9',
      lockMode: 'none',
    });
    expect(compact?.nodes.some((n) => n.type === 'group')).toBe(false);
    expect(compact?.nodes.find((n) => n.id === 'n1')?.groupId).toBe('grp-1');
    expect(compact?.nodes.find((n) => n.id === 'n1')?.laneId).toBeUndefined();
    expect(compact?.nodes.find((n) => n.id === 'start')?.groupId).toBeUndefined();

    await writer.mutate(diagram.id, 'lock-group', (doc) => {
      const g = doc.getMap<Y.Map<unknown>>('nodes').get('grp-1')!;
      g.set('data', { ...(g.get('data') as Record<string, unknown>), lockMode: 'full' });
    });
    const compactLocked = await collaborator.getDiagram(diagram.id);
    expect(compactLocked?.groups[0]?.lockMode).toBe('full');

    const filtered = await collaborator.searchNodes({ diagramId: diagram.id, groupId: 'grp-1' });
    expect(filtered.totalMatched).toBe(2);
    expect(filtered.nodes.map((n) => n.id).sort()).toEqual(['n1', 'n2']);
    expect(filtered.relatedEdges.length).toBeGreaterThanOrEqual(2);
  });

  it('runs three-phase grouped auto_layout and preserves locked groups or locked children', async () => {
    const { repo, writer, ctx } = createHarness();
    const layoutCtx = { ...ctx, elkInstance: new ELK() };
    const diagram = repo.createDiagram({ title: 'Grouped Auto Layout' });
    await executeScaffoldDiagram(ctx, {
      diagramId: diagram.id,
      spec: {
        paradigm: 'circuit-flow',
        groups: [
          { id: 'g1', title: '子域一' },
          { id: 'g2', title: '子域二' },
        ],
        nodes: [
          { id: 'entry', title: '入口', type: 'start-end' },
          { id: 'a1', title: 'A1', groupId: 'g1' },
          { id: 'a2', title: 'A2', groupId: 'g1' },
          { id: 'b1', title: 'B1', groupId: 'g2' },
          { id: 'b2', title: 'B2', groupId: 'g2' },
          { id: 'exit', title: '出口', type: 'start-end' },
        ],
        edges: [
          { from: 'entry', to: 'a1' },
          { from: 'a1', to: 'a2' },
          { from: 'a2', to: 'b1' },
          { from: 'b1', to: 'b2' },
          { from: 'b2', to: 'exit' },
        ],
      },
    });

    await writer.mutate(diagram.id, 'scramble', (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      nodes.get('g1')!.set('position', { x: 100, y: 100 });
      nodes.get('g2')!.set('position', { x: 120, y: 120 });
      nodes.get('a1')!.set('position', { x: 500, y: 500 });
      nodes.get('b1')!.set('position', { x: -40, y: -30 });
    });

    const layoutRes = await executeAutoLayout(layoutCtx, { diagramId: diagram.id, mode: 'tree' });
    expect(layoutRes.success).toBe(true);
    expect(layoutRes.warnings.some((w) => w.includes('自动切换为 circuit 模式'))).toBe(true);

    const afterLayout = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const edges = doc.getMap<Y.Map<unknown>>('edges');
      return {
        paradigm: doc.getMap<unknown>('meta').get('paradigm'),
        a1Parent: nodes.get('a1')?.get('parentId'),
        a1Extent: nodes.get('a1')?.get('extent'),
        g1Pos: nodes.get('g1')!.get('position') as { x: number; y: number },
        g1W: nodes.get('g1')!.get('width') as number,
        g1H: nodes.get('g1')!.get('height') as number,
        a1Pos: nodes.get('a1')!.get('position') as { x: number; y: number },
        warnings: inspectDiagramSemantics(nodes, edges),
      };
    });
    expect(afterLayout.paradigm).toBe('circuit-flow');
    expect(afterLayout.a1Parent).toBe('g1');
    expect(afterLayout.a1Extent).toBe('parent');
    expect(afterLayout.warnings.some((w) => w.includes('物理重叠') || w.includes('越界') || w.includes('负坐标'))).toBe(false);

    await writer.mutate(diagram.id, 'lock-g1', (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const g1 = nodes.get('g1')!;
      g1.set('data', { ...(g1.get('data') as Record<string, unknown>), lockMode: 'full' });
      nodes.get('g2')!.set('position', { x: 800, y: 800 });
    });
    const resLockGroup = await executeAutoLayout(layoutCtx, { diagramId: diagram.id, mode: 'circuit' });
    expect(resLockGroup.warnings.some((w) => w.includes('分组 g1 已锁定'))).toBe(true);
    const snapLockGroup = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      return {
        g1Pos: nodes.get('g1')!.get('position'),
        g1W: nodes.get('g1')!.get('width'),
        g1H: nodes.get('g1')!.get('height'),
        a1Pos: nodes.get('a1')!.get('position'),
      };
    });
    expect(snapLockGroup.g1Pos).toEqual(afterLayout.g1Pos);
    expect(snapLockGroup.g1W).toBe(afterLayout.g1W);
    expect(snapLockGroup.g1H).toBe(afterLayout.g1H);
    expect(snapLockGroup.a1Pos).toEqual(afterLayout.a1Pos);

    const g2Before = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      return {
        g2Pos: nodes.get('g2')!.get('position'),
        g2W: nodes.get('g2')!.get('width'),
        g2H: nodes.get('g2')!.get('height'),
        b1Pos: nodes.get('b1')!.get('position'),
        b2Pos: nodes.get('b2')!.get('position'),
      };
    });
    await writer.mutate(diagram.id, 'lock-b1', (doc) => {
      const b1 = doc.getMap<Y.Map<unknown>>('nodes').get('b1')!;
      b1.set('data', { ...(b1.get('data') as Record<string, unknown>), lockMode: 'position' });
    });
    const resLockChild = await executeAutoLayout(layoutCtx, { diagramId: diagram.id, mode: 'circuit' });
    expect(resLockChild.warnings.some((w) => w.includes('分组 g2 含锁定子节点'))).toBe(true);
    const g2After = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      return {
        g2Pos: nodes.get('g2')!.get('position'),
        g2W: nodes.get('g2')!.get('width'),
        g2H: nodes.get('g2')!.get('height'),
        b1Pos: nodes.get('b1')!.get('position'),
        b2Pos: nodes.get('b2')!.get('position'),
      };
    });
    expect(g2After).toEqual(g2Before);

    await writer.mutate(diagram.id, 'add-empty-group', (doc) => {
      const m = new Y.Map<unknown>();
      m.set('id', 'g-empty');
      m.set('type', 'group');
      m.set('position', { x: 900, y: 100 });
      m.set('width', 200);
      m.set('height', 120);
      m.set('data', { label: '空分组', title: '空分组', type: 'group', isFrame: true });
      doc.getMap<Y.Map<unknown>>('nodes').set('g-empty', m);
    });
    const emptyLayoutRes = await executeAutoLayout(layoutCtx, { diagramId: diagram.id, mode: 'circuit' });
    expect(emptyLayoutRes.success).toBe(true);
    const hasEmptyGroup = await writer.readDocument(diagram.id, (doc) => doc.getMap('nodes').has('g-empty'));
    expect(hasEmptyGroup).toBe(true);
  });

  it('supports insert_between inside groups with parent preservation and auto-expansion', async () => {
    const { repo, writer, ctx } = createHarness();
    const diagram = repo.createDiagram({ title: 'Insert Between Group' });
    await executeScaffoldDiagram(ctx, {
      diagramId: diagram.id,
      spec: {
        paradigm: 'circuit-flow',
        groups: [{ id: 'g1', title: '分组一' }],
        nodes: [
          { id: 'a1', title: '步骤1', groupId: 'g1' },
          { id: 'a2', title: '步骤2', groupId: 'g1' },
        ],
        edges: [{ from: 'a1', to: 'a2' }],
      },
    });

    await expect(
      executeApplyOps(ctx, {
        diagramId: diagram.id,
        atomic: true,
        ops: [{ op: 'insert_between', source: 'a1', target: 'a2', node: { id: 'bad-g', type: 'group', title: '非法组' } }],
      }),
    ).rejects.toThrow(/不支持插入容器节点/);

    await expect(
      executeApplyOps(ctx, {
        diagramId: diagram.id,
        atomic: true,
        ops: [{ op: 'insert_between', source: 'a1', target: 'a2', node: { id: 'bad-both', title: '冲突', laneId: 'l1', groupId: 'g1' } }],
      }),
    ).rejects.toThrow(/同时指定/);

    const insertRes = await executeApplyOps(ctx, {
      diagramId: diagram.id,
      atomic: true,
      ops: [{ op: 'insert_between', source: 'a1', target: 'a2', node: { id: 'mid', title: '中间步骤' } }],
    });
    expect(insertRes.appliedCount).toBe(1);
    expect(insertRes.warnings.some((w) => w.includes('目标泳道'))).toBe(false);

    const state = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const edges = doc.getMap<Y.Map<unknown>>('edges');
      return {
        midParent: nodes.get('mid')?.get('parentId'),
        midExtent: nodes.get('mid')?.get('extent'),
        semanticWarnings: inspectDiagramSemantics(nodes, edges),
      };
    });
    expect(state.midParent).toBe('g1');
    expect(state.midExtent).toBe('parent');
    expect(state.semanticWarnings.some((w) => w.includes('越界'))).toBe(false);

    await expect(
      executeApplyOps(ctx, {
        diagramId: diagram.id,
        atomic: true,
        ops: [{ op: 'insert_between', source: 'a1', target: 'mid', node: { id: 'bad-missing-grp', title: '非法目标组', groupId: 'no-such-group' } }],
      }),
    ).rejects.toThrow(/不存在/);

    await writer.mutate(diagram.id, 'setup-cross-insert', (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const free = new Y.Map<unknown>();
      free.set('id', 'free-src');
      free.set('type', 'process');
      free.set('position', { x: 0, y: 0 });
      free.set('width', 160);
      free.set('height', 48);
      free.set('data', { label: '游离入口', title: '游离入口', type: 'process' });
      nodes.set('free-src', free);
      const g1 = nodes.get('g1')!;
      g1.set('position', { x: 500, y: 500 });
      const a1 = nodes.get('a1')!;
      a1.set('position', { x: 28, y: 60 });
      const e = new Y.Map<unknown>();
      e.set('id', 'e-free-a1');
      e.set('source', 'free-src');
      e.set('target', 'a1');
      e.set('type', 'orthogonal');
      e.set('data', { kind: 'next' });
      doc.getMap<Y.Map<unknown>>('edges').set('e-free-a1', e);
    });
    const crossRes = await executeApplyOps(ctx, {
      diagramId: diagram.id,
      atomic: true,
      ops: [{ op: 'insert_between', source: 'free-src', target: 'a1', direction: 'DOWN', node: { id: 'clamped-mid', title: '入组前置', groupId: 'g1' } }],
    });
    expect(crossRes.appliedCount).toBe(1);
    const crossState = await writer.readDocument(diagram.id, (doc) => {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const midPos = nodes.get('clamped-mid')!.get('position') as { x: number; y: number };
      const a1Pos = nodes.get('a1')!.get('position') as { x: number; y: number };
      return { midPos, a1Pos };
    });
    expect(crossState.a1Pos.y).toBeGreaterThan(crossState.midPos.y + 40);
  });
});
