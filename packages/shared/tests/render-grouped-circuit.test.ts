import { describe, expect, it } from 'vitest';
import {
  GROUP_HEADER_HEIGHT,
  GROUP_PADDING_BOTTOM,
  GROUP_PADDING_TOP,
  GROUP_PADDING_X,
  SpecError,
  normalizeSpec,
  renderSpec,
  resolveNodeWorldBoxes,
  type DiagramSpec,
} from '../src/index.js';

const boxesOverlap = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('circuit-flow single-layer groups', () => {
  const groupedSpec: DiagramSpec = {
    paradigm: 'circuit-flow',
    groups: [
      { id: 'grp-a', title: '路由决策', summary: '免审与渠道选择', collapsed: true, headerColor: '#2563eb' },
      { id: 'grp-b', title: '合利宝通道', summary: '合利宝备案链路' },
      { id: 'grp-c', title: '易宝通道', summary: '易宝备案链路' },
    ],
    nodes: [
      { id: 'start', title: '受理请求', type: 'start-end' },
      { id: 'a-1', title: '免审检查', type: 'decision', groupId: 'grp-a' },
      { id: 'a-2', title: '拒绝拦截', type: 'start-end', earlyExit: true, groupId: 'grp-a' },
      { id: 'a-3', title: '选定渠道', type: 'process', groupId: 'grp-a' },
      { id: 'a-note', title: '路由说明', type: 'comment', attachTo: 'a-1' },
      { id: 'b-1', title: '主体判断', type: 'decision', groupId: 'grp-b' },
      { id: 'b-2', title: '重试备案', type: 'process', groupId: 'grp-b' },
      { id: 'c-1', title: '易宝提交', type: 'process', groupId: 'grp-c' },
      { id: 'done', title: '流程结束', type: 'start-end' },
    ],
    edges: [
      { from: 'start', to: 'a-1' },
      { from: 'a-1', to: 'a-2', kind: 'branch', label: '不通过' },
      { from: 'a-1', to: 'a-3', label: '通过' },
      { from: 'a-3', to: 'b-1', kind: 'branch', label: '合利宝' },
      { from: 'a-3', to: 'c-1', kind: 'branch', label: '易宝' },
      { from: 'b-1', to: 'b-2', kind: 'branch', label: '重试' },
      { from: 'b-2', to: 'b-1', kind: 'loop', label: '回试' },
      { from: 'b-1', to: 'done', label: '完成' },
      { from: 'c-1', to: 'done', label: '完成' },
    ],
  };

  it('normalizes groups and inherits annotation groupId', () => {
    const norm = normalizeSpec(groupedSpec);
    expect(norm.groups.map((g) => g.id)).toEqual(['grp-a', 'grp-b', 'grp-c']);
    expect(norm.groups[0].collapsed).toBe(true);
    expect(norm.groups[1].collapsed).toBe(false);
    expect(norm.nodes.find((n) => n.id === 'a-note')?.groupId).toBe('grp-a');
  });

  it('rejects invalid group usages with SpecError', () => {
    expect(() =>
      normalizeSpec({
        paradigm: 'swimlane',
        lanes: [{ id: 'l1', label: '泳道' }],
        groups: [{ id: 'g1', title: '组' }],
        nodes: [{ id: 'n1', title: 'A', laneId: 'l1' }],
        edges: [],
      }),
    ).toThrow(SpecError);

    expect(() =>
      normalizeSpec({
        paradigm: 'tree',
        groups: [{ id: 'g1', title: '组' }],
        nodes: [{ id: 'n1', title: 'A' }],
        edges: [],
      }),
    ).toThrow(SpecError);

    expect(() =>
      normalizeSpec({
        paradigm: 'circuit-flow',
        groups: [
          { id: 'g1', title: '组1' },
          { id: 'g1', title: '组2' },
        ],
        nodes: [{ id: 'n1', title: 'A', groupId: 'g1' }],
        edges: [],
      }),
    ).toThrow(/重复/);

    expect(() =>
      normalizeSpec({
        paradigm: 'circuit-flow',
        groups: [{ id: 'n1', title: '冲突组' }],
        nodes: [{ id: 'n1', title: 'A', groupId: 'n1' }],
        edges: [],
      }),
    ).toThrow(/冲突/);

    expect(() =>
      normalizeSpec({
        paradigm: 'circuit-flow',
        groups: [{ id: 'g1', title: '组1' }],
        nodes: [{ id: 'n1', title: 'A', groupId: 'missing' }],
        edges: [],
      }),
    ).toThrow(/不存在/);

    expect(() =>
      normalizeSpec({
        paradigm: 'circuit-flow',
        groups: [{ id: 'g1', title: '组1' }],
        nodes: [
          { id: 'n1', title: 'A', groupId: 'g1' },
          { id: 'manual-g', title: '手工组', type: 'group' },
        ],
        edges: [],
      }),
    ).toThrow(/混用/);

    expect(() =>
      normalizeSpec({
        paradigm: 'circuit-flow',
        groups: [
          { id: 'g1', title: '组1' },
          { id: 'g2', title: '组2' },
        ],
        nodes: [
          { id: 'n1', title: 'A', groupId: 'g1' },
          { id: 'ann', title: '注', type: 'comment', attachTo: 'n1', groupId: 'g2' },
        ],
        edges: [],
      }),
    ).toThrow(/不一致/);
  });

  it('skips empty groups with warning', () => {
    const res = renderSpec({
      paradigm: 'circuit-flow',
      groups: [
        { id: 'g1', title: '有效组' },
        { id: 'g-empty', title: '空组' },
      ],
      nodes: [{ id: 'n1', title: '步骤', groupId: 'g1' }],
      edges: [],
    });
    expect(res.nodes.some((n) => n.id === 'g-empty')).toBe(false);
    expect(res.warnings.some((w) => w.includes('g-empty'))).toBe(true);
  });

  it('renders parent groups before members with zero overlap and shifted inner waypoints', () => {
    const res = renderSpec(groupedSpec);
    const groupNodes = res.nodes.filter((n) => n.type === 'group');
    expect(groupNodes.map((g) => g.id)).toEqual(['grp-a', 'grp-b', 'grp-c']);
    expect(groupNodes[0].data.isFrame).toBe(true);
    expect(groupNodes[0].data.isCollapsed).toBe(true);
    expect(groupNodes[0].data.content).toBe('免审与渠道选择');
    expect(groupNodes[0].data.headerColor).toBe('#2563eb');
    expect(groupNodes[1].data.isCollapsed).toBeUndefined();

    const idxOf = (id: string) => res.nodes.findIndex((n) => n.id === id);
    expect(idxOf('grp-a')).toBeLessThan(idxOf('a-1'));
    expect(idxOf('grp-b')).toBeLessThan(idxOf('b-1'));
    expect(res.nodes.find((n) => n.id === 'a-1')?.parentId).toBe('grp-a');
    expect(res.nodes.find((n) => n.id === 'a-1')?.extent).toBe('parent');

    const worldBoxes = resolveNodeWorldBoxes(res.nodes);
    const topEntities = res.nodes.filter((n) => !n.parentId);
    for (let i = 0; i < topEntities.length; i++) {
      for (let j = i + 1; j < topEntities.length; j++) {
        expect(boxesOverlap(worldBoxes.get(topEntities[i].id)!, worldBoxes.get(topEntities[j].id)!)).toBe(false);
      }
    }

    for (const child of res.nodes.filter((n) => Boolean(n.parentId))) {
      const parent = res.nodes.find((n) => n.id === child.parentId)!;
      expect(child.position.x).toBeGreaterThanOrEqual(GROUP_PADDING_X - 1);
      expect(child.position.y).toBeGreaterThanOrEqual(GROUP_HEADER_HEIGHT + GROUP_PADDING_TOP - 1);
      expect(child.position.x + (child.width ?? 0)).toBeLessThanOrEqual((parent.width ?? 0) - GROUP_PADDING_X + 1);
      expect(child.position.y + (child.height ?? 0)).toBeLessThanOrEqual((parent.height ?? 0) - GROUP_PADDING_BOTTOM + 1);
    }

    const crossEdge = res.edges.find((e) => e.source === 'a-3' && e.target === 'b-1')!;
    expect(crossEdge.data?.waypoints).toBeUndefined();
    const loopEdge = res.edges.find((e) => e.source === 'b-2' && e.target === 'b-1')!;
    const grpBBox = worldBoxes.get('grp-b')!;
    expect(loopEdge.data?.waypoints?.length).toBeGreaterThan(0);
    for (const wp of loopEdge.data?.waypoints ?? []) {
      expect(wp.x).toBeGreaterThan(grpBBox.x);
      expect(wp.y).toBeGreaterThan(grpBBox.y);
    }
  });

  it('supports horizontal orientation and keeps plain circuit-flow unchanged', () => {
    const horiz = renderSpec({ ...groupedSpec, orientation: 'horizontal' });
    const grpA = horiz.nodes.find((n) => n.id === 'grp-a')!;
    const grpB = horiz.nodes.find((n) => n.id === 'grp-b')!;
    expect(grpB.position.x).toBeGreaterThan(grpA.position.x);

    const plain = renderSpec({
      paradigm: 'circuit-flow',
      nodes: [
        { id: 's', title: '开始', type: 'start-end' },
        { id: 'p', title: '处理' },
        { id: 'e', title: '结束', type: 'start-end' },
      ],
      edges: [
        { from: 's', to: 'p' },
        { from: 'p', to: 'e' },
      ],
    });
    expect(plain.nodes.every((n) => n.type !== 'group' && !n.parentId)).toBe(true);
    expect(plain.warnings).toEqual([]);
  });

  it('keeps coaxial jump edges in local side corridor inside group box without crossing early exits', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      groups: [{ id: 'g-route', title: '路由组' }],
      nodes: [
        { id: 'd1', title: '白名单？', type: 'decision', groupId: 'g-route' },
        { id: 'd2', title: '标签？', type: 'decision', groupId: 'g-route' },
        { id: 'e2', title: '缺标签转人工', type: 'start-end', earlyExit: true, groupId: 'g-route' },
        { id: 'd3', title: '风控？', type: 'decision', groupId: 'g-route' },
        { id: 'e3', title: '命中风控转人工', type: 'start-end', earlyExit: true, groupId: 'g-route' },
        { id: 'd4', title: '主体初筛', type: 'decision', groupId: 'g-route' },
        { id: 'b1', title: '候选1', groupId: 'g-route' },
        { id: 'b2', title: '候选2', groupId: 'g-route' },
        { id: 'b3', title: '候选3', groupId: 'g-route' },
        { id: 'b4', title: '候选4', groupId: 'g-route' },
        { id: 'b5', title: '候选5', groupId: 'g-route' },
        { id: 'b6', title: '候选6', groupId: 'g-route' },
        { id: 'm', title: '汇合', groupId: 'g-route' },
      ],
      edges: [
        { from: 'd1', to: 'd2', label: '非白名单' },
        { from: 'd1', to: 'd4', kind: 'jump', label: '命中白名单直通路由' },
        { from: 'd2', to: 'e2', kind: 'branch', label: '缺失' },
        { from: 'd2', to: 'd3', label: '已打标' },
        { from: 'd3', to: 'e3', kind: 'branch', label: '命中' },
        { from: 'd3', to: 'd4', label: '通过' },
        { from: 'd4', to: 'b1', kind: 'branch' },
        { from: 'd4', to: 'b2', kind: 'branch' },
        { from: 'd4', to: 'b3', kind: 'branch' },
        { from: 'd4', to: 'b4', kind: 'branch' },
        { from: 'd4', to: 'b5', kind: 'branch' },
        { from: 'd4', to: 'b6', kind: 'branch' },
        { from: 'b1', to: 'm' },
        { from: 'b2', to: 'm' },
        { from: 'b3', to: 'm' },
        { from: 'b4', to: 'm' },
        { from: 'b5', to: 'm' },
        { from: 'b6', to: 'm' },
      ],
    };
    const res = renderSpec(spec);
    const boxes = resolveNodeWorldBoxes(res.nodes);
    const gBox = boxes.get('g-route')!;
    const d1Box = boxes.get('d1')!;
    const e2Box = boxes.get('e2')!;
    const jump = res.edges.find((e) => e.source === 'd1' && e.target === 'd4')!;
    expect(jump.sourceHandle).toMatch(/^left(@|$)/);
    expect(jump.targetHandle).toMatch(/^left(@|$)/);
    expect(jump.data?.waypoints?.length).toBeGreaterThanOrEqual(2);
    const maxFanRight = Math.max(...['b1', 'b2', 'b3', 'b4', 'b5', 'b6'].map((id) => boxes.get(id)!.x + boxes.get(id)!.width));
    const corridorX = jump.data!.waypoints![0].x;
    expect(Math.abs(corridorX - d1Box.x)).toBeLessThan(Math.abs(maxFanRight - (d1Box.x + d1Box.width)));
    expect(corridorX).toBeLessThan(d1Box.x);
    expect(corridorX).not.toBeGreaterThan(e2Box.x);
    for (const edge of res.edges) {
      if (!edge.data?.waypoints) continue;
      for (const pt of edge.data.waypoints) {
        expect(pt.x).toBeGreaterThanOrEqual(gBox.x);
        expect(pt.x).toBeLessThanOrEqual(gBox.x + gBox.width);
        expect(pt.y).toBeGreaterThanOrEqual(gBox.y);
        expect(pt.y).toBeLessThanOrEqual(gBox.y + gBox.height);
      }
    }
  });

  it('classifies cross-group exits as normal terminals so inner early exits stay inline side wings', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      groups: [
        { id: 'g-inner', title: '渠道组' },
        { id: 'g-next', title: '下游组' },
      ],
      nodes: [
        { id: 'd-lock', title: '获取锁？', type: 'decision', groupId: 'g-inner' },
        { id: 'e-locked', title: '并发拒绝', type: 'start-end', earlyExit: true, groupId: 'g-inner' },
        { id: 'd-final', title: '终态？', type: 'decision', groupId: 'g-inner' },
        { id: 'p-retry', title: '查单重试', groupId: 'g-inner' },
        { id: 'e-fail', title: '置失败告警', type: 'start-end', earlyExit: true, groupId: 'g-inner' },
        { id: 'next-entry', title: '下游捞单', type: 'decision', groupId: 'g-next' },
      ],
      edges: [
        { from: 'd-lock', to: 'e-locked', kind: 'branch', label: '失败' },
        { from: 'd-lock', to: 'd-final', label: '通过' },
        { from: 'd-final', to: 'p-retry', kind: 'branch', label: '处理中' },
        { from: 'p-retry', to: 'd-final', kind: 'loop', label: '重试' },
        { from: 'd-final', to: 'e-fail', kind: 'branch', label: '失败' },
        { from: 'd-final', to: 'next-entry', label: '成功' },
      ],
    };
    const res = renderSpec(spec);
    const boxes = resolveNodeWorldBoxes(res.nodes);
    const gInner = boxes.get('g-inner')!;
    const dLock = boxes.get('d-lock')!;
    const eLocked = boxes.get('e-locked')!;
    expect(eLocked.y + eLocked.height / 2).toBeCloseTo(dLock.y + dLock.height / 2, 1);
    expect(eLocked.x - (dLock.x + dLock.width)).toBeLessThan(120);
    for (const edge of res.edges) {
      if (edge.source === 'p-retry' && edge.target === 'd-final') {
        for (const pt of edge.data?.waypoints ?? []) {
          expect(pt.x).toBeLessThanOrEqual(gInner.x + gInner.width);
          expect(pt.y).toBeGreaterThanOrEqual(gInner.y);
          expect(pt.y).toBeLessThanOrEqual(gInner.y + gInner.height);
        }
      }
    }
  });

  it('expands gap and assigns parallel tracks for multiple long-labeled cross-group edges', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      groups: [
        { id: 'g1', title: '上游组' },
        { id: 'g2', title: '下游组' },
      ],
      nodes: [
        { id: 'a0', title: '上游入口', groupId: 'g1' },
        { id: 'a1', title: '上游1', groupId: 'g1' },
        { id: 'a2', title: '上游2', groupId: 'g1' },
        { id: 'b1', title: '下游1', groupId: 'g2' },
        { id: 'b2', title: '下游2', groupId: 'g2' },
        { id: 'b3', title: '下游出口', groupId: 'g2' },
      ],
      edges: [
        { from: 'a0', to: 'a1', kind: 'branch' },
        { from: 'a0', to: 'a2', kind: 'branch' },
        { from: 'b1', to: 'b3' },
        { from: 'b2', to: 'b3' },
        { from: 'a1', to: 'b1', label: '通道A满足状态=01/06且金额>=50000触发同步' },
        { from: 'a1', to: 'b2', label: '通道B回退主企业重新备案并通知' },
        { from: 'a2', to: 'b1', label: '通道C异步归档审计流水记录' },
      ],
    };
    const res = renderSpec(spec);
    const g1 = res.nodes.find((n) => n.id === 'g1')!;
    const g2 = res.nodes.find((n) => n.id === 'g2')!;
    const gap = g2.position.y - (g1.position.y + g1.height!);
    expect(gap).toBeGreaterThanOrEqual(90);
    const crossEdges = res.edges.filter((e) => (e.source === 'a1' || e.source === 'a2') && (e.target === 'b1' || e.target === 'b2'));
    expect(crossEdges).toHaveLength(3);
    expect(crossEdges.some((e) => (e.data?.label ?? '').includes('\n'))).toBe(true);
    expect(crossEdges.every((e) => (e.type ?? 'orthogonal') === 'orthogonal')).toBe(true);
    const midYs = crossEdges
      .map((e) => e.data?.waypoints?.[0]?.y)
      .filter((y): y is number => typeof y === 'number')
      .sort((a, b) => a - b);
    expect(midYs.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < midYs.length; i++) {
      expect(midYs[i] - midYs[i - 1]).toBeGreaterThanOrEqual(12);
    }
  });
});
