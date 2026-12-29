import { describe, expect, it } from 'vitest';
import {
  COLLAPSED_GROUP_HEIGHT,
  COLLAPSED_GROUP_WIDTH,
  GROUP_HEADER_HEIGHT,
  GROUP_PADDING_BOTTOM,
  GROUP_PADDING_TOP,
  GROUP_PADDING_X,
  type FlowEdge,
  type FlowNode,
} from '@flowstudio/shared';
import { resolveCollapsedGroupIds, useGroupViewStore } from '../src/stores/group-view-store';
import { deriveGroupViewProjection } from '../src/features/canvas/utils/group-view-projection';
import { buildGroupPipGraph, computePipNodeMoveDelta } from '../src/features/canvas/utils/group-pip-projection';
import { EdgeRoutingManager } from '../src/features/canvas/custom-edges/edge-routing-manager';
import {
  computeHoverFocus,
  computeSelectedChainFocus,
  decorateFocusEdges,
  resolveActiveFocus,
} from '../src/features/canvas/utils/canvas-focus';

const sampleNodes: FlowNode[] = [
  { id: 'entry', type: 'start-end', position: { x: 50, y: 50 }, width: 160, height: 60, data: { title: '入口', label: '入口', type: 'start-end' } },
  {
    id: 'grp-1',
    type: 'group',
    position: { x: 50, y: 160 },
    width: 360,
    height: 260,
    data: { title: '免审路由', label: '免审路由', type: 'group', isFrame: true, isCollapsed: true, content: '路由汇总' },
  },
  { id: 'a1', type: 'decision', parentId: 'grp-1', extent: 'parent', position: { x: 40, y: 70 }, width: 160, height: 80, data: { title: '准入判断', label: '准入判断', type: 'decision' } },
  { id: 'a2', type: 'process', parentId: 'grp-1', extent: 'parent', position: { x: 40, y: 180 }, width: 160, height: 60, data: { title: '路由选择', label: '路由选择', type: 'process' } },
  {
    id: 'grp-2',
    type: 'group',
    position: { x: 50, y: 470 },
    width: 360,
    height: 220,
    data: { title: '渠道备案', label: '渠道备案', type: 'group', isFrame: true },
  },
  { id: 'b1', type: 'process', parentId: 'grp-2', extent: 'parent', position: { x: 40, y: 70 }, width: 160, height: 60, data: { title: '合利宝', label: '合利宝', type: 'process' } },
  { id: 'b2', type: 'process', parentId: 'grp-2', extent: 'parent', position: { x: 200, y: 70 }, width: 160, height: 60, data: { title: '易宝', label: '易宝', type: 'process' } },
];

const sampleEdges: FlowEdge[] = [
  { id: 'e1', source: 'entry', target: 'a1', type: 'orthogonal', data: { kind: 'next' } },
  {
    id: 'e2',
    source: 'a1',
    target: 'a2',
    type: 'orthogonal',
    data: { kind: 'next', label: '通过', waypoints: [{ x: 170, y: 310 }, { x: 170, y: 340 }] },
  },
  { id: 'e3', source: 'a2', target: 'b1', type: 'orthogonal', data: { kind: 'branch', label: '合利宝' } },
  { id: 'e4', source: 'a2', target: 'b2', type: 'orthogonal', data: { kind: 'branch', label: '易宝' } },
];

describe('group view store, projection, and PiP', () => {
  it('resolves collapsed group IDs with local overrides without mutating nodes', () => {
    const store = useGroupViewStore.getState();
    store.syncDiagram('d1');
    expect([...resolveCollapsedGroupIds(sampleNodes, useGroupViewStore.getState().collapsedOverrides)]).toEqual(['grp-1']);

    store.toggleGroupCollapsed('grp-1', true);
    expect([...resolveCollapsedGroupIds(sampleNodes, useGroupViewStore.getState().collapsedOverrides)]).toEqual([]);
    expect(sampleNodes.find((n) => n.id === 'grp-1')?.data.isCollapsed).toBe(true);

    store.collapseAllGroups(['grp-1', 'grp-2']);
    expect(resolveCollapsedGroupIds(sampleNodes, useGroupViewStore.getState().collapsedOverrides).size).toBe(2);

    store.openPip('grp-1');
    store.togglePipMaximized();
    expect(useGroupViewStore.getState().activePipGroupId).toBe('grp-1');
    expect(useGroupViewStore.getState().isPipMaximized).toBe(true);

    store.syncDiagram('d2');
    expect(useGroupViewStore.getState().activePipGroupId).toBeNull();
    expect(useGroupViewStore.getState().isPipMaximized).toBe(false);
    expect(useGroupViewStore.getState().collapsedOverrides).toEqual({});
  });

  it('passes through when nothing collapsed and compacts with proxy edges when collapsed', () => {
    const open = deriveGroupViewProjection(sampleNodes, sampleEdges, new Set());
    expect(open.nodes).toBe(sampleNodes);
    expect(open.edges).toBe(sampleEdges);
    expect(open.isCompactOverview).toBe(false);

    const compact = deriveGroupViewProjection(sampleNodes, sampleEdges, new Set(['grp-1', 'grp-2']));
    expect(compact.isCompactOverview).toBe(true);
    expect(compact.nodes.some((n) => n.id === 'a1' || n.id === 'b1')).toBe(false);
    const g1 = compact.nodes.find((n) => n.id === 'grp-1')!;
    expect(g1.width).toBe(COLLAPSED_GROUP_WIDTH);
    expect(g1.height).toBe(COLLAPSED_GROUP_HEIGHT);
    const proxy = compact.edges.find((e) => e.id === '__proxy__grp-1__grp-2__branch')!;
    expect(proxy).toBeDefined();
    expect(proxy.data?.proxyCount).toBe(2);
    expect(proxy.data?.isProxyEdge).toBe(true);
  });

  it('builds PiP graph with stripped parentId, local waypoints, and portal links', () => {
    const pip = buildGroupPipGraph('grp-1', sampleNodes, sampleEdges);
    expect(pip).not.toBeNull();
    const a1 = pip!.nodes.find((n) => n.id === 'a1')!;
    expect(a1.parentId).toBeUndefined();
    const innerEdge = pip!.edges.find((e) => e.id === 'e2')!;
    expect(innerEdge.data?.waypoints).toEqual([{ x: 120, y: 150 }, { x: 120, y: 180 }]);
    const inlet = pip!.nodes.find((n) => n.id === '__portal_in__entry');
    const outlet = pip!.nodes.find((n) => n.id === '__portal_out__grp-2');
    expect(inlet?.data?.portalKind).toBe('inlet');
    expect(outlet?.data?.targetGroupId).toBe('grp-2');
    expect(outlet?.data?.edgeCount).toBe(2);
  });

  it('expands parent group and preserves sibling world positions on PiP drag', () => {
    const expandRes = computePipNodeMoveDelta('grp-1', 'a2', { x: 320, y: 260 }, sampleNodes);
    expect(expandRes).not.toBeNull();
    const gRight = expandRes!.putNodes.find((n) => n.id === 'grp-1')!;
    expect(gRight.width).toBe(320 + 160 + GROUP_PADDING_X);
    expect(gRight.height).toBe(260 + 60 + GROUP_PADDING_BOTTOM);

    const shiftRes = computePipNodeMoveDelta('grp-1', 'a1', { x: 8, y: 10 }, sampleNodes);
    expect(shiftRes).not.toBeNull();
    const gShift = shiftRes!.putNodes.find((n) => n.id === 'grp-1')!;
    const a2Shift = shiftRes!.putNodes.find((n) => n.id === 'a2')!;
    const a1Shift = shiftRes!.putNodes.find((n) => n.id === 'a1')!;
    expect(gShift.position.x).toBe(30);
    expect(gShift.position.y).toBe(110);
    expect(a1Shift.position.x).toBe(GROUP_PADDING_X);
    expect(a1Shift.position.y).toBe(GROUP_HEADER_HEIGHT + GROUP_PADDING_TOP);
    expect(gShift.position.x + a2Shift.position.x).toBe(50 + 40);
    expect(gShift.position.y + a2Shift.position.y).toBe(160 + 180);

    const lockedNodes = sampleNodes.map((n) =>
      n.id === 'a1' ? { ...n, data: { ...n.data, lockMode: 'position' as const } } : n,
    );
    expect(computePipNodeMoveDelta('grp-1', 'a1', { x: 200, y: 200 }, lockedNodes)).toBeNull();

    const lockedGroupNodes = sampleNodes.map((n) =>
      n.id === 'grp-1' ? { ...n, data: { ...n.data, lockMode: 'position' as const } } : n,
    );
    expect(computePipNodeMoveDelta('grp-1', 'a1', { x: 350, y: 300 }, lockedGroupNodes)).toBeNull();

    const nearOriginNodes = sampleNodes.map((n) =>
      n.id === 'grp-1' ? { ...n, position: { x: 10, y: 12 } } : n,
    );
    const clampedRes = computePipNodeMoveDelta('grp-1', 'a1', { x: -20, y: -15 }, nearOriginNodes);
    expect(clampedRes).not.toBeNull();
    const gClamped = clampedRes!.putNodes.find((n) => n.id === 'grp-1')!;
    const a1Clamped = clampedRes!.putNodes.find((n) => n.id === 'a1')!;
    const a2Clamped = clampedRes!.putNodes.find((n) => n.id === 'a2')!;
    expect(gClamped.position.x).toBe(0);
    expect(gClamped.position.y).toBe(0);
    expect(a1Clamped.position.x).toBe(GROUP_PADDING_X);
    expect(a1Clamped.position.y).toBe(GROUP_HEADER_HEIGHT + GROUP_PADDING_TOP);
    expect(gClamped.position.x + a2Clamped.position.x).toBe(10 + 40);
    expect(gClamped.position.y + a2Clamped.position.y).toBe(12 + 180);
  });

  it('shifts inner waypoints for expanded groups and strips stale waypoints on cross edges in compact overview', () => {
    const mixedEdges: FlowEdge[] = [
      ...sampleEdges,
      {
        id: 'e-b-inner',
        source: 'b1',
        target: 'b2',
        type: 'orthogonal',
        data: { kind: 'next', waypoints: [{ x: 120, y: 540 }] },
      },
      {
        id: 'e-entry-b1',
        source: 'entry',
        target: 'b1',
        type: 'orthogonal',
        data: { kind: 'jump', waypoints: [{ x: 300, y: 300 }] },
      },
    ];
    const compact = deriveGroupViewProjection(sampleNodes, mixedEdges, new Set(['grp-1']));
    const rawG2 = sampleNodes.find((n) => n.id === 'grp-2')!;
    const projG2 = compact.nodes.find((n) => n.id === 'grp-2')!;
    const inner = compact.edges.find((e) => e.id === 'e-b-inner')!;
    const expectedY = 540 + (projG2.position.y - rawG2.position.y);
    expect(inner.data?.waypoints?.length).toBeGreaterThan(0);
    for (const wp of inner.data?.waypoints ?? []) {
      expect(wp.y).toBe(expectedY);
    }
    const cross = compact.edges.find((e) => e.id === 'e-entry-b1')!;
    expect(cross.data?.waypoints).toBeUndefined();
  });

  it('treats collapsed group as solid obstacle in EdgeRoutingManager', () => {
    const manager = new EdgeRoutingManager();
    manager.updateNodes([
      { id: 'g-open', type: 'group', position: { x: 0, y: 0 }, width: 200, height: 100, data: { label: '开', type: 'group', isCollapsed: false } },
      { id: 'g-closed', type: 'group', position: { x: 300, y: 0 }, width: 200, height: 100, data: { label: '关', type: 'group', isCollapsed: true } },
    ]);
    const obs = manager.getObstacles();
    expect(obs.find((o) => o.id === 'g-open')?.isLane).toBe(true);
    expect(obs.find((o) => o.id === 'g-closed')?.isLane).toBe(false);
  });

  it('places PiP portals left/right for horizontal orientation and does not leak proxy edge metadata', () => {
    const pipHoriz = buildGroupPipGraph('grp-1', sampleNodes, sampleEdges, 'horizontal');
    const inlet = pipHoriz!.nodes.find((n) => n.id === '__portal_in__entry')!;
    const outlet = pipHoriz!.nodes.find((n) => n.id === '__portal_out__grp-2')!;
    const member = pipHoriz!.nodes.find((n) => n.id === 'a1')!;
    expect(inlet.position.x).toBeLessThan(member.position.x);
    expect(outlet.position.x).toBeGreaterThan(member.position.x);

    const edgesWithMeta: FlowEdge[] = sampleEdges.map((e) =>
      e.id === 'e3' ? { ...e, data: { ...e.data, labelRatio: 0.25, autoSourceHandle: 'bottom@0.2' } } : e,
    );
    const compact = deriveGroupViewProjection(sampleNodes, edgesWithMeta, new Set(['grp-1', 'grp-2']));
    const proxy = compact.edges.find((e) => e.id === '__proxy__grp-1__grp-2__branch')!;
    expect(proxy.data?.labelRatio).toBeUndefined();
    expect(proxy.data?.autoSourceHandle).not.toBe('bottom@0.2');
  });

  it('supports hover/click focus on collapsed/expanded groups and PiP portals', () => {
    const expandedNodes = sampleNodes.map((n) =>
      n.id === 'grp-1' ? { ...n, data: { ...n.data, isCollapsed: false } } : n,
    );
    const expandedHover = computeHoverFocus(expandedNodes, sampleEdges, 'grp-1');
    expect(expandedHover).not.toBeNull();
    expect(expandedHover!.nodeIds.has('grp-1')).toBe(true);
    expect(expandedHover!.nodeIds.has('a1')).toBe(true);
    expect(expandedHover!.nodeIds.has('a2')).toBe(true);
    expect(expandedHover!.nodeIds.has('entry')).toBe(true);
    expect(expandedHover!.nodeIds.has('b1')).toBe(true);
    expect(expandedHover!.edgeIds.has('e1')).toBe(true);
    expect(expandedHover!.edgeIds.has('e2')).toBe(true);
    expect(expandedHover!.edgeIds.has('e3')).toBe(true);

    const locallyExpandedHover = computeHoverFocus(sampleNodes, sampleEdges, 'grp-1', new Set());
    expect(locallyExpandedHover!.nodeIds.has('a1')).toBe(true);
    expect(locallyExpandedHover!.nodeIds.has('a2')).toBe(true);
    expect(locallyExpandedHover!.edgeIds.has('e1')).toBe(true);
    const manager = new EdgeRoutingManager();
    manager.updateNodes(sampleNodes, new Set());
    expect(manager.getObstacles().find((o) => o.id === 'grp-1')?.isLane).toBe(true);

    const expandedChain = computeSelectedChainFocus(expandedNodes, sampleEdges, 'grp-1');
    expect(expandedChain).not.toBeNull();
    expect(expandedChain!.nodeIds.has('entry')).toBe(true);
    expect(expandedChain!.nodeIds.has('b1')).toBe(true);
    expect(expandedChain!.nodeIds.has('b2')).toBe(true);

    const compact = deriveGroupViewProjection(sampleNodes, sampleEdges, new Set(['grp-1', 'grp-2']));
    const collapsedHover = computeHoverFocus(compact.nodes, compact.edges, 'grp-1');
    expect(collapsedHover!.nodeIds.has('entry')).toBe(true);
    expect(collapsedHover!.nodeIds.has('grp-2')).toBe(true);
    expect(collapsedHover!.edgeIds.has('__proxy__grp-1__grp-2__branch')).toBe(true);

    const pip = buildGroupPipGraph('grp-1', sampleNodes, sampleEdges)!;
    const pipHover = computeHoverFocus(pip.nodes, pip.edges, 'a1');
    expect(pipHover!.nodeIds.has('__portal_in__entry')).toBe(true);
    expect(pipHover!.nodeIds.has('a2')).toBe(true);
    expect(pipHover!.nodeIds.has('__portal_out__grp-2')).toBe(false);

    const pipChain = computeSelectedChainFocus(pip.nodes, pip.edges, 'a1');
    expect(pipChain!.nodeIds.has('__portal_in__entry')).toBe(true);
    expect(pipChain!.nodeIds.has('a2')).toBe(true);
    expect(pipChain!.nodeIds.has('__portal_out__grp-2')).toBe(true);

    expect(resolveActiveFocus(pipHover, pipChain, 'a1', 'a1')).toBe(pipChain);
    expect(resolveActiveFocus(pipHover, pipChain, 'a1', 'a2')).toBe(pipHover);

    const decorated = decorateFocusEdges(pip.edges, pipHover);
    const focusEdge = decorated.find((e) => e.id === 'e2')!;
    const dimEdge = decorated.find((e) => e.source === 'a2')!;
    expect(focusEdge.style?.opacity).toBe(1);
    expect(focusEdge.style?.strokeWidth).toBeGreaterThanOrEqual(3);
    expect(dimEdge.style?.opacity).toBe(0.5);
  });
});
