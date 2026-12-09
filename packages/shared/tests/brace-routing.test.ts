import { describe, expect, it } from 'vitest';
import {
  EDGE_ROUTING_LABELS,
  EDGE_ROUTING_TYPES,
  diagramSpecSchema,
  distributeEdgePorts,
  flowEdgeDataSchema,
  isBraceEdge,
  pickEdgePortsForConnect,
  renderSpec,
  resolveEdgeRoutingType,
} from '../src/index.js';
import type { FlowEdge, FlowNode } from '../src/types.js';

describe('brace 大括号连线共享契约与端口汇聚', () => {
  it('resolveEdgeRoutingType 与 isBraceEdge 正确识别 brace 路由与常量标签', () => {
    expect(EDGE_ROUTING_TYPES).toEqual(['orthogonal', 'straight', 'brace']);
    expect(EDGE_ROUTING_LABELS).toEqual({
      orthogonal: '折线',
      straight: '直线',
      brace: '大括号',
    });
    expect(resolveEdgeRoutingType({ type: 'brace' })).toBe('brace');
    expect(resolveEdgeRoutingType({ type: 'orthogonal', data: { routingType: 'brace' } })).toBe('brace');
    expect(isBraceEdge({ type: 'brace' })).toBe(true);
    expect(isBraceEdge({ data: { routingType: 'brace' } })).toBe(true);
    expect(isBraceEdge({ type: 'orthogonal' })).toBe(false);
    expect(isBraceEdge({ type: 'straight' })).toBe(false);
  });

  it('diagramSpecSchema 与 flowEdgeDataSchema 允许 edgeRouting / routingType 为 brace', () => {
    const edgeData = flowEdgeDataSchema.safeParse({ routingType: 'brace' });
    expect(edgeData.success).toBe(true);

    const spec = diagramSpecSchema.safeParse({
      paradigm: 'tree',
      edgeRouting: 'brace',
      orientation: 'horizontal',
      nodes: [
        { id: 'root', title: '中心' },
        { id: 'c1', title: '分支 1' },
        { id: 'c2', title: '分支 2' },
      ],
      edges: [
        { from: 'root', to: 'c1', routingType: 'brace' },
        { from: 'root', to: 'c2' },
      ],
    });
    expect(spec.success).toBe(true);
  });

  it('distributeEdgePorts 对同侧多条 brace 边保持居中共享锚点（0.5，不散列偏移）', () => {
    const nodes: FlowNode[] = [
      { id: 'root', type: 'process', position: { x: 0, y: 100 }, width: 140, height: 50, data: { label: '中心' } },
      { id: 'c1', type: 'process', position: { x: 260, y: 20 }, width: 140, height: 50, data: { label: 'A' } },
      { id: 'c2', type: 'process', position: { x: 260, y: 100 }, width: 140, height: 50, data: { label: 'B' } },
      { id: 'c3', type: 'process', position: { x: 260, y: 180 }, width: 140, height: 50, data: { label: 'C' } },
    ];
    const edges: FlowEdge[] = [
      { id: 'e1', source: 'root', target: 'c1', type: 'brace', data: { routingType: 'brace' } },
      { id: 'e2', source: 'root', target: 'c2', type: 'brace', data: { routingType: 'brace' } },
      { id: 'e3', source: 'root', target: 'c3', type: 'brace', data: { routingType: 'brace' } },
    ];

    const out = distributeEdgePorts(nodes, edges, { flowDirection: 'RIGHT' });
    expect(out.every((e) => e.sourceHandle === 'right' || e.sourceHandle === 'right@0.5')).toBe(true);
    expect(new Set(out.map((e) => e.sourceHandle)).size).toBe(1);
  });

  it('renderSpec 渲染 1->3 与 3->1 brace 图表时透传 brace、清理 waypoints 且共享一端锚点', () => {
    const oneToMany = renderSpec({
      paradigm: 'tree',
      orientation: 'horizontal',
      edgeRouting: 'brace',
      nodes: [
        { id: 'root', title: '调度中心' },
        { id: 'c1', title: '订单' },
        { id: 'c2', title: '支付' },
        { id: 'c3', title: '库存' },
      ],
      edges: [
        { from: 'root', to: 'c1', label: 'A' },
        { from: 'root', to: 'c2', label: 'B' },
        { from: 'root', to: 'c3', label: 'C' },
      ],
    });

    expect(oneToMany.edges).toHaveLength(3);
    for (const e of oneToMany.edges) {
      expect(e.type).toBe('brace');
      expect(e.data?.routingType).toBe('brace');
      expect(e.data?.waypoints).toBeUndefined();
      expect(e.sourceHandle).not.toContain('@');
    }

    const manyToOne = renderSpec({
      paradigm: 'tiered-dag',
      orientation: 'horizontal',
      edgeRouting: 'brace',
      nodes: [
        { id: 's1', title: '源1' },
        { id: 's2', title: '源2' },
        { id: 's3', title: '源3' },
        { id: 'sink', title: '汇聚' },
      ],
      edges: [
        { from: 's1', to: 'sink' },
        { from: 's2', to: 'sink' },
        { from: 's3', to: 'sink' },
      ],
    });

    expect(manyToOne.edges).toHaveLength(3);
    for (const e of manyToOne.edges) {
      expect(e.type).toBe('brace');
      expect(e.data?.routingType).toBe('brace');
      expect(e.data?.waypoints).toBeUndefined();
      expect(e.targetHandle).not.toContain('@');
    }
  });

  it('同侧混用 brace 与普通自动边时不与 0.5 重叠，且显式 @offset 的锁定 brace 边保留原偏移', () => {
    const nodes: FlowNode[] = [
      { id: 'root', type: 'process', position: { x: 0, y: 100 }, width: 140, height: 50, data: { label: '中心' } },
      { id: 'c1', type: 'process', position: { x: 260, y: 20 }, width: 140, height: 50, data: { label: 'A' } },
      { id: 'c2', type: 'process', position: { x: 260, y: 100 }, width: 140, height: 50, data: { label: 'B' } },
      { id: 'c3', type: 'process', position: { x: 260, y: 180 }, width: 140, height: 50, data: { label: 'C' } },
    ];
    const noFixedMixed: FlowEdge[] = [
      { id: 'b1', source: 'root', target: 'c1', type: 'brace', data: { routingType: 'brace' } },
      { id: 'o1', source: 'root', target: 'c2', type: 'orthogonal', data: { routingType: 'orthogonal' } },
    ];
    const outNoFixed = distributeEdgePorts(nodes, noFixedMixed, { flowDirection: 'RIGHT' });
    expect(outNoFixed.find((e) => e.id === 'b1')?.sourceHandle).toBe('right');
    expect(outNoFixed.find((e) => e.id === 'o1')?.sourceHandle).not.toBe('right');

    const withFixedMixed: FlowEdge[] = [
      { id: 'f1', source: 'root', target: 'c1', sourceHandle: 'right@0.2', type: 'brace', data: { routingType: 'brace' } },
      { id: 'b2', source: 'root', target: 'c2', type: 'brace', data: { routingType: 'brace' } },
      { id: 'o2', source: 'root', target: 'c3', type: 'orthogonal', data: { routingType: 'orthogonal' } },
    ];
    const outWithFixed = distributeEdgePorts(nodes, withFixedMixed, {
      flowDirection: 'RIGHT',
      lockedSourceEdgeIds: new Set(['f1']),
    });
    expect(outWithFixed.find((e) => e.id === 'f1')?.sourceHandle).toBe('right@0.2');
    expect(outWithFixed.find((e) => e.id === 'b2')?.sourceHandle).toBe('right');
    expect(outWithFixed.find((e) => e.id === 'o2')?.sourceHandle).not.toBe('right');
  });

  it('pickEdgePortsForConnect 连续创建多条 brace 边时保持居中共享锚点', () => {
    const nodes: FlowNode[] = [
      { id: 'root', type: 'process', position: { x: 0, y: 100 }, width: 140, height: 50, data: { label: '中心' } },
      { id: 'c1', type: 'process', position: { x: 260, y: 20 }, width: 140, height: 50, data: { label: 'A' } },
      { id: 'c2', type: 'process', position: { x: 260, y: 100 }, width: 140, height: 50, data: { label: 'B' } },
      { id: 'c3', type: 'process', position: { x: 260, y: 180 }, width: 140, height: 50, data: { label: 'C' } },
    ];
    const existingEdges: FlowEdge[] = [];
    for (const targetId of ['c1', 'c2', 'c3']) {
      const picked = pickEdgePortsForConnect(nodes, existingEdges, {
        sourceId: 'root',
        targetId,
        flowDirection: 'RIGHT',
        routingType: 'brace',
      });
      expect(picked.sourceHandle).toBe('right');
      expect(picked.targetHandle).toBe('left');
      existingEdges.push({
        id: `e-${targetId}`,
        source: 'root',
        target: targetId,
        sourceHandle: picked.sourceHandle,
        targetHandle: picked.targetHandle,
        type: 'brace',
        data: { routingType: 'brace' },
      });
    }
  });
});
