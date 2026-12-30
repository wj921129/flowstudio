import { describe, it, expect } from 'vitest';
import {
  generateDiagramSvg,
  validateAndParseDiagramJson,
} from '../src/lib/export-utils.js';
import type { FlowNode, FlowEdge } from '@flowstudio/shared';

describe('export-utils: Pure Vector SVG & High-Fidelity 9-Node Geometry', () => {
  it('generates high-fidelity SVG for 9 core node types with custom styles', () => {
    const nodes: FlowNode[] = [
      {
        id: 'pool-1',
        type: 'pool',
        position: { x: 50, y: 50 },
        width: 800,
        height: 400,
        data: { label: '审批泳道池', type: 'pool' },
      },
      {
        id: 'lane-1',
        type: 'lane',
        parentId: 'pool-1',
        position: { x: 0, y: 40 },
        width: 800,
        height: 180,
        data: { label: '研发泳道', type: 'lane' },
      },
      {
        id: 'node-start',
        type: 'start-end',
        parentId: 'lane-1',
        position: { x: 50, y: 30 },
        width: 120,
        height: 60,
        data: { label: '发起申请 & 校验', type: 'start-end' },
      },
      {
        id: 'node-audit',
        type: 'decision',
        parentId: 'lane-1',
        position: { x: 250, y: 20 },
        width: 140,
        height: 80,
        data: { label: '风控审核', type: 'decision' },
      },
      {
        id: 'node-io',
        type: 'io',
        parentId: 'lane-1',
        position: { x: 450, y: 30 },
        width: 140,
        height: 60,
        data: { label: '外部输入输出', type: 'io' },
      },
      {
        id: 'node-doc',
        type: 'document',
        position: { x: 100, y: 500 },
        width: 160,
        height: 80,
        data: { label: '打印报表', type: 'document' },
      },
      {
        id: 'node-db',
        type: 'database',
        position: { x: 300, y: 500 },
        width: 120,
        height: 90,
        data: { label: '持久化仓库', type: 'database', style: { fillColor: '#EFF6FF', borderColor: '#3B82F6' } },
      },
      {
        id: 'node-sub',
        type: 'subprocess',
        position: { x: 500, y: 500 },
        width: 160,
        height: 80,
        data: { label: '子流程调用', type: 'subprocess' },
      },
      {
        id: 'node-comment',
        type: 'comment',
        position: { x: 700, y: 500 },
        width: 140,
        height: 80,
        data: { label: '备忘便签', type: 'comment' },
      },
    ];

    const edges: FlowEdge[] = [
      {
        id: 'e-1',
        source: 'node-start',
        target: 'node-audit',
        data: { label: '提交审批' },
      },
    ];

    const svg = generateDiagramSvg(nodes, edges, '测试流程图');

    // 1. 标准声明
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('viewBox=');

    // 2. 9 种几何特征与标签
    expect(svg).toContain('审批泳道池');
    expect(svg).toContain('研发泳道');
    expect(svg).toContain('发起申请 &amp; 校验');
    expect(svg).toContain('风控审核');
    expect(svg).toContain('外部输入输出');
    expect(svg).toContain('打印报表');
    expect(svg).toContain('持久化仓库');
    expect(svg).toContain('子流程调用');
    expect(svg).toContain('备忘便签');

    // 3. 特殊几何形状验证 (如圆柱体数据库的 ellipse, 波浪文档的 path Q, 菱形的 polygon)
    expect(svg).toContain('<ellipse');
    expect(svg).toContain('<polygon');
    expect(svg).toContain('fill="#EFF6FF"');
    expect(svg).toContain('stroke="#3B82F6"');

    // 4. 图层顺序验证：containers-layer (Pool/Lane) 在 edges-layer 之前，leaf nodes-layer 在 edges-layer 之后
    const containersIdx = svg.indexOf('id="containers-layer"');
    const poolIdx = svg.indexOf('<!-- Pool: pool-1 -->');
    const laneIdx = svg.indexOf('<!-- Lane: lane-1 -->');
    const edgesIdx = svg.indexOf('id="edges-layer"');
    const nodesIdx = svg.indexOf('id="nodes-layer"');
    expect(containersIdx).toBeGreaterThan(-1);
    expect(poolIdx).toBeGreaterThan(containersIdx);
    expect(laneIdx).toBeGreaterThan(poolIdx);
    expect(edgesIdx).toBeGreaterThan(laneIdx);
    expect(nodesIdx).toBeGreaterThan(edgesIdx);
  });

  it('工单14：保真导出 UML、云原生架构与富文本卡片，具有专属几何轮廓与元数据标记而非白板矩形', () => {
    const nodes: FlowNode[] = [
      {
        id: 'node-lifeline',
        type: 'uml-lifeline',
        position: { x: 50, y: 50 },
        width: 120,
        height: 300,
        data: { label: '用户代理', type: 'uml-lifeline' },
      },
      {
        id: 'node-act',
        type: 'uml-activation',
        position: { x: 102, y: 120 },
        width: 16,
        height: 80,
        data: { label: '激活段', type: 'uml-activation' },
      },
      {
        id: 'node-msg',
        type: 'uml-message',
        position: { x: 120, y: 150 },
        width: 180,
        height: 24,
        data: { label: 'fetchUserData()', type: 'uml-message', messageKind: 'sync' },
      },
      {
        id: 'node-card',
        type: 'rich-card',
        position: { x: 350, y: 50 },
        width: 220,
        height: 120,
        data: { label: '发布说明', type: 'rich-card', cardStatus: 'wip', markdown: '第一行说明\n第二行指标' },
      },
      {
        id: 'node-ms',
        type: 'arch-microservice',
        position: { x: 50, y: 400 },
        width: 160,
        height: 80,
        data: { label: '订单中心', type: 'arch-microservice', protocol: 'gRPC:8080', envTag: 'prod' },
      },
      {
        id: 'node-gw',
        type: 'arch-gateway',
        position: { x: 250, y: 400 },
        width: 160,
        height: 80,
        data: { label: 'API 网关', type: 'arch-gateway', protocol: 'HTTPS:443' },
      },
      {
        id: 'node-shard',
        type: 'arch-db-shard',
        position: { x: 450, y: 400 },
        width: 160,
        height: 80,
        data: { label: '分库分表集群', type: 'arch-db-shard', health: 'ok' },
      },
      {
        id: 'node-cache',
        type: 'arch-cache',
        position: { x: 650, y: 400 },
        width: 160,
        height: 80,
        data: { label: 'Redis 哨兵', type: 'arch-cache' },
      },
      {
        id: 'node-pod',
        type: 'arch-k8s-pod',
        position: { x: 50, y: 520 },
        width: 160,
        height: 80,
        data: { label: 'Workload Pod', type: 'arch-k8s-pod' },
      },
      {
        id: 'node-docker',
        type: 'arch-docker',
        position: { x: 250, y: 520 },
        width: 160,
        height: 80,
        data: { label: 'Worker Container', type: 'arch-docker' },
      },
    ];

    const svg = generateDiagramSvg(nodes, [], '保真架构导出');

    // 1. UML 生命线特征：垂直虚线 (stroke-dasharray) 与角色头部方框
    expect(svg).toContain('<!-- UmlLifeline: node-lifeline -->');
    expect(svg).toMatch(/stroke-dasharray="[45][ ,][45]"/);

    // 2. UML 激活条：专属标记与圆角激活条
    expect(svg).toContain('<!-- UmlActivation: node-act -->');

    // 3. UML 消息线：专属标记与消息箭头
    expect(svg).toContain('<!-- UmlMessage: node-msg -->');
    expect(svg).toContain('fetchUserData()');

    // 4. 富文本卡片：状态标签 (WIP/DONE/DRAFT) 与 markdown 多行文本
    expect(svg).toContain('<!-- RichCard: node-card -->');
    expect(svg).toContain('WIP');
    expect(svg).toContain('发布说明');
    expect(svg).toContain('第一行说明');

    // 5. 架构图元：专属 glyph/图形标识与环境/协议元数据
    expect(svg).toContain('<!-- ArchMicroservice: node-ms -->');
    expect(svg).toContain('⚙');
    expect(svg).toContain('gRPC:8080');
    expect(svg).toContain('PROD');

    expect(svg).toContain('<!-- ArchGateway: node-gw -->');
    expect(svg).toContain('⇄');
    expect(svg).toContain('HTTPS:443');

    expect(svg).toContain('<!-- ArchDbShard: node-shard -->');
    expect(svg).toContain('🗄');

    expect(svg).toContain('<!-- ArchCache: node-cache -->');
    expect(svg).toContain('⚡');

    expect(svg).toContain('<!-- ArchK8sPod: node-pod -->');
    expect(svg).toContain('☸');

    expect(svg).toContain('<!-- ArchDocker: node-docker -->');
    expect(svg).toContain('🐳');
  });

  describe('validateAndParseDiagramJson', () => {
    it('正确解析合法的 JSON 流程图工程文件', () => {
      const validJson = JSON.stringify({
        title: '我的流程图',
        nodes: [
          { id: '1', type: 'process', position: { x: 10, y: 20 }, data: { label: '节点1' } },
        ],
        edges: [
          { id: 'e1', source: '1', target: '2' },
        ],
      });

      const res = validateAndParseDiagramJson(validJson);
      expect(res.success).toBe(true);
      expect(res.title).toBe('我的流程图');
      expect(res.nodes?.length).toBe(1);
      expect(res.edges?.length).toBe(1);
    });

    it('拦截非对象或格式错乱的 JSON', () => {
      const bad = validateAndParseDiagramJson('not a json');
      expect(bad.success).toBe(false);
      expect(bad.error).toContain('JSON 解析失败');

      const missingNodes = validateAndParseDiagramJson(JSON.stringify({ title: 't' }));
      expect(missingNodes.success).toBe(false);
      expect(missingNodes.error).toContain('缺少有效的 nodes');
    });
  });

  it('generateDiagramSvg 对斜向 straight 连线直接输出两点直线并忽略残余 waypoints', () => {
    const nodes: FlowNode[] = [
      { id: 'root', type: 'process', position: { x: 200, y: 40 }, width: 160, height: 80, data: { label: '根', type: 'process' } },
      { id: 'leaf', type: 'process', position: { x: 40, y: 240 }, width: 160, height: 80, data: { label: '叶', type: 'process' } },
    ];
    const edges: FlowEdge[] = [
      {
        id: 'e-tree',
        source: 'root',
        target: 'leaf',
        sourceHandle: 'bottom',
        targetHandle: 'top',
        type: 'straight',
        data: { routingType: 'straight', waypoints: [{ x: 888, y: 888 }] },
      },
    ];
    const svg = generateDiagramSvg(nodes, edges, '树图SVG');
    expect(svg).toContain('d="M 280 120 L 120 240"');
    expect(svg).not.toContain('888');
  });

  it('generateDiagramSvg 对 brace 弧线连线输出平滑采样路径并忽略残余 waypoints', () => {
    const nodes: FlowNode[] = [
      { id: 'root', type: 'process', position: { x: 40, y: 100 }, width: 120, height: 60, data: { label: '根', type: 'process' } },
      { id: 'leaf', type: 'process', position: { x: 280, y: 220 }, width: 120, height: 60, data: { label: '分支', type: 'process' } },
    ];
    const edges: FlowEdge[] = [
      {
        id: 'e-brace',
        source: 'root',
        target: 'leaf',
        sourceHandle: 'right',
        targetHandle: 'left',
        type: 'brace',
        data: { routingType: 'brace', waypoints: [{ x: 777, y: 777 }] },
      },
    ];
    const svg = generateDiagramSvg(nodes, edges, '弧线SVG');
    expect(svg).toContain('<path d="M 160 130 L ');
    expect(svg).not.toContain('777');
  });

  it('generateDiagramSvg 对多行 \\n 连线标签输出多个 tspan 并自适应背景框高度', () => {
    const nodes: FlowNode[] = [
      { id: 'a', type: 'process', position: { x: 40, y: 40 }, width: 140, height: 60, data: { label: '上游', type: 'process' } },
      { id: 'b', type: 'process', position: { x: 40, y: 220 }, width: 140, height: 60, data: { label: '下游', type: 'process' } },
    ];
    const edges: FlowEdge[] = [
      {
        id: 'e-ml',
        source: 'a',
        target: 'b',
        sourceHandle: 'bottom',
        targetHandle: 'top',
        type: 'orthogonal',
        data: { label: '第一行条件\n第二行条件' },
      },
    ];
    const svg = generateDiagramSvg(nodes, edges, '多行标签SVG');
    expect(svg.match(/<tspan /g)?.length).toBe(2);
    const rectMatch = svg.match(/<rect x="[^"]+" y="[^"]+" width="[^"]+" height="(\d+(?:\.\d+)?)" rx="4"/);
    expect(rectMatch).not.toBeNull();
    expect(Number(rectMatch![1])).toBeGreaterThanOrEqual(36);
  });
});
