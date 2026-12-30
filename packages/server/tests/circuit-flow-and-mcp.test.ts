import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as Y from 'yjs';
import {
  DIAGRAM_PRESETS,
  getBorderAnchorWorldPoint,
  resolveNodeWorldBoxes,
  type FlowEdge,
  type FlowNode,
} from '@flowstudio/shared';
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

describe('MCP Resources、circuit-flow auto_layout 与协同修复闭环', () => {
  let tmpDbPath: string;
  let server: Server;

  beforeEach(async () => {
    tmpDbPath = path.join(os.tmpdir(), `flowstudio-circuit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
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

  const newDiagram = async (title = '测试图') => (await callTool(server, 'create_diagram', { title })).data.id as string;

  it('默认收口 resources 与 list_diagrams，仅保留 9 个核心工具；显式开启时兼容 resources/list & read', async () => {
    const init = (await rpc(server, 'initialize')).json();
    expect(init.result.capabilities).toEqual({ tools: {} });
    const tools = (await rpc(server, 'tools/list')).json().result.tools;
    expect(tools.length).toBe(9);
    expect(tools[0].name).toBe('get_drawing_template');
    expect(tools.map((t: any) => t.name)).not.toContain('list_diagrams');

    const blockedResList = await rpc(server, 'resources/list');
    expect(blockedResList.statusCode).toBe(404);
    expect(blockedResList.json().error.code).toBe(-32601);

    const blockedResRead = await rpc(server, 'resources/read', { uri: 'flowstudio://guide/ai-drawing' });
    expect(blockedResRead.statusCode).toBe(404);
    expect(blockedResRead.json().error.code).toBe(-32601);

    const optInDb = path.join(os.tmpdir(), `flowstudio-optin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
    const optInServer = await buildServer({
      dbPath: optInDb,
      enableMcpResources: true,
      enableMcpListDiagrams: true,
    });
    try {
      const optInit = (await rpc(optInServer, 'initialize')).json();
      expect(optInit.result.capabilities.resources).toEqual({});
      const optTools = (await rpc(optInServer, 'tools/list')).json().result.tools;
      expect(optTools.length).toBe(10);
      expect(optTools[optTools.length - 1].name).toBe('list_diagrams');

      const listRes = (await rpc(optInServer, 'resources/list')).json();
      expect(listRes.result.resources.length).toBe(1 + DIAGRAM_PRESETS.length);

      const guide = (await rpc(optInServer, 'resources/read', { uri: 'flowstudio://guide/ai-drawing' })).json();
      expect(guide.result.contents[0].text).toContain('circuit-flow');

      const tpl = (await rpc(optInServer, 'resources/read', { uri: 'flowstudio://templates/flowchart-circuit-code' })).json();
      const parsed = JSON.parse(tpl.result.contents[0].text);
      expect(parsed.spec.paradigm).toBe('circuit-flow');

      const missing = await rpc(optInServer, 'resources/read', { uri: 'flowstudio://templates/nope' });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.code).toBe(-32002);
    } finally {
      await optInServer.app.close();
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          if (fs.existsSync(optInDb + suffix)) fs.unlinkSync(optInDb + suffix);
        } catch {}
      }
    }
  });

  it('auto_layout 支持 circuit 模式、保留纯直线不被洗成折线并回写 meta', async () => {
    const id = await newDiagram('电路直连');
    await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: DIAGRAM_PRESETS.find((p) => p.id === 'flowchart-circuit-straight')!.spec,
    });
    const layoutRes = await callTool(server, 'auto_layout', { diagramId: id, direction: 'RIGHT', mode: 'circuit' });
    expect(layoutRes.isError, layoutRes.text).toBe(false);
    const view = (await callTool(server, 'get_diagram', { diagramId: id })).data;
    expect(view.orientation).toBe('horizontal');
    expect(view.edgeRouting).toBe('straight');
    expect(view.edges.every((e: any) => e.routingType === 'straight')).toBe(true);
    const s = view.nodes.find((n: any) => n.id === 's');
    const e = view.nodes.find((n: any) => n.id === 'e');
    expect(e.position.x).toBeGreaterThan(s.position.x);
  });

  it('op-executor：add_node 无效 laneId 不写幽灵 parentId、move_to_lane 转局部坐标并扩容、insert_between 先顺推后选桩且跳过 loop', async () => {
    const id = await newDiagram('增量修复');
    await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: DIAGRAM_PRESETS.find((p) => p.id === 'swimlane-vertical-business')!.spec,
    });

    await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [
        { op: 'add_node', id: 'ghost-float', label: '浮动节点', laneId: 'non-existent-lane' },
        { op: 'add_node', id: 'extra-in-lane', label: '新泳道节点', laneId: 'lane-client' },
        { op: 'connect', source: 's-order', target: 'c-submit', kind: 'loop', label: '回跳' },
      ],
    });
    const ghostParent = await server.writer.readDocument(id, (doc) => doc.getMap<Y.Map<unknown>>('nodes').get('ghost-float')!.get('parentId'));
    expect(ghostParent).toBeUndefined();

    const moveRes = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [{ op: 'move_to_lane', nodeId: 'ghost-float', laneId: 'lane-admin' }],
    });
    expect(moveRes.isError, moveRes.text).toBe(false);
    const adminCheck = await server.writer.readDocument(id, (doc) => {
      const m = doc.getMap<Y.Map<unknown>>('nodes').get('ghost-float')!;
      const lane = doc.getMap<Y.Map<unknown>>('nodes').get('lane-admin')!;
      const pos = m.get('position') as { x: number; y: number };
      return { parentId: m.get('parentId'), pos, lw: lane.get('width') as number, lh: lane.get('height') as number };
    });
    expect(adminCheck.parentId).toBe('lane-admin');
    expect(adminCheck.pos.x).toBeGreaterThanOrEqual(40);
    expect(adminCheck.pos.x + 160).toBeLessThanOrEqual(adminCheck.lw);

    const beforeSubmitY = (await callTool(server, 'get_diagram', { diagramId: id })).data.nodes.find((n: any) => n.id === 'c-submit').position.y;
    const insRes = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [
        {
          op: 'insert_between',
          source: 's-order',
          target: 'c-result',
          node: { id: 'mid-audit', label: '中途插入' },
        },
      ],
    });
    expect(insRes.isError, insRes.text).toBe(false);
    const afterSubmitY = (await callTool(server, 'get_diagram', { diagramId: id })).data.nodes.find((n: any) => n.id === 'c-submit').position.y;
    expect(afterSubmitY).toBe(beforeSubmitY);
  });

  it('spec-ops：同向重渲染前泳道变高时不叠压下方泳道', async () => {
    const id = await newDiagram('泳道防叠压');
    const swimSpec = DIAGRAM_PRESETS.find((p) => p.id === 'swimlane-cross-department')!.spec;
    await callTool(server, 'scaffold_diagram', { diagramId: id, spec: swimSpec });
    const spec2 = {
      ...swimSpec,
      nodes: [
        ...swimSpec.nodes,
        { id: 'b-ann1', label: '说明1', attachTo: 'node-b1' },
        { id: 'b-ann2', label: '说明2', attachTo: 'node-b1' },
        { id: 'b-ann3', label: '说明3', attachTo: 'node-b1' },
      ],
    };
    await callTool(server, 'scaffold_diagram', { diagramId: id, spec: spec2 });
    const lanes = await server.writer.readDocument(id, (doc) => {
      const list: Array<{ id: string; y: number; h: number }> = [];
      doc.getMap<Y.Map<unknown>>('nodes').forEach((m, lid) => {
        if (m.get('type') === 'lane') list.push({ id: lid, y: (m.get('position') as any).y, h: m.get('height') as number });
      });
      return list.sort((a, b) => a.y - b.y);
    });
    expect(lanes[1].y).toBeGreaterThanOrEqual(lanes[0].y + lanes[0].h);
    expect(lanes[2].y).toBeGreaterThanOrEqual(lanes[1].y + lanes[1].h);
  });

  it('diagram-inspector 产出重叠、越界、逆流与负坐标/断链 4 项新软告警', async () => {
    const id = await newDiagram('软体检');
    await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [
        { op: 'add_lane', id: 'l1', label: 'L1' },
        { op: 'add_node', id: 'n1', label: '步骤1', laneId: 'l1' },
        { op: 'add_node', id: 'n2', label: '步骤2', laneId: 'l1' },
        { op: 'move_node', id: 'n1', position: { x: 400, y: 50 } },
        { op: 'move_node', id: 'n2', position: { x: 100, y: 55 } },
        { op: 'connect', source: 'n1', target: 'n2' },
        { op: 'add_node', id: 'n3', label: '步骤3' },
        { op: 'add_node', id: 'n4', label: '步骤4' },
        { op: 'move_node', id: 'n3', position: { x: -120, y: 100 } },
        { op: 'move_node', id: 'n4', position: { x: -120, y: 20 } },
        { op: 'connect', source: 'n3', target: 'n4' },
      ],
    });
    const out = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [{ op: 'move_node', id: 'n2', position: { x: 900, y: 55 } }],
    });
    expect(out.data.warnings.some((w: string) => w.includes('越界'))).toBe(true);
    expect(out.data.warnings.some((w: string) => w.includes('负坐标'))).toBe(true);
    expect(out.data.warnings.some((w: string) => w.includes('断链'))).toBe(true);

    const outRev = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [{ op: 'move_node', id: 'n2', position: { x: 100, y: 55 } }],
    });
    expect(outRev.data.warnings.some((w: string) => w.includes('逆流'))).toBe(true);

    const outOverlap = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [{ op: 'move_node', id: 'n2', position: { x: 410, y: 55 } }],
    });
    expect(outOverlap.data.warnings.some((w: string) => w.includes('物理重叠'))).toBe(true);
  });

  it('circuit-flow 执行 scaffold_diagram 后再调用 auto_layout(circuit) 所有带 waypoints 的边保持严格正交', async () => {
    const id = await newDiagram('电路正交回归');
    await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: {
        paradigm: 'circuit-flow',
        orientation: 'vertical',
        edgeRouting: 'orthogonal',
        nodes: [
          { id: 's', label: '开始', type: 'start-end' },
          { id: 'd1', label: '条件1', type: 'decision' },
          { id: 'e1', label: '拦截1', type: 'start-end', earlyExit: true },
          { id: 'd2', label: '条件2', type: 'decision' },
          { id: 'b1', label: '分支A', type: 'process' },
          { id: 'b2', label: '分支B', type: 'process' },
          { id: 'm', label: '汇合落库', type: 'process' },
          { id: 'end', label: '结束', type: 'start-end' },
        ],
        edges: [
          { from: 's', to: 'd1' },
          { from: 'd1', to: 'e1', kind: 'branch', label: '是' },
          { from: 'd1', to: 'd2', kind: 'next', label: '否' },
          { from: 'd2', to: 'b1', kind: 'branch', label: 'A' },
          { from: 'd2', to: 'b2', kind: 'next', label: 'B' },
          { from: 'b1', to: 'm' },
          { from: 'b2', to: 'm' },
          { from: 'm', to: 'end' },
        ],
      },
    });
    const layoutRes = await callTool(server, 'auto_layout', { diagramId: id, mode: 'circuit' });
    expect(layoutRes.isError, layoutRes.text).toBe(false);

    const { nodes, edges } = await server.writer.readDocument(id, (doc) => {
      const nodeList: FlowNode[] = [];
      const edgeList: FlowEdge[] = [];
      doc.getMap<Y.Map<unknown>>('nodes').forEach((m) => nodeList.push(m.toJSON() as FlowNode));
      doc.getMap<Y.Map<unknown>>('edges').forEach((m) => edgeList.push(m.toJSON() as FlowEdge));
      return { nodes: nodeList, edges: edgeList };
    });

    const boxes = resolveNodeWorldBoxes(nodes);
    const wpEdges = edges.filter((e) => Array.isArray(e.data?.waypoints) && e.data.waypoints.length > 0);
    expect(wpEdges.length).toBeGreaterThan(0);

    for (const edge of wpEdges) {
      const sBox = boxes.get(edge.source)!;
      const tBox = boxes.get(edge.target)!;
      const sPt = getBorderAnchorWorldPoint(sBox, edge.sourceHandle, 'bottom', sBox.type);
      const tPt = getBorderAnchorWorldPoint(tBox, edge.targetHandle, 'top', tBox.type);
      const pts = [sPt, ...edge.data!.waypoints!, tPt];
      for (let i = 0; i < pts.length - 1; i++) {
        const dx = Math.abs(pts[i + 1].x - pts[i].x);
        const dy = Math.abs(pts[i + 1].y - pts[i].y);
        expect(dx < 0.5 || dy < 0.5, `${edge.id} seg ${i}: dx=${dx}, dy=${dy}`).toBe(true);
      }
    }
  });

  it('title+content 双层结构贯穿 scaffold/apply_ops/get_diagram/search_nodes 且早退直连、auto_layout 兼容保留直交配置', async () => {
    const id = await newDiagram('双层结构与早退直连验证');
    const scaf = await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: {
        paradigm: 'circuit-flow',
        edgeRouting: 'orthogonal',
        nodes: [
          { id: 's', title: '请求接入', content: '接收 HTTPS POST /v1/orders', type: 'start-end' },
          { id: 'd', title: '令牌校验？', content: '验证 Authorization Bearer Token 签名及过期时间', type: 'decision' },
          { id: 'err', title: '401 拒绝', content: '直接返回 HTTP 401 并记审计日志', type: 'start-end', earlyExit: true },
          { id: 'ok', title: '创建订单', content: '落库并发送库存扣减事件', type: 'process' },
        ],
        edges: [
          { from: 's', to: 'd' },
          { from: 'd', to: 'err', kind: 'branch', label: '无效' },
          { from: 'd', to: 'ok', label: '有效' },
        ],
      },
    });
    expect(scaf.isError, scaf.text).toBe(false);

    const compact = await callTool(server, 'get_diagram', { diagramId: id, format: 'compact' });
    expect(compact.data.edgeRouting).toBe('orthogonal');
    const dNode = compact.data.nodes.find((n: any) => n.title === '令牌校验？');
    expect(dNode).toBeTruthy();
    expect(dNode.content).toContain('Bearer Token');

    const hitByContent = await callTool(server, 'search_nodes', { diagramId: id, query: '审计日志' });
    expect(hitByContent.data.totalMatched).toBe(1);
    expect(hitByContent.data.nodes[0].title).toBe('401 拒绝');

    const addOp = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [
        { op: 'add_node', id: 'notify', type: 'process', title: '通知下游', content: '推送 MQ 事件', position: { x: 700, y: 200 } },
        { op: 'update_node', id: dNode.id, title: '鉴权校验？', content: '补充校验租户白名单' },
        { op: 'insert_between', source: 's', target: dNode.id, node: { id: 'rate-limit', title: '限流拦截', content: '按 IP 统计令牌桶速率' } },
      ],
    });
    expect(addOp.isError, addOp.text).toBe(false);

    const updatedCompact = await callTool(server, 'get_diagram', { diagramId: id, format: 'compact' });
    const updatedD = updatedCompact.data.nodes.find((n: any) => n.id === dNode.id);
    const insertedNode = updatedCompact.data.nodes.find((n: any) => n.id === 'rate-limit');
    const addedNode = updatedCompact.data.nodes.find((n: any) => n.id === 'notify');
    expect(updatedD.title).toBe('鉴权校验？');
    expect(updatedD.label).toBe('鉴权校验？');
    expect(updatedD.content).toBe('补充校验租户白名单');
    expect(insertedNode?.title).toBe('限流拦截');
    expect(insertedNode?.content).toBe('按 IP 统计令牌桶速率');
    expect(addedNode?.title).toBe('通知下游');
    expect(addedNode?.content).toBe('推送 MQ 事件');

    // 将早退边人为改成历史 orthogonal 后重新触发 circuit 自动排版，早退边应被恢复为 right->left straight，但不覆盖 metadata.edgeRouting
    await server.writer.mutate(id, 'test:legacy-edge', (doc) => {
      const edgesMap = doc.getMap<Y.Map<unknown>>('edges');
      edgesMap.forEach((ym) => {
        const data = ym.get('data') as { label?: string } | undefined;
        if ((ym.get('label') ?? data?.label) === '无效') {
          ym.set('type', 'orthogonal');
          ym.set('data', { label: '无效', kind: 'branch', routingType: 'orthogonal', waypoints: [{ x: 300, y: 300 }] });
        }
      });
    });
    const relayout = await callTool(server, 'auto_layout', { diagramId: id, mode: 'circuit' });
    expect(relayout.isError, relayout.text).toBe(false);

    const afterState = await server.writer.readDocument(id, (doc) => {
      const edgeList: FlowEdge[] = [];
      const nodeList: FlowNode[] = [];
      doc.getMap<Y.Map<unknown>>('edges').forEach((m) => edgeList.push(m.toJSON() as FlowEdge));
      doc.getMap<Y.Map<unknown>>('nodes').forEach((m) => nodeList.push(m.toJSON() as FlowNode));
      const meta = doc.getMap('meta').toJSON() as Record<string, unknown>;
      return { edges: edgeList, nodes: nodeList, meta };
    });
    const exitEdge = afterState.edges.find((e) => (e.data?.label ?? e.label) === '无效')!;
    const mainEdge = afterState.edges.find((e) => (e.data?.label ?? e.label) === '有效')!;
    expect(exitEdge.type).toBe('straight');
    expect(exitEdge.sourceHandle).toBe('right');
    expect(exitEdge.targetHandle).toBe('left');
    expect(exitEdge.data?.waypoints).toBeUndefined();
    expect(mainEdge.type).toBe('orthogonal');
    expect(afterState.meta.edgeRouting).toBe('orthogonal');
    const dec = afterState.nodes.find((n) => n.id === dNode.id)!;
    const err = afterState.nodes.find((n) => n.id === exitEdge.target)!;
    expect(Math.round(err.position.y + (err.height ?? 0) / 2)).toBe(Math.round(dec.position.y + (dec.height ?? 0) / 2));
  });

  it('业务与代码分离字段贯穿 scaffold/get_diagram/search_nodes/apply_ops 与二渲清理', async () => {
    const id = await newDiagram('业务与代码分离链路验证');
    const scaf1 = await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: {
        paradigm: 'circuit-flow',
        nodes: [
          {
            id: 'kyc',
            title: '非二代回退备案',
            content: '命中法人非二代规则时，回退按主企业资质完成备案。',
            keyRules: [{ label: '回退策略', value: 'KYC_TP=01' }],
            detailItems: [
              { title: '法人非二代', condition: '自动货贸对私', summary: '回退按主企业资质备案。', sourceLocation: 'src/B2bChnlKycHlpHandler.java:136-143' },
            ],
            techDetail: 'goodsTradePrivate && !manualTrustee; 调用 mchntKyc',
            sourceLocation: 'src/B2bChnlKycHlpHandler.java:136-143',
            implLocation: 'mapper/KycMapper.xml:40-52',
          },
        ],
        edges: [],
      },
    });
    expect(scaf1.isError, scaf1.text).toBe(false);

    const view1 = (await callTool(server, 'get_diagram', { diagramId: id })).data;
    const kyc1 = view1.nodes.find((n: any) => n.id === 'kyc');
    expect(kyc1.content).toBe('命中法人非二代规则时，回退按主企业资质完成备案。');
    expect(kyc1.keyRules).toEqual([{ label: '回退策略', value: 'KYC_TP=01' }]);
    expect(kyc1.detailItems).toEqual([
      { title: '法人非二代', condition: '自动货贸对私', summary: '回退按主企业资质备案。', sourceLocation: 'B2bChnlKycHlpHandler.java:136-143' },
    ]);
    expect(kyc1.techDetail).toContain('goodsTradePrivate');
    expect(kyc1.sourceLocation).toBe('B2bChnlKycHlpHandler.java:136-143');
    expect(kyc1.implLocation).toBe('KycMapper.xml:40-52');

    const byKeyRule = (await callTool(server, 'search_nodes', { diagramId: id, query: '回退策略' })).data;
    expect(byKeyRule.totalMatched).toBe(1);
    const byDetailItem = (await callTool(server, 'search_nodes', { diagramId: id, query: '自动货贸对私' })).data;
    expect(byDetailItem.totalMatched).toBe(1);

    const byClass = (await callTool(server, 'search_nodes', { diagramId: id, query: 'B2bChnlKycHlpHandler' })).data;
    expect(byClass.totalMatched).toBe(1);
    const byTech = (await callTool(server, 'search_nodes', { diagramId: id, query: 'manualTrustee' })).data;
    expect(byTech.totalMatched).toBe(1);

    const opsRes = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [
        {
          op: 'add_node',
          id: 'next-step',
          title: '渠道开户',
          content: '发起渠道开户并上传材料。',
          techDetail: 'uploadMaterials()',
          sourceLocation: 'pkg/OpenService.java:20',
        },
        {
          op: 'update_node',
          id: 'kyc',
          keyRules: [],
          detailItems: [],
          sourceLocation: 'pkg/KycNew.java:88-99',
          implLocation: '',
        },
        {
          op: 'connect',
          source: 'kyc',
          target: 'next-step',
        },
        {
          op: 'insert_between',
          source: 'kyc',
          target: 'next-step',
          node: {
            id: 'mid-step',
            title: '复核参数',
            content: '复核备案状态是否生效。',
            keyRules: [{ label: '超时', value: '6 分钟' }],
            detailItems: [{ title: '校验状态', summary: '确认渠道就绪。', sourceLocation: 'pkg/MidService.java:12' }],
            techDetail: 'checkStatus()',
            sourceLocation: 'pkg/MidService.java:12',
          },
        },
      ],
    });
    expect(opsRes.isError, opsRes.text).toBe(false);

    const view2 = (await callTool(server, 'get_diagram', { diagramId: id })).data;
    const kyc2 = view2.nodes.find((n: any) => n.id === 'kyc');
    expect(kyc2.keyRules).toBeUndefined();
    expect(kyc2.detailItems).toBeUndefined();
    expect(kyc2.sourceLocation).toBe('KycNew.java:88-99');
    expect(kyc2.implLocation).toBeUndefined();
    const mid2 = view2.nodes.find((n: any) => n.id === 'mid-step');
    expect(mid2.keyRules).toEqual([{ label: '超时', value: '6 分钟' }]);
    expect(mid2.detailItems).toEqual([{ title: '校验状态', summary: '确认渠道就绪。', sourceLocation: 'MidService.java:12' }]);
    expect(mid2.techDetail).toBe('checkStatus()');
    expect(mid2.sourceLocation).toBe('MidService.java:12');

    const scaf2 = await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: {
        paradigm: 'circuit-flow',
        nodes: [{ id: 'kyc', title: '非二代回退备案', content: '仅保留业务说明。' }],
        edges: [],
      },
    });
    expect(scaf2.isError, scaf2.text).toBe(false);
    const view3 = (await callTool(server, 'get_diagram', { diagramId: id })).data;
    const kyc3 = view3.nodes.find((n: any) => n.id === 'kyc');
    expect(kyc3.keyRules).toBeUndefined();
    expect(kyc3.detailItems).toBeUndefined();
    expect(kyc3.techDetail).toBeUndefined();
    expect(kyc3.sourceLocation).toBeUndefined();
    expect(kyc3.implLocation).toBeUndefined();
  });

  it('swimlane 默认纵向建图并支持二次重渲零偏移，门禁早退左右直连且附注中心对齐', async () => {
    const id = await newDiagram('纵向泳道门禁与二次重渲验证');
    const spec = {
      paradigm: 'swimlane' as const,
      lanes: [
        { id: 'lane-host', label: '宿主主控' },
        { id: 'lane-worker', label: '写盘协同' },
      ],
      nodes: [
        { id: 'h-start', title: '接收请求', laneId: 'lane-host', type: 'start-end' as const },
        { id: 'h-stop', title: 'Stop 4门禁拦截？', laneId: 'lane-host', type: 'decision' as const },
        { id: 'h-allow', title: '直接放行结束本轮', laneId: 'lane-host', type: 'start-end' as const },
        { id: 'h-write', title: '提交写入', laneId: 'lane-host', type: 'process' as const },
        { id: 'k-mark-stale', title: '标脏 stale 并级联', laneId: 'lane-worker', type: 'process' as const },
        { id: 'k-drift-note', title: '同步记入审计流', laneId: 'lane-worker', attachTo: 'k-mark-stale' },
      ],
      edges: [
        { from: 'h-start', to: 'h-stop' },
        { from: 'h-stop', to: 'h-write', kind: 'next' as const },
        { from: 'h-stop', to: 'h-allow', kind: 'branch' as const },
        { from: 'h-write', to: 'k-mark-stale' },
      ],
    };

    const first = await callTool(server, 'scaffold_diagram', { diagramId: id, spec });
    expect(first.isError, first.text).toBe(false);
    const snap1 = await server.writer.readDocument(id, (doc) => {
      const nodes: FlowNode[] = [];
      const edges: FlowEdge[] = [];
      doc.getMap<Y.Map<unknown>>('nodes').forEach((m) => nodes.push(m.toJSON() as FlowNode));
      doc.getMap<Y.Map<unknown>>('edges').forEach((m) => edges.push(m.toJSON() as FlowEdge));
      return { nodes, edges };
    });
    const pool1 = snap1.nodes.find((n) => n.id === 'pool')!;
    const laneHost1 = snap1.nodes.find((n) => n.id === 'lane-host')!;
    expect(pool1.data?.orientation).toBe('vertical');
    expect(laneHost1.position).toEqual({ x: 0, y: 40 });
    const allowEdge = snap1.edges.find((e) => e.source === 'h-stop' && e.target === 'h-allow')!;
    expect(allowEdge.type).toBe('straight');
    expect(allowEdge.sourceHandle).toBe('right');

    const second = await callTool(server, 'scaffold_diagram', { diagramId: id, spec });
    expect(second.isError, second.text).toBe(false);
    const snap2 = await server.writer.readDocument(id, (doc) => {
      const nodes: FlowNode[] = [];
      doc.getMap<Y.Map<unknown>>('nodes').forEach((m) => nodes.push(m.toJSON() as FlowNode));
      return nodes;
    });
    expect(snap2.find((n) => n.id === 'lane-host')!.position).toEqual({ x: 0, y: 40 });
    expect(snap2.find((n) => n.id === 'pool')!.height).toBe(pool1.height);
  });

  it('MCP 工具全链路支持 brace 弧线连线（get_drawing_template / scaffold_diagram / apply_ops / auto_layout / get_diagram）', async () => {
    const tplRes = await callTool(server, 'get_drawing_template', {
      diagramType: 'tree',
      edgeRouting: 'brace',
      orientation: 'horizontal',
    });
    expect(tplRes.isError, tplRes.text).toBe(false);
    expect(tplRes.data.edgeRouting).toBe('brace');
    expect(tplRes.data.routingSummary).toContain('弧线');

    const id = await newDiagram('弧线MCP链路');
    const scaf = await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: {
        paradigm: 'tree',
        orientation: 'horizontal',
        edgeRouting: 'brace',
        nodes: [
          { id: 'root', title: '调度中心' },
          { id: 'a', title: '订单' },
          { id: 'b', title: '支付' },
        ],
        edges: [
          { from: 'root', to: 'a', label: 'A' },
          { from: 'root', to: 'b', label: 'B' },
        ],
      },
    });
    expect(scaf.isError, scaf.text).toBe(false);
    expect(JSON.stringify(scaf.data.warnings ?? [])).not.toContain('同点连线重叠');

    const addEdgeRes = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [
        { op: 'add_node', id: 'c', title: '库存' },
        { op: 'connect', source: 'root', target: 'c', routingType: 'brace', label: 'C' },
      ],
    });
    expect(addEdgeRes.isError, addEdgeRes.text).toBe(false);
    expect(JSON.stringify(addEdgeRes.data.warnings ?? [])).not.toContain('同点连线重叠');

    const layoutRes = await callTool(server, 'auto_layout', {
      diagramId: id,
      direction: 'RIGHT',
      mode: 'tree',
      edgeRouting: 'brace',
    });
    expect(layoutRes.isError, layoutRes.text).toBe(false);
    expect(JSON.stringify(layoutRes.data.warnings ?? [])).not.toContain('同点连线重叠');

    const diag = await callTool(server, 'get_diagram', { diagramId: id });
    expect(diag.isError, diag.text).toBe(false);
    expect(diag.data.edgeRouting).toBe('brace');
    expect(diag.data.edges).toHaveLength(3);
    for (const edge of diag.data.edges) {
      expect(edge.routingType).toBe('brace');
    }

    const rawAfterBrace = await server.writer.readDocument(id, (doc) => {
      const list: FlowEdge[] = [];
      doc.getMap<Y.Map<unknown>>('edges').forEach((m) => list.push(m.toJSON() as FlowEdge));
      return list;
    });
    expect(rawAfterBrace.every((e) => e.type === 'brace' && e.data?.routingType === 'brace' && !e.data?.waypoints)).toBe(true);
    expect(rawAfterBrace.every((e) => e.sourceHandle === 'right')).toBe(true);

    const firstEdgeId = diag.data.edges[0].id as string;
    const updRes = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [{ op: 'update_edge', id: firstEdgeId, routingType: 'orthogonal' }],
    });
    expect(updRes.isError, updRes.text).toBe(false);

    const backRes = await callTool(server, 'apply_ops', {
      diagramId: id,
      ops: [{ op: 'update_edge', id: firstEdgeId, routingType: 'brace' }],
    });
    expect(backRes.isError, backRes.text).toBe(false);

    const toOrthoRes = await callTool(server, 'auto_layout', {
      diagramId: id,
      direction: 'RIGHT',
      mode: 'tree',
      edgeRouting: 'orthogonal',
    });
    expect(toOrthoRes.isError, toOrthoRes.text).toBe(false);
    const rawAfterOrtho = await server.writer.readDocument(id, (doc) => {
      const list: FlowEdge[] = [];
      doc.getMap<Y.Map<unknown>>('edges').forEach((m) => list.push(m.toJSON() as FlowEdge));
      return list;
    });
    expect(rawAfterOrtho.every((e) => e.type === 'orthogonal' && e.data?.routingType === 'orthogonal')).toBe(true);
    expect(new Set(rawAfterOrtho.map((e) => e.sourceHandle)).size).toBe(3);

    const orthoBackToBrace = await callTool(server, 'auto_layout', {
      diagramId: id,
      direction: 'RIGHT',
      mode: 'tree',
      edgeRouting: 'brace',
    });
    expect(orthoBackToBrace.isError, orthoBackToBrace.text).toBe(false);
    const rawReconverged = await server.writer.readDocument(id, (doc) => {
      const list: FlowEdge[] = [];
      doc.getMap<Y.Map<unknown>>('edges').forEach((m) => list.push(m.toJSON() as FlowEdge));
      return list;
    });
    expect(rawReconverged.every((e) => e.type === 'brace' && e.sourceHandle === 'right')).toBe(true);
  });

  it('auto_layout(mode="circuit") 对存量多支线与右绕左侧 jump 图重排后拉长纵距、升级弧线并就近左接', async () => {
    const id = await newDiagram('存量多支线与jump优化');
    const scaf = await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: {
        paradigm: 'circuit-flow',
        orientation: 'vertical',
        edgeRouting: 'orthogonal',
        nodes: [
          { id: 'd-prd', title: '附带需求文档/PRD？', type: 'decision' },
          { id: 'd-scene', title: '场景识别分流', type: 'decision' },
          { id: 's-1', title: 'feature', type: 'subprocess' },
          { id: 's-2', title: 'refactor', type: 'subprocess' },
          { id: 's-3', title: 'epic', type: 'subprocess' },
          { id: 's-4', title: 'bug', type: 'subprocess' },
          { id: 's-5', title: 'batch', type: 'subprocess' },
          { id: 's-6', title: 'review', type: 'subprocess' },
          { id: 's-7', title: 'explore', type: 'subprocess' },
          { id: 's-8', title: 'ui', type: 'subprocess' },
          { id: 's-9', title: 'skill', type: 'subprocess' },
          { id: 'exec', title: '执行' },
        ],
        edges: [
          { from: 'd-prd', to: 'd-scene', label: '否' },
          { from: 'd-prd', to: 's-1', kind: 'jump', label: '是' },
          { from: 'd-scene', to: 's-1', kind: 'branch' },
          { from: 'd-scene', to: 's-2', kind: 'branch' },
          { from: 'd-scene', to: 's-3', kind: 'branch' },
          { from: 'd-scene', to: 's-4', kind: 'branch' },
          { from: 'd-scene', to: 's-5', kind: 'branch' },
          { from: 'd-scene', to: 's-6', kind: 'branch' },
          { from: 'd-scene', to: 's-7', kind: 'branch' },
          { from: 'd-scene', to: 's-8', kind: 'branch' },
          { from: 'd-scene', to: 's-9', kind: 'branch' },
          { from: 's-1', to: 'exec' },
          { from: 's-2', to: 'exec' },
          { from: 's-3', to: 'exec' },
          { from: 's-4', to: 'exec' },
          { from: 's-5', to: 'exec' },
          { from: 's-6', to: 'exec' },
          { from: 's-7', to: 'exec' },
          { from: 's-8', to: 'exec' },
          { from: 's-9', to: 'exec' },
        ],
      },
    });
    expect(scaf.isError, scaf.text).toBe(false);

    const layoutRes = await callTool(server, 'auto_layout', {
      diagramId: id,
      mode: 'circuit',
      direction: 'DOWN',
    });
    expect(layoutRes.isError, layoutRes.text).toBe(false);

    const diag = await callTool(server, 'get_diagram', { diagramId: id });
    const dScene = diag.data.nodes.find((n: any) => n.id === 'd-scene');
    const s1 = diag.data.nodes.find((n: any) => n.id === 's-1');
    expect(s1.position.y - (dScene.position.y + 80)).toBeGreaterThanOrEqual(120);

    const fanEdges = diag.data.edges.filter((e: any) => e.source === 'd-scene' || e.target === 'exec');
    expect(fanEdges).toHaveLength(18);
    expect(fanEdges.every((e: any) => e.routingType === 'brace')).toBe(true);

    const jumpEdge = diag.data.edges.find((e: any) => e.source === 'd-prd' && e.target === 's-1');
    expect(jumpEdge.sourceHandle).toBe('left');
    expect(jumpEdge.targetHandle).toBe('left');
  });

  it('scaffold_diagram 对执行节点折叠过多条件分支或粒度过粗产出语义告警', async () => {
    const id = (await callTool(server, 'create_diagram', { title: '节点粒度告警测试' })).data.id as string;
    const scaf = await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: {
        paradigm: 'circuit-flow',
        nodes: [
          { id: 'start', title: '开始', type: 'start-end' },
          {
            id: 'hlp',
            title: '合利宝KYC备案',
            type: 'subprocess',
            detailItems: [
              { title: '大陆对私', condition: '货贸且法人二代', summary: '走法人备案' },
              { title: '非二代回退', condition: '货贸且法人非二代', summary: '回退主企备案' },
              { title: '港企关联公司', condition: '港企且有关联公司', summary: '优先关联公司' },
            ],
          },
          {
            id: 'bulk',
            title: '批量处理步骤',
            type: 'process',
            detailItems: [
              { title: '步骤1', summary: '校验1' },
              { title: '步骤2', summary: '校验2' },
              { title: '步骤3', summary: '校验3' },
              { title: '步骤4', summary: '校验4' },
              { title: '步骤5', summary: '校验5' },
            ],
          },
          { id: 'end', title: '结束', type: 'start-end' },
        ],
        edges: [
          { from: 'start', to: 'hlp' },
          { from: 'hlp', to: 'bulk' },
          { from: 'bulk', to: 'end' },
        ],
      },
    });
    expect(scaf.isError, scaf.text).toBe(false);
    const warnings = (scaf.data.warnings ?? []) as string[];
    expect(warnings.some((w) => w.includes('执行节点内折叠过多条件分支') && w.includes('decision') && w.includes('hlp'))).toBe(true);
    expect(warnings.some((w) => w.includes('执行节点业务粒度过粗') && w.includes('bulk'))).toBe(true);
  });

  it('scaffold_diagram 对合法原子执行节点与 decision 节点不误报过载告警', async () => {
    const id = (await callTool(server, 'create_diagram', { title: '合法原子节点测试' })).data.id as string;
    const scaf = await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: {
        paradigm: 'circuit-flow',
        nodes: [
          { id: 'start', title: '开始', type: 'start-end' },
          {
            id: 'check',
            title: '校验必填字段',
            type: 'process',
            detailItems: [
              { title: '字段1', condition: '必填', summary: '检查商户号' },
              { title: '字段2', condition: '必填', summary: '检查金额' },
            ],
          },
          {
            id: 'route',
            title: '主体路由？',
            type: 'decision',
            detailItems: [
              { title: '大陆', condition: '属地大陆', summary: '分流大陆支线' },
              { title: '香港', condition: '属地香港', summary: '分流香港支线' },
              { title: '其他', condition: '其他境外', summary: '分流境外支线' },
            ],
          },
          { id: 'path-a', title: '大陆处理' },
          { id: 'path-b', title: '港外处理' },
          { id: 'end', title: '结束', type: 'start-end' },
        ],
        edges: [
          { from: 'start', to: 'check' },
          { from: 'check', to: 'route' },
          { from: 'route', to: 'path-a', kind: 'branch', label: '大陆' },
          { from: 'route', to: 'path-b', kind: 'branch', label: '港外' },
          { from: 'path-a', to: 'end' },
          { from: 'path-b', to: 'end' },
        ],
      },
    });
    expect(scaf.isError, scaf.text).toBe(false);
    const warnings = (scaf.data.warnings ?? []) as string[];
    expect(warnings.some((w) => w.includes('折叠过多条件分支') || w.includes('业务粒度过粗'))).toBe(false);
  });

  it('scaffold_diagram 与 auto_layout 自适应换行长标签、多线平行错开，且保留 manualRoute 手调路线', async () => {
    const id = (await callTool(server, 'create_diagram', { title: '自适应标签与平行轨道测试' })).data.id as string;
    const scaf = await callTool(server, 'scaffold_diagram', {
      diagramId: id,
      spec: {
        paradigm: 'circuit-flow',
        nodes: [
          { id: 'd', title: '规则分流', type: 'decision' },
          { id: 'b1', title: '渠道1' },
          { id: 'b2', title: '渠道2' },
          { id: 'b3', title: '渠道3' },
          { id: 'b4', title: '渠道4' },
          { id: 'm', title: '汇合落库' },
        ],
        edges: [
          { from: 'd', to: 'b1', kind: 'branch', label: '订单状态=01/06 && 金额>=50000（需二级复核）' },
          { from: 'd', to: 'b2', kind: 'branch', label: '标准渠道' },
          { from: 'd', to: 'b3', kind: 'branch', label: '快速渠道' },
          { from: 'd', to: 'b4', kind: 'branch', label: '兜底渠道' },
          { from: 'b1', to: 'm' },
          { from: 'b2', to: 'm' },
          { from: 'b3', to: 'm' },
          { from: 'b4', to: 'm' },
        ],
      },
    });
    expect(scaf.isError, scaf.text).toBe(false);

    const pinnedWaypoints = [{ x: 33, y: 44 }, { x: 55, y: 44 }];
    await server.writer.mutate(id, 'human:drag', (doc) => {
      const edgesMap = doc.getMap<any>('edges');
      const e = edgesMap.get('e-b1-m-next');
      if (e) {
        const prevData = (e.get('data') as Record<string, unknown>) ?? {};
        e.set('data', { ...prevData, waypoints: pinnedWaypoints, manualRoute: true });
      }
    });

    const layoutRes = await callTool(server, 'auto_layout', { diagramId: id, mode: 'circuit', direction: 'DOWN' });
    expect(layoutRes.isError, layoutRes.text).toBe(false);

    const diag = await callTool(server, 'get_diagram', { diagramId: id });
    const d = diag.data.nodes.find((n: any) => n.id === 'd');
    const b1 = diag.data.nodes.find((n: any) => n.id === 'b1');
    expect(b1.position.y - (d.position.y + 80)).toBeGreaterThanOrEqual(86);

    const longEdge = diag.data.edges.find((e: any) => e.source === 'd' && e.target === 'b1');
    expect(longEdge.label).toContain('\n');

    const stored = await server.writer.readDocument(id, (doc) => {
      const edgesMap = doc.getMap<any>('edges');
      const out: any[] = [];
      edgesMap.forEach((m) => out.push({ id: m.get('id'), source: m.get('source'), type: m.get('type'), data: m.get('data') }));
      return out;
    });
    const outEdges = stored.filter((e) => e.source === 'd');
    expect(outEdges.every((e) => e.type === 'orthogonal')).toBe(true);
    const outYs = outEdges
      .map((e) => e.data?.waypoints?.[0]?.y)
      .filter((y: unknown): y is number => typeof y === 'number')
      .sort((a: number, b: number) => a - b);
    expect(outYs).toHaveLength(4);
    for (let i = 1; i < outYs.length; i++) {
      expect(outYs[i] - outYs[i - 1]).toBeGreaterThanOrEqual(12);
    }

    const manualEdge = stored.find((e) => e.id === 'e-b1-m-next');
    expect(manualEdge?.data?.manualRoute).toBe(true);
    expect(manualEdge?.data?.waypoints).toEqual(pinnedWaypoints);

    const rawLong = '不换行长标签验证订单状态=01/06 && 金额>=50000（保持单行）';
    await server.writer.mutate(id, 'human:label', (doc) => {
      const edgesMap = doc.getMap<any>('edges');
      const e = edgesMap.get('e-d-b2-branch');
      if (e) {
        const prevData = (e.get('data') as Record<string, unknown>) ?? {};
        e.set('data', { ...prevData, label: rawLong });
      }
    });
    const noWrapRes = await callTool(server, 'auto_layout', {
      diagramId: id,
      mode: 'circuit',
      direction: 'DOWN',
      adaptiveEdgeLabels: false,
    });
    expect(noWrapRes.isError, noWrapRes.text).toBe(false);
    const diagNoWrap = await callTool(server, 'get_diagram', { diagramId: id });
    const preserved = diagNoWrap.data.edges.find((e: any) => e.source === 'd' && e.target === 'b2');
    expect(preserved.label).toBe(rawLong);
  });
});
