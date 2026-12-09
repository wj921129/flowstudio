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

  it('PropertyPanel 聚焦单元素精简排版并移除 Tab/颜色下拉，多选/平移/只读隐藏，全锁禁用操作', () => {
    const n1 = makeNode('n1', { title: '扣减库存', content: '使用乐观锁版本号防超卖' });
    const n2 = makeNode('n2', { title: '并发节点' });
    useFlowStore.setState({ nodes: [n1, n2], selectedNodeIds: ['n1'], selectedEdgeId: null, activeTool: 'select', isSpacePanning: false });

    const normalHtml = renderToStaticMarkup(React.createElement(PropertyPanel));
    expect(normalHtml).toContain('标题');
    expect(normalHtml).toContain('详细说明');
    expect(normalHtml).toContain('填充色');
    expect(normalHtml).toContain('边框色');
    expect(normalHtml).toContain('文字色');
    expect(normalHtml).toContain('扣减库存');
    expect(normalHtml).toContain('使用乐观锁版本号防超卖');
    expect(normalHtml).toContain('删除节点');
    expect(normalHtml).not.toContain('Mermaid');
    expect(normalHtml).not.toContain('评审');
    expect(normalHtml).not.toContain('折叠状态');
    expect(normalHtml).not.toContain('>默认底色</option>');

    useFlowStore.setState({ selectedNodeIds: ['n1', 'n2'] });
    expect(renderToStaticMarkup(React.createElement(PropertyPanel))).toBe('');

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
  });

  it('ContextualActionBar 去掉顶部调色工具，保留锁定与删除操作', () => {
    const n1 = makeNode('n1', { title: '节点1' });
    useFlowStore.setState({ nodes: [n1], selectedNodeIds: ['n1'] });
    const html = renderToStaticMarkup(React.createElement(ContextualActionBar));
    expect(html).toContain('data-testid="contextual-action-bar"');
    expect(html).toContain('删除选中');
    expect(html).not.toContain('应用强调色');
  });
});
