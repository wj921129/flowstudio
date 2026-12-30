import type { XYPosition, Dimensions } from '@flowstudio/shared';
import type { EdgeAnchorDirection, PathSegment } from './waypoint-path-utils';
import { deriveDefaultOrthogonalWaypoints } from './waypoint-path-utils';

export interface ObstacleBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isLane?: boolean;
}

export interface RoutingOptions {
  padding?: number;
  sourceNodeId?: string;
  targetNodeId?: string;
  selfContainerIds?: Set<string>;
  laneCorridorPenalty?: number;
}

export function isSegmentIntersectingBox(
  p1: XYPosition,
  p2: XYPosition,
  box: ObstacleBox,
  padding: number = 0
): boolean {
  const minX = box.x - padding;
  const maxX = box.x + box.width + padding;
  const minY = box.y - padding;
  const maxY = box.y + box.height + padding;

  if (Math.abs(p1.y - p2.y) < 0.001) {
    const segY = p1.y;
    if (segY < minY || segY > maxY) return false;
    const segMinX = Math.min(p1.x, p2.x);
    const segMaxX = Math.max(p1.x, p2.x);
    return Math.max(segMinX, minX) < Math.min(segMaxX, maxX);
  }

  if (Math.abs(p1.x - p2.x) < 0.001) {
    const segX = p1.x;
    if (segX < minX || segX > maxX) return false;
    const segMinY = Math.min(p1.y, p2.y);
    const segMaxY = Math.max(p1.y, p2.y);
    return Math.max(segMinY, minY) < Math.min(segMaxY, maxY);
  }

  return false;
}

export function isPointInsideObstacle(
  p: XYPosition,
  obstacles: ObstacleBox[],
  padding: number = 0
): boolean {
  for (const obs of obstacles) {
    if (obs.isLane) continue;
    if (
      p.x > obs.x - padding &&
      p.x < obs.x + obs.width + padding &&
      p.y > obs.y - padding &&
      p.y < obs.y + obs.height + padding
    ) {
      return true;
    }
  }
  return false;
}

export function checkPathCollidesWithObstacles(
  points: XYPosition[],
  obstacles: ObstacleBox[],
  padding: number = 6
): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    for (const obs of obstacles) {
      if (obs.isLane) continue;
      if (isSegmentIntersectingBox(p1, p2, obs, padding)) {
        return true;
      }
    }
  }
  return false;
}

export function buildRoutingGrid(
  source: XYPosition,
  target: XYPosition,
  obstacles: ObstacleBox[],
  padding: number = 16
): { xs: number[]; ys: number[] } {
  const xSet = new Set<number>([source.x, target.x, (source.x + target.x) / 2]);
  const ySet = new Set<number>([source.y, target.y, (source.y + target.y) / 2]);

  for (const obs of obstacles) {
    if (obs.isLane) continue;
    xSet.add(obs.x - padding);
    xSet.add(obs.x + obs.width + padding);
    ySet.add(obs.y - padding);
    ySet.add(obs.y + obs.height + padding);
  }

  const sortedXs = Array.from(xSet).sort((a, b) => a - b);
  const sortedYs = Array.from(ySet).sort((a, b) => a - b);

  const xs: number[] = [];
  for (const x of sortedXs) {
    if (xs.length === 0 || Math.abs(x - xs[xs.length - 1]) > 4) {
      xs.push(Math.round(x));
    }
  }

  const ys: number[] = [];
  for (const y of sortedYs) {
    if (ys.length === 0 || Math.abs(y - ys[ys.length - 1]) > 4) {
      ys.push(Math.round(y));
    }
  }

  return { xs, ys };
}

function getSafeAnchorPoint(
  point: XYPosition,
  dir?: EdgeAnchorDirection,
  offset: number = 16,
  selfBox?: ObstacleBox
): XYPosition {
  switch (dir) {
    case 'right':
      return {
        x: (selfBox ? Math.max(point.x, selfBox.x + selfBox.width) : point.x) + offset,
        y: point.y,
      };
    case 'left':
      return {
        x: (selfBox ? Math.min(point.x, selfBox.x) : point.x) - offset,
        y: point.y,
      };
    case 'top':
      return {
        x: point.x,
        y: (selfBox ? Math.min(point.y, selfBox.y) : point.y) - offset,
      };
    case 'bottom':
      return {
        x: point.x,
        y: (selfBox ? Math.max(point.y, selfBox.y + selfBox.height) : point.y) + offset,
      };
    default:
      return { ...point };
  }
}

function isDirectedAlong(p1: XYPosition, p2: XYPosition, dir?: EdgeAnchorDirection): boolean {
  switch (dir) {
    case 'top':
      return p2.y <= p1.y;
    case 'bottom':
      return p2.y >= p1.y;
    case 'left':
      return p2.x <= p1.x;
    case 'right':
      return p2.x >= p1.x;
    default:
      return false;
  }
}

function checkDefaultPathCollidesSelf(
  points: XYPosition[],
  selfObstacles: ObstacleBox[],
  sourceNodeId?: string,
  targetNodeId?: string,
  sourcePosition?: EdgeAnchorDirection,
  targetPosition?: EdgeAnchorDirection
): boolean {
  if (selfObstacles.length === 0) return false;
  const lastSegIndex = points.length - 2;
  for (let i = 0; i <= lastSegIndex; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    for (const obs of selfObstacles) {
      if (obs.isLane) continue;
      if (i === 0 && obs.id === sourceNodeId && isDirectedAlong(p1, p2, sourcePosition)) {
        continue;
      }
      if (
        i === lastSegIndex &&
        obs.id === targetNodeId &&
        isDirectedAlong(p2, p1, targetPosition)
      ) {
        continue;
      }
      if (isSegmentIntersectingBox(p1, p2, obs, -2)) {
        return true;
      }
    }
  }
  return false;
}

function simplifyCollinearPoints(points: XYPosition[]): XYPosition[] {
  if (points.length <= 2) return points;
  const simplified: XYPosition[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = simplified[simplified.length - 1];
    const mid = points[i];
    const next = points[i + 1];
    const isCollinearX = Math.abs(prev.x - mid.x) < 0.001 && Math.abs(mid.x - next.x) < 0.001;
    const isCollinearY = Math.abs(prev.y - mid.y) < 0.001 && Math.abs(mid.y - next.y) < 0.001;
    if (!isCollinearX && !isCollinearY) {
      simplified.push(mid);
    }
  }
  simplified.push(points[points.length - 1]);
  return simplified;
}

interface HeapPriorityNode {
  xi: number;
  yi: number;
  x: number;
  y: number;
  g: number;
  f: number;
  dir: 'H' | 'V' | null;
  parent: HeapPriorityNode | null;
}

function heapPush(heap: HeapPriorityNode[], node: HeapPriorityNode): void {
  heap.push(node);
  let i = heap.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heap[p].f <= heap[i].f) break;
    const tmp = heap[p];
    heap[p] = heap[i];
    heap[i] = tmp;
    i = p;
  }
}

function heapPop(heap: HeapPriorityNode[]): HeapPriorityNode {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length > 0) {
    heap[0] = last;
    let i = 0;
    const n = heap.length;
    while (true) {
      let smallest = i;
      const l = (i << 1) + 1;
      const r = l + 1;
      if (l < n && heap[l].f < heap[smallest].f) smallest = l;
      if (r < n && heap[r].f < heap[smallest].f) smallest = r;
      if (smallest === i) break;
      const tmp = heap[i];
      heap[i] = heap[smallest];
      heap[smallest] = tmp;
      i = smallest;
    }
  }
  return top;
}

function runAStarRoute(
  start: XYPosition,
  end: XYPosition,
  gridObstacles: ObstacleBox[],
  collisionObstacles: ObstacleBox[],
  laneObstacles: ObstacleBox[],
  selfIds: Set<string>,
  padding: number,
  laneCorridorPenalty: number
): XYPosition[] | null {
  const { xs, ys } = buildRoutingGrid(start, end, gridObstacles, padding);
  if (!xs.includes(start.x)) {
    xs.push(start.x);
    xs.sort((a, b) => a - b);
  }
  if (!xs.includes(end.x)) {
    xs.push(end.x);
    xs.sort((a, b) => a - b);
  }
  if (!ys.includes(start.y)) {
    ys.push(start.y);
    ys.sort((a, b) => a - b);
  }
  if (!ys.includes(end.y)) {
    ys.push(end.y);
    ys.sort((a, b) => a - b);
  }
  const xLen = xs.length;
  const yLen = ys.length;
  if (xLen < 2 || yLen < 2) return null;

  const startXi = xs.indexOf(start.x);
  const startYi = ys.indexOf(start.y);
  const endXi = xs.indexOf(end.x);
  const endYi = ys.indexOf(end.y);
  if (startXi < 0 || startYi < 0 || endXi < 0 || endYi < 0) return null;

  const solidObs = collisionObstacles.filter((o) => !o.isLane);
  const total = xLen * yLen;
  const closed = new Uint8Array(total);
  const gScores = new Float64Array(total);
  gScores.fill(Infinity);
  const startIdx = startYi * xLen + startXi;
  gScores[startIdx] = 0;

  const openHeap: HeapPriorityNode[] = [
    {
      xi: startXi,
      yi: startYi,
      x: start.x,
      y: start.y,
      g: 0,
      f: Math.abs(start.x - end.x) + Math.abs(start.y - end.y),
      dir: null,
      parent: null,
    },
  ];

  const neighborOffsets: Array<[number, number, 'H' | 'V']> = [
    [-1, 0, 'H'],
    [1, 0, 'H'],
    [0, -1, 'V'],
    [0, 1, 'V'],
  ];

  let bestNode: HeapPriorityNode | null = null;
  const maxIterations = 1200;
  let iterations = 0;

  while (openHeap.length > 0 && iterations++ < maxIterations) {
    const current = heapPop(openHeap);
    if (current.xi === endXi && current.yi === endYi) {
      bestNode = current;
      break;
    }

    const currIdx = current.yi * xLen + current.xi;
    if (closed[currIdx]) continue;
    closed[currIdx] = 1;

    for (let ni = 0; ni < 4; ni++) {
      const [dx, dy, nextDir] = neighborOffsets[ni];
      const nxi = current.xi + dx;
      const nyi = current.yi + dy;
      if (nxi < 0 || nxi >= xLen || nyi < 0 || nyi >= yLen) continue;
      const nextIdx = nyi * xLen + nxi;
      if (closed[nextIdx]) continue;

      const nx = xs[nxi];
      const ny = ys[nyi];
      const isTarget = nxi === endXi && nyi === endYi;
      if (!isTarget) {
        let inside = false;
        for (let oi = 0; oi < solidObs.length; oi++) {
          const obs = solidObs[oi];
          const pad = selfIds.has(obs.id) ? 0 : 2;
          if (
            nx > obs.x - pad &&
            nx < obs.x + obs.width + pad &&
            ny > obs.y - pad &&
            ny < obs.y + obs.height + pad
          ) {
            inside = true;
            break;
          }
        }
        if (inside) continue;
      }

      const nextV = { x: nx, y: ny };
      let blocked = false;
      for (let oi = 0; oi < solidObs.length; oi++) {
        const obs = solidObs[oi];
        const pad = selfIds.has(obs.id) ? 0 : 4;
        if (isSegmentIntersectingBox(current, nextV, obs, pad)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const dist = Math.abs(current.x - nx) + Math.abs(current.y - ny);
      const turnPenalty = current.dir && current.dir !== nextDir ? 30 : 0;

      let lanePenalty = 0;
      for (let li = 0; li < laneObstacles.length; li++) {
        const obs = laneObstacles[li];
        if (
          nx > obs.x + 20 &&
          nx < obs.x + obs.width - 20 &&
          ny > obs.y + 20 &&
          ny < obs.y + obs.height - 20
        ) {
          lanePenalty = laneCorridorPenalty;
          break;
        }
      }

      const tentativeG = current.g + dist + turnPenalty + lanePenalty;
      if (tentativeG < gScores[nextIdx]) {
        gScores[nextIdx] = tentativeG;
        const h = Math.abs(nx - end.x) + Math.abs(ny - end.y);
        heapPush(openHeap, {
          xi: nxi,
          yi: nyi,
          x: nx,
          y: ny,
          g: tentativeG,
          f: tentativeG + h,
          dir: nextDir,
          parent: current,
        });
      }
    }
  }

  if (!bestNode) return null;

  const rawPath: XYPosition[] = [];
  let curr: HeapPriorityNode | null = bestNode;
  while (curr) {
    rawPath.push({ x: curr.x, y: curr.y });
    curr = curr.parent;
  }
  rawPath.reverse();
  return simplifyCollinearPoints(rawPath);
}

export function findObstacleAvoidingPath(
  source: XYPosition,
  target: XYPosition,
  sourcePosition?: EdgeAnchorDirection,
  targetPosition?: EdgeAnchorDirection,
  obstacles: ObstacleBox[] = [],
  options: RoutingOptions = {}
): XYPosition[] {
  const padding = options.padding ?? 14;
  const lanePenalty = options.laneCorridorPenalty ?? 25;
  const selfIds = new Set<string>();
  if (options.sourceNodeId) selfIds.add(options.sourceNodeId);
  if (options.targetNodeId) selfIds.add(options.targetNodeId);

  const selfContainerIds = options.selfContainerIds ?? new Set<string>();
  const otherObstacles = obstacles.filter((o) => !selfIds.has(o.id));
  const selfObstacles = obstacles.filter((o) => selfIds.has(o.id) && !o.isLane);
  const laneObstacles = otherObstacles.filter((o) => o.isLane && !selfContainerIds.has(o.id));

  const defaultWaypoints = deriveDefaultOrthogonalWaypoints(
    source,
    target,
    sourcePosition,
    targetPosition
  );
  const defaultPathPoints = [source, ...defaultWaypoints, target];

  const collidesOther = checkPathCollidesWithObstacles(defaultPathPoints, otherObstacles, 4);
  const collidesSelf = checkDefaultPathCollidesSelf(
    defaultPathPoints,
    selfObstacles,
    options.sourceNodeId,
    options.targetNodeId,
    sourcePosition,
    targetPosition
  );

  if (!collidesOther && !collidesSelf) {
    return defaultWaypoints;
  }

  if (selfObstacles.length > 0) {
    const sourceBox = selfObstacles.find((o) => o.id === options.sourceNodeId);
    const targetBox = selfObstacles.find((o) => o.id === options.targetNodeId);
    const candidateStart = getSafeAnchorPoint(source, sourcePosition, 16, sourceBox);
    const candidateEnd = getSafeAnchorPoint(target, targetPosition, 16, targetBox);
    const leadStart = isPointInsideObstacle(candidateStart, otherObstacles, 2) ? source : candidateStart;
    const leadEnd = isPointInsideObstacle(candidateEnd, otherObstacles, 2) ? target : candidateEnd;
    const allObs = [...otherObstacles, ...selfObstacles];

    const routeWithSelf = runAStarRoute(
      leadStart,
      leadEnd,
      allObs,
      allObs,
      laneObstacles,
      selfIds,
      padding,
      lanePenalty
    );

    if (routeWithSelf) {
      const fullPath = simplifyCollinearPoints([source, ...routeWithSelf, target]);
      return fullPath.slice(1, -1);
    }
  }

  const fallbackRoute = runAStarRoute(
    source,
    target,
    otherObstacles,
    otherObstacles,
    laneObstacles,
    new Set(),
    padding,
    lanePenalty
  );

  return fallbackRoute ? fallbackRoute.slice(1, -1) : defaultWaypoints;
}

export function findSafeLabelPosition(
  segments: PathSegment[],
  obstacles: ObstacleBox[] = [],
  labelSize: Dimensions = { width: 64, height: 24 }
): XYPosition {
  if (segments.length === 0) return { x: 0, y: 0 };

  let bestPoint = segments[Math.floor(segments.length / 2)].midpoint;
  let bestScore = Infinity;

  const halfW = labelSize.width / 2;
  const halfH = labelSize.height / 2;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const length = Math.abs(seg.start.x - seg.end.x) + Math.abs(seg.start.y - seg.end.y);
    const candidates = [
      seg.midpoint,
      { x: seg.start.x * 0.3 + seg.end.x * 0.7, y: seg.start.y * 0.3 + seg.end.y * 0.7 },
      { x: seg.start.x * 0.7 + seg.end.x * 0.3, y: seg.start.y * 0.7 + seg.end.y * 0.3 },
    ];

    for (const cand of candidates) {
      let score = 0;
      const isHoriz = Math.abs(seg.start.y - seg.end.y) < 0.5;
      const requiredLen = isHoriz ? labelSize.width : labelSize.height;
      if (length < requiredLen) score += 200;

      const candBox: ObstacleBox = {
        id: 'label-cand',
        x: cand.x - halfW,
        y: cand.y - halfH,
        width: labelSize.width,
        height: labelSize.height,
      };

      for (const obs of obstacles) {
        if (obs.isLane) continue;
        if (
          candBox.x < obs.x + obs.width &&
          candBox.x + candBox.width > obs.x &&
          candBox.y < obs.y + obs.height &&
          candBox.y + candBox.height > obs.y
        ) {
          score += 1000;
        }
      }

      const distToStart = Math.hypot(cand.x - seg.start.x, cand.y - seg.start.y);
      const distToEnd = Math.hypot(cand.x - seg.end.x, cand.y - seg.end.y);
      if (distToStart < 15 || distToEnd < 15) score += 150;

      score -= length * 0.1;

      if (score < bestScore) {
        bestScore = score;
        bestPoint = cand;
      }
    }
  }

  return bestPoint;
}

export function computeOptimalHandles(
  sourceBox: ObstacleBox,
  targetBox: ObstacleBox
): {
  sourcePosition: EdgeAnchorDirection;
  targetPosition: EdgeAnchorDirection;
} {
  const scx = sourceBox.x + sourceBox.width / 2;
  const scy = sourceBox.y + sourceBox.height / 2;
  const tcx = targetBox.x + targetBox.width / 2;
  const tcy = targetBox.y + targetBox.height / 2;

  const dx = tcx - scx;
  const dy = tcy - scy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { sourcePosition: 'right', targetPosition: 'left' }
      : { sourcePosition: 'left', targetPosition: 'right' };
  } else {
    return dy >= 0
      ? { sourcePosition: 'bottom', targetPosition: 'top' }
      : { sourcePosition: 'top', targetPosition: 'bottom' };
  }
}
