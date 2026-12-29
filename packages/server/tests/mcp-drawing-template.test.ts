import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { DIAGRAM_PRESETS } from '@flowstudio/shared';
import { buildServer } from '../src/server.js';

type Server = Awaited<ReturnType<typeof buildServer>>;

async function rpc(server: Server, method: string, params?: Record<string, unknown>, id = 1) {
  return server.app.inject({
    method: 'POST',
    url: '/mcp',
    payload: { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) },
  });
}

async function callTool(server: Server, name: string, args: Record<string, unknown>) {
  const res = await rpc(server, 'tools/call', { name, arguments: args });
  const body = res.json();
  const text = body.result.content[0].text as string;
  return { isError: Boolean(body.result?.isError), text, data: body.result?.isError ? null : JSON.parse(text) };
}

describe('MCP get_drawing_template 一步到位选型与模板闭环', () => {
  let tmpDbPath: string;
  let server: Server;

  beforeEach(async () => {
    tmpDbPath = path.join(os.tmpdir(), `flowstudio-tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
    server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });
  });

  afterEach(async () => {
    await server.app.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(tmpDbPath + suffix)) fs.unlinkSync(tmpDbPath + suffix);
      } catch {}
    }
  });

  it('位于 tools/list 首位且将 diagramType 与 edgeRouting 设为必填', async () => {
    const tools = (await rpc(server, 'tools/list')).json().result.tools;
    const first = tools[0];
    expect(first.name).toBe('get_drawing_template');
    expect(first.inputSchema.required).toEqual(['diagramType', 'edgeRouting']);
    expect(first.inputSchema.properties.diagramType.enum).toEqual([
      'flowchart',
      'swimlane',
      'tree',
      'topology',
      'timeline',
    ]);
    expect(first.inputSchema.properties.edgeRouting.enum).toEqual(['orthogonal', 'straight', 'brace']);
  });

  it('5 种画图类型 × 3 种连线 × 2 种方向全部可直接传给 scaffold_diagram 成功渲染', async () => {
    const cases = [
      { diagramType: 'flowchart', paradigm: 'circuit-flow' },
      { diagramType: 'swimlane', paradigm: 'swimlane' },
      { diagramType: 'tree', paradigm: 'tree' },
      { diagramType: 'topology', paradigm: 'tiered-dag' },
      { diagramType: 'timeline', paradigm: 'timeline-annotated' },
    ] as const;
    const routings = ['orthogonal', 'straight', 'brace'] as const;
    const orientations = ['vertical', 'horizontal'] as const;

    for (const c of cases) {
      for (const edgeRouting of routings) {
        for (const orientation of orientations) {
          const tplRes = await callTool(server, 'get_drawing_template', {
            diagramType: c.diagramType,
            edgeRouting,
            orientation,
          });
          expect(tplRes.isError, tplRes.text).toBe(false);
          expect(tplRes.data.diagramType).toBe(c.diagramType);
          expect(tplRes.data.paradigm).toBe(c.paradigm);
          expect(tplRes.data.edgeRouting).toBe(edgeRouting);
          expect(tplRes.data.orientation).toBe(orientation);
          expect(tplRes.data.rules.length).toBeGreaterThanOrEqual(4);
          expect(tplRes.data.template.paradigm).toBe(c.paradigm);
          expect(tplRes.data.template.edgeRouting).toBe(edgeRouting);
          expect(tplRes.data.template.orientation).toBe(orientation);

          const created = await callTool(server, 'create_diagram', { title: `${c.diagramType}-${edgeRouting}-${orientation}` });
          const scaffoldRes = await callTool(server, 'scaffold_diagram', {
            diagramId: created.data.id,
            spec: tplRes.data.template,
          });
          expect(scaffoldRes.isError, `${c.diagramType}/${edgeRouting}/${orientation}: ${scaffoldRes.text}`).toBe(false);
          expect(scaffoldRes.data.success).toBe(true);

          const view = (await callTool(server, 'get_diagram', { diagramId: created.data.id })).data;
          expect(view.paradigm).toBe(c.paradigm);
          expect(view.orientation).toBe(orientation);
          expect(view.edgeRouting).toBe(edgeRouting);
        }
      }
    }
  });

  it('兼容直接传入底层范式别名且默认方向为 vertical', async () => {
    const aliases = [
      { input: 'circuit-flow', expectedType: 'flowchart', expectedParadigm: 'circuit-flow' },
      { input: 'tiered-dag', expectedType: 'topology', expectedParadigm: 'tiered-dag' },
      { input: 'timeline-annotated', expectedType: 'timeline', expectedParadigm: 'timeline-annotated' },
      { input: 'org-chart', expectedType: 'tree', expectedParadigm: 'tree' },
    ];
    for (const a of aliases) {
      const res = await callTool(server, 'get_drawing_template', {
        diagramType: a.input,
        edgeRouting: 'straight',
      });
      expect(res.isError, res.text).toBe(false);
      expect(res.data.diagramType).toBe(a.expectedType);
      expect(res.data.paradigm).toBe(a.expectedParadigm);
      expect(res.data.orientation).toBe('vertical');
      expect(res.data.edgeRouting).toBe('straight');
    }
  });

  it('缺少必填参数或非法枚举返回明确中文校验错误', async () => {
    const missingRouting = await callTool(server, 'get_drawing_template', { diagramType: 'flowchart' });
    expect(missingRouting.isError).toBe(true);
    expect(missingRouting.text).toContain('get_drawing_template');

    const badType = await callTool(server, 'get_drawing_template', {
      diagramType: 'mindmap',
      edgeRouting: 'orthogonal',
    });
    expect(badType.isError).toBe(true);
    expect(badType.text).toContain('入参校验失败');
  });

  it('单次返回体积极度精简，远小于遍历拉取全部预设模板', async () => {
    const single = await callTool(server, 'get_drawing_template', {
      diagramType: 'swimlane',
      edgeRouting: 'orthogonal',
    });
    expect(single.isError).toBe(false);
    const allTemplatesSize = JSON.stringify(DIAGRAM_PRESETS, null, 2).length;
    expect(single.text.length).toBeLessThan(allTemplatesSize * 0.25);
    expect(single.data.rules.some((r: string) =>
      r.includes('keyRules') &&
      r.includes('detailItems') &&
      r.includes('techDetail') &&
      r.includes('sourceLocation'),
    )).toBe(true);
    expect(single.data.rules.some((r: string) =>
      r.includes('原子节点') &&
      r.includes('decision') &&
      r.includes('L1') &&
      r.includes('L2'),
    )).toBe(true);
  });
});
