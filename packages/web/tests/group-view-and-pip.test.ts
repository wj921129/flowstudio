import { describe, expect, it, vi } from 'vitest';
import {
  COLLAPSED_GROUP_HEIGHT,
  COLLAPSED_GROUP_WIDTH,
  GROUP_HEADER_HEIGHT,
  GROUP_MIN_HEIGHT,
  GROUP_MIN_WIDTH,
  GROUP_PADDING_BOTTOM,
  GROUP_PADDING_TOP,
  GROUP_PADDING_X,
  getDefaultNodeSize,
  type FlowEdge,
  type FlowNode,
} from '@flowstudio/shared';
import { resolveCollapsedGroupIds, useGroupViewStore } from '../src/stores/group-view-store';
import {
  applyCompactPositionOverrides,
  deriveGroupViewBaseProjection,
  deriveGroupViewProjection,
  stabilizeGroupStatsMap,
  syncCompactMovedEdgeWaypoints,
} from '../src/features/canvas/utils/group-view-projection';
import {
  createCanvasFocusStore,
  FLOW_DOT_SMIL_EDGE_LIMIT,
  HOVER_FOCUS_DEBOUNCE_MS,
  selectCanvasEdgeFocusState,
  selectCanvasNodeFocusState,
} from '../src/features/canvas/context/canvas-focus-store';
import { deriveDisplayNodes } from '../src/features/canvas/utils/display-nodes';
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
    expect(expandedHover).toBeNull();

    const locallyExpandedHover = computeHoverFocus(sampleNodes, sampleEdges, 'grp-1', new Set());
    expect(locallyExpandedHover).toBeNull();
    const manager = new EdgeRoutingManager();
    manager.updateNodes(sampleNodes, new Set());
    expect(manager.getObstacles().find((o) => o.id === 'grp-1')?.isLane).toBe(true);

    const expandedChain = computeSelectedChainFocus(expandedNodes, sampleEdges, 'grp-1');
    expect(expandedChain).toBeNull();

    const childChain = computeSelectedChainFocus(expandedNodes, sampleEdges, 'a1');
    expect(childChain).not.toBeNull();
    expect(childChain!.nodeIds.has('entry')).toBe(true);
    expect(childChain!.nodeIds.has('a1')).toBe(true);
    expect(childChain!.nodeIds.has('a2')).toBe(true);
    expect(childChain!.nodeIds.has('b1')).toBe(true);
    expect(childChain!.nodeIds.has('b2')).toBe(true);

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

  it('enlarges group default and minimum sizes and syncs collapsed style dimensions', () => {
    expect(COLLAPSED_GROUP_WIDTH).toBe(340);
    expect(COLLAPSED_GROUP_HEIGHT).toBe(164);
    expect(GROUP_MIN_WIDTH).toBe(360);
    expect(GROUP_MIN_HEIGHT).toBe(180);
    expect(getDefaultNodeSize('group')).toEqual({ width: 480, height: 340 });

    const styledNodes = sampleNodes.map((n) =>
      n.id === 'grp-1' ? { ...n, style: { width: 520, height: 380, background: '#fff' } } : n,
    );
    const compact = deriveGroupViewProjection(styledNodes, sampleEdges, new Set(['grp-1']));
    const g1 = compact.nodes.find((n) => n.id === 'grp-1')!;
    expect(g1.width).toBe(COLLAPSED_GROUP_WIDTH);
    expect(g1.height).toBe(COLLAPSED_GROUP_HEIGHT);
    expect(g1.style?.width).toBe(COLLAPSED_GROUP_WIDTH);
    expect(g1.style?.height).toBe(COLLAPSED_GROUP_HEIGHT);
    expect(g1.style?.background).toBe('#fff');
  });

  it('keeps standalone nodes and compactOverrides in place without shifting connected layout', () => {
    const baseline = deriveGroupViewProjection(sampleNodes, sampleEdges, new Set(['grp-1']));
    const baseEntryPos = baseline.nodes.find((n) => n.id === 'entry')!.position;

    const withStandalone: FlowNode[] = [
      ...sampleNodes,
      { id: 'free-proc', type: 'process', position: { x: 920, y: 640 }, width: 160, height: 80, data: { title: '孤立', label: '孤立', type: 'process' } },
      { id: 'free-grp', type: 'group', position: { x: -400, y: -300 }, width: 480, height: 340, data: { title: '空组', label: '空组', type: 'group', isFrame: true } },
    ];
    const withStandaloneProj = deriveGroupViewProjection(withStandalone, sampleEdges, new Set(['grp-1']));
    expect(withStandaloneProj.nodes.find((n) => n.id === 'free-proc')!.position).toEqual({ x: 920, y: 640 });
    expect(withStandaloneProj.nodes.find((n) => n.id === 'free-grp')!.position).toEqual({ x: -400, y: -300 });
    expect(withStandaloneProj.nodes.find((n) => n.id === 'entry')!.position).toEqual(baseEntryPos);

    const mixedEdges: FlowEdge[] = [
      ...sampleEdges,
      { id: 'e-b-inner', source: 'b1', target: 'b2', type: 'orthogonal', data: { kind: 'next', waypoints: [{ x: 120, y: 540 }] } },
    ];
    const moved = deriveGroupViewProjection(sampleNodes, mixedEdges, new Set(['grp-1']), 'vertical', {
      'grp-1': { x: 420, y: 260 },
      'grp-2': { x: 520, y: 580 },
    });
    expect(moved.nodes.find((n) => n.id === 'entry')!.position).toEqual(baseEntryPos);
    expect(moved.nodes.find((n) => n.id === 'grp-1')!.position).toEqual({ x: 420, y: 260 });
    expect(moved.nodes.find((n) => n.id === 'grp-2')!.position).toEqual({ x: 520, y: 580 });
    const innerEdge = moved.edges.find((e) => e.id === 'e-b-inner')!;
    expect(innerEdge.data?.waypoints?.length).toBeGreaterThan(0);
    for (const wp of innerEdge.data?.waypoints ?? []) {
      expect(wp.y).toBe(540 + (580 - 470));
    }
  });

  it('keeps unlocked top-level nodes draggable in compact overview while respecting readOnly and lockMode', () => {
    const withLocked = sampleNodes.map((n) =>
      n.id === 'grp-1' ? { ...n, data: { ...n.data, lockMode: 'position' as const } } : n,
    );
    const editable = deriveDisplayNodes(withLocked, {
      hasSpotlightDim: false,
      spotlightResult: null,
      isReadOnly: false,
      isCompactOverview: true,
      collapsedGroupIds: new Set(['grp-1']),
    });
    expect(editable.find((n) => n.id === 'entry')?.draggable).toBeUndefined();
    expect(editable.find((n) => n.id === 'grp-2')?.draggable).toBeUndefined();
    expect(editable.find((n) => n.id === 'grp-1')?.draggable).toBe(false);

    const readonly = deriveDisplayNodes(withLocked, {
      hasSpotlightDim: false,
      spotlightResult: null,
      isReadOnly: true,
      isCompactOverview: true,
      collapsedGroupIds: new Set(['grp-1']),
    });
    expect(readonly.find((n) => n.id === 'entry')?.draggable).toBe(false);
  });

  it('manages compactPositions lifecycle across mutations and diagram switches', () => {
    const store = useGroupViewStore.getState();
    store.syncDiagram('d-compact-1');
    store.setCompactPositions({ 'grp-1': { x: 100, y: 200 }, 'free-1': { x: 300, y: 400 } });
    expect(useGroupViewStore.getState().compactPositions).toEqual({
      'grp-1': { x: 100, y: 200 },
      'free-1': { x: 300, y: 400 },
    });

    store.toggleGroupCollapsed('grp-1', true);
    expect(useGroupViewStore.getState().compactPositions).toEqual({ 'free-1': { x: 300, y: 400 } });

    store.setCompactPositions({ 'grp-2': { x: 500, y: 600 } });
    store.setGroupCollapsed('grp-2', true);
    expect(useGroupViewStore.getState().compactPositions).toEqual({ 'free-1': { x: 300, y: 400 } });

    store.removeCompactPositions(['free-1']);
    expect(useGroupViewStore.getState().compactPositions).toEqual({});

    store.setCompactPositions({ 'grp-1': { x: 10, y: 20 } });
    store.expandAllGroups(['grp-1']);
    expect(useGroupViewStore.getState().compactPositions).toEqual({});

    store.setCompactPositions({ 'grp-1': { x: 30, y: 40 } });
    store.collapseAllGroups(['grp-1']);
    expect(useGroupViewStore.getState().compactPositions).toEqual({});

    store.setCompactPositions({ 'grp-1': { x: 50, y: 60 } });
    store.syncDiagram('d-compact-2');
    expect(useGroupViewStore.getState().compactPositions).toEqual({});
  });

  it('locks compactOrigin when dragging entry node and excludes fully overridden template components', () => {
    const baseline = deriveGroupViewProjection(sampleNodes, sampleEdges, new Set(['grp-1', 'grp-2']));
    const baseOrigin = baseline.compactOrigin!;
    const baseG1 = baseline.nodes.find((n) => n.id === 'grp-1')!.position;
    const baseG2 = baseline.nodes.find((n) => n.id === 'grp-2')!.position;

    const draggingEntry = deriveGroupViewProjection(
      sampleNodes,
      sampleEdges,
      new Set(['grp-1', 'grp-2']),
      'vertical',
      { entry: { x: 260, y: 180 } },
      baseOrigin,
    );
    expect(draggingEntry.nodes.find((n) => n.id === 'entry')!.position).toEqual({ x: 260, y: 180 });
    expect(draggingEntry.nodes.find((n) => n.id === 'grp-1')!.position).toEqual(baseG1);
    expect(draggingEntry.nodes.find((n) => n.id === 'grp-2')!.position).toEqual(baseG2);

    const movedRawNodes = sampleNodes.map((n) =>
      n.id === 'entry' ? { ...n, position: { x: 260, y: 180 } } : n,
    );
    const releasedEntry = deriveGroupViewProjection(
      movedRawNodes,
      sampleEdges,
      new Set(['grp-1', 'grp-2']),
      'vertical',
      { entry: { x: 260, y: 180 } },
      baseOrigin,
    );
    expect(releasedEntry.nodes.find((n) => n.id === 'grp-1')!.position).toEqual(baseG1);
    expect(releasedEntry.nodes.find((n) => n.id === 'grp-2')!.position).toEqual(baseG2);

    const withTemplateNodes: FlowNode[] = [
      ...sampleNodes,
      { id: 'tpl-1', type: 'process', position: { x: 700, y: 200 }, width: 160, height: 80, data: { title: '模板1', label: '模板1', type: 'process' } },
      { id: 'tpl-2', type: 'process', position: { x: 700, y: 340 }, width: 160, height: 80, data: { title: '模板2', label: '模板2', type: 'process' } },
    ];
    const withTemplateEdges: FlowEdge[] = [
      ...sampleEdges,
      { id: 'e-tpl', source: 'tpl-1', target: 'tpl-2', type: 'orthogonal', data: { kind: 'next' } },
    ];
    const withTemplateProj = deriveGroupViewProjection(
      withTemplateNodes,
      withTemplateEdges,
      new Set(['grp-1', 'grp-2']),
      'vertical',
      { 'tpl-1': { x: 700, y: 200 }, 'tpl-2': { x: 700, y: 340 } },
      baseOrigin,
    );
    expect(withTemplateProj.nodes.find((n) => n.id === 'tpl-1')!.position).toEqual({ x: 700, y: 200 });
    expect(withTemplateProj.nodes.find((n) => n.id === 'tpl-2')!.position).toEqual({ x: 700, y: 340 });
    expect(withTemplateProj.nodes.find((n) => n.id === 'grp-1')!.position).toEqual(baseG1);
    expect(withTemplateProj.nodes.find((n) => n.id === 'grp-2')!.position).toEqual(baseG2);
  });

  it('shifts inner waypoints and clears stale cross/adjacent waypoints on compact node moves', () => {
    const rawEdges: FlowEdge[] = [
      { id: 'inner-g1', source: 'a1', target: 'a2', type: 'orthogonal', data: { kind: 'next', waypoints: [{ x: 100, y: 200 }] } },
      { id: 'cross-entry-g1', source: 'entry', target: 'a1', type: 'orthogonal', data: { kind: 'next', label: '进入', waypoints: [{ x: 50, y: 120 }] } },
      { id: 'cross-g1-g2', source: 'a2', target: 'b1', type: 'orthogonal', data: { kind: 'branch', waypoints: [{ x: 150, y: 400 }] } },
      { id: 'unrelated', source: 'x1', target: 'x2', type: 'orthogonal', data: { kind: 'next', waypoints: [{ x: 900, y: 900 }] } },
    ];
    const nodesWithUnrelated: FlowNode[] = [
      ...sampleNodes,
      { id: 'x1', type: 'process', position: { x: 800, y: 800 }, data: { label: 'X1', type: 'process' } },
      { id: 'x2', type: 'process', position: { x: 800, y: 950 }, data: { label: 'X2', type: 'process' } },
    ];

    const updated = syncCompactMovedEdgeWaypoints(
      nodesWithUnrelated,
      rawEdges,
      new Map([['grp-1', { dx: 40, dy: -20 }]]),
    );
    expect(updated.find((e) => e.id === 'inner-g1')?.data?.waypoints).toEqual([{ x: 140, y: 180 }]);
    const crossEntry = updated.find((e) => e.id === 'cross-entry-g1')!;
    expect(crossEntry.data?.waypoints).toBeUndefined();
    expect(crossEntry.data?.label).toBe('进入');
    expect(updated.find((e) => e.id === 'cross-g1-g2')?.data?.waypoints).toBeUndefined();
    expect(updated.find((e) => e.id === 'unrelated')).toBeUndefined();

    const movedEntry = syncCompactMovedEdgeWaypoints(
      nodesWithUnrelated,
      rawEdges,
      new Map([['entry', { dx: 15, dy: 25 }]]),
    );
    expect(movedEntry.map((e) => e.id)).toEqual(['cross-entry-g1']);
    expect(movedEntry[0].data?.waypoints).toBeUndefined();
  });

  it('resets compactOrigin whenever compactPositions becomes empty or cleared', () => {
    const store = useGroupViewStore.getState();
    store.syncDiagram('d-origin-1');
    store.setCompactOrigin({ x: 50, y: 50 });
    store.setCompactPositions({ entry: { x: 120, y: 80 } });
    expect(useGroupViewStore.getState().compactOrigin).toEqual({ x: 50, y: 50 });

    store.removeCompactPositions(['entry']);
    expect(useGroupViewStore.getState().compactOrigin).toBeNull();

    store.setCompactOrigin({ x: 50, y: 50 });
    store.setCompactPositions({ 'grp-1': { x: 120, y: 180 } });
    store.toggleGroupCollapsed('grp-1', true);
    expect(useGroupViewStore.getState().compactOrigin).toBeNull();

    store.setCompactOrigin({ x: 50, y: 50 });
    store.setCompactPositions({ 'grp-1': { x: 120, y: 180 } });
    store.expandAllGroups(['grp-1']);
    expect(useGroupViewStore.getState().compactOrigin).toBeNull();

    store.setCompactOrigin({ x: 50, y: 50 });
    store.setCompactPositions({ 'grp-1': { x: 120, y: 180 } });
    store.collapseAllGroups(['grp-1']);
    expect(useGroupViewStore.getState().compactOrigin).toBeNull();

    store.setCompactOrigin({ x: 50, y: 50 });
    store.setCompactPositions({ 'grp-1': { x: 120, y: 180 } });
    store.clearCompactPositions();
    expect(useGroupViewStore.getState().compactOrigin).toBeNull();

    store.setCompactOrigin({ x: 50, y: 50 });
    store.syncDiagram('d-origin-2');
    expect(useGroupViewStore.getState().compactOrigin).toBeNull();
  });

  it('keeps unmoved node and unrelated edge references stable during two-stage compact overrides and stabilizes group stats', () => {
    const mixedEdges: FlowEdge[] = [
      ...sampleEdges,
      {
        id: 'e-b-inner',
        source: 'b1',
        target: 'b2',
        type: 'orthogonal',
        data: { kind: 'next', waypoints: [{ x: 120, y: 540 }] },
      },
    ];
    const base = deriveGroupViewBaseProjection(
      sampleNodes,
      mixedEdges,
      new Set(['grp-1']),
      'vertical',
      new Set(['grp-1']),
    );
    const moveCollapsed = applyCompactPositionOverrides(base, { 'grp-1': { x: 400, y: 200 } });
    expect(moveCollapsed.edges).toBe(base.edges);
    expect(moveCollapsed.nodes.find((n) => n.id === 'entry')).toBe(base.nodes.find((n) => n.id === 'entry'));
    expect(moveCollapsed.nodes.find((n) => n.id === 'grp-2')).toBe(base.nodes.find((n) => n.id === 'grp-2'));
    expect(moveCollapsed.nodes.find((n) => n.id === 'grp-1')?.position).toEqual({ x: 400, y: 200 });

    const baseExpanded = deriveGroupViewBaseProjection(
      sampleNodes,
      mixedEdges,
      new Set(['grp-1']),
      'vertical',
      new Set(['grp-2']),
    );
    const baseG2 = baseExpanded.baseNodePosById.get('grp-2')!;
    const moveExpanded = applyCompactPositionOverrides(baseExpanded, {
      'grp-2': { x: baseG2.x + 60, y: baseG2.y + 40 },
    });
    expect(moveExpanded.edges.find((e) => e.id === 'e1')).toBe(baseExpanded.edges.find((e) => e.id === 'e1'));
    const shiftedInner = moveExpanded.edges.find((e) => e.id === 'e-b-inner')!;
    const origInner = baseExpanded.edges.find((e) => e.id === 'e-b-inner')!;
    expect(shiftedInner.data?.waypoints).toEqual(
      origInner.data?.waypoints?.map((pt) => ({ x: pt.x + 60, y: pt.y + 40 })),
    );

    const movedNodes = sampleNodes.map((n) =>
      n.id === 'entry' ? { ...n, position: { x: 300, y: 300 } } : n,
    );
    const base2 = deriveGroupViewBaseProjection(
      movedNodes,
      mixedEdges,
      new Set(['grp-1']),
      'vertical',
      undefined,
      null,
      base.groupStatsMap,
    );
    expect(base2.groupStatsMap).toBe(base.groupStatsMap);
    expect(stabilizeGroupStatsMap(new Map(base.groupStatsMap), base.groupStatsMap)).toBe(base.groupStatsMap);
  });

  it('debounces hover focus, keeps full-chain smil flow animation on large edge sets, keeps parents un-dimmed, and tracks hasObstacles', () => {
    const manager = new EdgeRoutingManager();
    expect(manager.hasObstacles()).toBe(false);
    manager.updateNodes([sampleNodes[0]]);
    expect(manager.hasObstacles()).toBe(true);

    vi.useFakeTimers();
    const focusStore = createCanvasFocusStore('fs-edge-focus-arrow-test');
    try {
      let notifications = 0;
      const unsub = focusStore.subscribe(() => notifications++);
      focusStore.getState().syncGraph(sampleNodes, sampleEdges);

      focusStore.getState().scheduleHover('a1');
      focusStore.getState().clearHoverIfMatch('a1');
      vi.advanceTimersByTime(HOVER_FOCUS_DEBOUNCE_MS + 10);
      expect(notifications).toBe(0);
      expect(focusStore.getState().activeFocus).toBeNull();

      focusStore.getState().scheduleHover('a1');
      vi.advanceTimersByTime(HOVER_FOCUS_DEBOUNCE_MS);
      expect(notifications).toBe(1);
      expect(selectCanvasNodeFocusState(focusStore.getState(), 'a1')).toBe('focus');
      expect(selectCanvasNodeFocusState(focusStore.getState(), 'grp-1')).toBe('none');
      expect(selectCanvasNodeFocusState(focusStore.getState(), 'b1')).toBe('dim');
      expect(selectCanvasEdgeFocusState(focusStore.getState(), 'e1')).toBe('focus-smil');
      expect(selectCanvasEdgeFocusState(focusStore.getState(), 'e3')).toBe('dim');

      const largeNodes: FlowNode[] = [
        { id: 'hub', type: 'decision', position: { x: 0, y: 0 }, data: { label: 'Hub', type: 'decision' } },
      ];
      const largeEdges: FlowEdge[] = [];
      for (let i = 0; i < FLOW_DOT_SMIL_EDGE_LIMIT + 1; i++) {
        const nid = `leaf-${i}`;
        largeNodes.push({ id: nid, type: 'process', position: { x: 200, y: i * 80 }, data: { label: nid, type: 'process' } });
        largeEdges.push({ id: `le-${i}`, source: 'hub', target: nid, type: 'orthogonal', data: { kind: 'branch' } });
      }
      focusStore.getState().syncGraph(largeNodes, largeEdges);
      focusStore.getState().scheduleHover('hub', 0);
      expect(selectCanvasEdgeFocusState(focusStore.getState(), 'le-0')).toBe('focus-smil');
      expect(selectCanvasEdgeFocusState(focusStore.getState(), `le-${FLOW_DOT_SMIL_EDGE_LIMIT}`)).toBe('focus-smil');

      focusStore.getState().setSuppressed(true);
      expect(focusStore.getState().activeFocus).toBeNull();
      expect(selectCanvasEdgeFocusState(focusStore.getState(), 'le-0')).toBe('none');
      unsub();
    } finally {
      focusStore.getState().dispose();
      vi.useRealTimers();
    }
  });

  it('precomputes border handles and initial dimensions for virtualized graphs with cache reuse', () => {
    const cache = new Map();
    const first = deriveDisplayNodes(
      sampleNodes,
      {
        hasSpotlightDim: false,
        spotlightResult: null,
        isReadOnly: false,
        collapsedGroupIds: new Set(['grp-1']),
        precomputeHandles: true,
        edges: sampleEdges,
      },
      cache,
    );
    const entry = first.find((n) => n.id === 'entry')!;
    expect(entry.initialWidth).toBe(160);
    expect(entry.initialHeight).toBe(60);
    expect(entry.handles?.every((h) => h.type === 'source')).toBe(true);
    expect(entry.handles?.some((h) => h.id === 'bottom')).toBe(true);
    const grp1 = first.find((n) => n.id === 'grp-1')!;
    expect(grp1.handles?.some((h) => h.id === 'top')).toBe(true);
    const grp2 = first.find((n) => n.id === 'grp-2')!;
    expect(grp2.handles).toBeUndefined();

    const movedNodes = sampleNodes.map((n) =>
      n.id === 'b1' ? { ...n, position: { x: 60, y: 70 } } : n,
    );
    const second = deriveDisplayNodes(
      movedNodes,
      {
        hasSpotlightDim: false,
        spotlightResult: null,
        isReadOnly: false,
        collapsedGroupIds: new Set(['grp-1']),
        precomputeHandles: true,
        edges: sampleEdges,
      },
      cache,
    );
    expect(second.find((n) => n.id === 'entry')).toBe(entry);
    expect(second.find((n) => n.id === 'b1')).not.toBe(first.find((n) => n.id === 'b1'));
  });

  it('preserves manualRoute waypoints on top-level/cross edges in compact overview', () => {
    const manualCrossEdges: FlowEdge[] = [
      ...sampleEdges,
      {
        id: 'e-manual-cross',
        source: 'entry',
        target: 'b1',
        type: 'orthogonal',
        data: {
          kind: 'jump',
          manualRoute: true,
          waypoints: [
            { x: 310, y: 200 },
            { x: 310, y: 420 },
          ],
        },
      },
    ];
    const compact = deriveGroupViewProjection(sampleNodes, manualCrossEdges, new Set(['grp-1']));
    const manual = compact.edges.find((e) => e.id === 'e-manual-cross')!;
    expect(manual.data?.manualRoute).toBe(true);
    expect(Array.isArray(manual.data?.waypoints)).toBe(true);
    expect(manual.data!.waypoints!.length).toBeGreaterThanOrEqual(2);

    const movedNodes = sampleNodes.map((n) =>
      n.id === 'entry' ? { ...n, width: 220, height: 80 } : n,
    );
    const compactMoved = deriveGroupViewProjection(movedNodes, manualCrossEdges, new Set(['grp-1']));
    const manualMoved = compactMoved.edges.find((e) => e.id === 'e-manual-cross')!;
    expect(manualMoved.data?.manualRoute).toBe(true);
    expect(manualMoved.data!.waypoints!.length).toBeGreaterThanOrEqual(2);
    const shiftedEntryEdges = sampleEdges.concat([
      {
        id: 'e-manual-top',
        source: 'entry',
        target: 'b1',
        type: 'orthogonal',
        data: {
          manualRoute: true,
          waypoints: [
            { x: 310, y: 200 },
            { x: 310, y: 420 },
          ],
        },
      },
    ]);
    const shiftedBase = deriveGroupViewProjection(sampleNodes, shiftedEntryEdges, new Set(['grp-1']), 'vertical');
    const shiftedMovedNodes = sampleNodes.map((n) =>
      n.id === 'entry' ? { ...n, position: { x: 20, y: 10 } } : n,
    );
    const shiftedMoved = deriveGroupViewProjection(shiftedMovedNodes, shiftedEntryEdges, new Set(['grp-1']), 'vertical');
    expect(shiftedMoved.edges.find((e) => e.id === 'e-manual-top')!.data!.waypoints!).not.toEqual(
      shiftedBase.edges.find((e) => e.id === 'e-manual-top')!.data!.waypoints!,
    );
  });
});
