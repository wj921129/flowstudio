import { describe, it, expect } from 'vitest';
import type { FlowNode, FlowEdge } from '@flowstudio/shared';
import {
  computePathSpotlight,
  computeGlobalPathSpotlight,
  getDecisionBranches,
} from '../src/features/canvas/utils/path-spotlight.js';

describe('path-spotlight: 因果链路双向 BFS 与分支过滤', () => {
  const nodes: FlowNode[] = [
    { id: 'start', type: 'start-end', position: { x: 0, y: 0 }, data: { label: '开始', type: 'start-end' } },
    { id: 'dec', type: 'decision', position: { x: 200, y: 0 }, data: { label: '审核', type: 'decision' } },
    { id: 'pass', type: 'process', position: { x: 400, y: -50 }, data: { label: '通过', type: 'process' }, parentId: 'lane-1' },
    { id: 'reject', type: 'process', position: { x: 400, y: 50 }, data: { label: '驳回', type: 'process' }, parentId: 'lane-2' },
    { id: 'endPass', type: 'start-end', position: { x: 600, y: -50 }, data: { label: '完成', type: 'start-end' } },
    { id: 'unrelated', type: 'process', position: { x: 200, y: 200 }, data: { label: '孤立节点', type: 'process' } },
    { id: 'lane-1', type: 'lane', position: { x: 0, y: 0 }, data: { label: '运营泳道', type: 'lane' } },
    { id: 'lane-2', type: 'lane', position: { x: 0, y: 100 }, data: { label: '法务泳道', type: 'lane' } },
  ];

  const edges: FlowEdge[] = [
    { id: 'e1', source: 'start', target: 'dec' },
    { id: 'e2', source: 'dec', target: 'pass', data: { label: '是' } },
    { id: 'e3', source: 'dec', target: 'reject', data: { label: '否' } },
    { id: 'e4', source: 'pass', target: 'endPass' },
  ];

  it('点击中间节点高亮双向完整因果链路（来路 + 去路）', () => {
    const res = computePathSpotlight(nodes, edges, 'pass');

    // 来路：start -> dec -> pass
    // 去路：pass -> endPass
    expect(res.nodeIds.has('start')).toBe(true);
    expect(res.nodeIds.has('dec')).toBe(true);
    expect(res.nodeIds.has('pass')).toBe(true);
    expect(res.nodeIds.has('endPass')).toBe(true);

    // 驳回分支与孤立节点不在此链路上
    expect(res.nodeIds.has('reject')).toBe(false);
    expect(res.nodeIds.has('unrelated')).toBe(false);

    // 连线检查
    expect(res.edgeIds.has('e1')).toBe(true);
    expect(res.edgeIds.has('e2')).toBe(true);
    expect(res.edgeIds.has('e4')).toBe(true);
    expect(res.edgeIds.has('e3')).toBe(false);

    // 途经泳道识别
    expect(res.laneIds.has('lane-1')).toBe(true);
    expect(res.laneIds.has('lane-2')).toBe(false);
  });

  it('提取 Decision 节点的外出分支标签', () => {
    const branches = getDecisionBranches('dec', edges);
    expect(branches).toEqual(['是', '否']);
  });

  it('支持 Decision 节点单分支筛选过滤', () => {
    // 聚焦在 dec 节点，但仅看 "是" 分支
    const res = computePathSpotlight(nodes, edges, 'dec', { decisionBranchFilter: '是' });

    expect(res.nodeIds.has('start')).toBe(true);
    expect(res.nodeIds.has('dec')).toBe(true);
    expect(res.nodeIds.has('pass')).toBe(true);
    expect(res.nodeIds.has('endPass')).toBe(true);

    // "否" 分支被过滤
    expect(res.nodeIds.has('reject')).toBe(false);
    expect(res.edgeIds.has('e3')).toBe(false);
  });

  it('全局链路走查高亮所有参与连线的节点、边及途经泳道，过滤孤立节点', () => {
    const res = computeGlobalPathSpotlight(nodes, edges);

    expect(res.nodeIds.has('start')).toBe(true);
    expect(res.nodeIds.has('dec')).toBe(true);
    expect(res.nodeIds.has('pass')).toBe(true);
    expect(res.nodeIds.has('reject')).toBe(true);
    expect(res.nodeIds.has('endPass')).toBe(true);
    expect(res.nodeIds.has('unrelated')).toBe(false);

    expect(res.edgeIds.size).toBe(4);
    expect(res.laneIds.has('lane-1')).toBe(true);
    expect(res.laneIds.has('lane-2')).toBe(true);
  });

  it('展开态与折叠态 group 均支持双向链路追踪且将含高亮子节点的 group 计入容器集合', () => {
    const grpNodes: FlowNode[] = [
      { id: 'entry', type: 'start-end', position: { x: 0, y: 0 }, data: { label: '入口', type: 'start-end' } },
      { id: 'g1', type: 'group', position: { x: 100, y: 0 }, data: { label: '分组1', type: 'group', isFrame: true, isCollapsed: false } },
      { id: 'g1-a', type: 'process', parentId: 'g1', position: { x: 20, y: 60 }, data: { label: '子A', type: 'process' } },
      { id: 'g1-b', type: 'process', parentId: 'g1', position: { x: 20, y: 140 }, data: { label: '子B', type: 'process' } },
      { id: 'tail', type: 'start-end', position: { x: 400, y: 0 }, data: { label: '出口', type: 'start-end' } },
      { id: 'other', type: 'process', position: { x: 800, y: 0 }, data: { label: '无关', type: 'process' } },
    ];
    const grpEdges: FlowEdge[] = [
      { id: 'e-in', source: 'entry', target: 'g1-a' },
      { id: 'e-mid', source: 'g1-a', target: 'g1-b' },
      { id: 'e-out', source: 'g1-b', target: 'tail' },
    ];
    const expandedRes = computePathSpotlight(grpNodes, grpEdges, 'g1');
    expect([...expandedRes.nodeIds].sort()).toEqual(['entry', 'g1', 'g1-a', 'g1-b', 'tail']);
    expect([...expandedRes.edgeIds].sort()).toEqual(['e-in', 'e-mid', 'e-out']);
    expect(expandedRes.laneIds.has('g1')).toBe(true);

    const childRes = computePathSpotlight(grpNodes, grpEdges, 'g1-a');
    expect(childRes.laneIds.has('g1')).toBe(true);

    const collapsedNodes: FlowNode[] = [
      { id: 'entry', type: 'start-end', position: { x: 0, y: 0 }, data: { label: '入口', type: 'start-end' } },
      { id: 'g1', type: 'group', position: { x: 100, y: 0 }, data: { label: '分组1', type: 'group', isFrame: true, isCollapsed: true } },
      { id: 'tail', type: 'start-end', position: { x: 400, y: 0 }, data: { label: '出口', type: 'start-end' } },
    ];
    const proxyEdges: FlowEdge[] = [
      { id: '__proxy__entry__g1__next', source: 'entry', target: 'g1', data: { isProxyEdge: true } },
      { id: '__proxy__g1__tail__next', source: 'g1', target: 'tail', data: { isProxyEdge: true } },
    ];
    const collapsedRes = computePathSpotlight(collapsedNodes, proxyEdges, 'g1');
    expect([...collapsedRes.nodeIds].sort()).toEqual(['entry', 'g1', 'tail']);
    expect([...collapsedRes.edgeIds].sort()).toEqual(['__proxy__entry__g1__next', '__proxy__g1__tail__next']);
  });
});
