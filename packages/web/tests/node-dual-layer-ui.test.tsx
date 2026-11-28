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

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...actual,
    useReactFlow: () => ({
      flowToScreenPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    }),
    useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    NodeResizer: () => null,
    NodeToolbar: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Handle: () => null,
  };
});

import type { FlowNode } from '@flowstudio/shared';
import { useFlowStore } from '../src/stores/flow-store';
import { usePresentationStore } from '../src/features/presentation/presentation-store';
import { NodeContentPopover } from '../src/features/canvas/node-content-popover';
import { PropertyPanel } from '../src/features/sidebar/property-panel';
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
  });

  it('NodeContentPopover 单选含详情节点自动打开、无详情静默、支持关闭/点徽标重开及只读演示受控', () => {
    const nWith = makeNode('n1', { title: '网关校验', content: '验证 HMAC-SHA256 签名' });
    const nWithout = makeNode('n2', { title: '空说明节点', content: '' });
    const containerRef = { current: null };

    useFlowStore.setState({ nodes: [nWith, nWithout], selectedNodeIds: ['n2'] });
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toBe('');

    useFlowStore.getState().setSelectedNodes(['n1']);
    const openHtml = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(openHtml).toContain('data-testid="node-content-popover"');
    expect(openHtml).toContain('网关校验');
    expect(openHtml).toContain('验证 HMAC-SHA256 签名');
    expect(openHtml).toContain('aria-label="编辑详细说明"');

    useFlowStore.getState().dismissContentPopover('n1');
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toBe('');

    useFlowStore.getState().openContentPopover('n1');
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toContain('data-testid="node-content-popover"');

    usePresentationStore.setState({ isReadOnly: true, isPresenting: false });
    const roHtml = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(roHtml).toContain('data-testid="node-content-popover"');
    expect(roHtml).not.toContain('aria-label="编辑详细说明"');

    usePresentationStore.setState({ isReadOnly: true, isPresenting: true });
    useFlowStore.setState({ contentPopoverNodeId: null, selectedNodeIds: ['n1'] });
    expect(renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }))).toBe('');

    useFlowStore.getState().openContentPopover('n1');
    const presExplicitHtml = renderToStaticMarkup(React.createElement(NodeContentPopover, { containerRef }));
    expect(presExplicitHtml).toContain('data-testid="node-content-popover"');
    expect(presExplicitHtml).not.toContain('aria-label="编辑详细说明"');
  });

  it('PropertyPanel 同步展示标题与详细说明，并在只读或全锁状态下禁用编辑与删除', () => {
    const n1 = makeNode('n1', { title: '扣减库存', content: '使用乐观锁版本号防超卖' });
    useFlowStore.setState({ nodes: [n1], selectedNodeIds: ['n1'], selectedEdgeId: null });

    const normalHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(normalHtml).toContain('标题 (Title)');
    expect(normalHtml).toContain('详细说明 (Content)');
    expect(normalHtml).toContain('扣减库存');
    expect(normalHtml).toContain('使用乐观锁版本号防超卖');
    expect(normalHtml).toContain('删除当前选中的节点');

    usePresentationStore.setState({ isReadOnly: true });
    const roHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(roHtml).not.toContain('删除当前选中的节点');
    expect(roHtml).toContain('disabled=""');

    usePresentationStore.setState({ isReadOnly: false });
    useFlowStore.setState({ nodes: [makeNode('n1', { title: '锁定节点', content: '仅读', lockMode: 'full' })] });
    const lockedHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(lockedHtml).toContain('删除当前选中的节点');
    expect(lockedHtml).toContain('disabled=""');
  });
});
