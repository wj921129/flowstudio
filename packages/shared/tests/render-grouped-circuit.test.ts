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
});
