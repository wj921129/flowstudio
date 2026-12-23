import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { buildServer } from '../src/server.js';

describe('Server MCP Endpoint & 7 AI Collaborative Tools', () => {
  let tmpDbPath: string;

  beforeEach(() => {
    tmpDbPath = path.join(os.tmpdir(), `flowstudio-mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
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

  it('handles MCP initialize handshake and lists 9 core tools without list_diagrams or resources by default', async () => {
    const server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });

    // 1. 初始化握手
    const initRes = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
      },
    });
    expect(initRes.statusCode).toBe(200);
    const initData = initRes.json();
    expect(initData.result.serverInfo.name).toBe('flowstudio-mcp-server');
    expect(initData.result.capabilities).toEqual({ tools: {} });
    expect(initData.result.instructions).toContain('FlowStudio');
    expect(initData.result.instructions).toContain('未显式点名 FlowStudio');
    expect(initData.result.instructions).toContain('get_drawing_template');

    // 2. 工具列表查询
    const listRes = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      },
    });
    expect(listRes.statusCode).toBe(200);
    const tools = listRes.json().result.tools;
    expect(tools.length).toBe(9);
    expect(tools[0].description).toContain('未点名 FlowStudio');
    expect(tools.find((t: any) => t.name === 'create_diagram').description).toContain('未显式点名 FlowStudio');
    expect(tools.find((t: any) => t.name === 'scaffold_diagram').description).toContain('未显式指定 FlowStudio');

    const toolNames = tools.map((t: any) => t.name);
    expect(toolNames[0]).toBe('get_drawing_template');
    expect(toolNames).toContain('create_diagram');
    expect(toolNames).toContain('get_diagram');
    expect(toolNames).toContain('get_selection');
    expect(toolNames).toContain('scaffold_diagram');
    expect(toolNames).toContain('apply_ops');
    expect(toolNames).toContain('auto_layout');
    expect(toolNames).toContain('undo_ai_batch');
    expect(toolNames).toContain('search_nodes');
    expect(toolNames).not.toContain('list_diagrams');
    expect(toolNames).not.toContain('list_templates');
    expect(toolNames).not.toContain('list_snapshots');
    expect(toolNames).not.toContain('restore_snapshot');
    expect(toolNames).not.toContain('rename_diagram');
    expect(toolNames).not.toContain('delete_diagram');

    await server.app.close();
  });

  it('returns 202 with empty body for notifications/initialized', async () => {
    const server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });
    const res = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: { jsonrpc: '2.0', method: 'notifications/initialized' },
    });
    expect(res.statusCode).toBe(202);
    expect(res.body).toBe('');
    await server.app.close();
  });

  it('answers ping with matching id and empty result', async () => {
    const server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });
    const res = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: { jsonrpc: '2.0', id: 7, method: 'ping' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ jsonrpc: '2.0', id: 7, result: {} });
    await server.app.close();
  });

  it('runs complete AI collaboration workflow: create -> scaffold -> get -> apply_ops -> auto_snapshot', async () => {
    const server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });

    // 1. 创建图表
    const createRes = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: {
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'create_diagram',
          arguments: { title: 'AI 协同采购图' },
        },
      },
    });
    expect(createRes.statusCode).toBe(200);
    const created = JSON.parse(createRes.json().result.content[0].text);
    expect(created.id).toBeDefined();
    const diagramId = created.id;

    // 2. 生成泳道骨架 scaffold_diagram
    const scaffoldRes = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: {
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'scaffold_diagram',
          arguments: {
            diagramId,
            title: '供应链采购协同流程',
            spec: {
              paradigm: 'swimlane',
              lanes: [
                { id: 'lane-dept', label: '业务部门' },
                { id: 'lane-finance', label: '财务中心' },
              ],
              nodes: [
                { id: 'n-submit', type: 'start-end', label: '提交采购单', laneId: 'lane-dept' },
                { id: 'n-approve', type: 'decision', label: '财务预算审批', laneId: 'lane-finance' },
                { id: 'n-pay', type: 'process', label: '银行出纳打款', laneId: 'lane-finance' },
              ],
              edges: [
                { from: 'n-submit', to: 'n-approve', label: '提审' },
                { from: 'n-approve', to: 'n-pay', label: '通过' },
              ],
            },
          },
        },
      },
    });
    expect(scaffoldRes.statusCode).toBe(200);
    const scaffoldResult = JSON.parse(scaffoldRes.json().result.content[0].text);
    expect(scaffoldResult.success).toBe(true);

    // 3. 读取图表 get_diagram
    const getRes = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: {
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: {
          name: 'get_diagram',
          arguments: { diagramId },
        },
      },
    });
    expect(getRes.statusCode).toBe(200);
    const diagram = JSON.parse(getRes.json().result.content[0].text);
    expect(diagram.title).toBe('供应链采购协同流程');
    expect(diagram.lanes.length).toBe(2);
    expect(diagram.nodes.length).toBe(3);
    expect(diagram.edges.length).toBe(2);

    // 4. 增量操作 apply_ops
    const opsRes = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: {
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: {
          name: 'apply_ops',
          arguments: {
            diagramId,
            ops: [
              // 更新审批节点文案
              { op: 'update_node', id: 'n-approve', label: '风控与财务会签审批' },
              // 新增归档节点
              { op: 'add_node', id: 'n-archive', type: 'database', label: '凭证归档', laneId: 'lane-finance' },
              // 建立连线
              { op: 'connect', source: 'n-pay', target: 'n-archive', label: '记账完成' },
            ],
          },
        },
      },
    });
    expect(opsRes.statusCode).toBe(200);
    const opsResult = JSON.parse(opsRes.json().result.content[0].text);
    expect(opsResult.success).toBe(true);
    expect(opsResult.appliedCount).toBe(3);

    // 5. 再次验证读取
    const getUpdatedRes = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      payload: {
        jsonrpc: '2.0',
        id: 14,
        method: 'tools/call',
        params: {
          name: 'get_diagram',
          arguments: { diagramId },
        },
      },
    });
    const updatedDiag = JSON.parse(getUpdatedRes.json().result.content[0].text);
    expect(updatedDiag.nodes.length).toBe(4);
    expect(updatedDiag.edges.length).toBe(3);

    // 6. 验证前置自动快照
    const snapListRes = await server.app.inject({
      method: 'GET',
      url: `/api/diagrams/${diagramId}/snapshots`,
    });
    const snapshots = snapListRes.json();
    // 至少包含了 scaffold 和 apply_ops 两次 AI 批次前自动快照
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    expect(snapshots.some((s: any) => s.triggerType === 'ai_batch')).toBe(true);

    await server.app.close();
  });

  it('supports search_nodes, undo_ai_batch and rejects retired tools', async () => {
    const server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });
    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
      const res = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        payload: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.result.isError).toBeUndefined();
      return JSON.parse(body.result.content[0].text);
    };

    const created = await callTool(1, 'create_diagram', { title: '支付核心链路' });
    const diagramId = created.id;

    const ops1 = await callTool(2, 'apply_ops', {
      diagramId,
      ops: [
        { op: 'add_node', id: 'n1', type: 'start-end', label: '发起支付' },
        { op: 'add_node', id: 'n2', type: 'process', label: '风控校验' },
        { op: 'connect', source: 'n1', target: 'n2', label: '提交' },
      ],
    });
    expect(ops1.appliedCount).toBe(3);

    const searchRes = await callTool(3, 'search_nodes', { diagramId, query: '风控' });
    expect(searchRes.totalMatched).toBe(1);
    expect(searchRes.nodes[0].id).toBe('n2');
    expect(searchRes.relatedEdges.length).toBe(1);

    const undoRes = await callTool(4, 'undo_ai_batch', { diagramId });
    expect(undoRes.success).toBe(true);

    const afterUndo = await callTool(5, 'get_diagram', { diagramId });
    expect(afterUndo.nodes.length).toBe(0);

    for (const retiredTool of ['list_diagrams', 'list_templates', 'list_snapshots', 'restore_snapshot', 'rename_diagram', 'delete_diagram']) {
      const res = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        payload: { jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: retiredTool, arguments: { diagramId } } },
      });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe(-32601);
    }

    await server.app.close();
  });

  it('supports opt-in FLOWSTUDIO_MCP_ENABLE_LIST=1 to restore list_diagrams at tail', async () => {
    const prevList = process.env.FLOWSTUDIO_MCP_ENABLE_LIST;
    process.env.FLOWSTUDIO_MCP_ENABLE_LIST = '1';
    const server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });
    try {
      const listToolsRes = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      });
      const tools = listToolsRes.json().result.tools;
      expect(tools.length).toBe(10);
      expect(tools[tools.length - 1].name).toBe('list_diagrams');

      const createdRes = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        payload: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'create_diagram', arguments: { title: '按需开启列表测试' } } },
      });
      expect(createdRes.statusCode).toBe(200);

      const listCallRes = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        payload: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_diagrams', arguments: {} } },
      });
      expect(listCallRes.statusCode).toBe(200);
      const listItems = JSON.parse(listCallRes.json().result.content[0].text);
      expect(listItems.length).toBe(1);
      expect(listItems[0].title).toBe('按需开启列表测试');
    } finally {
      if (prevList === undefined) delete process.env.FLOWSTUDIO_MCP_ENABLE_LIST;
      else process.env.FLOWSTUDIO_MCP_ENABLE_LIST = prevList;
      await server.app.close();
    }
  });

  it('emits semantic soft warnings for isolated nodes, unlabeled decision branches, and unlaned nodes', async () => {
    const server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });
    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
      const res = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        payload: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
      });
      return JSON.parse(res.json().result.content[0].text);
    };

    const created = await callTool(1, 'create_diagram', { title: '语义体检测试' });
    const diagramId = created.id;

    const opsRes = await callTool(2, 'apply_ops', {
      diagramId,
      ops: [
        { op: 'add_lane', id: 'lane-a', label: '网关' },
        { op: 'add_node', id: 'd1', type: 'decision', label: '是否有效', laneId: 'lane-a' },
        { op: 'add_node', id: 'p1', type: 'process', label: '处理请求', laneId: 'lane-a' },
        { op: 'add_node', id: 'p2', type: 'process', label: '拒绝请求', laneId: 'lane-a' },
        { op: 'add_node', id: 'orphan', type: 'process', label: '游离孤立节点' },
        { op: 'connect', source: 'd1', target: 'p1', label: '是' },
        { op: 'connect', source: 'd1', target: 'p2' },
      ],
    });

    expect(opsRes.success).toBe(true);
    expect(opsRes.warnings.some((w: string) => w.includes('孤立节点'))).toBe(true);
    expect(opsRes.warnings.some((w: string) => w.includes('缺少条件标签'))).toBe(true);
    expect(opsRes.warnings.some((w: string) => w.includes('未归属泳道'))).toBe(true);

    await server.app.close();
  });

  it('resolves /#/diagram/:id URLs from reverse proxy headers and FLOWSTUDIO_PUBLIC_URL', async () => {
    const prevPublic = process.env.FLOWSTUDIO_PUBLIC_URL;
    const prevList = process.env.FLOWSTUDIO_MCP_ENABLE_LIST;
    delete process.env.FLOWSTUDIO_PUBLIC_URL;
    process.env.FLOWSTUDIO_MCP_ENABLE_LIST = '1';
    const server = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });

    try {
      const proxyCreate = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'flow.example.com:443',
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'create_diagram', arguments: { title: '反代测试图' } },
        },
      });
      const created = JSON.parse(proxyCreate.json().result.content[0].text);
      expect(created.url).toBe(`https://flow.example.com/#/diagram/${encodeURIComponent(created.id)}`);

      const scaffoldRes = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          forwarded: 'for=1.2.3.4;proto=https;host="rfc.example.com"',
        },
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'scaffold_diagram',
            arguments: {
              diagramId: created.id,
              spec: {
                paradigm: 'swimlane',
                lanes: [
                  { id: 'l1', label: 'A' },
                  { id: 'l2', label: 'B' },
                ],
                nodes: [
                  { id: 'n1', title: '起点', type: 'decision', laneId: 'l1' },
                  { id: 'n2', title: '分支', laneId: 'l2' },
                  { id: 'n3', title: '主干终点', laneId: 'l1' },
                  { id: 'note', title: '附注', type: 'comment', attachTo: 'n1' },
                ],
                edges: [
                  { from: 'n1', to: 'n2', kind: 'branch', label: '走分支' },
                  { from: 'n1', to: 'n3', label: '直走' },
                  { from: 'n2', to: 'n3', kind: 'jump', label: '跨泳道回流' },
                  { from: 'n1', to: 'note', kind: 'annotate' },
                ],
              },
            },
          },
        },
      });
      const scaffoldBody = scaffoldRes.json();
      expect(scaffoldBody.result.isError).toBeUndefined();
      const scaffolded = JSON.parse(scaffoldBody.result.content[0].text);
      expect(scaffolded.url).toBe(`https://rfc.example.com/#/diagram/${encodeURIComponent(created.id)}`);
      expect(scaffolded.warnings.some((w: string) => w.includes('缺少条件标签'))).toBe(false);

      const cfRes = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          host: 'tunnel.example.com',
          'cf-visitor': '{"scheme":"https"}',
        },
        payload: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'list_diagrams', arguments: {} },
        },
      });
      const listed = JSON.parse(cfRes.json().result.content[0].text);
      expect(listed[0].url).toBe(`https://tunnel.example.com/#/diagram/${encodeURIComponent(created.id)}`);

      const badHostRes = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'x-forwarded-host': 'evil.com/path?x=1',
        },
        payload: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'list_diagrams', arguments: {} },
        },
      });
      const badHostListed = JSON.parse(badHostRes.json().result.content[0].text);
      expect(badHostListed[0].url).toBe(`http://127.0.0.1:3000/#/diagram/${encodeURIComponent(created.id)}`);
    } finally {
      if (prevPublic === undefined) delete process.env.FLOWSTUDIO_PUBLIC_URL;
      else process.env.FLOWSTUDIO_PUBLIC_URL = prevPublic;
      if (prevList === undefined) delete process.env.FLOWSTUDIO_MCP_ENABLE_LIST;
      else process.env.FLOWSTUDIO_MCP_ENABLE_LIST = prevList;
      await server.app.close();
    }

    process.env.FLOWSTUDIO_PUBLIC_URL = 'https://public.example.com///';
    const serverWithEnv = await buildServer({ dbPath: tmpDbPath, mcpAllowAnonymous: true });
    try {
      const res = await serverWithEnv.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'x-forwarded-proto': 'http',
          'x-forwarded-host': 'ignored.internal:8080',
        },
        payload: {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'create_diagram', arguments: { title: '环境变量覆盖' } },
        },
      });
      const envCreated = JSON.parse(res.json().result.content[0].text);
      expect(envCreated.url).toBe(`https://public.example.com/#/diagram/${encodeURIComponent(envCreated.id)}`);
    } finally {
      if (prevPublic === undefined) delete process.env.FLOWSTUDIO_PUBLIC_URL;
      else process.env.FLOWSTUDIO_PUBLIC_URL = prevPublic;
      await serverWithEnv.app.close();
    }
  });
});
