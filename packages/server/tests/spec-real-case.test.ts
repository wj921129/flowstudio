import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as Y from 'yjs';
import type { FlowEdge, FlowNode } from '@flowstudio/shared';
import { buildServer } from '../src/server.js';
import { buildSvnSpec, buildYeepaySpec, noOverlap } from '../../shared/tests/helpers/render-asserts.js';

type Server = Awaited<ReturnType<typeof buildServer>>;

async function callTool(server: Server, name: string, args: Record<string, unknown>) {
  const res = await server.app.inject({
    method: 'POST',
    url: '/mcp',
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  });
  const body = res.json();
  const text = body.result.content[0].text as string;
  const isError = Boolean(body.result?.isError);
  return { isError, text, data: isError ? null : JSON.parse(text) };
}

describe('真实案例闭环：SVN 时间线 15 步 + 25 附注', () => {
  let tmpDbPath: string;
  let server: Server;

  beforeEach(async () => {
    tmpDbPath = path.join(os.tmpdir(), `flowstudio-svn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
    server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });
  });

  afterEach(async () => {
    await server.app.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(tmpDbPath + suffix)) fs.unlinkSync(tmpDbPath + suffix);
      } catch {
        // ignore
      }
    }
  });

  const fullNodes = (id: string) => server.writer.readDocument(id, (doc) => {
    const nodes: FlowNode[] = [];
    doc.getMap<Y.Map<unknown>>('nodes').forEach((m) => nodes.push({
      id: m.get('id') as string,
      type: m.get('type') as FlowNode['type'],
      position: m.get('position') as FlowNode['position'],
      width: m.get('width') as number,
      height: m.get('height') as number,
      data: m.get('data') as FlowNode['data'],
    }));
    return nodes;
  });

  const fullEdges = (id: string) => server.writer.readDocument(id, (doc) => {
    const edges: FlowEdge[] = [];
    doc.getMap<Y.Map<unknown>>('edges').forEach((m) => edges.push({
      id: m.get('id') as string,
      source: m.get('source') as string,
      target: m.get('target') as string,
      sourceHandle: m.get('sourceHandle') as string | undefined,
      targetHandle: m.get('targetHandle') as string | undefined,
      data: m.get('data') as FlowEdge['data'],
    }));
    return edges;
  });

  it('易宝限额真实案例：jump 跨段旁路端到端渲染、二次渲染零增删', async () => {
    const id = (await callTool(server, 'create_diagram', { title: '易宝回归' })).data.id as string;
    const res = await callTool(server, 'scaffold_diagram', { diagramId: id, spec: buildYeepaySpec() });
    expect(res.isError, res.text).toBe(false);
    expect(res.data.message).toContain('48 个节点');
    expect(res.data.message).toContain('60 条连线');

    const nodes = await fullNodes(id);
    const edges = await fullEdges(id);
    expect(nodes.length).toBe(48);
    expect(edges.length).toBe(60);

    const s0 = nodes.find((n) => n.id === 's0')!;
    const e1 = nodes.find((n) => n.id === 'e1')!;
    expect(Math.round(s0.position.x + s0.width! / 2)).toBe(Math.round(e1.position.x + e1.width! / 2));
    expect(e1.position.y).toBeGreaterThan(s0.position.y);
    expect(noOverlap(nodes)).toBe(true);

    const jumps = edges.filter((e) => e.data!.kind === 'jump');
    expect(jumps.map((e) => `${e.source}->${e.target}`).sort()).toEqual(['d4->d8', 'd9->d11']);
    const maxRight = Math.max(...nodes.map((n) => n.position.x + n.width!));
    for (const j of jumps) {
      const srcSide = j.sourceHandle?.split('@')[0];
      const tgtSide = j.targetHandle?.split('@')[0];
      expect(j.sourceHandle).toMatch(/^(left|right)(@|$)/);
      expect(j.targetHandle).toMatch(/^(left|right)(@|$)/);
      expect(srcSide).toBe(tgtSide);
      const waypoints = j.data!.waypoints!;
      expect(waypoints.length).toBe(2);
      expect(waypoints[0].x).toBe(waypoints[1].x);
      const src = nodes.find((n) => n.id === j.source)!;
      const tgt = nodes.find((n) => n.id === j.target)!;
      const yMin = Math.min(src.position.y, tgt.position.y) - 20;
      const yMax = Math.max(src.position.y + src.height!, tgt.position.y + tgt.height!) + 20;
      const bandNodes = nodes.filter((n) => n.position.y + n.height! >= yMin && n.position.y <= yMax);
      const localMinLeft = Math.min(...bandNodes.map((n) => n.position.x));
      const localMaxRight = Math.max(...bandNodes.map((n) => n.position.x + n.width!));
      const corridorX = waypoints[0].x;
      if (srcSide === 'left') expect(corridorX).toBeLessThan(localMinLeft);
      else expect(corridorX).toBeGreaterThan(localMaxRight);
      expect(corridorX).toBeLessThanOrEqual(maxRight);
    }

    await callTool(server, 'scaffold_diagram', { diagramId: id, spec: buildYeepaySpec() });
    const last = server.aiBatchManager.getBatches(id)[0];
    expect(last.diffs.some((d) => d.opType === 'delete')).toBe(false);
    expect(last.diffs.some((d) => d.opType === 'add')).toBe(false);
  });

  it('相连主干净距恒 50、附注折列、全图无重叠', async () => {
    const id = (await callTool(server, 'create_diagram', { title: 'SVN 回归' })).data.id as string;
    const res = await callTool(server, 'scaffold_diagram', { diagramId: id, spec: buildSvnSpec() });
    expect(res.isError, res.text).toBe(false);
    const nodes = await fullNodes(id);
    expect(nodes.length).toBe(40);
    for (let i = 1; i <= 14; i++) {
      const a = nodes.find((n) => n.id === `t${i}`)!;
      const b = nodes.find((n) => n.id === `t${i + 1}`)!;
      expect(b.position.y - (a.position.y + a.height!)).toBe(50);
    }
    const t1Anns = nodes.filter((n) => n.data!.attachTo === 't1');
    expect(new Set(t1Anns.map((n) => n.position.x)).size).toBe(2);
    expect(noOverlap(nodes)).toBe(true);
    const bottom = Math.max(...nodes.map((n) => n.position.y + n.height!));
    expect(bottom).toBeLessThan(4000);
  });

  it('二渲同 spec 零删除零新增', async () => {
    const id = (await callTool(server, 'create_diagram', { title: 'SVN 二渲' })).data.id as string;
    await callTool(server, 'scaffold_diagram', { diagramId: id, spec: buildSvnSpec() });
    await callTool(server, 'scaffold_diagram', { diagramId: id, spec: buildSvnSpec() });
    const last = server.aiBatchManager.getBatches(id)[0];
    expect(last.diffs.some((d) => d.opType === 'delete')).toBe(false);
    expect(last.diffs.some((d) => d.opType === 'add')).toBe(false);
  });
});