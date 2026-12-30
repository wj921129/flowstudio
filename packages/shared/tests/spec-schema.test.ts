import { describe, it, expect } from 'vitest';
import { normalizeSpec, SpecError } from '../src/spec/normalize.js';
import { formatCodeLocation, hasNodeDetail, normalizeDetailItems, normalizeKeyRules, resolveNodeDetail, splitCodeLocations } from '../src/node-detail.js';
import { toNodeTextFields } from '../src/node-registry.js';
import type { DiagramSpec } from '../src/spec/types.js';
import { diagramSpecSchema } from '../src/spec/spec-schema.js';
import { flowEdgeDataSchema } from '../src/schemas/diagram-schema.js';
import { computeEdgeLabelGapRequirement, formatAdaptiveEdgeLabel } from '../src/edge-label-layout.js';
import { buildYeepaySpec } from './helpers/render-asserts.js';

const retry: DiagramSpec = {
  paradigm: 'circuit-flow',
  nodes: [
    { id: 'm1', label: '执行核心远程调用' },
    { id: 'd1', label: '调用成功？', type: 'decision' },
    { id: 'd2', label: '重试 < 3次？', type: 'decision' },
    { id: 'alarm', label: '熔断降级与报警通知', earlyExit: true },
    { id: 'end', label: '任务成功提交', type: 'start-end' },
  ],
  edges: [
    { from: 'm1', to: 'd1' },
    { from: 'd1', to: 'end', label: '是' },
    { from: 'd1', to: 'd2', kind: 'branch', label: '否' },
    { from: 'd2', to: 'm1', kind: 'loop', label: '指数退避' },
    { from: 'd2', to: 'alarm', label: '超限' },
  ],
};

describe('DiagramSpec 语义校验与推断', () => {
  it('attachTo 推断为 annotation 并补全 annotate 边', () => {
    const n = normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [{ id: 'a', label: 'A' }, { id: 'n', label: 'N', attachTo: 'a' }],
      edges: [],
    });
    expect(n.nodes.find((x) => x.id === 'n')!.role).toBe('annotation');
    expect(n.edges).toContainEqual({ from: 'a', to: 'n', kind: 'annotate' });
    expect(n.mainOrder).toEqual(['a']);
  });

  it('annotate 边反向补全 attachTo', () => {
    const n = normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [{ id: 'a', label: 'A' }, { id: 'n', label: 'N' }],
      edges: [{ from: 'a', to: 'n', kind: 'annotate' }],
    });
    expect(n.nodes.find((x) => x.id === 'n')!.attachTo).toBe('a');
  });

  it('circuit-flow 按拓扑序产出 mainOrder，不受 nodes 声明序和 branch 吞干影响', () => {
    const n = normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [
        { id: 'end', label: '结束', type: 'start-end' },
        { id: 'b2', label: '支路2' },
        { id: 'b1', label: '支路1' },
        { id: 'start', label: '入口', type: 'start-end' },
      ],
      edges: [
        { from: 'start', to: 'b1', kind: 'branch' },
        { from: 'start', to: 'b2', kind: 'branch' },
        { from: 'b1', to: 'end' },
        { from: 'b2', to: 'end' },
      ],
    });
    expect(n.mainOrder[0]).toBe('start');
    expect(n.mainOrder[n.mainOrder.length - 1]).toBe('end');
    expect(n.nodes.find((x) => x.id === 'end')!.role).toBe('main');
    expect(() => normalizeSpec(retry)).not.toThrow();
  });

  it('重复 id 与悬空边端点报 SpecError', () => {
    expect(() => normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }],
      edges: [],
    })).toThrow(SpecError);
    expect(() => normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [{ id: 'a', label: 'A' }],
      edges: [{ from: 'a', to: 'ghost' }],
    })).toThrow(SpecError);
  });

  it('circuit-flow 支持跨段 jump 与任意位置回环 loop', () => {
    const n = normalizeSpec(buildYeepaySpec());
    expect(n.nodes.filter((x) => x.role === 'annotation').length).toBe(9);
    expect(n.edges.filter((e) => e.kind === 'jump').map((e) => `${e.from}->${e.to}`).sort()).toEqual(['d4->d8', 'd9->d11']);
  });

  it('attachTo 与 annotate 边宿主不一致报 SpecError', () => {
    expect(() => normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'n', label: 'N', attachTo: 'a' }],
      edges: [{ from: 'b', to: 'n', kind: 'annotate' }],
    })).toThrow(SpecError);
  });

  it('swimlane 主节点缺 laneId 报 SpecError 且附注继承宿主 laneId', () => {
    expect(() => normalizeSpec({
      paradigm: 'swimlane',
      lanes: [{ id: 'l1', label: 'L1' }],
      nodes: [{ id: 'a', label: 'A' }],
      edges: [],
    })).toThrow(SpecError);
    const n = normalizeSpec({
      paradigm: 'swimlane',
      lanes: [{ id: 'l1', label: 'L1' }, { id: 'l2', label: 'L2' }],
      nodes: [{ id: 'a', label: 'A', laneId: 'l1' }, { id: 'n', label: 'N', attachTo: 'a' }],
      edges: [],
    });
    expect(n.nodes.find((x) => x.id === 'n')!.laneId).toBe('l1');
  });

  it('swimlane 缺 lanes 报 SpecError', () => {
    expect(() => normalizeSpec({ paradigm: 'swimlane', nodes: [{ id: 'a', label: 'A', laneId: 'l1' }], edges: [] })).toThrow(SpecError);
  });

  it('tiered-dag 存在环或附注报 SpecError', () => {
    expect(() => normalizeSpec({
      paradigm: 'tiered-dag',
      nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }],
    })).toThrow(SpecError);
    expect(() => normalizeSpec({
      paradigm: 'tiered-dag',
      nodes: [{ id: 'a', label: 'A' }, { id: 'n', label: 'N', attachTo: 'a' }],
      edges: [],
    })).toThrow(SpecError);
  });

  it('tree 范式兼容多边类型并允许非自环回边', () => {
    const n1 = normalizeSpec({
      paradigm: 'tree',
      edgeRouting: 'straight',
      nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C', attachTo: 'b' }],
      edges: [{ from: 'a', to: 'b', kind: 'branch', routingType: 'orthogonal' }],
    });
    expect(n1.edgeRouting).toBe('straight');
    expect(n1.edges.some((e) => e.kind === 'branch' && e.routingType === 'orthogonal')).toBe(true);
    expect(n1.nodes.find((x) => x.id === 'c')!.role).toBe('annotation');
    expect(() => normalizeSpec({
      paradigm: 'tree',
      nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      edges: [{ from: 'a', to: 'a', kind: 'tree' }],
    })).toThrow(SpecError);
    expect(() => normalizeSpec({
      paradigm: 'tree',
      nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }],
    })).not.toThrow();
  });

  it('非 tree 范式出现 tree 边记 warning 并忽略', () => {
    const n = normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
      edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'b', kind: 'tree' }],
    });
    expect(n.warnings.length).toBeGreaterThan(0);
    expect(n.edges.some((e) => e.kind === 'tree')).toBe(false);
  });

  it('swimlane 支持跨泳道 branch 边且支持 orientation', () => {
    const n = normalizeSpec({
      paradigm: 'swimlane',
      orientation: 'vertical',
      lanes: [{ id: 'l1', label: 'L1' }, { id: 'l2', label: 'L2' }],
      nodes: [{ id: 'a', label: 'A', laneId: 'l1' }, { id: 'b', label: 'B', laneId: 'l2' }],
      edges: [{ from: 'a', to: 'b', kind: 'branch' }],
    });
    expect(n.orientation).toBe('vertical');
    expect(n.edges[0].kind).toBe('branch');
  });

  it('zod schema 拒绝非法 paradigm、空 label 与 pool/lane 节点', () => {
    expect(diagramSpecSchema.safeParse({ paradigm: 'nope', nodes: [], edges: [] }).success).toBe(false);
    expect(diagramSpecSchema.safeParse({ paradigm: 'circuit-flow', nodes: [{ id: 'a', label: '' }], edges: [] }).success).toBe(false);
    expect(diagramSpecSchema.safeParse({ paradigm: 'circuit-flow', nodes: [{ id: 'p', label: 'P', type: 'pool' }], edges: [] }).success).toBe(false);
  });

  it('SpecNode 支持 title+content 双层结构且双向兼容 legacy label/description', () => {
    const onlyTitle = diagramSpecSchema.safeParse({
      paradigm: 'circuit-flow',
      nodes: [{ id: 'a', title: '鉴权检查', content: '校验 JWT 签名与租户权限' }],
      edges: [],
    });
    expect(onlyTitle.success).toBe(true);
    expect(diagramSpecSchema.safeParse({ paradigm: 'circuit-flow', nodes: [{ id: 'a' }], edges: [] }).success).toBe(false);
    expect(diagramSpecSchema.safeParse({ paradigm: 'circuit-flow', nodes: [{ id: 'a', title: '  ', label: '' }], edges: [] }).success).toBe(false);

    const nTitle = normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [{ id: 'a', title: '参数验证', content: '验证请求体字段非空' }],
      edges: [],
    });
    expect(nTitle.nodes[0].title).toBe('参数验证');
    expect(nTitle.nodes[0].label).toBe('参数验证');
    expect(nTitle.nodes[0].content).toBe('验证请求体字段非空');

    const nLegacy = normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [{ id: 'a', label: '旧节点', description: '旧版详述' }],
      edges: [],
    });
    expect(nLegacy.nodes[0].title).toBe('旧节点');
    expect(nLegacy.nodes[0].label).toBe('旧节点');
    expect(nLegacy.nodes[0].content).toBe('旧版详述');
  });

  it('swimlane 允许分支节点使用 jump 跨泳道旁路，仍拒绝附注端点', () => {
    const ok = normalizeSpec({
      paradigm: 'swimlane',
      lanes: [
        { id: 'l1', label: '客户端' },
        { id: 'l2', label: '宿主' },
      ],
      nodes: [
        { id: 'alive', title: '在线？', type: 'decision', laneId: 'l1' },
        { id: 'fallback', title: 'FTS5降级', laneId: 'l1' },
        { id: 'inject', title: '注入卡片', laneId: 'l2' },
        { id: 'note', title: '附注', type: 'comment', attachTo: 'alive' },
      ],
      edges: [
        { from: 'alive', to: 'fallback', kind: 'branch', label: '离线' },
        { from: 'alive', to: 'inject', kind: 'next', label: '在线' },
        { from: 'fallback', to: 'inject', kind: 'jump', label: '直查' },
      ],
    });
    expect(ok.edges.some((e) => e.from === 'fallback' && e.to === 'inject' && e.kind === 'jump')).toBe(true);

    expect(() => normalizeSpec({
      paradigm: 'swimlane',
      lanes: [{ id: 'l1', label: '客户端' }],
      nodes: [
        { id: 'a', title: '节点', laneId: 'l1' },
        { id: 'n', title: '附注', type: 'comment', attachTo: 'a' },
      ],
      edges: [{ from: 'a', to: 'n', kind: 'jump' }],
    })).toThrow(SpecError);
  });

  it('节点业务与代码分离：路径规整、旧图行号剥离、多条去重与 Spec 透传', () => {
    expect(formatCodeLocation('src/main/java/com/fuiou/B2bChnlKycHlpHandler.java:136 - 143')).toBe('B2bChnlKycHlpHandler.java:136-143');
    expect(formatCodeLocation('C:\\repo\\OrderMapper.xml:20–35')).toBe('OrderMapper.xml:20-35');
    expect(formatCodeLocation('实现参考: src/OrderMapper.xml:40-52')).toBe('OrderMapper.xml:40-52');
    expect(formatCodeLocation('未验证：远端实现不在当前仓库')).toBe('未验证：远端实现不在当前仓库');
    expect(resolveNodeDetail({ sourceLocation: '未验证：远端实现不在当前仓库，需联系下游确认' }).codeRefs).toEqual([
      {
        kind: 'source',
        text: '未验证：远端实现不在当前仓库，需联系下游确认',
        copyText: '未验证：远端实现不在当前仓库，需联系下游确认',
        filePart: '未验证：远端实现不在当前仓库，需联系下游确认',
        linePart: '',
      },
    ]);

    const legacy = resolveNodeDetail({
      content: '自动货贸对私单（goodsTradePrivate && !manualTrustee）命中法人非二代：回退按主企业 KYC_TP=\'01\' 备案 （B2bChnlKycHlpHandler.java:136-143）。',
    });
    expect(legacy.hasDetail).toBe(true);
    expect(legacy.businessText).toContain('goodsTradePrivate && !manualTrustee');
    expect(legacy.businessText).not.toContain('B2bChnlKycHlpHandler.java');
    expect(legacy.businessText.endsWith('备案。')).toBe(true);
    expect(legacy.codeRefs).toEqual([
      {
        kind: 'source',
        text: 'B2bChnlKycHlpHandler.java:136-143',
        copyText: 'B2bChnlKycHlpHandler.java:136-143',
        filePart: 'B2bChnlKycHlpHandler.java',
        linePart: ':136-143',
      },
    ]);

    const legacyWithLines = resolveNodeDetail({
      content: '按订单号查询订单状态。\n代码位置: src/OrderService.java:11\n实现参考: mapper/OrderMapper.xml:20-35, mapper/OrderMapper.xml:20-35',
    });
    expect(legacyWithLines.businessText).toBe('按订单号查询订单状态。');
    expect(legacyWithLines.codeRefs).toEqual([
      {
        kind: 'source',
        text: 'OrderService.java:11',
        copyText: 'OrderService.java:11',
        filePart: 'OrderService.java',
        linePart: ':11',
      },
      {
        kind: 'impl',
        label: '实现',
        text: 'OrderMapper.xml:20-35',
        copyText: 'OrderMapper.xml:20-35',
        filePart: 'OrderMapper.xml',
        linePart: ':20-35',
      },
    ]);

    const structured = resolveNodeDetail({
      content: '回退按主企业资质备案（保留原文提示 foo.java:1 不再二次解析）。',
      techDetail: 'KYC_TP=\'01\'',
      sourceLocation: 'pkg/B2bChnlKycHlpHandler.java:136-143',
      implLocation: 'xml/OrderMapper.xml:20-35, xml/OrderMapper.xml:20-35; xml/LogMapper.xml:10',
    });
    expect(structured.businessText).toContain('foo.java:1');
    expect(structured.techDetail).toBe('KYC_TP=\'01\'');
    expect(structured.codeRefs).toEqual([
      {
        kind: 'source',
        text: 'B2bChnlKycHlpHandler.java:136-143',
        copyText: 'B2bChnlKycHlpHandler.java:136-143',
        filePart: 'B2bChnlKycHlpHandler.java',
        linePart: ':136-143',
      },
      {
        kind: 'impl',
        label: '实现',
        text: 'OrderMapper.xml:20-35',
        copyText: 'OrderMapper.xml:20-35',
        filePart: 'OrderMapper.xml',
        linePart: ':20-35',
      },
      {
        kind: 'impl',
        label: '实现',
        text: 'LogMapper.xml:10',
        copyText: 'LogMapper.xml:10',
        filePart: 'LogMapper.xml',
        linePart: ':10',
      },
    ]);

    expect(hasNodeDetail({ sourceLocation: 'OrderService.java:12' })).toBe(true);
    expect(hasNodeDetail({ techDetail: 'SELECT 1' })).toBe(true);
    expect(hasNodeDetail({ content: '   ' })).toBe(false);

    const parsed = normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [
        {
          id: 'n1',
          title: '主企业备案',
          content: '命中非二代规则时自动回退按主企业资质备案。',
          techDetail: '  mchntKyc(KYC_TP=01)  ',
          sourceLocation: 'src/B2bChnlKycHlpHandler.java:136 - 143',
          implLocation: 'xml/KycMapper.xml:10-20',
        },
      ],
      edges: [],
    });
    expect(parsed.nodes[0].techDetail).toBe('mchntKyc(KYC_TP=01)');
    expect(parsed.nodes[0].sourceLocation).toBe('B2bChnlKycHlpHandler.java:136-143');
    expect(parsed.nodes[0].implLocation).toBe('KycMapper.xml:10-20');
  });

  it('节点多业务拆分、关键状态直出、业务标签代码定位与老图自动格式化', () => {
    expect(formatCodeLocation('合利宝|src/B2BChnlPayoutHlpHandler.java:61 - 158')).toBe('合利宝|B2BChnlPayoutHlpHandler.java:61-158');
    expect(formatCodeLocation('[智付] pkg/B2BChnlPayoutDinPayHandler.java:59-98')).toBe('智付|B2BChnlPayoutDinPayHandler.java:59-98');
    expect(formatCodeLocation('[合利宝]pkg/Hlp.java:61-158')).toBe('合利宝|Hlp.java:61-158');
    expect(formatCodeLocation('【易宝】Yee.java:56-102')).toBe('易宝|Yee.java:56-102');
    expect(formatCodeLocation('代码位置: src/OrderService.java:10')).toBe('OrderService.java:10');
    expect(formatCodeLocation('C:\\repo\\OrderMapper.xml:20-35')).toBe('OrderMapper.xml:20-35');

    const rules = normalizeKeyRules([
      { label: '  处理状态 ', value: ' 01/06 ' },
      { label: '处理状态', value: '01/06' },
      { label: '', value: 'ignored' },
      { label: '防重窗口', value: '6 分钟' },
    ]);
    expect(rules).toEqual([
      { label: '处理状态', value: '01/06' },
      { label: '防重窗口', value: '6 分钟' },
    ]);

    const items = normalizeDetailItems([
      { title: ' 合利宝 ', condition: ' 8 路聚合 ', summary: ' 按订单号保序去重 ', sourceLocation: 'src/Hlp.java:61-158' },
      { summary: '   ' },
    ]);
    expect(items).toEqual([
      { title: '合利宝', condition: '8 路聚合', summary: '按订单号保序去重', sourceLocation: 'Hlp.java:61-158' },
    ]);

    const textFields = toNodeTextFields({
      title: '扫描放行',
      keyRules: rules,
      detailItems: items,
    });
    expect(textFields.keyRules).toEqual(rules);
    expect(textFields.detailItems).toEqual(items);

    const legacySemicolon = resolveNodeDetail({
      content:
        '各渠道定时批量扫描待下发订单并核验对应 KYC 就绪状态：合利宝按 8 路主体/贸易规则聚合（大陆二代对公非货贸、大陆二代货贸对私、大陆非二代、港企供应商、港企关联公司、港企个人供应商二次校验董事、港企股东、职工薪酬）并按订单号保序去重；智付按大陆/港企供应商/港企对私 3 路扫描；易宝反向排除存在未成功记录的大陆 01/04 订单并加 6 分钟防重；中行联查通道就绪状态；商盟按批次号下发。',
    });
    expect(legacySemicolon.businessText).toBe('各渠道定时批量扫描待下发订单并核验对应 KYC 就绪状态');
    expect(legacySemicolon.detailItems).toHaveLength(5);
    expect(legacySemicolon.detailItems[0].summary).toContain('合利宝按 8 路');
    expect(legacySemicolon.detailItems[4].summary).toBe('商盟按批次号下发。');

    const legacyList = resolveNodeDetail({
      content:
        '渠道扫描总览\n1. 合利宝：8 路聚合去重（HlpHandler.java:61-158）\n2. 智付：3 路扫描（DinPayHandler.java:59-98）',
    });
    expect(legacyList.businessText).toBe('渠道扫描总览');
    expect(legacyList.detailItems).toHaveLength(2);
    expect(legacyList.detailItems[0].title).toBe('合利宝');
    expect(legacyList.detailItems[0].codeRefs).toEqual([
      {
        kind: 'source',
        text: 'HlpHandler.java:61-158',
        copyText: 'HlpHandler.java:61-158',
        filePart: 'HlpHandler.java',
        linePart: ':61-158',
      },
    ]);

    const deduped = resolveNodeDetail({
      content: '总览',
      sourceLocation: 'HlpHandler.java:61-158, 智付|DinPayHandler.java:59-98',
      detailItems: [
        { title: '合利宝', summary: '8 路聚合', sourceLocation: 'HlpHandler.java:61-158' },
      ],
    });
    expect(deduped.codeRefs).toEqual([
      {
        kind: 'source',
        bizLabel: '智付',
        text: 'DinPayHandler.java:59-98',
        copyText: 'DinPayHandler.java:59-98',
        filePart: 'DinPayHandler.java',
        linePart: ':59-98',
      },
    ]);

    const specParsed = normalizeSpec({
      paradigm: 'circuit-flow',
      nodes: [
        {
          id: 'n-rich',
          title: '多渠道扫描',
          keyRules: [{ label: '订单状态', value: 'P' }],
          detailItems: [{ title: '合利宝', summary: '聚合扫描', sourceLocation: 'pkg/Hlp.java:10-20' }],
        },
      ],
      edges: [],
    });
    expect(specParsed.nodes[0].keyRules).toEqual([{ label: '订单状态', value: 'P' }]);
    expect(specParsed.nodes[0].detailItems).toEqual([
      { title: '合利宝', summary: '聚合扫描', sourceLocation: 'Hlp.java:10-20' },
    ]);
  });

  it('同类代码位置省略写法自动补全类名（含中文标点、业务标签、跨明细与旧图括号）', () => {
    expect(splitCodeLocations('OrderService.java:10-20, 35-40, :55, L70')).toEqual([
      'OrderService.java:10-20',
      'OrderService.java:35-40',
      'OrderService.java:55',
      'OrderService.java:70',
    ]);
    expect(splitCodeLocations('业务A|OrderService.java:10 - 20、业务B|:35-40, 55')).toEqual([
      '业务A|OrderService.java:10-20',
      '业务B|OrderService.java:35-40',
      'OrderService.java:55',
    ]);
    const inherited = resolveNodeDetail({
      sourceLocation: 'OrderService.java:10-200',
      detailItems: [
        { summary: '校验A', sourceLocation: ':40-50' },
        { summary: '校验B', sourceLocation: '60, 75-80' },
      ],
    });
    expect(inherited.detailItems[0].codeRefs).toEqual([
      {
        kind: 'source',
        text: 'OrderService.java:40-50',
        copyText: 'OrderService.java:40-50',
        filePart: 'OrderService.java',
        linePart: ':40-50',
      },
    ]);
    expect(inherited.detailItems[1].codeRefs).toEqual([
      {
        kind: 'source',
        text: 'OrderService.java:60',
        copyText: 'OrderService.java:60',
        filePart: 'OrderService.java',
        linePart: ':60',
      },
      {
        kind: 'source',
        text: 'OrderService.java:75-80',
        copyText: 'OrderService.java:75-80',
        filePart: 'OrderService.java',
        linePart: ':75-80',
      },
    ]);
    const legacyMultiLine = resolveNodeDetail({
      content: '校验入参（OrderService.java:12, 28-35）。',
    });
    expect(legacyMultiLine.businessText).toBe('校验入参。');
    expect(legacyMultiLine.codeRefs).toEqual([
      {
        kind: 'source',
        text: 'OrderService.java:12',
        copyText: 'OrderService.java:12',
        filePart: 'OrderService.java',
        linePart: ':12',
      },
      {
        kind: 'source',
        text: 'OrderService.java:28-35',
        copyText: 'OrderService.java:28-35',
        filePart: 'OrderService.java',
        linePart: ':28-35',
      },
    ]);
    expect(resolveNodeDetail({ sourceLocation: '未验证：远端实现 12, 34' }).codeRefs).toEqual([
      {
        kind: 'source',
        text: '未验证：远端实现 12, 34',
        copyText: '未验证：远端实现 12, 34',
        filePart: '未验证：远端实现 12, 34',
        linePart: '',
      },
    ]);
  });

  it('manualRoute 与 adaptiveEdgeLabels 契约校验及连线标签业务语义换行估算', () => {
    expect(flowEdgeDataSchema.safeParse({ manualRoute: true, waypoints: [] }).success).toBe(true);
    expect(
      diagramSpecSchema.safeParse({
        paradigm: 'circuit-flow',
        adaptiveEdgeLabels: true,
        nodes: [{ id: 'a', title: 'A' }],
        edges: [],
      }).success,
    ).toBe(true);

    const shortLbl = formatAdaptiveEdgeLabel('校验通过');
    expect(shortLbl.wrapped).toBe(false);
    expect(shortLbl.lines).toEqual(['校验通过']);

    const emptyLbl = formatAdaptiveEdgeLabel('   ');
    expect(emptyLbl.width).toBe(0);
    expect(emptyLbl.height).toBe(0);
    expect(emptyLbl.lines).toEqual([]);

    const explicitBreak = formatAdaptiveEdgeLabel('第一行\n第二行');
    expect(explicitBreak.lines).toEqual(['第一行', '第二行']);

    const longInput = '订单状态=01/06 && 金额>=50000（需二级复核）';
    const longLbl = formatAdaptiveEdgeLabel(longInput);
    expect(longLbl.wrapped).toBe(true);
    expect(longLbl.lines.length).toBeGreaterThanOrEqual(2);
    expect(longLbl.lines.some((line) => line.includes('01/06'))).toBe(true);
    expect(longLbl.lines.some((line) => line.includes('50000'))).toBe(true);
    expect(longLbl.lines.join('').replace(/\s+/g, '')).toBe(longInput.replace(/\s+/g, ''));

    const vGap = computeEdgeLabelGapRequirement(longInput, 'vertical');
    const hGap = computeEdgeLabelGapRequirement(longInput, 'horizontal');
    expect(vGap.requiredSpan).toBe(vGap.height + 36);
    expect(hGap.requiredSpan).toBe(hGap.width + 36);

    const multiPara = '第一段条件满足订单状态=01/06 && 金额>=50000（需二级复核）\n第二段异步回写审计记录与风险日志并触发通知告警';
    const capped = formatAdaptiveEdgeLabel(multiPara, { maxLines: 3 });
    expect(capped.lines.length).toBeLessThanOrEqual(3);
    expect(capped.lines.join('').replace(/\s+/g, '')).toBe(multiPara.replace(/\s+/g, ''));

    const nodeDefaultWin = resolveNodeDetail({
      sourceLocation: 'Foo.java:10',
      detailItems: [
        { summary: '步骤A', sourceLocation: 'Bar.java:20' },
        { summary: '步骤B', sourceLocation: 'L35' },
      ],
    });
    expect(nodeDefaultWin.detailItems[1].codeRefs[0].text).toBe('Foo.java:35');

    const prevItemInherit = resolveNodeDetail({
      detailItems: [
        { summary: '步骤A', sourceLocation: 'Bar.java:20' },
        { summary: '步骤B', sourceLocation: 'L35' },
      ],
    });
    expect(prevItemInherit.detailItems[1].codeRefs[0].text).toBe('Bar.java:35');
  });
});
