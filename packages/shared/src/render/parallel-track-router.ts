import { getBorderAnchorWorldPoint } from '../border-anchor.js';
import { isBraceEdge, isStraightEdge } from '../edge-routing.js';
import { resolveNodeWorldBoxes, type NodeWorldBox } from '../edge-port-allocator.js';
import type { FlowEdge, FlowNode, XYPosition } from '../types.js';
import { CORRIDOR_EDGE_MARGIN, PARALLEL_TRACK_SPACING } from './constants.js';

export interface OrthoSegment {
  axis: 'h' | 'v';
  coord: number;
  minT: number;
  maxT: number;
}

export function extractOrthoSegment(a: XYPosition, b: XYPosition, minLen = 0.5): OrthoSegment | null {
  if (Math.abs(a.y - b.y) < 0.5 && Math.abs(a.x - b.x) >= minLen) {
    return {
      axis: 'h',
      coord: (a.y + b.y) / 2,
      minT: Math.min(a.x, b.x),
      maxT: Math.max(a.x, b.x),
    };
  }
  if (Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) >= minLen) {
    return {
      axis: 'v',
      coord: (a.x + b.x) / 2,
      minT: Math.min(a.y, b.y),
      maxT: Math.max(a.y, b.y),
    };
  }
  return null;
}

export function hasParallelTrackConflict(
  seg: OrthoSegment,
  others: readonly OrthoSegment[],
  minSpacing: number,
  overlapTol = 4,
): boolean {
  return others.some(
    (o) =>
      o.axis === seg.axis &&
      Math.abs(o.coord - seg.coord) < minSpacing &&
      Math.max(o.minT, seg.minT) < Math.min(o.maxT, seg.maxT) + overlapTol,
  );
}

export function computeCorridorBudget(
  edgeCount: number,
  maxLabelSpan: number,
  baseGap: number,
  trackSpacing = PARALLEL_TRACK_SPACING,
): number {
  const safeCount = Math.max(0, Math.floor(edgeCount));
  const safeLabel = Math.max(0, Math.ceil(maxLabelSpan));
  if (safeCount <= 1) return Math.max(baseGap, safeLabel);
  const trackSpan = Math.min(320, baseGap + (safeCount - 1) * trackSpacing + (safeCount >= 3 ? 12 : 0));
  return Math.max(baseGap, safeLabel, trackSpan);
}

interface TrackCandidate {
  key: string;
  edgeIdx: number;
  edgeId: string;
  axis: 'h' | 'v';
  coord: number;
  minT: number;
  maxT: number;
  sortKey: number;
  segIdx: number;
  bandMin: number;
  bandMax: number;
  canAdjust: boolean;
}

function intervalsOverlap(aMin: number, aMax: number, bMin: number, bMax: number, tol = 2): boolean {
  return Math.max(aMin, bMin) < Math.min(aMax, bMax) + tol;
}

function deriveInitialOrthogonalPoints(
  sPt: XYPosition,
  tPt: XYPosition,
  sSide: 'top' | 'right' | 'bottom' | 'left',
  tSide: 'top' | 'right' | 'bottom' | 'left',
): XYPosition[] {
  const sHoriz = sSide === 'left' || sSide === 'right';
  const tHoriz = tSide === 'left' || tSide === 'right';
  if (sHoriz && tHoriz) {
    if (Math.abs(sPt.y - tPt.y) < 0.5) return [];
    const midX = Math.round((sPt.x + tPt.x) / 2);
    return [
      { x: midX, y: sPt.y },
      { x: midX, y: tPt.y },
    ];
  }
  if (!sHoriz && !tHoriz) {
    if (Math.abs(sPt.x - tPt.x) < 0.5) return [];
    const midY = Math.round((sPt.y + tPt.y) / 2);
    return [
      { x: sPt.x, y: midY },
      { x: tPt.x, y: midY },
    ];
  }
  if (sHoriz) return [{ x: tPt.x, y: sPt.y }];
  return [{ x: sPt.x, y: tPt.y }];
}

function isSimpleStraightSideEdge(
  sPt: XYPosition,
  tPt: XYPosition,
  wps: XYPosition[],
): boolean {
  if (wps.length > 0) return false;
  return Math.abs(sPt.x - tPt.x) < 1 || Math.abs(sPt.y - tPt.y) < 1;
}

function computeClearBand(
  axis: 'h' | 'v',
  coord: number,
  minT: number,
  maxT: number,
  boxes: readonly NodeWorldBox[],
): [number, number] {
  let lo = -Infinity;
  let hi = Infinity;
  for (const box of boxes) {
    if (box.type === 'pool' || box.type === 'lane' || box.type === 'group') continue;
    if (axis === 'h') {
      if (box.x + box.width <= minT + 2 || box.x >= maxT - 2) continue;
      if (box.y + box.height <= coord + 2) lo = Math.max(lo, box.y + box.height);
      if (box.y >= coord - 2) hi = Math.min(hi, box.y);
    } else {
      if (box.y + box.height <= minT + 2 || box.y >= maxT - 2) continue;
      if (box.x + box.width <= coord + 2) lo = Math.max(lo, box.x + box.width);
      if (box.x >= coord - 2) hi = Math.min(hi, box.x);
    }
  }
  return [lo, hi];
}

function buildCandidate(
  edgeIdx: number,
  edgeId: string,
  segIdx: number,
  seg: OrthoSegment,
  sPt: XYPosition,
  tPt: XYPosition,
  allBoxes: readonly NodeWorldBox[],
  isSameSideLoop: boolean,
  canAdjust: boolean,
): TrackCandidate {
  const isH = seg.axis === 'h';
  const sC = isH ? sPt.y : sPt.x;
  const tC = isH ? tPt.y : tPt.x;
  const sT = isH ? sPt.x : sPt.y;
  const tT = isH ? tPt.x : tPt.y;
  const betweenEnds = !isSameSideLoop && seg.coord > Math.min(sC, tC) + 2 && seg.coord < Math.max(sC, tC) - 2;
  const [obsMin, obsMax] = computeClearBand(seg.axis, seg.coord, seg.minT, seg.maxT, allBoxes);
  const sBandMin = betweenEnds ? Math.min(sC, tC) + 6 : -Infinity;
  const sBandMax = betweenEnds ? Math.max(sC, tC) - 6 : Infinity;
  const bandMin = Math.max(sBandMin, obsMin);
  const bandMax = Math.min(sBandMax, obsMax);
  const validBand = bandMax >= bandMin;
  return {
    key: `${edgeIdx}:${segIdx}`,
    edgeIdx,
    edgeId,
    axis: seg.axis,
    coord: seg.coord,
    minT: seg.minT,
    maxT: seg.maxT,
    sortKey: (tT - sT) * 0.01 + Math.min(sT, tT),
    segIdx,
    bandMin: validBand ? bandMin : sBandMin,
    bandMax: validBand ? bandMax : sBandMax,
    canAdjust,
  };
}

function groupByOverlapAndAssign(
  items: TrackCandidate[],
  trackSpacing: number,
  margin: number,
): Map<string, number> {
  const adjusted = new Map<string, number>();
  if (items.length < 2) return adjusted;

  const sorted = [...items].sort((a, b) => a.coord - b.coord || a.minT - b.minT);
  const clusters: TrackCandidate[][] = [];
  for (const item of sorted) {
    let matched: TrackCandidate[] | null = null;
    for (const cluster of clusters) {
      const closeEnough = cluster.some(
        (other) =>
          Math.abs(other.coord - item.coord) < trackSpacing - 1 &&
          intervalsOverlap(other.minT, other.maxT, item.minT, item.maxT, 4),
      );
      if (closeEnough) {
        matched = cluster;
        break;
      }
    }
    if (matched) matched.push(item);
    else clusters.push([item]);
  }

  for (const cluster of clusters) {
    if (cluster.length < 2) continue;
    if (new Set(cluster.map((c) => c.edgeIdx)).size < 2) continue;
    cluster.sort((a, b) => a.sortKey - b.sortKey || a.edgeId.localeCompare(b.edgeId) || a.segIdx - b.segIdx);
    const adjustable = cluster.filter((c) => c.canAdjust);
    if (adjustable.length === 0) continue;

    const fixedCoords = cluster.filter((c) => !c.canAdjust).map((c) => c.coord);
    const anchorCoord = cluster.reduce((acc, c) => acc + c.coord, 0) / cluster.length;
    const rawMin = Math.max(...cluster.map((c) => c.bandMin));
    const rawMax = Math.min(...cluster.map((c) => c.bandMax));
    const hasMin = Number.isFinite(rawMin);
    const hasMax = Number.isFinite(rawMax);
    const padSpan = (cluster.length + 2) * trackSpacing;

    let usableMin: number;
    let usableMax: number;
    if (hasMin && hasMax) {
      const rawSpan = Math.max(0, rawMax - rawMin);
      const effMargin = Math.min(margin, Math.max(4, rawSpan * 0.15));
      usableMin = rawMin + effMargin;
      usableMax = rawMax - effMargin;
      if (usableMax < usableMin) {
        const mid = (rawMin + rawMax) / 2;
        usableMin = mid;
        usableMax = mid;
      }
    } else if (hasMin) {
      usableMin = rawMin + margin;
      usableMax = Math.max(anchorCoord, usableMin) + padSpan;
    } else if (hasMax) {
      usableMax = rawMax - margin;
      usableMin = Math.min(anchorCoord, usableMax) - padSpan;
    } else {
      usableMin = anchorCoord - padSpan;
      usableMax = anchorCoord + padSpan;
    }

    const k = adjustable.length;
    const avail = Math.max(0, usableMax - usableMin);
    const step = k > 1 ? Math.min(trackSpacing, avail > 0 ? avail / (k - 1) : 0) : trackSpacing;
    const totalSpan = step * (k - 1);
    let startCoord = anchorCoord - totalSpan / 2;
    if (startCoord < usableMin) startCoord = usableMin;
    if (startCoord + totalSpan > usableMax) startCoord = Math.max(usableMin, usableMax - totalSpan);

    const occupied: number[] = [...fixedCoords];
    const minSep = Math.min(trackSpacing - 2, Math.max(4, step - 1));
    const isClear = (c: number) =>
      c >= usableMin - 0.5 && c <= usableMax + 0.5 && occupied.every((oc) => Math.abs(oc - c) >= minSep);

    adjustable.forEach((cand, idx) => {
      const ideal = Math.round(Math.min(usableMax, Math.max(usableMin, startCoord + idx * step)));
      let chosen: number | undefined;
      if (isClear(ideal)) {
        chosen = ideal;
      } else {
        const stepCands = step < trackSpacing && step >= 6 ? [trackSpacing, Math.round(step)] : [trackSpacing];
        outer: for (let d = 1; d <= 16; d++) {
          for (const s of stepCands) {
            for (const dir of [1, -1] as const) {
              const probe = Math.round(ideal + dir * d * s);
              if (isClear(probe)) {
                chosen = probe;
                break outer;
              }
            }
          }
        }
      }
      if (chosen === undefined) {
        let best = ideal;
        let bestDist = -1;
        const samples = Math.max(12, Math.ceil(avail / 2));
        for (let i = 0; i <= samples; i++) {
          const probe = Math.round(usableMin + (avail * i) / Math.max(1, samples));
          const minDist = occupied.length > 0 ? Math.min(...occupied.map((oc) => Math.abs(oc - probe))) : Infinity;
          if (minDist > bestDist || (minDist === bestDist && Math.abs(probe - ideal) < Math.abs(best - ideal))) {
            bestDist = minDist;
            best = probe;
          }
        }
        chosen = best;
      }
      occupied.push(chosen);
      adjusted.set(cand.key, chosen);
    });
  }

  return adjusted;
}

export function assignParallelEdgeTracks(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  opts?: {
    flowDirection?: 'DOWN' | 'RIGHT';
    fixedEdgeIds?: ReadonlySet<string>;
    trackSpacing?: number;
  },
): FlowEdge[] {
  if (edges.length < 2) return [...edges];
  const trackSpacing = opts?.trackSpacing ?? PARALLEL_TRACK_SPACING;
  const fixedEdgeIds = opts?.fixedEdgeIds;
  const boxes = resolveNodeWorldBoxes(nodes);
  const allBoxes = [...boxes.values()];
  const isRight = opts?.flowDirection === 'RIGHT';

  const hCandidates: TrackCandidate[] = [];
  const vCandidates: TrackCandidate[] = [];
  const ptsByEdgeIdx = new Map<number, XYPosition[]>();

  edges.forEach((edge, edgeIdx) => {
    if (isStraightEdge(edge) || isBraceEdge(edge)) return;
    const kind = typeof edge.data?.kind === 'string' ? edge.data.kind : undefined;
    if (kind === 'annotate') return;

    const sBox = boxes.get(edge.source);
    const tBox = boxes.get(edge.target);
    if (!sBox || !tBox) return;

    const defaultSourceSide = isRight ? 'right' : 'bottom';
    const defaultTargetSide = isRight ? 'left' : 'top';
    const sPt = getBorderAnchorWorldPoint(sBox, edge.sourceHandle, defaultSourceSide, sBox.type);
    const tPt = getBorderAnchorWorldPoint(tBox, edge.targetHandle, defaultTargetSide, tBox.type);

    const existingWps = Array.isArray(edge.data?.waypoints) ? edge.data!.waypoints.map((p) => ({ x: p.x, y: p.y })) : [];
    const baseWps =
      existingWps.length > 0
        ? existingWps
        : deriveInitialOrthogonalPoints(sPt, tPt, sPt.side, tPt.side);

    if (isSimpleStraightSideEdge(sPt, tPt, baseWps)) return;
    if (baseWps.length < 2) return;

    const pts = [{ x: sPt.x, y: sPt.y }, ...baseWps, { x: tPt.x, y: tPt.y }];
    ptsByEdgeIdx.set(edgeIdx, pts);
    const canAdjust = !(fixedEdgeIds?.has(edge.id) || edge.data?.manualRoute === true);
    const isSameSideLoop = sPt.side === tPt.side;

    for (let segIdx = 1; segIdx <= pts.length - 3; segIdx++) {
      const seg = extractOrthoSegment(pts[segIdx], pts[segIdx + 1], 0.5);
      if (!seg) continue;
      const cand = buildCandidate(edgeIdx, edge.id, segIdx, seg, sPt, tPt, allBoxes, isSameSideLoop, canAdjust);
      if (seg.axis === 'h') hCandidates.push(cand);
      else vCandidates.push(cand);
    }
  });

  const hAdjusted = groupByOverlapAndAssign(hCandidates, trackSpacing, CORRIDOR_EDGE_MARGIN);
  const vAdjusted = groupByOverlapAndAssign(vCandidates, trackSpacing, CORRIDOR_EDGE_MARGIN);

  if (hAdjusted.size === 0 && vAdjusted.size === 0) return [...edges];

  const updatesByEdgeIdx = new Map<number, Array<{ segIdx: number; axis: 'h' | 'v'; newCoord: number }>>();
  const collect = (cands: TrackCandidate[], map: Map<string, number>) => {
    for (const c of cands) {
      const newCoord = map.get(c.key);
      if (newCoord === undefined) continue;
      const list = updatesByEdgeIdx.get(c.edgeIdx) ?? [];
      list.push({ segIdx: c.segIdx, axis: c.axis, newCoord });
      updatesByEdgeIdx.set(c.edgeIdx, list);
    }
  };
  collect(hCandidates, hAdjusted);
  collect(vCandidates, vAdjusted);

  return edges.map((edge, idx) => {
    const updates = updatesByEdgeIdx.get(idx);
    const basePts = ptsByEdgeIdx.get(idx);
    if (!updates || !basePts) return edge;
    const nextPts = basePts.map((p) => ({ x: p.x, y: p.y }));
    for (const u of updates) {
      if (u.axis === 'h') {
        nextPts[u.segIdx].y = u.newCoord;
        nextPts[u.segIdx + 1].y = u.newCoord;
      } else {
        nextPts[u.segIdx].x = u.newCoord;
        nextPts[u.segIdx + 1].x = u.newCoord;
      }
    }
    return {
      ...edge,
      data: {
        ...(edge.data ?? {}),
        waypoints: nextPts.slice(1, -1),
      },
    };
  });
}
