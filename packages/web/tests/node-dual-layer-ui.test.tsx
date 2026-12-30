import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('zustand', async (importOriginal) => {
  const actual = await importOriginal<typeof import('zustand')>();
  const wrapApi = (store: any) => {
    const hook: any = (selector?: (s: any) => any) => {
      const state = store.getState();
      return selector ? selector(state) : state;
    };
    Object.assign(hook, store);
    return hook;
  };
  const create = ((fn?: any) => (fn ? wrapApi(actual.create(fn)) : (fn2: any) => wrapApi(actual.create(fn2)))) as typeof actual.create;
  return { ...actual, create };
});

const mockGetInternalNode = vi.fn<(...args: any[]) => any>(() => undefined);

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...actual,
    useReactFlow: () => ({
      flowToScreenPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
      getInternalNode: mockGetInternalNode,
    }),
    useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    NodeResizer: () => null,
    NodeToolbar: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Handle: () => null,
  };
});

import fs from 'node:fs';
import path from 'node:path';

import type { FlowNode } from '@flowstudio/shared';
import { useFlowStore } from '../src/stores/flow-store';
import { usePresentationStore } from '../src/features/presentation/presentation-store';
import { NodeContentPopover } from '../src/features/canvas/node-content-popover';
import { PropertyPanel } from '../src/features/sidebar/property-panel';
import { ContextualActionBar } from '../src/features/canvas/floating-toolbar/contextual-action-bar';
import { ProcessNode } from '../src/features/canvas/custom-nodes/process-node';

function makeNode(id: string, overrides: Partial<FlowNode['data']> = {}): FlowNode {
  return {
    id,
    type: 'process',
    position: { x: 120, y: 120 },
    width: 160,
    height: 80,
    data: {
      label: `默认-${id}`,
      title: `标题-${id}`,
      type: 'process',
      ...overrides,
    },
  };
}

describe('双层节点结构 (title + content) 与按需详情交互', () => {
  const originalFlowState = useFlowStore.getState();

  beforeEach(() => {
    useFlowStore.setState(originalFlowState, true);
    usePresentationStore.setState({
      isReadOnly: false,
      isPresenting: false,
      presentationIndex: 0,
      storyboardNodeIds: [],
      isAutoPlaying: false,
    });
  });

  afterEach(() => {
    mockGetInternalNode.mockReset();
    mockGetInternalNode.mockReturnValue(undefined);
    useFlowStore.setState(originalFlowState, true);
  });

  it('mergeNodeDataPatch 实现 title 与 label 双向同步，清空 content 时同时清理 description', () => {
    useFlowStore.setState({
      nodes: [makeNode('n1', { content: '详细描述', description: '旧描述' })],
    });
    useFlowStore.getState().updateNodeData('n1', { title: '精简新标题' });
    let node = useFlowStore.getState().nodes.find((n) => n.id === 'n1')!;
    expect(node.data.title).toBe('精简新标题');
    expect(node.data.label).toBe('精简新标题');

    useFlowStore.getState().updateNodeData('n1', { label: '兼容旧标题' });
    node = useFlowStore.getState().nodes.find((n) => n.id === 'n1')!;
    expect(node.data.title).toBe('兼容旧标题');

    useFlowStore.getState().updateNodeData('n1', { content: '' });
    node = useFlowStore.getState().nodes.find((n) => n.id === 'n1')!;
    expect(node.data.content).toBeUndefined();
    expect(node.data.description).toBeUndefined();

    useFlowStore.getState().updateNodeData('n1', {
      techDetail: '  KYC_TP=01  ',
      sourceLocation: 'src/OrderService.java:10 - 20',
      implLocation: 'mapper/OrderMapper.xml:30-45',
    });
    node = useFlowStore.getState().nodes.find((n) => n.id === 'n1')!;
    expect(node.data.techDetail).toBe('KYC_TP=01');
    expect(node.data.sourceLocation).toBe('OrderService.java:10-20');
    expect(node.data.implLocation).toBe('OrderMapper.xml:30-45');

    useFlowStore.getState().updateNodeData('n1', {
      techDetail: '   ',
      sourceLocation: '',
      implLocation: '',
    });
    node = useFlowStore.getState().nodes.find((n) => n.id === 'n1')!;
    expect(node.data.techDetail).toBeUndefined();
    expect(node.data.sourceLocation).toBeUndefined();
    expect(node.data.implLocation).toBeUndefined();

    useFlowStore.getState().updateNodeData('n1', {
      keyRules: [{ label: ' 状态 ', value: ' 01/06 ' }, { label: '', value: 'x' }],
      detailItems: [{ title: ' 合利宝 ', summary: ' 8 路聚合 ', sourceLocation: 'src/Hlp.java:61 - 158' }],
    });
    node = useFlowStore.getState().nodes.find((n) => n.id === 'n1')!;
    expect(node.data.keyRules).toEqual([{ label: '状态', value: '01/06' }]);
    expect(node.data.detailItems).toEqual([{ title: '合利宝', summary: '8 路聚合', sourceLocation: 'Hlp.java:61-158' }]);

    useFlowStore.getState().updateNodeData('n1', { keyRules: [], detailItems: [] });
    node = useFlowStore.getState().nodes.find((n) => n.id === 'n1')!;
    expect(node.data.keyRules).toBeUndefined();
    expect(node.data.detailItems).toBeUndefined();
  });

  it('ProcessNode/BaseNodeWrapper 有 content 时显示 [i] 徽标，全锁时左避让锁角标，无 content 不渲染徽标', () => {
    const propsWithContent = {
      id: 'n1',
      type: 'process',
      data: makeNode('n1', { title: '仅展示短标题', content: '这里是完整说明' }).data,
      selected: false,
      isConnectable: true,
      dragging: false,
      zIndex: 0,
      selectable: true,
      deletable: true,
      draggable: true,
      positionAbsoluteX: 0,
      positionAbsoluteY: 0,
    } as any;
    const html1 = renderToStaticMarkup(React.createElement(ProcessNode, propsWithContent));
    expect(html1).toContain('仅展示短标题');
    expect(html1).toContain('data-testid="node-content-badge-n1"');
    expect(html1).toContain('-right-2');

    const propsLocked = {
      ...propsWithContent,
      data: { ...propsWithContent.data, lockMode: 'full' },
    };
    const htmlLocked = renderToStaticMarkup(React.createElement(ProcessNode, propsLocked));
    expect(htmlLocked).toContain('data-testid="node-content-badge-n1"');
    expect(htmlLocked).toContain('right-4');

    const propsEmpty = {
      ...propsWithContent,
      id: 'n2',
      data: makeNode('n2', { title: '无说明节点', content: undefined }).data,
    };
    const htmlEmpty = renderToStaticMarkup(React.createElement(ProcessNode, propsEmpty));
    expect(htmlEmpty).not.toContain('data-testid="node-content-badge-n2"');

    const propsOnlyLoc = {
      ...propsWithContent,
      id: 'n3',
      data: makeNode('n3', { title: '仅源码节点', content: undefined, sourceLocation: 'OrderService.java:12' }).data,
    };
    const htmlOnlyLoc = renderToStaticMarkup(React.createElement(ProcessNode, propsOnlyLoc));
    expect(htmlOnlyLoc).toContain('data-testid="node-content-badge-n3"');
  });

  it('NodeContentPopover 不再因点击选中自动弹出，悬停触发后支持普通/平移/只读纯查看且在空格/演示态屏蔽', () => {
    const nWith = makeNode('n1', { title: '网关校验', content: '验证 HMAC-SHA256 签名' });
    const nWithout = makeNode('n2', { title: '空说明节点', content: '' });
    const containerRef = { current: null };

    useFlowStore.setState({ nodes: [nWith, nWithout], selectedNodeIds: ['n1'] });
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toBe('');

    useFlowStore.getState().openContentPopover('n2');
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toBe('');

    useFlowStore.getState().openContentPopover('n1');
    const openHtml = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(openHtml).toContain('data-testid="node-content-popover"');
    expect(openHtml).toContain('网关校验');
    expect(openHtml).toContain('验证 HMAC-SHA256 签名');
    expect(openHtml).not.toContain('aria-label="编辑详细说明"');

    useFlowStore.setState({ activeTool: 'pan' });
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toContain('data-testid="node-content-popover"');

    usePresentationStore.setState({ isReadOnly: true, isPresenting: false });
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toContain('data-testid="node-content-popover"');

    useFlowStore.setState({ isSpacePanning: true });
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toBe('');

    useFlowStore.setState({ isSpacePanning: false });
    usePresentationStore.setState({ isReadOnly: true, isPresenting: true });
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toBe('');

    usePresentationStore.setState({ isReadOnly: false, isPresenting: false });
    useFlowStore.getState().dismissContentPopover('n1');
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toBe('');
  });

  it('NodeContentPopover 分离业务正文、默认折叠开发细节与右下角一键复制，且兼容剥离旧图行号', () => {
    const containerRef = { current: null };
    const structuredNode = makeNode('s1', {
      title: '非二代回退主企业01',
      content: '命中法人非二代规则时，自动回退按主企业资质发起渠道备案。',
      techDetail: 'goodsTradePrivate && !manualTrustee; mchntKyc(KYC_TP=01)',
      sourceLocation: 'src/B2bChnlKycHlpHandler.java:136-143',
      implLocation: 'mapper/B2bKycMapper.xml:20-35',
    });
    useFlowStore.setState({ nodes: [structuredNode] });
    useFlowStore.getState().openContentPopover('s1');
    const htmlStructured = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(htmlStructured).toContain('命中法人非二代规则时，自动回退按主企业资质发起渠道备案。');
    expect(htmlStructured).toContain('data-testid="node-tech-detail-toggle"');
    expect(htmlStructured).toContain('aria-expanded="false"');
    expect(htmlStructured).not.toContain('data-testid="node-tech-detail-body"');
    expect(htmlStructured).not.toContain('goodsTradePrivate');
    expect(htmlStructured).toContain('data-testid="node-code-refs"');
    expect(htmlStructured).toContain('data-copy-text="B2bChnlKycHlpHandler.java:136-143"');
    expect(htmlStructured).toContain('data-copy-text="B2bKycMapper.xml:20-35"');
    expect(htmlStructured).toContain('实现:');

    const legacyNode = makeNode('l1', {
      title: '旧图节点',
      content: '自动货贸对私单（goodsTradePrivate && !manualTrustee）命中法人非二代：按主企业备案 （B2bChnlKycHlpHandler.java:136-143）。',
    });
    useFlowStore.setState({ nodes: [legacyNode] });
    useFlowStore.getState().openContentPopover('l1');
    const htmlLegacy = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(htmlLegacy).toContain('自动货贸对私单（goodsTradePrivate &amp;&amp; !manualTrustee）命中法人非二代：按主企业备案。');
    expect(htmlLegacy).toContain('data-copy-text="B2bChnlKycHlpHandler.java:136-143"');
    expect(htmlLegacy).not.toContain('（B2bChnlKycHlpHandler.java:136-143）');

    const onlyLocNode = makeNode('o1', {
      title: '仅代码位置',
      sourceLocation: 'OrderService.java:99',
    });
    useFlowStore.setState({ nodes: [onlyLocNode] });
    useFlowStore.getState().openContentPopover('o1');
    const htmlOnlyLoc = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(htmlOnlyLoc).toContain('data-testid="node-content-popover"');
    expect(htmlOnlyLoc).toContain('data-copy-text="OrderService.java:99"');

    const multiBizNode = makeNode('m1', {
      title: '待下发多路扫描放行',
      content: '各渠道定时批量扫描待下发订单并核验对应 KYC 就绪状态',
      keyRules: [
        { label: '处理状态', value: '01/06' },
        { label: '订单状态', value: 'P(待下发)' },
      ],
      detailItems: [
        { title: '合利宝', condition: '8 路聚合', summary: '按订单号保序去重。', sourceLocation: 'B2BChnlPayoutHlpHandler.java:61-158' },
        { title: '易宝', condition: '6 分钟防重', summary: '反向排除未成功记录。', sourceLocation: 'B2bChnlPayoutYeePayHandler.java:56-102' },
      ],
      sourceLocation: '智付|B2BChnlPayoutDinPayHandler.java:59-98',
    });
    useFlowStore.setState({ nodes: [multiBizNode] });
    useFlowStore.getState().openContentPopover('m1');
    const htmlMulti = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(htmlMulti).toContain('data-testid="node-key-rules"');
    expect(htmlMulti).toContain('max-height:');
    expect(htmlMulti).toContain('处理状态');
    expect(htmlMulti).toContain('01/06');
    expect(htmlMulti).toContain('data-testid="node-detail-items"');
    expect(htmlMulti).toContain('data-testid="node-detail-item-refs"');
    expect(htmlMulti).toContain('B2BChnlPayoutHlpHandler.java');
    expect(htmlMulti).toContain(':61-158');
    expect(htmlMulti).toContain('data-copy-text="B2BChnlPayoutHlpHandler.java:61-158"');
    expect(htmlMulti).toContain('智付');
    expect(htmlMulti).toContain('data-copy-text="B2BChnlPayoutDinPayHandler.java:59-98"');

    const legacyMultiNode = makeNode('lm1', {
      title: '老图长段落',
      content:
        '各渠道定时扫描待下发订单：合利宝按 8 路聚合（A、B、C）并去重；智付按 3 路扫描；易宝加 6 分钟防重。',
    });
    useFlowStore.setState({ nodes: [legacyMultiNode] });
    useFlowStore.getState().openContentPopover('lm1');
    const htmlLegacyMulti = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(htmlLegacyMulti).toContain('各渠道定时扫描待下发订单');
    expect(htmlLegacyMulti).toContain('data-testid="node-detail-items"');
    expect(htmlLegacyMulti).toContain('易宝加 6 分钟防重。');
  });

  it('PropertyPanel 支持单选/多选锁定删除及连线方式切换，全锁禁用编辑但可解锁', () => {
    const n1 = makeNode('n1', { title: '扣减库存', content: '使用乐观锁版本号防超卖' });
    const n2 = makeNode('n2', { title: '并发节点' });
    useFlowStore.setState({ nodes: [n1, n2], selectedNodeIds: ['n1'], selectedEdgeId: null, activeTool: 'select', isSpacePanning: false });

    const normalHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(normalHtml).toContain('标题');
    expect(normalHtml).toContain('业务说明');
    expect(normalHtml).toContain('关键状态 / 规则（可选）');
    expect(normalHtml).toContain('业务步骤 / 分支（可选）');
    expect(normalHtml).toContain('开发信息（可选）');
    expect(normalHtml).toContain('代码位置');
    expect(normalHtml).toContain('实现位置');
    expect(normalHtml).toContain('开发细节');
    expect(normalHtml).toContain('填充色');
    expect(normalHtml).toContain('边框色');
    expect(normalHtml).toContain('文字色');
    expect(normalHtml).toContain('锁定模式');
    expect(normalHtml).toContain('未锁定');
    expect(normalHtml).toContain('坐标锁');
    expect(normalHtml).toContain('完全锁');
    expect(normalHtml).toContain('扣减库存');
    expect(normalHtml).toContain('使用乐观锁版本号防超卖');
    expect(normalHtml).toContain('删除节点');
    expect(normalHtml).not.toContain('Mermaid');
    expect(normalHtml).not.toContain('评审');
    expect(normalHtml).not.toContain('折叠状态');
    expect(normalHtml).not.toContain('>默认底色</option>');

    // 多选混合锁态：显示精简面板 + 混合状态提示 + 批量删除可用
    const nLocked = makeNode('n2', { title: '并发节点', lockMode: 'full' });
    useFlowStore.setState({ nodes: [n1, nLocked], selectedNodeIds: ['n1', 'n2'] });
    const multiMixedHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(multiMixedHtml).toContain('已选 2 个节点');
    expect(multiMixedHtml).toContain('当前为混合锁定状态');
    expect(multiMixedHtml).toContain('删除已选节点');
    expect(multiMixedHtml).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*删除已选节点/);

    // 全部为 full 锁定时才禁用批量删除
    const n1Locked = makeNode('n1', { title: '扣减库存', lockMode: 'full' });
    useFlowStore.setState({ nodes: [n1Locked, nLocked], selectedNodeIds: ['n1', 'n2'] });
    const multiAllLockedHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(multiAllLockedHtml).toMatch(/disabled=""[^>]*>[\s\S]*?删除已选节点/);

    useFlowStore.setState({ selectedNodeIds: ['n1'], activeTool: 'pan' });
    expect(renderToStaticMarkup(React.createElement(PropertyPanel))).toBe('');

    useFlowStore.setState({ activeTool: 'select', isSpacePanning: true });
    expect(renderToStaticMarkup(React.createElement(PropertyPanel))).toBe('');

    useFlowStore.setState({ isSpacePanning: false });
    usePresentationStore.setState({ isReadOnly: true });
    expect(renderToStaticMarkup(React.createElement(PropertyPanel))).toBe('');

    usePresentationStore.setState({ isReadOnly: false });
    useFlowStore.setState({ nodes: [makeNode('n1', { title: '锁定节点', content: '仅读', lockMode: 'full' })] });
    const lockedHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(lockedHtml).toContain('删除节点');
    expect(lockedHtml).toContain('disabled=""');
    expect(lockedHtml).toMatch(/关键状态 \/ 规则（可选）[\s\S]*?<button[^>]*disabled=""[^>]*>[\s\S]*?添加/);
    expect(lockedHtml).toMatch(/业务步骤 \/ 分支（可选）[\s\S]*?<button[^>]*disabled=""[^>]*>[\s\S]*?添加/);
    expect(lockedHtml).toMatch(/aria-label="未锁定"[^>]*>/);
    expect(lockedHtml).not.toMatch(/aria-label="未锁定"[^>]*disabled/);

    // 单选连线时支持切换三种连线方式（含历史 bezier 兜底）
    useFlowStore.setState({
      nodes: [n1, n2],
      edges: [{ id: 'e1', source: 'n1', target: 'n2', type: 'orthogonal', data: { routingType: 'orthogonal' } }],
      selectedNodeIds: [],
      selectedEdgeId: 'e1',
    });
    const edgeHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(edgeHtml).toContain('连线方式');
    expect(edgeHtml).toContain('折线');
    expect(edgeHtml).toContain('直线');
    expect(edgeHtml).toContain('弧线');
    expect(edgeHtml).toContain('删除连线');

    useFlowStore.setState({
      edges: [{ id: 'e1', source: 'n1', target: 'n2', type: 'bezier', data: { routingType: 'bezier' } }],
      selectedNodeIds: [],
      selectedEdgeId: 'e1',
    });
    const bezierEdgeHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(bezierEdgeHtml).toContain('连线方式');
    expect(bezierEdgeHtml).toContain('弧线');

    // 框选多个节点同时带出连线（selectedNodeIds 与 selectedEdgeId 共存）时不隐藏面板
    useFlowStore.setState({
      nodes: [n1, n2],
      selectedNodeIds: ['n1', 'n2'],
      selectedEdgeId: 'e1',
    });
    const boxWithEdgeHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(boxWithEdgeHtml).toContain('已选 2 个节点');
    expect(boxWithEdgeHtml).toContain('删除已选节点');

    // selectedNodeIds 含失效 ID 时降级渲染有效单节点属性
    useFlowStore.setState({
      nodes: [n1, n2],
      selectedNodeIds: ['n1', 'missing-id'],
      selectedEdgeId: null,
    });
    const degradedSingleHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(degradedSingleHtml).toContain('扣减库存');
    expect(degradedSingleHtml).toContain('删除节点');
  });

  it('ContextualActionBar 去掉锁与删除按钮，单选普通节点隐藏、多选保留组合与对齐', () => {
    const n1 = makeNode('n1', { title: '节点1' });
    const n2 = makeNode('n2', { title: '节点2' });
    useFlowStore.setState({ nodes: [n1, n2], selectedNodeIds: ['n1'] });
    expect(renderToStaticMarkup(React.createElement(ContextualActionBar))).toBe('');

    useFlowStore.setState({ selectedNodeIds: ['n1', 'n2'] });
    const multiHtml = renderToStaticMarkup(React.createElement(ContextualActionBar));
    expect(multiHtml).toContain('data-testid="contextual-action-bar"');
    expect(multiHtml).toContain('组合成组');
    expect(multiHtml).toContain('左对齐');
    expect(multiHtml).not.toContain('删除选中');
    expect(multiHtml).not.toContain('未锁定');
    expect(multiHtml).not.toContain('应用强调色');
  });

  it('NodeContentPopover 优先按渲染坐标 getInternalNode 与 FlowCanvas displayNodes 定位', () => {
    const rawNode = makeNode('p1', { title: '投影节点', content: '详情内容' });
    const projectedNode: FlowNode = { ...rawNode, position: { x: 420, y: 260 }, width: 180, height: 90 };
    const containerRef = { current: null };
    useFlowStore.setState({ nodes: [rawNode] });
    useFlowStore.getState().openContentPopover('p1');
    mockGetInternalNode.mockReturnValue({
      internals: { positionAbsolute: { x: 420, y: 260 } },
      measured: { width: 180, height: 90 },
    });
    const html = renderToStaticMarkup(
      React.createElement(NodeContentPopover, { containerRef, nodesOverride: [projectedNode] })
    );
    expect(html).toContain('left:612px');
    expect(html).toContain('top:260px');

    const flowCanvasCode = fs.readFileSync(
      path.resolve(__dirname, '../src/features/canvas/flow-canvas.tsx'),
      'utf-8'
    );
    expect(flowCanvasCode).toMatch(/<NodeContentPopover[\s\S]*?nodesOverride=\{displayNodes\}/);
  });

  it('NodeContentPopover 对同类多行省略写法每一行均渲染完整类名并支持独立复制', () => {
    const node = makeNode('dup-file', {
      title: '订单校验',
      content: '校验多处约束。',
      sourceLocation: 'OrderService.java:10, 25-30',
    });
    const containerRef = { current: null };
    useFlowStore.setState({ nodes: [node] });
    useFlowStore.getState().openContentPopover('dup-file');
    const html = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(html).toContain('data-copy-text="OrderService.java:10"');
    expect(html).toContain('data-copy-text="OrderService.java:25-30"');
    expect(html.match(/>OrderService\.java</g)?.length).toBe(2);
  });

  it('PropertyPanel 选中已手动固定或带折点连线时展示「恢复自动走线」按钮', () => {
    const n1 = makeNode('n1', { title: '节点1' });
    const n2 = makeNode('n2', { title: '节点2' });
    useFlowStore.setState({
      nodes: [n1, n2],
      edges: [{ id: 'e-auto', source: 'n1', target: 'n2', type: 'orthogonal', data: { routingType: 'orthogonal' } }],
      selectedNodeIds: [],
      selectedEdgeId: 'e-auto',
      activeTool: 'select',
      isSpacePanning: false,
    });
    const autoHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(autoHtml).not.toContain('aria-label="恢复自动走线"');

    useFlowStore.setState({
      edges: [
        {
          id: 'e-manual',
          source: 'n1',
          target: 'n2',
          type: 'orthogonal',
          data: { routingType: 'orthogonal', manualRoute: true, waypoints: [{ x: 100, y: 100 }] },
        },
      ],
      selectedEdgeId: 'e-manual',
    });
    const manualHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(manualHtml).toContain('aria-label="恢复自动走线"');
    expect(manualHtml).toContain('恢复自动走线');
  });
});
