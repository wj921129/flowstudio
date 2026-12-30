import React from 'react';
import {
  extractOrthoSegment,
  hasParallelTrackConflict,
  PARALLEL_TRACK_SPACING,
  type FlowNode,
  type OrthoSegment,
  type XYPosition,
  type Dimensions,
} from '@flowstudio/shared';
import {
  checkPathCollidesWithObstacles,
  findObstacleAvoidingPath,
  findSafeLabelPosition,
  type ObstacleBox,
} from './obstacle-avoidance-router';
import {
  buildWaypointPath,
  ensureOrthogonalWaypoints,
  type EdgeAnchorDirection,
  type PathSegment,
} from './waypoint-path-utils';
import {
  extractHorizontalSegments,
  buildBridgeJumpPath,
  type HorizontalSegment,
} from './bridge-jump-utils';
import {
  computeEdgeOverlaps,
  type EdgeOverlapSegment,
} from './edge-overlap-utils';

export interface RouteEdgeParams {
  id: string;
  source: XYPosition;
  target: XYPosition;
  sourcePosition?: EdgeAnchorDirection;
  targetPosition?: EdgeAnchorDirection;
  sourceNodeId?: string;
  targetNodeId?: string;
  manualWaypoints?: XYPosition[];
  manualRoute?: boolean;
  label?: string;
  labelSize?: Dimensions;
}

export interface ComputedEdgeRoute {
  path: string;
  waypoints: XYPosition[];
  labelPosition: XYPosition;
  segments: PathSegment[];
}

export class EdgeRoutingManager {
  private static instance: EdgeRoutingManager;
  private readonly cellSize = 250;
  private obstaclesMap = new Map<string, ObstacleBox>();
  private gridBuckets = new Map<string, Set<string>>();
  private nodeCellKeys = new Map<string, string[]>();
  private nodePositions = new Map<string, string>();
  private nodeParentMap = new Map<string, string | undefined>();
  private obstaclesVersion = 0;
  private edgeHorizontalSegments = new Map<string, HorizontalSegment[]>();
  private hSegBuckets = new Map<number, HorizontalSegment[]>();
  private edgeHSegBucketKeys = new Map<string, number[]>();
  private edgeSegmentsMap = new Map<string, PathSegment[]>();
  private edgeSegmentSignatures = new Map<string, string>();
  private overlapCache: EdgeOverlapSegment[] | null = null;
  private overlapByEdgeCache = new Map<string, EdgeOverlapSegment[]>();
  private overlapDirty = false;
  private overlapVersion = 0;
  private overlapListeners = new Set<() => void>();
  private edgeOverlapListeners = new Map<string, Set<() => void>>();
  private lastEdgeOverlapSig = new Map<string, string>();
  private overlapNotifyScheduled = false;
  private routeCache = new Map<string, ComputedEdgeRoute>();
  private edgeCacheKeys = new Map<string, string>();
  private edgeCellKeys = new Map<string, string[]>();
  private cellToEdgeIds = new Map<string, Set<string>>();
  private autoRoutedEdges = new Set<string>();
  private rafScheduled = false;
  private pendingCallbacks = new Set<() => void>();

  static getInstance(): EdgeRoutingManager {
    if (!EdgeRoutingManager.instance) {
      EdgeRoutingManager.instance = new EdgeRoutingManager();
    }
    return EdgeRoutingManager.instance;
  }

  private getCellKeysForBox(x: number, y: number, width: number, height: number): string[] {
    const minCx = Math.floor(x / this.cellSize);
    const maxCx = Math.floor((x + Math.max(0, width)) / this.cellSize);
    const minCy = Math.floor(y / this.cellSize);
    const maxCy = Math.floor((y + Math.max(0, height)) / this.cellSize);
    const keys: string[] = [];
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        keys.push(`${cx}:${cy}`);
      }
    }
    return keys;
  }

  private markDirtyCells(cells: string[], dirtySet: Set<string>): void {
    for (const key of cells) {
      const sep = key.indexOf(':');
      const cx = Number(key.slice(0, sep));
      const cy = Number(key.slice(sep + 1));
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          dirtySet.add(`${cx + dx}:${cy + dy}`);
        }
      }
    }
  }

  private removeEdgeFromCellIndex(edgeId: string): void {
    const oldCells = this.edgeCellKeys.get(edgeId);
    if (!oldCells) return;
    for (const key of oldCells) {
      const set = this.cellToEdgeIds.get(key);
      if (set) {
        set.delete(edgeId);
        if (set.size === 0) this.cellToEdgeIds.delete(key);
      }
    }
    this.edgeCellKeys.delete(edgeId);
  }

  private evictEdgeRouteCache(edgeId: string): void {
    const key = this.edgeCacheKeys.get(edgeId);
    if (key !== undefined) {
      this.routeCache.delete(key);
      this.edgeCacheKeys.delete(edgeId);
    }
    this.removeEdgeFromCellIndex(edgeId);
  }

  private evictNeighborAutoCaches(edgeId: string, cellKeys?: readonly string[]): void {
    const keys = cellKeys ?? this.edgeCellKeys.get(edgeId);
    if (!keys || keys.length === 0) return;
    const dirtyCells = new Set<string>();
    this.markDirtyCells([...keys], dirtyCells);
    const affected = new Set<string>();
    for (const cKey of dirtyCells) {
      const set = this.cellToEdgeIds.get(cKey);
      if (!set) continue;
      for (const otherId of set) {
        if (otherId !== edgeId && this.autoRoutedEdges.has(otherId)) affected.add(otherId);
      }
    }
    for (const otherId of affected) {
      const k = this.edgeCacheKeys.get(otherId);
      if (k !== undefined) {
        this.routeCache.delete(k);
        this.edgeCacheKeys.delete(otherId);
      }
    }
  }

  private registerEdgeCellIndex(edgeId: string, source: XYPosition, target: XYPosition, waypoints: XYPosition[]): void {
    this.removeEdgeFromCellIndex(edgeId);
    let minX = Math.min(source.x, target.x);
    let maxX = Math.max(source.x, target.x);
    let minY = Math.min(source.y, target.y);
    let maxY = Math.max(source.y, target.y);
    for (const pt of waypoints) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    const keys = this.getCellKeysForBox(minX, minY, maxX - minX, maxY - minY);
    this.edgeCellKeys.set(edgeId, keys);
    for (const key of keys) {
      let set = this.cellToEdgeIds.get(key);
      if (!set) {
        set = new Set();
        this.cellToEdgeIds.set(key, set);
      }
      set.add(edgeId);
    }
  }

  private removeEdgeHorizontalBuckets(edgeId: string): void {
    const oldBuckets = this.edgeHSegBucketKeys.get(edgeId);
    if (!oldBuckets) return;
    for (const bKey of oldBuckets) {
      const list = this.hSegBuckets.get(bKey);
      if (!list) continue;
      const filtered = list.filter((s) => s.edgeId !== edgeId);
      if (filtered.length === 0) this.hSegBuckets.delete(bKey);
      else this.hSegBuckets.set(bKey, filtered);
    }
    this.edgeHSegBucketKeys.delete(edgeId);
  }

  updateNodes(nodes: FlowNode[], collapsedGroupIds?: ReadonlySet<string>): void {
    const nodeMap = new Map<string, FlowNode>();
    for (const n of nodes) nodeMap.set(n.id, n);

    const currentNodeIds = new Set<string>();
    const dirtyCells = new Set<string>();
    let changed = false;

    for (const node of nodes) {
      currentNodeIds.add(node.id);
      this.nodeParentMap.set(node.id, node.parentId);

      let wx = node.position.x;
      let wy = node.position.y;
      let curr = node.parentId ? nodeMap.get(node.parentId) : undefined;
      const visited = new Set<string>();
      while (curr && !visited.has(curr.id)) {
        visited.add(curr.id);
        wx += curr.position.x;
        wy += curr.position.y;
        curr = curr.parentId ? nodeMap.get(curr.parentId) : undefined;
      }

      const w = node.width ?? 120;
      const h = node.height ?? 60;
      const isCollapsedGroup =
        node.type === 'group' &&
        (collapsedGroupIds ? collapsedGroupIds.has(node.id) : Boolean(node.data?.isCollapsed));
      const posKey = `${wx},${wy},${w},${h},${node.parentId ?? ''},${isCollapsedGroup ? '1' : '0'}`;

      if (this.nodePositions.get(node.id) === posKey) continue;

      changed = true;
      const oldKeys = this.nodeCellKeys.get(node.id);
      if (oldKeys) {
        this.markDirtyCells(oldKeys, dirtyCells);
        for (const k of oldKeys) {
          const bucket = this.gridBuckets.get(k);
          if (bucket) {
            bucket.delete(node.id);
            if (bucket.size === 0) this.gridBuckets.delete(k);
          }
        }
      }

      const newKeys = this.getCellKeysForBox(wx, wy, w, h);
      this.markDirtyCells(newKeys, dirtyCells);
      for (const k of newKeys) {
        let bucket = this.gridBuckets.get(k);
        if (!bucket) {
          bucket = new Set<string>();
          this.gridBuckets.set(k, bucket);
        }
        bucket.add(node.id);
      }

      this.nodeCellKeys.set(node.id, newKeys);
      this.nodePositions.set(node.id, posKey);
      this.obstaclesMap.set(node.id, {
        id: node.id,
        x: wx,
        y: wy,
        width: w,
        height: h,
        isLane: node.type === 'lane' || node.type === 'pool' || (node.type === 'group' && !isCollapsedGroup),
      });
    }

    for (const oldId of Array.from(this.nodePositions.keys())) {
      if (!currentNodeIds.has(oldId)) {
        changed = true;
        const oldKeys = this.nodeCellKeys.get(oldId);
        if (oldKeys) {
          this.markDirtyCells(oldKeys, dirtyCells);
          for (const k of oldKeys) {
            const bucket = this.gridBuckets.get(k);
            if (bucket) {
              bucket.delete(oldId);
              if (bucket.size === 0) this.gridBuckets.delete(k);
            }
          }
        }
        this.nodeCellKeys.delete(oldId);
        this.obstaclesMap.delete(oldId);
        this.nodePositions.delete(oldId);
        this.nodeParentMap.delete(oldId);
      }
    }

    if (!changed) return;
    this.obstaclesVersion++;
    const dirtyEdges = new Set<string>();
    for (const cellKey of dirtyCells) {
      const edgeIds = this.cellToEdgeIds.get(cellKey);
      if (edgeIds) {
        for (const eid of edgeIds) dirtyEdges.add(eid);
      }
    }
    for (const eid of dirtyEdges) {
      this.evictEdgeRouteCache(eid);
    }
  }

  hasObstacles(): boolean {
    return this.obstaclesMap.size > 0;
  }

  getObstacles(): ObstacleBox[] {
    return Array.from(this.obstaclesMap.values());
  }

  getCandidateObstacles(
    source: XYPosition,
    target: XYPosition,
    margin = 240,
    extraIncludeIds?: Set<string>
  ): ObstacleBox[] {
    const minX = Math.min(source.x, target.x) - margin;
    const maxX = Math.max(source.x, target.x) + margin;
    const minY = Math.min(source.y, target.y) - margin;
    const maxY = Math.max(source.y, target.y) + margin;

    const minCx = Math.floor(minX / this.cellSize);
    const maxCx = Math.floor(maxX / this.cellSize);
    const minCy = Math.floor(minY / this.cellSize);
    const maxCy = Math.floor(maxY / this.cellSize);

    const matchedIds = new Set<string>();
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.gridBuckets.get(`${cx}:${cy}`);
        if (bucket) {
          for (const id of bucket) matchedIds.add(id);
        }
      }
    }

    if (extraIncludeIds) {
      for (const id of extraIncludeIds) {
        if (this.obstaclesMap.has(id)) matchedIds.add(id);
      }
    }

    const result: ObstacleBox[] = [];
    for (const id of matchedIds) {
      const box = this.obstaclesMap.get(id);
      if (box) result.push(box);
    }
    return result;
  }

  getOtherHorizontalSegments(excludeEdgeId: string): HorizontalSegment[] {
    const list: HorizontalSegment[] = [];
    for (const [id, segs] of this.edgeHorizontalSegments.entries()) {
      if (id !== excludeEdgeId) {
        for (const s of segs) list.push(s);
      }
    }
    return list;
  }

  getHorizontalSegmentsForSegments(excludeEdgeId: string, segments: PathSegment[]): HorizontalSegment[] {
    const bucketKeys = new Set<number>();
    for (const seg of segments) {
      if (Math.abs(seg.start.x - seg.end.x) < 0.001) {
        const minB = Math.floor(Math.min(seg.start.y, seg.end.y) / this.cellSize);
        const maxB = Math.floor(Math.max(seg.start.y, seg.end.y) / this.cellSize);
        for (let b = minB; b <= maxB; b++) bucketKeys.add(b);
      }
    }
    if (bucketKeys.size === 0) return [];
    const list: HorizontalSegment[] = [];
    for (const bKey of bucketKeys) {
      const bucket = this.hSegBuckets.get(bKey);
      if (!bucket) continue;
      for (const s of bucket) {
        if (s.edgeId !== excludeEdgeId) list.push(s);
      }
    }
    return list;
  }

  private scheduleOverlapNotify(): void {
    if (this.overlapNotifyScheduled) return;
    this.overlapNotifyScheduled = true;
    this.scheduleRaf(() => {
      this.overlapNotifyScheduled = false;
      this.overlapVersion++;
      if (this.edgeOverlapListeners.size > 0) {
        this.getAllOverlaps();
        for (const [edgeId, listeners] of this.edgeOverlapListeners) {
          const segs = this.overlapByEdgeCache.get(edgeId);
          const sig = segs && segs.length > 0 ? segs.map((s) => s.key).sort().join('|') : '';
          if (sig !== (this.lastEdgeOverlapSig.get(edgeId) ?? '')) {
            this.lastEdgeOverlapSig.set(edgeId, sig);
            for (const listener of listeners) listener();
          }
        }
      }
      for (const listener of this.overlapListeners) listener();
    });
  }

  private invalidateOverlaps(): void {
    this.overlapDirty = true;
    this.overlapCache = null;
    if (this.overlapListeners.size > 0 || this.edgeOverlapListeners.size > 0) {
      this.scheduleOverlapNotify();
    } else {
      this.overlapVersion++;
    }
  }

  registerEdgeSegments(edgeId: string, segments: PathSegment[]): void {
    const hSegs = extractHorizontalSegments(edgeId, segments);
    this.removeEdgeHorizontalBuckets(edgeId);
    this.edgeHorizontalSegments.set(edgeId, hSegs);
    if (hSegs.length > 0) {
      const usedBuckets: number[] = [];
      for (const s of hSegs) {
        const bKey = Math.floor(s.y / this.cellSize);
        let list = this.hSegBuckets.get(bKey);
        if (!list) {
          list = [];
          this.hSegBuckets.set(bKey, list);
        }
        list.push(s);
        if (!usedBuckets.includes(bKey)) usedBuckets.push(bKey);
      }
      this.edgeHSegBucketKeys.set(edgeId, usedBuckets);
    }
    const sig = segments
      .map((s) => `${Math.round(s.start.x * 10)},${Math.round(s.start.y * 10)}->${Math.round(s.end.x * 10)},${Math.round(s.end.y * 10)}`)
      .join('|');
    const prevSig = this.edgeSegmentSignatures.get(edgeId);
    if (prevSig === sig) return;
    this.edgeSegmentSignatures.set(edgeId, sig);
    this.edgeSegmentsMap.set(edgeId, segments);
    if (prevSig !== undefined) {
      this.evictNeighborAutoCaches(edgeId);
    }
    this.invalidateOverlaps();
  }

  unregisterEdge(edgeId: string): void {
    const oldCells = this.edgeCellKeys.get(edgeId) ? [...this.edgeCellKeys.get(edgeId)!] : undefined;
    const hadSegments = this.edgeSegmentsMap.has(edgeId);
    this.removeEdgeHorizontalBuckets(edgeId);
    this.edgeHorizontalSegments.delete(edgeId);
    this.evictEdgeRouteCache(edgeId);
    this.autoRoutedEdges.delete(edgeId);
    this.lastEdgeOverlapSig.delete(edgeId);
    if (oldCells && hadSegments) {
      this.evictNeighborAutoCaches(edgeId, oldCells);
    }
    if (hadSegments) {
      this.edgeSegmentsMap.delete(edgeId);
      this.edgeSegmentSignatures.delete(edgeId);
      this.invalidateOverlaps();
    }
  }

  getOverlapVersion(): number {
    return this.overlapVersion;
  }

  getEdgeSegments(edgeId: string): readonly PathSegment[] | undefined {
    return this.edgeSegmentsMap.get(edgeId);
  }

  subscribeOverlaps(listener: () => void): () => void {
    this.overlapListeners.add(listener);
    return () => {
      this.overlapListeners.delete(listener);
    };
  }

  subscribeEdgeOverlaps(edgeId: string, listener: () => void): () => void {
    let set = this.edgeOverlapListeners.get(edgeId);
    if (!set) {
      set = new Set();
      this.edgeOverlapListeners.set(edgeId, set);
    }
    set.add(listener);
    if (!this.lastEdgeOverlapSig.has(edgeId)) {
      const segs = this.overlapByEdgeCache.get(edgeId);
      this.lastEdgeOverlapSig.set(edgeId, segs && segs.length > 0 ? segs.map((s) => s.key).sort().join('|') : '');
    }
    if (this.overlapDirty) {
      this.scheduleOverlapNotify();
    }
    return () => {
      const current = this.edgeOverlapListeners.get(edgeId);
      if (current) {
        current.delete(listener);
        if (current.size === 0) {
          this.edgeOverlapListeners.delete(edgeId);
          this.lastEdgeOverlapSig.delete(edgeId);
        }
      }
    };
  }

  getAllOverlaps(): EdgeOverlapSegment[] {
    if (!this.overlapCache) {
      const all = computeEdgeOverlaps(this.edgeSegmentsMap);
      this.overlapCache = all;
      this.overlapByEdgeCache.clear();
      for (const seg of all) {
        for (const eid of seg.edgeIds) {
          let list = this.overlapByEdgeCache.get(eid);
          if (!list) {
            list = [];
            this.overlapByEdgeCache.set(eid, list);
          }
          list.push(seg);
        }
      }
      this.overlapDirty = false;
    }
    return this.overlapCache;
  }

  getOverlapsForEdge(edgeId: string): EdgeOverlapSegment[] {
    this.getAllOverlaps();
    return this.overlapByEdgeCache.get(edgeId) ?? [];
  }

  getCommittedOverlapsForEdge(edgeId: string): EdgeOverlapSegment[] {
    return this.overlapByEdgeCache.get(edgeId) ?? [];
  }

  syncActiveEdges(activeEdgeIds: ReadonlySet<string>): void {
    const staleIds = new Set<string>();
    for (const id of this.edgeSegmentsMap.keys()) {
      if (!activeEdgeIds.has(id)) staleIds.add(id);
    }
    for (const id of this.edgeCacheKeys.keys()) {
      if (!activeEdgeIds.has(id)) staleIds.add(id);
    }
    for (const id of this.edgeHorizontalSegments.keys()) {
      if (!activeEdgeIds.has(id)) staleIds.add(id);
    }
    for (const id of this.edgeCellKeys.keys()) {
      if (!activeEdgeIds.has(id)) staleIds.add(id);
    }
    for (const id of staleIds) {
      this.unregisterEdge(id);
    }
  }

  private nudgeAutoParallelWaypoints(
    edgeId: string,
    source: XYPosition,
    target: XYPosition,
    waypoints: XYPosition[],
    candidateObstacles: ObstacleBox[],
    sourceNodeId?: string,
    targetNodeId?: string,
  ): XYPosition[] {
    if (waypoints.length < 2) return waypoints;
    const workWps = waypoints.map((p) => ({ x: p.x, y: p.y }));
    const pts = [source, ...workWps, target];
    const pad = PARALLEL_TRACK_SPACING * 4;
    let minX = pts[0].x;
    let maxX = pts[0].x;
    let minY = pts[0].y;
    let maxY = pts[0].y;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const neighborIds = new Set<string>();
    const cellKeys = this.getCellKeysForBox(minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2);
    for (const key of cellKeys) {
      const set = this.cellToEdgeIds.get(key);
      if (!set) continue;
      for (const otherId of set) {
        if (otherId !== edgeId) neighborIds.add(otherId);
      }
    }
    const otherSegs: OrthoSegment[] = [];
    for (const otherId of neighborIds) {
      const segs = this.edgeSegmentsMap.get(otherId);
      if (!segs) continue;
      for (const s of segs) {
        const os = extractOrthoSegment(s.start, s.end, 2);
        if (os) otherSegs.push(os);
      }
    }
    if (otherSegs.length === 0) return waypoints;

    const minSpacing = Math.max(12, PARALLEL_TRACK_SPACING - 2);
    const solidOthers = candidateObstacles.filter(
      (o) => !o.isLane && o.id !== sourceNodeId && o.id !== targetNodeId,
    );
    const offsets = [
      PARALLEL_TRACK_SPACING,
      -PARALLEL_TRACK_SPACING,
      PARALLEL_TRACK_SPACING * 2,
      -PARALLEL_TRACK_SPACING * 2,
      PARALLEL_TRACK_SPACING * 3,
      -PARALLEL_TRACK_SPACING * 3,
    ];
    let changed = false;
    for (let segIdx = 1; segIdx <= workWps.length - 1; segIdx++) {
      const seg = extractOrthoSegment(pts[segIdx], pts[segIdx + 1], 2);
      if (!seg || !hasParallelTrackConflict(seg, otherSegs, minSpacing, 4)) continue;
      for (const off of offsets) {
        const candCoord = Math.round(seg.coord + off);
        if (hasParallelTrackConflict({ ...seg, coord: candCoord }, otherSegs, minSpacing, 4)) continue;
        const candWps = workWps.map((p) => ({ x: p.x, y: p.y }));
        if (seg.axis === 'h') {
          candWps[segIdx - 1].y = candCoord;
          candWps[segIdx].y = candCoord;
        } else {
          candWps[segIdx - 1].x = candCoord;
          candWps[segIdx].x = candCoord;
        }
        if (!checkPathCollidesWithObstacles([source, ...candWps, target], solidOthers, 4)) {
          workWps[segIdx - 1] = candWps[segIdx - 1];
          workWps[segIdx] = candWps[segIdx];
          pts[segIdx] = workWps[segIdx - 1];
          pts[segIdx + 1] = workWps[segIdx];
          changed = true;
          break;
        }
      }
    }
    return changed ? workWps : waypoints;
  }

  routeEdge(params: RouteEdgeParams): ComputedEdgeRoute {
    const {
      id,
      source,
      target,
      sourcePosition,
      targetPosition,
      sourceNodeId,
      targetNodeId,
      manualWaypoints,
      manualRoute,
      label,
      labelSize,
    } = params;

    const manualKey = manualWaypoints ? JSON.stringify(manualWaypoints) : '';
    const cacheKey = `${id}:${source.x},${source.y}:${target.x},${target.y}:${sourcePosition}:${targetPosition}:${manualRoute ? '1' : '0'}:${manualKey}:${label ?? ''}:${labelSize ? `${labelSize.width}x${labelSize.height}` : ''}`;

    const cached = this.routeCache.get(cacheKey);
    if (cached) return cached;

    const prevKey = this.edgeCacheKeys.get(id);
    if (prevKey && prevKey !== cacheKey) {
      this.routeCache.delete(prevKey);
    }

    const extraIds = new Set<string>();
    const selfContainerIds = new Set<string>();
    const collectAncestors = (nid?: string) => {
      let cur = nid ? this.nodeParentMap.get(nid) : undefined;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        selfContainerIds.add(cur);
        cur = this.nodeParentMap.get(cur);
      }
    };
    if (sourceNodeId) {
      extraIds.add(sourceNodeId);
      collectAncestors(sourceNodeId);
    }
    if (targetNodeId) {
      extraIds.add(targetNodeId);
      collectAncestors(targetNodeId);
    }
    const candidateObstacles = this.getCandidateObstacles(source, target, 240, extraIds);

    let waypoints: XYPosition[];
    let isAutoNudged = false;
    if (manualRoute) {
      this.autoRoutedEdges.delete(id);
      if (manualWaypoints && manualWaypoints.length > 0) {
        waypoints = ensureOrthogonalWaypoints(source, target, manualWaypoints, sourcePosition, targetPosition);
      } else if (Math.abs(source.x - target.x) < 1 || Math.abs(source.y - target.y) < 1) {
        waypoints = [];
      } else {
        const sHoriz = sourcePosition === 'left' || sourcePosition === 'right';
        const tHoriz = targetPosition === 'left' || targetPosition === 'right';
        if (sHoriz && tHoriz) {
          const midX = Math.round((source.x + target.x) / 2);
          waypoints = [
            { x: midX, y: source.y },
            { x: midX, y: target.y },
          ];
        } else if (!sHoriz && !tHoriz) {
          const midY = Math.round((source.y + target.y) / 2);
          waypoints = [
            { x: source.x, y: midY },
            { x: target.x, y: midY },
          ];
        } else {
          waypoints = sHoriz ? [{ x: target.x, y: source.y }] : [{ x: source.x, y: target.y }];
        }
      }
    } else if (manualWaypoints && manualWaypoints.length > 0) {
      this.autoRoutedEdges.delete(id);
      waypoints = ensureOrthogonalWaypoints(source, target, manualWaypoints, sourcePosition, targetPosition);
    } else {
      const rawAutoWaypoints = findObstacleAvoidingPath(
        source,
        target,
        sourcePosition,
        targetPosition,
        candidateObstacles,
        { sourceNodeId, targetNodeId, selfContainerIds, padding: 14 }
      );
      waypoints = this.nudgeAutoParallelWaypoints(
        id,
        source,
        target,
        rawAutoWaypoints,
        candidateObstacles,
        sourceNodeId,
        targetNodeId,
      );
      isAutoNudged = waypoints !== rawAutoWaypoints;
      if (isAutoNudged) this.autoRoutedEdges.add(id);
      else this.autoRoutedEdges.delete(id);
    }

    const { segments, labelPosition: defaultLabelPos } = buildWaypointPath(source, target, waypoints);

    this.registerEdgeSegments(id, segments);

    const otherHSegs = this.getHorizontalSegmentsForSegments(id, segments);
    const bridgePath = buildBridgeJumpPath(segments, otherHSegs, 5);

    let finalLabelPos = defaultLabelPos;
    if (label) {
      finalLabelPos = findSafeLabelPosition(segments, candidateObstacles, labelSize);
    }

    const result: ComputedEdgeRoute = {
      path: bridgePath,
      waypoints,
      labelPosition: finalLabelPos,
      segments,
    };

    this.routeCache.set(cacheKey, result);
    this.edgeCacheKeys.set(id, cacheKey);
    this.registerEdgeCellIndex(id, source, target, waypoints);
    return result;
  }

  scheduleRaf(callback: () => void): void {
    this.pendingCallbacks.add(callback);
    if (this.rafScheduled) return;

    this.rafScheduled = true;
    const runner = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame
      : (fn: () => void) => setTimeout(fn, 16);

    runner(() => {
      this.rafScheduled = false;
      const callbacks = Array.from(this.pendingCallbacks);
      this.pendingCallbacks.clear();
      for (const cb of callbacks) cb();
    });
  }

  reset(): void {
    this.obstaclesMap.clear();
    this.gridBuckets.clear();
    this.nodeCellKeys.clear();
    this.nodePositions.clear();
    this.nodeParentMap.clear();
    this.edgeHorizontalSegments.clear();
    this.hSegBuckets.clear();
    this.edgeHSegBucketKeys.clear();
    this.edgeSegmentsMap.clear();
    this.edgeSegmentSignatures.clear();
    this.overlapCache = null;
    this.overlapByEdgeCache.clear();
    this.overlapDirty = false;
    this.lastEdgeOverlapSig.clear();
    this.overlapNotifyScheduled = false;
    this.overlapVersion = 0;
    this.routeCache.clear();
    this.edgeCacheKeys.clear();
    this.edgeCellKeys.clear();
    this.cellToEdgeIds.clear();
    this.autoRoutedEdges.clear();
    this.pendingCallbacks.clear();
    this.rafScheduled = false;
    this.obstaclesVersion = 0;
  }

  clear(): void {
    this.reset();
  }
}

export const EdgeRoutingManagerContext = React.createContext<EdgeRoutingManager | null>(null);

export function useEdgeRoutingManager(): { manager: EdgeRoutingManager; isScoped: boolean } {
  const ctx = React.useContext(EdgeRoutingManagerContext);
  return { manager: ctx ?? EdgeRoutingManager.getInstance(), isScoped: ctx !== null };
}
