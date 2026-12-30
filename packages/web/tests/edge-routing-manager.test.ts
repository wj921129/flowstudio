import { describe, it, expect, beforeEach } from 'vitest';
import { moveOrthogonalSegment } from '../src/features/canvas/custom-edges/waypoint-path-utils';
import {
  EdgeRoutingManager,
  computeEdgeOverlaps,
  computeOverlapStrokeWidth,
  findSafeLabelPosition,
  pickOverlapRepresentative,
} from '../src/features/canvas/custom-edges';
import type { FlowNode } from '@flowstudio/shared';

describe('EdgeRoutingManager', () => {
  let manager: EdgeRoutingManager;

  beforeEach(() => {
    manager = EdgeRoutingManager.getInstance();
    manager.clear();
  });

  it('updates nodes and generates obstacle boxes with world coordinates', () => {
    const nodes: FlowNode[] = [
      {
        id: 'parent-lane',
        type: 'lane',
        position: { x: 100, y: 100 },
        data: { label: 'Lane 1', type: 'lane' },
        width: 400,
        height: 300,
      },
      {
        id: 'child-node',
        type: 'process',
        parentId: 'parent-lane',
        position: { x: 50, y: 40 },
        data: { label: 'Process', type: 'process' },
        width: 100,
        height: 60,
      },
    ];

    manager.updateNodes(nodes);
    const obstacles = manager.getObstacles();

    expect(obstacles.length).toBe(2);
    const childObs = obstacles.find((o) => o.id === 'child-node');
    expect(childObs).toBeDefined();
    expect(childObs?.x).toBe(150);
    expect(childObs?.y).toBe(140);
    expect(childObs?.isLane).toBe(false);

    const laneObs = obstacles.find((o) => o.id === 'parent-lane');
    expect(laneObs?.isLane).toBe(true);
  });

  it('routes an edge, caches the result, and invalidates on node move', () => {
    const route1 = manager.routeEdge({
      id: 'e1',
      source: { x: 50, y: 100 },
      target: { x: 300, y: 100 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });

    const route2 = manager.routeEdge({
      id: 'e1',
      source: { x: 50, y: 100 },
      target: { x: 300, y: 100 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });

    expect(route1).toBe(route2);

    manager.updateNodes([
      {
        id: 'n1',
        type: 'process',
        position: { x: 150, y: 80 },
        data: { label: 'N1', type: 'process' },
        width: 80,
        height: 40,
      },
    ]);

    const route3 = manager.routeEdge({
      id: 'e1',
      source: { x: 50, y: 100 },
      target: { x: 300, y: 100 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });

    expect(route3).not.toBe(route1);
    expect(route3.waypoints.length).toBeGreaterThanOrEqual(2);
  });

  it('generates bridge jump when two registered edges cross each other', () => {
    manager.routeEdge({
      id: 'edge-horizontal',
      source: { x: 20, y: 150 },
      target: { x: 200, y: 150 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });

    const verticalRoute = manager.routeEdge({
      id: 'edge-vertical',
      source: { x: 100, y: 50 },
      target: { x: 100, y: 250 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
    });

    expect(verticalRoute.path).toContain('A 5 5 0 0 0');
  });

  it('schedules and executes RAF debounced callbacks', async () => {
    let called = false;
    manager.scheduleRaf(() => {
      called = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(called).toBe(true);
  });

  it('resets all indices, caches, and obstacle states via reset()', () => {
    manager.updateNodes([
      {
        id: 'n1',
        type: 'process',
        position: { x: 50, y: 50 },
        data: { label: 'N1', type: 'process' },
        width: 100,
        height: 60,
      },
    ]);

    manager.routeEdge({
      id: 'e1',
      source: { x: 20, y: 50 },
      target: { x: 200, y: 50 },
    });

    expect(manager.getObstacles().length).toBe(1);
    expect(manager.getCandidateObstacles({ x: 20, y: 50 }, { x: 200, y: 50 }).length).toBe(1);

    manager.reset();

    expect(manager.getObstacles().length).toBe(0);
    expect(manager.getCandidateObstacles({ x: 20, y: 50 }, { x: 200, y: 50 }).length).toBe(0);
    expect(manager.getOtherHorizontalSegments('e1').length).toBe(0);
  });

  it('retrieves only candidate obstacles within the bounding box plus margin', () => {
    manager.updateNodes([
      {
        id: 'near-node',
        type: 'process',
        position: { x: 100, y: 100 },
        data: { label: 'Near', type: 'process' },
        width: 80,
        height: 40,
      },
      {
        id: 'far-node',
        type: 'process',
        position: { x: 2500, y: 2500 },
        data: { label: 'Far', type: 'process' },
        width: 80,
        height: 40,
      },
    ]);

    const candidates = manager.getCandidateObstacles(
      { x: 50, y: 100 },
      { x: 250, y: 100 },
      150
    );

    const candidateIds = candidates.map((c) => c.id);
    expect(candidateIds).toContain('near-node');
    expect(candidateIds).not.toContain('far-node');
  });

  it('updates only moved node in spatial grid without clearing other nodes', () => {
    manager.updateNodes([
      {
        id: 'stationary',
        type: 'process',
        position: { x: 100, y: 100 },
        data: { label: 'Stationary', type: 'process' },
        width: 80,
        height: 40,
      },
      {
        id: 'mover',
        type: 'process',
        position: { x: 200, y: 200 },
        data: { label: 'Mover', type: 'process' },
        width: 80,
        height: 40,
      },
    ]);

    const initialStatCandidates = manager.getCandidateObstacles({ x: 100, y: 100 }, { x: 120, y: 120 }, 50);
    expect(initialStatCandidates.map((c) => c.id)).toContain('stationary');

    // Move only mover to a far location
    manager.updateNodes([
      {
        id: 'stationary',
        type: 'process',
        position: { x: 100, y: 100 },
        data: { label: 'Stationary', type: 'process' },
        width: 80,
        height: 40,
      },
      {
        id: 'mover',
        type: 'process',
        position: { x: 2000, y: 2000 },
        data: { label: 'Mover', type: 'process' },
        width: 80,
        height: 40,
      },
    ]);

    // Stationary should still be found in its grid
    const statCandidates = manager.getCandidateObstacles({ x: 100, y: 100 }, { x: 120, y: 120 }, 50);
    expect(statCandidates.map((c) => c.id)).toContain('stationary');
    expect(statCandidates.map((c) => c.id)).not.toContain('mover');

    // Mover should now be found at 2000, 2000
    const moverCandidates = manager.getCandidateObstacles({ x: 1980, y: 1980 }, { x: 2020, y: 2020 }, 50);
    expect(moverCandidates.map((c) => c.id)).toContain('mover');
  });

  it('stress test: routes edge efficiently in virtual scene with 200+ nodes', () => {
    const nodes: FlowNode[] = [];
    const count = 225; // 15 x 15 grid
    for (let r = 0; r < 15; r++) {
      for (let c = 0; c < 15; c++) {
        nodes.push({
          id: `node-${r}-${c}`,
          type: 'process',
          position: { x: c * 250, y: r * 250 },
          data: { label: `Node ${r}-${c}`, type: 'process' },
          width: 100,
          height: 60,
        });
      }
    }

    manager.updateNodes(nodes);
    expect(manager.getObstacles().length).toBe(count);

    // Measure candidate extraction and routing for a local edge
    const source = { x: 50, y: 50 };
    const target = { x: 260, y: 50 };

    const candidates = manager.getCandidateObstacles(source, target, 150);
    expect(candidates.length).toBeLessThan(20);
    expect(candidates.length).toBeGreaterThan(0);

    const t0 = performance.now();
    const route = manager.routeEdge({
      id: 'local-edge',
      source,
      target,
      sourcePosition: 'right',
      targetPosition: 'left',
    });
    const duration = performance.now() - t0;

    expect(duration).toBeLessThan(30); // Millisecond-level performance
    expect(route.path).toBeDefined();
    expect(route.waypoints).toBeDefined();
  });

  it('detects collinear horizontal, vertical, and diagonal overlaps and scales stroke width with cap', () => {
    const segMap = new Map([
      [
        'e1',
        [
          { index: 0, start: { x: 0, y: 100 }, end: { x: 200, y: 100 }, midpoint: { x: 100, y: 100 } },
          { index: 1, start: { x: 200, y: 100 }, end: { x: 200, y: 260 }, midpoint: { x: 200, y: 180 } },
        ],
      ],
      [
        'e2',
        [
          { index: 0, start: { x: 50, y: 100 }, end: { x: 150, y: 100 }, midpoint: { x: 100, y: 100 } },
        ],
      ],
      [
        'e3',
        [
          { index: 0, start: { x: 80, y: 100.4 }, end: { x: 180, y: 100.4 }, midpoint: { x: 130, y: 100.4 } },
          { index: 1, start: { x: 200, y: 140 }, end: { x: 200, y: 220 }, midpoint: { x: 200, y: 180 } },
        ],
      ],
      [
        'e-parallel-gap',
        [
          { index: 0, start: { x: 0, y: 108 }, end: { x: 200, y: 108 }, midpoint: { x: 100, y: 108 } },
        ],
      ],
      [
        'e-self-repeat',
        [
          { index: 0, start: { x: 0, y: 300 }, end: { x: 100, y: 300 }, midpoint: { x: 50, y: 300 } },
          { index: 1, start: { x: 20, y: 300 }, end: { x: 120, y: 300 }, midpoint: { x: 70, y: 300 } },
        ],
      ],
      [
        'd1',
        [
          { index: 0, start: { x: 0, y: 0 }, end: { x: 100, y: 100 }, midpoint: { x: 50, y: 50 } },
        ],
      ],
      [
        'd2',
        [
          { index: 0, start: { x: 20, y: 20 }, end: { x: 80, y: 80 }, midpoint: { x: 50, y: 50 } },
        ],
      ],
    ]);

    const overlaps = computeEdgeOverlaps(segMap);
    const seg2Way = overlaps.find((o) => Math.abs(o.start.x - 50) < 1 && Math.abs(o.end.x - 80) < 1);
    const seg3Way = overlaps.find((o) => Math.abs(o.start.x - 80) < 1 && Math.abs(o.end.x - 150) < 1);
    const segVert = overlaps.find((o) => Math.abs(o.start.x - 200) < 1 && Math.abs(o.start.y - 140) < 1);
    const segDiag = overlaps.find((o) => o.edgeIds.includes('d1') && o.edgeIds.includes('d2'));

    expect(seg2Way?.count).toBe(2);
    expect(seg3Way?.count).toBe(3);
    expect(segVert?.count).toBe(2);
    expect(segDiag?.count).toBe(2);
    expect(overlaps.some((o) => o.edgeIds.includes('e-self-repeat'))).toBe(false);
    expect(overlaps.some((o) => o.edgeIds.includes('e-parallel-gap'))).toBe(false);

    expect(computeOverlapStrokeWidth(1.5, 2)).toBe(2.9);
    expect(computeOverlapStrokeWidth(1.5, 3)).toBe(4.3);
    expect(computeOverlapStrokeWidth(1.5, 20)).toBe(10);
    expect(pickOverlapRepresentative(['e1', 'e2', 'e3'], new Set(['e3']))).toBe('e3');
    expect(pickOverlapRepresentative(['e1', 'e2', 'e3'])).toBe('e1');
  });

  it('tracks overlaps via EdgeRoutingManager and clears them on unregisterEdge and reset', async () => {
    let notified = 0;
    const unsub = manager.subscribeOverlaps(() => {
      notified++;
    });

    manager.registerEdgeSegments('edge-a', [
      { index: 0, start: { x: 10, y: 50 }, end: { x: 200, y: 50 }, midpoint: { x: 105, y: 50 } },
    ]);
    manager.registerEdgeSegments('edge-b', [
      { index: 0, start: { x: 60, y: 50 }, end: { x: 160, y: 50 }, midpoint: { x: 110, y: 50 } },
    ]);

    expect(manager.getOverlapsForEdge('edge-a')).toHaveLength(1);
    expect(manager.getOverlapsForEdge('edge-b')[0].count).toBe(2);

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(notified).toBeGreaterThanOrEqual(1);

    manager.unregisterEdge('edge-b');
    expect(manager.getOverlapsForEdge('edge-a')).toHaveLength(0);

    manager.registerEdgeSegments('edge-c', [
      { index: 0, start: { x: 60, y: 50 }, end: { x: 160, y: 50 }, midpoint: { x: 110, y: 50 } },
    ]);
    expect(manager.getOverlapsForEdge('edge-a')).toHaveLength(1);

    manager.reset();
    expect(manager.getAllOverlaps()).toHaveLength(0);
    unsub();
  });

  it('normalizes misaligned manualWaypoints into strictly orthogonal segments', () => {
    const route = manager.routeEdge({
      id: 'misaligned-edge',
      source: { x: 568.3, y: 272.7 },
      target: { x: 740, y: 340 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
      manualWaypoints: [
        { x: 545, y: 313 },
        { x: 740, y: 313 },
      ],
    });

    expect(route.segments.length).toBeGreaterThanOrEqual(2);
    for (const seg of route.segments) {
      const dx = Math.abs(seg.end.x - seg.start.x);
      const dy = Math.abs(seg.end.y - seg.start.y);
      expect(dx < 0.5 || dy < 0.5).toBe(true);
    }
  });

  it('invalidates only spatially affected routeCache entries when a far node moves', () => {
    const baseNodes: FlowNode[] = [
      { id: 'near', type: 'process', position: { x: 100, y: 100 }, width: 100, height: 60, data: { label: 'N', type: 'process' } },
      { id: 'far', type: 'process', position: { x: 3000, y: 3000 }, width: 100, height: 60, data: { label: 'F', type: 'process' } },
    ];
    manager.updateNodes(baseNodes);

    const routeBefore = manager.routeEdge({
      id: 'e-near',
      source: { x: 100, y: 50 },
      target: { x: 250, y: 50 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });

    manager.updateNodes([
      baseNodes[0],
      { ...baseNodes[1], position: { x: 3200, y: 3000 } },
    ]);

    const routeAfterFarMove = manager.routeEdge({
      id: 'e-near',
      source: { x: 100, y: 50 },
      target: { x: 250, y: 50 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });
    expect(routeAfterFarMove).toBe(routeBefore);

    manager.updateNodes([
      { ...baseNodes[0], position: { x: 120, y: 100 } },
      { ...baseNodes[1], position: { x: 3200, y: 3000 } },
    ]);

    const routeAfterNearMove = manager.routeEdge({
      id: 'e-near',
      source: { x: 100, y: 50 },
      target: { x: 250, y: 50 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });
    expect(routeAfterNearMove).not.toBe(routeBefore);
  });

  it('notifies only affected edges via subscribeEdgeOverlaps', async () => {
    let hitA = 0;
    let hitB = 0;
    let hitUnrelated = 0;
    const unsubA = manager.subscribeEdgeOverlaps('ov-a', () => hitA++);
    const unsubB = manager.subscribeEdgeOverlaps('ov-b', () => hitB++);
    const unsubU = manager.subscribeEdgeOverlaps('unrelated', () => hitUnrelated++);

    manager.registerEdgeSegments('ov-a', [
      { index: 0, start: { x: 0, y: 80 }, end: { x: 200, y: 80 }, midpoint: { x: 100, y: 80 } },
    ]);
    manager.registerEdgeSegments('ov-b', [
      { index: 0, start: { x: 40, y: 80 }, end: { x: 160, y: 80 }, midpoint: { x: 100, y: 80 } },
    ]);
    manager.registerEdgeSegments('unrelated', [
      { index: 0, start: { x: 0, y: 800 }, end: { x: 200, y: 800 }, midpoint: { x: 100, y: 800 } },
    ]);

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(hitA).toBe(1);
    expect(hitB).toBe(1);
    expect(hitUnrelated).toBe(0);

    unsubA();
    unsubB();
    unsubU();
  });

  it('defers overlap recompute via getCommittedOverlapsForEdge until RAF flushes', async () => {
    let hitA = 0;
    let hitB = 0;
    manager.registerEdgeSegments('lazy-a', [
      { index: 0, start: { x: 0, y: 120 }, end: { x: 200, y: 120 }, midpoint: { x: 100, y: 120 } },
    ]);
    manager.registerEdgeSegments('lazy-b', [
      { index: 0, start: { x: 40, y: 120 }, end: { x: 160, y: 120 }, midpoint: { x: 100, y: 120 } },
    ]);
    expect(manager.getCommittedOverlapsForEdge('lazy-a')).toHaveLength(0);
    const unsubA = manager.subscribeEdgeOverlaps('lazy-a', () => hitA++);
    const unsubB = manager.subscribeEdgeOverlaps('lazy-b', () => hitB++);
    expect(manager.getCommittedOverlapsForEdge('lazy-a')).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(hitA).toBe(1);
    expect(hitB).toBe(1);
    expect(manager.getCommittedOverlapsForEdge('lazy-a')).toHaveLength(1);
    unsubA();
    unsubB();
  });

  it('syncActiveEdges keeps active routeCache hits and unregisters removed edges', () => {
    const keepRoute = manager.routeEdge({
      id: 'keep-edge',
      source: { x: 0, y: 40 },
      target: { x: 200, y: 40 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });
    manager.routeEdge({
      id: 'drop-edge',
      source: { x: 40, y: 40 },
      target: { x: 160, y: 40 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });
    expect(manager.getOverlapsForEdge('keep-edge')).toHaveLength(1);
    manager.syncActiveEdges(new Set(['keep-edge']));
    expect(manager.getOverlapsForEdge('keep-edge')).toHaveLength(0);
    const keepRouteAfter = manager.routeEdge({
      id: 'keep-edge',
      source: { x: 0, y: 40 },
      target: { x: 200, y: 40 },
      sourcePosition: 'right',
      targetPosition: 'left',
    });
    expect(keepRouteAfter).toBe(keepRoute);
  });

  it('manualRoute=true 即使存在障碍节点且 waypoints 为空也固定保持 0 拐点直线，绝不自动绕障反弹', () => {
    manager.updateNodes([
      { id: 'n1', type: 'process', position: { x: 0, y: 100 }, width: 100, height: 60, data: { label: 'A', type: 'process' } },
      { id: 'obs', type: 'process', position: { x: 150, y: 90 }, width: 80, height: 80, data: { label: '障碍', type: 'process' } },
      { id: 'n2', type: 'process', position: { x: 300, y: 100 }, width: 100, height: 60, data: { label: 'B', type: 'process' } },
    ]);

    const autoRoute = manager.routeEdge({
      id: 'm-edge',
      source: { x: 100, y: 130 },
      target: { x: 300, y: 130 },
      sourcePosition: 'right',
      targetPosition: 'left',
      sourceNodeId: 'n1',
      targetNodeId: 'n2',
    });
    expect(autoRoute.waypoints.length).toBeGreaterThan(0);

    const manualStraight = manager.routeEdge({
      id: 'm-edge',
      source: { x: 100, y: 130 },
      target: { x: 300, y: 130 },
      sourcePosition: 'right',
      targetPosition: 'left',
      sourceNodeId: 'n1',
      targetNodeId: 'n2',
      manualWaypoints: [],
      manualRoute: true,
    });
    expect(manualStraight.waypoints).toEqual([]);

    const manualCustom = manager.routeEdge({
      id: 'm-edge',
      source: { x: 100, y: 130 },
      target: { x: 300, y: 130 },
      sourcePosition: 'right',
      targetPosition: 'left',
      sourceNodeId: 'n1',
      targetNodeId: 'n2',
      manualWaypoints: [
        { x: 120, y: 130 },
        { x: 120, y: 210 },
        { x: 280, y: 210 },
        { x: 280, y: 130 },
      ],
      manualRoute: true,
    });
    expect(manualCustom.waypoints).toEqual([
      { x: 120, y: 130 },
      { x: 120, y: 210 },
      { x: 280, y: 210 },
      { x: 280, y: 130 },
    ]);

    const restoredAuto = manager.routeEdge({
      id: 'm-edge',
      source: { x: 100, y: 130 },
      target: { x: 300, y: 130 },
      sourcePosition: 'right',
      targetPosition: 'left',
      sourceNodeId: 'n1',
      targetNodeId: 'n2',
      manualRoute: false,
    });
    expect(restoredAuto.waypoints.length).toBeGreaterThan(0);
  });

  it('auto-routed parallel orthogonal edges separate onto parallel tracks while manualRoute stays fixed', () => {
    manager.updateNodes([
      { id: 's1', type: 'process', position: { x: 0, y: 0 }, width: 100, height: 60, data: { label: 'S1', type: 'process' } },
      { id: 't1', type: 'process', position: { x: 0, y: 160 }, width: 100, height: 60, data: { label: 'T1', type: 'process' } },
      { id: 't2', type: 'process', position: { x: 180, y: 160 }, width: 100, height: 60, data: { label: 'T2', type: 'process' } },
    ]);

    const r1 = manager.routeEdge({
      id: 'auto-p1',
      source: { x: 40, y: 60 },
      target: { x: 220, y: 160 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
      sourceNodeId: 's1',
      targetNodeId: 't2',
    });
    const r2 = manager.routeEdge({
      id: 'auto-p2',
      source: { x: 60, y: 60 },
      target: { x: 240, y: 160 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
      sourceNodeId: 's1',
      targetNodeId: 't2',
    });
    expect(r1.waypoints.length).toBeGreaterThanOrEqual(2);
    expect(r2.waypoints.length).toBeGreaterThanOrEqual(2);
    const y1 = r1.waypoints[0].y;
    const y2 = r2.waypoints[0].y;
    expect(Math.abs(y2 - y1)).toBeGreaterThanOrEqual(12);

    const rManual = manager.routeEdge({
      id: 'manual-p3',
      source: { x: 50, y: 60 },
      target: { x: 230, y: 160 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
      sourceNodeId: 's1',
      targetNodeId: 't2',
      manualRoute: true,
      manualWaypoints: [
        { x: 50, y: y1 },
        { x: 230, y: y1 },
      ],
    });
    expect(rManual.waypoints[0].y).toBe(y1);
  });

  it('findSafeLabelPosition checks label height on vertical segments instead of label width', () => {
    const pos = findSafeLabelPosition(
      [
        { index: 0, start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, midpoint: { x: 50, y: 0 } },
        { index: 1, start: { x: 100, y: 0 }, end: { x: 100, y: 70 }, midpoint: { x: 100, y: 35 } },
      ],
      [],
      { width: 150, height: 24 },
    );
    expect(pos.x).toBe(100);
    expect(pos.y).toBe(35);
  });

  it('moveOrthogonalSegment 拖动斜向 2 点边时按 dragCursor 定位且不叠加垂直轴 offset', () => {
    const hDom = moveOrthogonalSegment({ x: 0, y: 0 }, { x: 200, y: 80 }, [], 0, 0, 0, { x: 140, y: 30 });
    expect(hDom).toEqual([
      { x: 140, y: 0 },
      { x: 140, y: 80 },
    ]);
    const hDomWithOffset = moveOrthogonalSegment({ x: 0, y: 0 }, { x: 200, y: 80 }, [], 0, 30, 0, { x: 140, y: 30 });
    expect(hDomWithOffset).toEqual([
      { x: 140, y: 0 },
      { x: 140, y: 80 },
    ]);
    const vDom = moveOrthogonalSegment({ x: 0, y: 0 }, { x: 80, y: 200 }, [], 0, 25, 0, { x: 25, y: 120 });
    expect(vDom).toEqual([
      { x: 0, y: 120 },
      { x: 80, y: 120 },
    ]);
  });

  it('manualRoute=true 且 waypoints 为空在端点错位时生成正交折点不画斜线，删邻边后自动边缓存失效恢复原轨', () => {
    const skewed = manager.routeEdge({
      id: 'manual-skew',
      source: { x: 40, y: 60 },
      target: { x: 220, y: 160 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
      manualRoute: true,
      manualWaypoints: [],
    });
    expect(skewed.waypoints.length).toBeGreaterThanOrEqual(2);
    expect(skewed.waypoints[0].x).toBe(40);
    expect(skewed.waypoints[0].y).toBe(skewed.waypoints[1].y);

    manager.clear();
    manager.updateNodes([
      { id: 's1', type: 'process', position: { x: 0, y: 0 }, width: 100, height: 60, data: { label: 'S1', type: 'process' } },
      { id: 't2', type: 'process', position: { x: 180, y: 160 }, width: 100, height: 60, data: { label: 'T2', type: 'process' } },
    ]);
    const e1 = manager.routeEdge({
      id: 'auto-keep',
      source: { x: 40, y: 60 },
      target: { x: 220, y: 160 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
      sourceNodeId: 's1',
      targetNodeId: 't2',
    });
    const e2Before = manager.routeEdge({
      id: 'auto-shift',
      source: { x: 60, y: 60 },
      target: { x: 240, y: 160 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
      sourceNodeId: 's1',
      targetNodeId: 't2',
    });
    expect(Math.abs(e2Before.waypoints[0].y - e1.waypoints[0].y)).toBeGreaterThanOrEqual(12);
    manager.unregisterEdge('auto-keep');
    const e2After = manager.routeEdge({
      id: 'auto-shift',
      source: { x: 60, y: 60 },
      target: { x: 240, y: 160 },
      sourcePosition: 'bottom',
      targetPosition: 'top',
      sourceNodeId: 's1',
      targetNodeId: 't2',
    });
    expect(e2After.waypoints[0].y).toBe(e1.waypoints[0].y);
  });
});
