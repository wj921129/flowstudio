import { ANNOT_GAP, BRANCH_GAP, LOOP_SIDE, MAIN_GAP, PARALLEL_TRACK_SPACING, REG_LANE_STEP, WIDE_FAN_BRACE_THRESHOLD } from './constants.js';
import { computeEdgeLabelGapRequirement } from '../edge-label-layout.js';
import { computeCorridorBudget } from './parallel-track-router.js';
import { analyzeGraphTopology } from './topology.js';
import type { RenderFixed } from './types.js';
import type { XYPosition } from '../types.js';

export interface CircuitLayoutInputNode {
  id: string;
  width: number;
  height: number;
  type?: string;
  label?: string;
  role?: string;
  attachTo?: string;
  earlyExit?: boolean;
  fixed?: RenderFixed;
}

export interface CircuitLayoutInputEdge {
  from: string;
  to: string;
  kind?: string;
  label?: string;
}

export interface CircuitLayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CircuitEdgePlan {
  sourceHandle: 'top' | 'right' | 'bottom' | 'left';
  targetHandle: 'top' | 'right' | 'bottom' | 'left';
  routingType: 'orthogonal' | 'straight' | 'brace';
  waypoints?: XYPosition[];
}

export interface CircuitLayoutResult {
  positions: Map<string, CircuitLayoutBox>;
  edgePlans: Map<string, CircuitEdgePlan>;
  backEdgeKeys: Set<string>;
  formattedLabels: Map<string, string>;
  warnings: string[];
}

interface LayoutBox {
  width: number;
  height: number;
  axisOffset: number;
  placements: Map<string, CircuitLayoutBox>;
}

const NORMAL_EXIT_RE = /成功|完成|归档|结束|通过|放行|提交|ok|success|done|complete|finish|pass/i;
const EARLY_EXIT_RE = /失败|异常|驳回|报错|拒绝|拦截|超时|非法|跳过|缺口|终止|熔断|降级|限额|退出|不通过|未授权|不足|throw|error|fail|reject|abort|denied|invalid/i;
const V_EXIT = '__V_EXIT__';

function computeFanGap(branchCount: number, spanWidth: number, baseGap: number, maxLabelSpan = 0): number {
  const corridor = computeCorridorBudget(branchCount, maxLabelSpan, baseGap, PARALLEL_TRACK_SPACING);
  if (branchCount < WIDE_FAN_BRACE_THRESHOLD) return corridor;
  const countGap = baseGap + 24 + (branchCount - WIDE_FAN_BRACE_THRESHOLD) * 16;
  const spanGap = baseGap + Math.round(Math.max(0, spanWidth - 560) * 0.06);
  return Math.min(240, Math.max(corridor, countGap, spanGap));
}

function flipSide(side: 'top' | 'right' | 'bottom' | 'left'): 'top' | 'right' | 'bottom' | 'left' {
  if (side === 'top') return 'left';
  if (side === 'bottom') return 'right';
  if (side === 'left') return 'top';
  return 'bottom';
}

function computeFanBusY(idx: number, total: number, aBottom: number, bTop: number): number {
  const bandGap = Math.max(20, bTop - aBottom);
  const step = total > 1 ? Math.min(PARALLEL_TRACK_SPACING, Math.max(10, (bandGap - 20) / (total - 1))) : 0;
  const startY = aBottom + (bandGap - step * (total - 1)) / 2;
  return Math.round(startY + idx * step);
}

function boxesOverlap(a: CircuitLayoutBox, b: CircuitLayoutBox, gap = 0): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

function translateBox(box: LayoutBox, dx: number, dy: number): Map<string, CircuitLayoutBox> {
  const out = new Map<string, CircuitLayoutBox>();
  for (const [id, p] of box.placements) {
    out.set(id, { x: p.x + dx, y: p.y + dy, width: p.width, height: p.height });
  }
  return out;
}

function mergeBoxPlacements(target: Map<string, CircuitLayoutBox>, box: LayoutBox, dx: number, dy: number): void {
  for (const [id, p] of box.placements) {
    target.set(id, { x: p.x + dx, y: p.y + dy, width: p.width, height: p.height });
  }
}

function normalizeBox(placements: Map<string, CircuitLayoutBox>, rawAxis: number): LayoutBox {
  if (placements.size === 0) return { width: 0, height: 0, axisOffset: 0, placements };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of placements.values()) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x + p.width);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y + p.height);
  }
  const shifted = new Map<string, CircuitLayoutBox>();
  for (const [id, p] of placements) {
    shifted.set(id, { x: p.x - minX, y: p.y - minY, width: p.width, height: p.height });
  }
  return {
    width: maxX - minX,
    height: maxY - minY,
    axisOffset: rawAxis - minX,
    placements: shifted,
  };
}

function canReachWithout(
  adj: Map<string, Array<{ to: string; kind: string }>>,
  from: string,
  target: string,
  skipKind: string,
): boolean {
  const seen = new Set<string>([from]);
  const stack: string[] = [];
  for (const e of adj.get(from) ?? []) {
    if (e.to === target && e.kind === skipKind) continue;
    if (e.to === target) return true;
    seen.add(e.to);
    stack.push(e.to);
  }
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const e of adj.get(cur) ?? []) {
      if (e.to === target) return true;
      if (!seen.has(e.to)) {
        seen.add(e.to);
        stack.push(e.to);
      }
    }
  }
  return false;
}

function computeIpdom(
  subset: ReadonlySet<string>,
  adj: ReadonlyMap<string, string[]>,
  exitNodes: readonly string[],
): Map<string, string> {
  const preds = new Map<string, string[]>();
  for (const id of subset) preds.set(id, [...(adj.get(id) ?? [])].filter((t) => subset.has(t)));
  preds.set(V_EXIT, []);
  for (const t of exitNodes) {
    if (subset.has(t)) preds.get(t)!.push(V_EXIT);
  }
  const revAdj = new Map<string, string[]>();
  for (const id of [V_EXIT, ...subset]) revAdj.set(id, []);
  for (const [u, succs] of preds) {
    for (const v of succs) revAdj.get(v)?.push(u);
  }

  const postorder: string[] = [];
  const visited = new Set<string>();
  const dfs = (u: string) => {
    visited.add(u);
    for (const v of revAdj.get(u) ?? []) {
      if (!visited.has(v)) dfs(v);
    }
    postorder.push(u);
  };
  dfs(V_EXIT);

  const poNum = new Map<string, number>();
  postorder.forEach((id, idx) => poNum.set(id, idx));
  const idom = new Map<string, string>();
  idom.set(V_EXIT, V_EXIT);

  const intersect = (b1: string, b2: string): string => {
    let f1 = b1;
    let f2 = b2;
    while (f1 !== f2) {
      while ((poNum.get(f1) ?? -1) < (poNum.get(f2) ?? -1)) {
        const next = idom.get(f1);
        if (!next || next === f1) return V_EXIT;
        f1 = next;
      }
      while ((poNum.get(f2) ?? -1) < (poNum.get(f1) ?? -1)) {
        const next = idom.get(f2);
        if (!next || next === f2) return V_EXIT;
        f2 = next;
      }
    }
    return f1;
  };

  let changed = true;
  while (changed) {
    changed = false;
    for (let i = postorder.length - 2; i >= 0; i--) {
      const b = postorder[i];
      const succs = (preds.get(b) ?? []).filter((p) => idom.has(p));
      if (succs.length === 0) continue;
      let newIdom = succs[0];
      for (let j = 1; j < succs.length; j++) {
        newIdom = intersect(succs[j], newIdom);
      }
      if (idom.get(b) !== newIdom) {
        idom.set(b, newIdom);
        changed = true;
      }
    }
  }
  return idom;
}

export function layoutCircuitFlowGraph(
  nodes: readonly CircuitLayoutInputNode[],
  edges: readonly CircuitLayoutInputEdge[],
  opts?: {
    direction?: 'DOWN' | 'RIGHT';
    edgeRouting?: 'orthogonal' | 'straight' | 'brace';
    adaptiveEdgeLabels?: boolean;
    origin?: XYPosition;
    mainGap?: number;
    sideGap?: number;
    annotGap?: number;
    externalExitIds?: ReadonlySet<string>;
  },
): CircuitLayoutResult {
  const isRight = opts?.direction === 'RIGHT';
  const routingMode = opts?.edgeRouting ?? 'orthogonal';
  const adaptiveEdgeLabels = opts?.adaptiveEdgeLabels !== false;
  const rawOrigin = opts?.origin ?? { x: 50, y: 50 };
  const origin = isRight ? { x: rawOrigin.y, y: rawOrigin.x } : rawOrigin;
  const mainGap = opts?.mainGap ?? MAIN_GAP;
  const sideGap = opts?.sideGap ?? Math.max(56, BRANCH_GAP - 20);
  const annotGap = opts?.annotGap ?? BRANCH_GAP;

  const formattedLabels = new Map<string, string>();
  const crossFormattedLabels = new Map<string, string>();
  const mainLabelGapByPair = new Map<string, number>();
  const crossLabelGapByPair = new Map<string, number>();
  const pairEdgeCount = new Map<string, number>();
  const undirectedPairCount = new Map<string, number>();
  const mainAxis: 'vertical' | 'horizontal' = isRight ? 'horizontal' : 'vertical';
  const crossAxis: 'vertical' | 'horizontal' = isRight ? 'vertical' : 'horizontal';

  for (const e of edges) {
    const kind = e.kind ?? 'next';
    const key = `${e.from}|${e.to}|${kind}`;
    const pair = `${e.from}->${e.to}`;
    const uPair = e.from < e.to ? `${e.from}<->${e.to}` : `${e.to}<->${e.from}`;
    if (kind !== 'annotate') {
      pairEdgeCount.set(pair, (pairEdgeCount.get(pair) ?? 0) + 1);
      undirectedPairCount.set(uPair, (undirectedPairCount.get(uPair) ?? 0) + 1);
    }
    if (!e.label) continue;
    if (adaptiveEdgeLabels) {
      const mReq = computeEdgeLabelGapRequirement(e.label, mainAxis);
      const cReq = computeEdgeLabelGapRequirement(e.label, crossAxis);
      formattedLabels.set(key, mReq.text);
      crossFormattedLabels.set(key, cReq.text);
      mainLabelGapByPair.set(pair, Math.max(mainLabelGapByPair.get(pair) ?? 0, mReq.requiredSpan));
      crossLabelGapByPair.set(pair, Math.max(crossLabelGapByPair.get(pair) ?? 0, cReq.requiredSpan));
    } else {
      formattedLabels.set(key, e.label);
    }
  }

  const getMainEdgeGap = (from: string, to: string, countOverride?: number): number => {
    const pair = `${from}->${to}`;
    const uPair = from < to ? `${from}<->${to}` : `${to}<->${from}`;
    const count = countOverride ?? Math.max(pairEdgeCount.get(pair) ?? 1, undirectedPairCount.get(uPair) ?? 1);
    const labelSpan = mainLabelGapByPair.get(pair) ?? 0;
    return computeCorridorBudget(count, labelSpan, mainGap, PARALLEL_TRACK_SPACING);
  };

  const getSideEdgeGap = (from: string, to: string): number => {
    const pair = `${from}->${to}`;
    const labelSpan = crossLabelGapByPair.get(pair) ?? 0;
    return Math.max(sideGap, labelSpan);
  };

  const getMaxGroupLabelSpan = (from: string, targets: readonly string[]): number => {
    let maxSpan = 0;
    for (const t of targets) {
      maxSpan = Math.max(maxSpan, mainLabelGapByPair.get(`${from}->${t}`) ?? 0);
    }
    return maxSpan;
  };

  const getMaxInLabelSpan = (sources: readonly string[], to: string): number => {
    let maxSpan = 0;
    for (const s of sources) {
      maxSpan = Math.max(maxSpan, mainLabelGapByPair.get(`${s}->${to}`) ?? 0);
    }
    return maxSpan;
  };

  const logicalNodes: CircuitLayoutInputNode[] = nodes.map((n) => ({
    ...n,
    width: isRight ? n.height : n.width,
    height: isRight ? n.width : n.height,
    fixed: n.fixed
      ? {
          position: isRight ? { x: n.fixed.position.y, y: n.fixed.position.x } : { ...n.fixed.position },
          width: isRight ? n.fixed.height : n.fixed.width,
          height: isRight ? n.fixed.width : n.fixed.height,
        }
      : undefined,
  }));

  const topo = analyzeGraphTopology(logicalNodes, edges);
  const warnings: string[] = [];
  if (topo.backEdgeKeys.size > 0) {
    warnings.push(`circuit-flow 检测到 ${topo.backEdgeKeys.size} 条未标 loop 的暗环，已破环并保留回归边`);
  }

  const nodeById = new Map(logicalNodes.map((n) => [n.id, n]));
  const bypassEdgeKeys = new Set<string>();
  for (const e of topo.rawForwardEdges) {
    const key = `${e.from}|${e.to}|${e.kind}`;
    if (topo.backEdgeKeys.has(key)) continue;
    if (e.kind === 'jump' && canReachWithout(topo.adj, e.from, e.to, 'jump')) {
      bypassEdgeKeys.add(key);
    }
  }

  const cfAdj = new Map<string, string[]>();
  const cfParents = new Map<string, string[]>();
  const cfEdgeKind = new Map<string, string>();
  for (const n of topo.bizNodes) {
    cfAdj.set(n.id, []);
    cfParents.set(n.id, []);
  }
  const seenCf = new Set<string>();
  for (const e of topo.rawForwardEdges) {
    const key = `${e.from}|${e.to}|${e.kind}`;
    if (topo.backEdgeKeys.has(key) || bypassEdgeKeys.has(key)) continue;
    const pair = `${e.from}->${e.to}`;
    if (seenCf.has(pair)) continue;
    seenCf.add(pair);
    cfAdj.get(e.from)!.push(e.to);
    cfParents.get(e.to)!.push(e.from);
    cfEdgeKind.set(pair, e.kind);
  }

  const backSourceIds = new Set<string>();
  for (const e of topo.explicitLoopEdges) backSourceIds.add(e.from);
  for (const key of topo.backEdgeKeys) {
    const [from] = key.split('|');
    if (from) backSourceIds.add(from);
  }

  const compResults: Array<Map<string, CircuitLayoutBox>> = [];
  const globalPlaced = new Set<string>();

  for (const comp of topo.components) {
    const compSet = new Set(comp.nodeIds);
    const leaves = comp.nodeIds.filter((id) => (cfAdj.get(id)?.length ?? 0) === 0);
    const normalTerminals: string[] = [];
    const loopTails = new Set<string>();
    const earlyExits = new Set<string>();

    for (const id of leaves) {
      const n = nodeById.get(id)!;
      if (backSourceIds.has(id)) {
        loopTails.add(id);
      } else if (n.earlyExit === true) {
        earlyExits.add(id);
      } else {
        const label = n.label ?? '';
        const incPairs = (cfParents.get(id) ?? []).map((p) => cfEdgeKind.get(`${p}->${id}`));
        const allBranch = incPairs.length > 0 && incPairs.every((k) => k === 'branch');
        const isNormalLabel = NORMAL_EXIT_RE.test(label) && !EARLY_EXIT_RE.test(label);
        if (n.earlyExit !== false && !isNormalLabel && (EARLY_EXIT_RE.test(label) || /\breturn\b/i.test(label) || allBranch)) {
          earlyExits.add(id);
        } else {
          normalTerminals.push(id);
        }
      }
    }

    const nonBranchReachable = new Set<string>();
    const mainRoots = comp.nodeIds.filter((id) => (cfParents.get(id)?.length ?? 0) === 0);
    const nbQ = [...mainRoots];
    for (const r of nbQ) nonBranchReachable.add(r);
    for (let i = 0; i < nbQ.length; i++) {
      const cur = nbQ[i];
      for (const next of cfAdj.get(cur) ?? []) {
        if (cfEdgeKind.get(`${cur}->${next}`) === 'branch') continue;
        if (!nonBranchReachable.has(next)) {
          nonBranchReachable.add(next);
          nbQ.push(next);
        }
      }
    }
    const nonLoopLeaves = leaves.filter((id) => !loopTails.has(id));
    const trunkFallbackLeaves = nonLoopLeaves.filter((id) => nonBranchReachable.has(id) && nodeById.get(id)?.earlyExit !== true);
    const externalExits = comp.nodeIds.filter(
      (id) => opts?.externalExitIds?.has(id) && !earlyExits.has(id) && nodeById.get(id)?.earlyExit !== true,
    );
    const effectiveNormalTerminals = [...new Set([...normalTerminals, ...externalExits])];
    const effectiveExits =
      effectiveNormalTerminals.length > 0
        ? effectiveNormalTerminals
        : trunkFallbackLeaves.length > 0
        ? trunkFallbackLeaves
        : nonLoopLeaves.length > 0
        ? nonLoopLeaves
        : leaves;

    const reachesExit = new Set<string>();
    const revQ = [...effectiveExits];
    for (const id of revQ) reachesExit.add(id);
    for (let i = 0; i < revQ.length; i++) {
      const cur = revQ[i];
      for (const p of cfParents.get(cur) ?? []) {
        if (compSet.has(p) && !reachesExit.has(p)) {
          reachesExit.add(p);
          revQ.push(p);
        }
      }
    }

    const mainIpdom = computeIpdom(reachesExit, cfAdj, effectiveExits);
    const sideLeaves = leaves.filter((id) => !reachesExit.has(id));
    const sideSet = new Set(comp.nodeIds.filter((id) => !reachesExit.has(id)));
    const sideIpdom = sideSet.size > 0 ? computeIpdom(sideSet, cfAdj, sideLeaves) : new Map<string, string>();

    const collectReachableBefore = (startId: string, stopId: string | null): Set<string> => {
      const visited = new Set<string>();
      if (startId === stopId || globalPlaced.has(startId)) return visited;
      const stack = [startId];
      visited.add(startId);
      while (stack.length > 0) {
        const cur = stack.pop()!;
        for (const next of cfAdj.get(cur) ?? []) {
          if (next === stopId || globalPlaced.has(next)) continue;
          if (!visited.has(next)) {
            visited.add(next);
            stack.push(next);
          }
        }
      }
      return visited;
    };

    const isReachableWithin = (from: string, target: string, stopId: string | null): boolean => {
      if (from === target) return true;
      const seen = new Set<string>([from]);
      const stack = [from];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        for (const next of cfAdj.get(cur) ?? []) {
          if (next === target) return true;
          if (next === stopId || globalPlaced.has(next) || seen.has(next)) continue;
          seen.add(next);
          stack.push(next);
        }
      }
      return false;
    };

    const buildBox = (startId: string, stopId: string | null): LayoutBox => {
      const placements = new Map<string, CircuitLayoutBox>();
      const axis = 0;
      let curY = 0;
      let curId: string | null = startId;

      type WingRef = { ids: string[]; box: CircuitLayoutBox; side: 'left' | 'right' };
      const wingRefs: WingRef[] = [];

      const placeSingle = (id: string, cx: number, y: number): CircuitLayoutBox => {
        const s = nodeById.get(id)!;
        const box = { x: cx - s.width / 2, y, width: s.width, height: s.height };
        placements.set(id, box);
        globalPlaced.add(id);
        return box;
      };

      const entryCyOf = (box: LayoutBox, entryIds: string[]): number => {
        let maxCy = 0;
        for (const eid of entryIds) {
          const b = box.placements.get(eid);
          if (b) maxCy = Math.max(maxCy, b.y + b.height / 2);
        }
        return maxCy || box.height / 2;
      };

      const collidesInBand = (cand: CircuitLayoutBox): boolean => {
        for (const p of placements.values()) {
          if (
            cand.x < p.x + p.width + sideGap &&
            p.x < cand.x + cand.width + sideGap &&
            cand.y < p.y + p.height + mainGap &&
            p.y < cand.y + cand.height + mainGap
          ) {
            return true;
          }
        }
        return false;
      };

      const shiftWingGroup = (wr: WingRef, dx: number) => {
        if (Math.abs(dx) < 0.01) return;
        for (const nid of wr.ids) {
          const b = placements.get(nid);
          if (b) b.x += dx;
        }
        wr.box = { ...wr.box, x: wr.box.x + dx };
      };

      const pushWingsClearOfMain = (minMainX: number, maxMainX: number, minMainY: number, maxMainY: number) => {
        for (const wr of wingRefs) {
          if (wr.box.y + wr.box.height + mainGap <= minMainY || maxMainY + mainGap <= wr.box.y) continue;
          if (wr.side === 'right' && wr.box.x < maxMainX + sideGap) {
            shiftWingGroup(wr, maxMainX + sideGap - wr.box.x);
          } else if (wr.side === 'left' && wr.box.x + wr.box.width > minMainX - sideGap) {
            shiftWingGroup(wr, minMainX - sideGap - (wr.box.x + wr.box.width));
          }
        }
      };

      const placeSideWings = (
        hostId: string,
        uBox: CircuitLayoutBox,
        sideTargets: string[],
        bounds: { minRightX: number; maxLeftX: number; contMinX?: number; contMaxX?: number; branchStartY: number },
      ): { rightBottom: number; leftBottom: number; minLeft: number; maxRight: number } => {
        const uCenterY = uBox.y + uBox.height / 2;
        let rightBottom = uBox.y + uBox.height;
        let leftBottom = uBox.y + uBox.height;
        let minLeft = uBox.x;
        let maxRight = uBox.x + uBox.width;
        const targetsWithBox = sideTargets
          .map((st) => ({ st, box: buildBox(st, null) }))
          .filter((item) => item.box.placements.size > 0);

        targetsWithBox.forEach(({ st, box: sb }, idx) => {
          const headBox = sb.placements.get(st);
          const headCy = headBox ? headBox.y + headBox.height / 2 : sb.height / 2;
          const dy = uCenterY - headCy;
          const invadesContBand = dy + sb.height + mainGap > bounds.branchStartY;
          const wingGap = getSideEdgeGap(hostId, st);
          const useLeft = idx === 1;
          let sx: number;
          if (useLeft) {
            const baseMaxLeft = uBox.x - wingGap;
            const baseMaxRight =
              invadesContBand && bounds.contMinX !== undefined ? Math.min(baseMaxLeft, bounds.contMinX - sideGap) : baseMaxLeft;
            sx = baseMaxRight - sb.width;
            let guard = 0;
            while (guard++ < 100) {
              const cand = { x: sx, y: dy, width: sb.width, height: sb.height };
              if (!collidesInBand(cand)) break;
              sx -= sb.width + sideGap;
            }
            leftBottom = Math.max(leftBottom, dy + sb.height);
            minLeft = Math.min(minLeft, sx);
          } else {
            const baseMinRight = uBox.x + uBox.width + wingGap;
            const baseMinX =
              invadesContBand && bounds.contMaxX !== undefined ? Math.max(baseMinRight, bounds.contMaxX + sideGap) : baseMinRight;
            sx = baseMinX;
            let guard = 0;
            while (guard++ < 100) {
              const cand = { x: sx, y: dy, width: sb.width, height: sb.height };
              if (!collidesInBand(cand)) break;
              sx += sideGap;
              for (const p of placements.values()) {
                if (
                  cand.x < p.x + p.width + sideGap &&
                  p.x < cand.x + cand.width + sideGap &&
                  cand.y < p.y + p.height + mainGap &&
                  p.y < cand.y + cand.height + mainGap
                ) {
                  sx = Math.max(sx, p.x + p.width + sideGap);
                }
              }
            }
            rightBottom = Math.max(rightBottom, dy + sb.height);
            maxRight = Math.max(maxRight, sx + sb.width);
          }
          mergeBoxPlacements(placements, sb, sx, dy);
          wingRefs.push({
            ids: [...sb.placements.keys()],
            box: { x: sx, y: dy, width: sb.width, height: sb.height },
            side: useLeft ? 'left' : 'right',
          });
        });
        return { rightBottom, leftBottom, minLeft, maxRight };
      };

      let guard = 0;
      while (curId && curId !== stopId && !globalPlaced.has(curId) && guard++ < 500) {
        const curKey: string = curId;
        const uBox = placeSingle(curKey, axis, curY);
        pushWingsClearOfMain(uBox.x, uBox.x + uBox.width, uBox.y, uBox.y + uBox.height);
        const succs: string[] = (cfAdj.get(curKey) ?? []).filter((t) => !globalPlaced.has(t) || t === stopId);

        if (succs.length === 0) break;

        if (succs.length === 1) {
          const next = succs[0];
          if (next === stopId) break;
          const nextParents = (cfParents.get(next) ?? []).filter((p) => !globalPlaced.has(p));
          if (nextParents.length > 0) break;
          curY = uBox.y + uBox.height + getMainEdgeGap(curKey, next);
          curId = next;
          continue;
        }

        const rawIp: string | undefined = reachesExit.has(curKey) ? mainIpdom.get(curKey) : sideIpdom.get(curKey);
        let mergeId: string | null =
          rawIp && rawIp !== V_EXIT && rawIp !== curKey && !globalPlaced.has(rawIp) ? rawIp : null;
        if (mergeId && stopId && mergeId !== stopId && !isReachableWithin(mergeId, stopId, null)) {
          mergeId = stopId;
        }
        if (!mergeId && stopId && succs.some((t) => t === stopId || isReachableWithin(t, stopId, null))) {
          mergeId = stopId;
        }

        const uReachesExit = reachesExit.has(curKey);
        const directToMerge: string[] = succs.filter((t) => t === mergeId);
        const sideTargets: string[] = succs.filter((t) => t !== mergeId && uReachesExit && !reachesExit.has(t));
        const mainTargets: string[] = succs.filter((t) => t !== mergeId && !(uReachesExit && !reachesExit.has(t)));
        const branchStartY =
          uBox.y + uBox.height + (mainTargets.length + directToMerge.length >= 1
            ? getMainEdgeGap(curKey, mainTargets[0] ?? directToMerge[0])
            : mainGap);

        if (mainTargets.length + directToMerge.length === 1 && sideTargets.length >= 1) {
          const continuation: string = mainTargets[0] ?? directToMerge[0];
          if (continuation === stopId && directToMerge.length === 1) {
            placeSideWings(curKey, uBox, sideTargets, {
              minRightX: uBox.x + uBox.width + sideGap,
              maxLeftX: uBox.x - sideGap,
              branchStartY,
            });
            break;
          }
          if (directToMerge.length === 1 || !mergeId || mergeId === stopId || (cfAdj.get(continuation)?.length ?? 0) === 0) {
            const contNode = nodeById.get(continuation);
            const contHalf = (contNode?.width ?? uBox.width) / 2;
            placeSideWings(curKey, uBox, sideTargets, {
              minRightX: uBox.x + uBox.width + sideGap,
              maxLeftX: uBox.x - sideGap,
              contMinX: axis - contHalf,
              contMaxX: axis + contHalf,
              branchStartY,
            });
            curY = branchStartY;
            curId = continuation;
            continue;
          }
          const mb = buildBox(continuation, mergeId);
          const mbShift = mb.placements.has(continuation)
            ? axis - (mb.placements.get(continuation)!.x + mb.placements.get(continuation)!.width / 2)
            : axis - mb.axisOffset;
          const mbLeft = mb.placements.size > 0 ? mbShift : axis - uBox.width / 2;
          const mbRight = mb.placements.size > 0 ? mbShift + mb.width : axis + uBox.width / 2;
          mergeBoxPlacements(placements, mb, mbShift, branchStartY);
          pushWingsClearOfMain(mbLeft, mbRight, branchStartY, branchStartY + mb.height);
          const maxContBottom = Math.max(uBox.y + uBox.height, branchStartY + mb.height);
          const wings = placeSideWings(curKey, uBox, sideTargets, {
            minRightX: uBox.x + uBox.width + sideGap,
            maxLeftX: uBox.x - sideGap,
            contMinX: mbLeft,
            contMaxX: mbRight,
            branchStartY,
          });
          if (!globalPlaced.has(mergeId)) {
            const mergeNode = nodeById.get(mergeId)!;
            const mergeLeft = axis - mergeNode.width / 2;
            const mergeRight = axis + mergeNode.width / 2;
            const rightInvades = wings.maxRight > uBox.x + uBox.width && mergeRight > Math.max(uBox.x + uBox.width, mbRight) + sideGap - 4;
            const leftInvades = wings.minLeft < uBox.x && mergeLeft < Math.min(uBox.x, mbLeft) - sideGap + 4;
            const wingBottom = Math.max(rightInvades ? wings.rightBottom : 0, leftInvades ? wings.leftBottom : 0);
            const mergeGap = computeFanGap(
              (cfParents.get(mergeId) ?? []).length,
              mb.width,
              mainGap,
              getMaxInLabelSpan(cfParents.get(mergeId) ?? [], mergeId),
            );
            curY = Math.max(maxContBottom, wingBottom) + mergeGap;
            curId = mergeId;
            continue;
          }
          break;
        }

        if (mainTargets.length === 1 && directToMerge.length >= 1 && sideTargets.length === 0) {
          const optBox = buildBox(mainTargets[0], mergeId);
          const optX = Math.max(uBox.x + uBox.width + sideGap, axis + 80);
          mergeBoxPlacements(placements, optBox, optX, branchStartY);
          pushWingsClearOfMain(optX, optX + optBox.width, branchStartY, branchStartY + optBox.height);
          if (mergeId && mergeId !== stopId && !globalPlaced.has(mergeId)) {
            curY = Math.max(uBox.y + uBox.height, branchStartY + optBox.height) + mainGap;
            curId = mergeId;
            continue;
          }
          break;
        }

        type BranchItem =
          | { kind: 'single'; target: string; box: LayoutBox; entryIds: string[] }
          | { kind: 'group'; targets: string[]; box: LayoutBox; entryIds: string[] };

        const reachByBranch = new Map<string, Set<string>>();
        for (const bt of mainTargets) {
          reachByBranch.set(bt, collectReachableBefore(bt, mergeId));
        }

        const sharedCount = new Map<string, string[]>();
        for (const bt of mainTargets) {
          for (const nid of reachByBranch.get(bt)!) {
            const owners = sharedCount.get(nid) ?? [];
            owners.push(bt);
            sharedCount.set(nid, owners);
          }
        }

        const partialShared = [...sharedCount.entries()]
          .filter(([, owners]) => owners.length >= 2 && owners.length < mainTargets.length)
          .sort((a, b) => (topo.layerOf.get(a[0]) ?? 0) - (topo.layerOf.get(b[0]) ?? 0));

        const items: BranchItem[] = [];
        const groupedTargets = new Set<string>();
        for (const [sharedNode, owners] of partialShared) {
          if (owners.some((o) => groupedTargets.has(o)) || globalPlaced.has(sharedNode)) continue;
          const subEntries = owners.map((o) => ({ id: o, box: buildBox(o, sharedNode) }));
          const maxSubHeadCy = Math.max(...subEntries.map((sb) => entryCyOf(sb.box, [sb.id])));
          const subTotalW = subEntries.reduce((s, b) => s + b.box.width, 0) + sideGap * Math.max(0, subEntries.length - 1);
          const subPlacements = new Map<string, CircuitLayoutBox>();
          let bx = 0;
          let subMaxH = 0;
          for (const sb of subEntries) {
            const dy = maxSubHeadCy - entryCyOf(sb.box, [sb.id]);
            mergeBoxPlacements(subPlacements, sb.box, bx, dy);
            bx += sb.box.width + sideGap;
            subMaxH = Math.max(subMaxH, dy + sb.box.height);
          }
          const tailBox = buildBox(sharedNode, mergeId);
          const subGap = computeFanGap(subEntries.length, subTotalW, mainGap);
          const tailY = subMaxH + subGap;
          const tailDx = subTotalW / 2 - tailBox.axisOffset;
          mergeBoxPlacements(subPlacements, tailBox, tailDx, tailY);
          const groupBox = normalizeBox(subPlacements, subTotalW / 2);
          items.push({ kind: 'group', targets: owners, box: groupBox, entryIds: owners });
          for (const o of owners) groupedTargets.add(o);
        }

        for (const bt of mainTargets) {
          if (groupedTargets.has(bt)) continue;
          items.push({ kind: 'single', target: bt, box: buildBox(bt, mergeId), entryIds: [bt] });
        }

        let orderedItems = items.filter((it) => it.box.placements.size > 0);
        if (routingMode === 'straight' && orderedItems.length >= 3) {
          const sortedByH = [...orderedItems].sort((a, b) => a.box.height - b.box.height);
          const symmetric = new Array<BranchItem>(sortedByH.length);
          let leftIdx = Math.floor((sortedByH.length - 1) / 2);
          let rightIdx = leftIdx + 1;
          for (let i = 0; i < sortedByH.length; i++) {
            if (i % 2 === 0) {
              symmetric[leftIdx--] = sortedByH[i];
            } else {
              symmetric[rightIdx++] = sortedByH[i];
            }
          }
          orderedItems = symmetric.filter(Boolean);
        }

        const totalMainW =
          orderedItems.reduce((s, it) => s + it.box.width, 0) + sideGap * Math.max(0, orderedItems.length - 1);
        const fanOutLabelSpan = getMaxGroupLabelSpan(curKey, mainTargets);
        const fanOutGap = computeFanGap(orderedItems.length, totalMainW, mainGap, fanOutLabelSpan);
        const fanBranchStartY = uBox.y + uBox.height + fanOutGap;
        const maxHeadCy = orderedItems.length > 0 ? Math.max(...orderedItems.map((it) => entryCyOf(it.box, it.entryIds))) : 0;
        let bx = axis - totalMainW / 2;
        let maxMainBottom = uBox.y + uBox.height;
        for (const it of orderedItems) {
          const itemDx = orderedItems.length === 1 ? axis - it.box.axisOffset : bx;
          const itemDy = fanBranchStartY + (maxHeadCy - entryCyOf(it.box, it.entryIds));
          mergeBoxPlacements(placements, it.box, itemDx, itemDy);
          bx += it.box.width + sideGap;
          maxMainBottom = Math.max(maxMainBottom, itemDy + it.box.height);
        }

        const minMovedMainLeft = orderedItems.length === 1 ? axis - orderedItems[0].box.axisOffset : axis - totalMainW / 2;
        const maxMovedMainRight =
          orderedItems.length === 1 ? minMovedMainLeft + orderedItems[0].box.width : axis + totalMainW / 2;
        pushWingsClearOfMain(minMovedMainLeft, maxMovedMainRight, fanBranchStartY, maxMainBottom);

        const wings =
          sideTargets.length > 0
            ? placeSideWings(curKey, uBox, sideTargets, {
                minRightX: Math.max(uBox.x + uBox.width, maxMovedMainRight) + sideGap,
                maxLeftX: Math.min(uBox.x, minMovedMainLeft) - sideGap,
                contMinX: minMovedMainLeft,
                contMaxX: maxMovedMainRight,
                branchStartY: fanBranchStartY,
              })
            : { rightBottom: 0, leftBottom: 0, minLeft: minMovedMainLeft, maxRight: maxMovedMainRight };

        if (mergeId && mergeId !== stopId && !globalPlaced.has(mergeId)) {
          const mergeNode = nodeById.get(mergeId)!;
          const mergeLeft = axis - mergeNode.width / 2;
          const mergeRight = axis + mergeNode.width / 2;
          const rightInvades = sideTargets.length > 0 && maxMovedMainRight + sideGap < mergeRight;
          const leftInvades = sideTargets.length > 0 && mergeLeft < minMovedMainLeft - sideGap;
          const wingBottom = Math.max(rightInvades ? wings.rightBottom : 0, leftInvades ? wings.leftBottom : 0);
          const mergeParents = cfParents.get(mergeId) ?? [];
          const mergeInCount =
            orderedItems.length >= 2 ? Math.max(orderedItems.length, mergeParents.length) : 1;
          const fanInGap = computeFanGap(mergeInCount, totalMainW, mainGap, getMaxInLabelSpan(mergeParents, mergeId));
          curY = Math.max(maxMainBottom, wingBottom) + fanInGap;
          curId = mergeId;
          continue;
        }
        break;
      }

      return normalizeBox(placements, axis);
    };

    const startKey = comp.entries[0] ?? comp.nodeIds[0];
    const compPlacements = new Map<string, CircuitLayoutBox>();
    const mainBox = buildBox(startKey, null);
    mergeBoxPlacements(compPlacements, mainBox, 0, 0);

    for (const id of comp.nodeIds) {
      if (globalPlaced.has(id)) continue;
      const orphanBox = buildBox(id, null);
      if (orphanBox.placements.size === 0) continue;
      let maxCompRight = 0;
      for (const p of compPlacements.values()) maxCompRight = Math.max(maxCompRight, p.x + p.width);
      mergeBoxPlacements(compPlacements, orphanBox, maxCompRight + sideGap, 0);
    }

    compResults.push(compPlacements);
  }

  const positions = new Map<string, CircuitLayoutBox>();
  let compCursorX = origin.x;
  for (const cp of compResults) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    for (const p of cp.values()) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x + p.width);
      minY = Math.min(minY, p.y);
    }
    if (minX === Infinity) continue;
    const dx = compCursorX - minX;
    const dy = origin.y - minY;
    for (const [id, p] of cp) {
      positions.set(id, { x: p.x + dx, y: p.y + dy, width: p.width, height: p.height });
    }
    compCursorX += maxX - minX + BRANCH_GAP * 1.5;
  }

  const occupied: CircuitLayoutBox[] = [...positions.values()];
  const sortedAnnots = [...topo.annotNodes].sort((a, b) => {
    const ha = positions.get(a.attachTo!);
    const hb = positions.get(b.attachTo!);
    return (ha?.y ?? 0) - (hb?.y ?? 0) || (ha?.x ?? 0) - (hb?.x ?? 0);
  });

  for (const a of sortedAnnots) {
    const host = positions.get(a.attachTo!);
    if (!host) continue;
    const leftX = host.x - annotGap - a.width;
    const rightX = host.x + host.width + annotGap;
    const candidatesX = [leftX, rightX];
    let placed: CircuitLayoutBox | null = null;
    for (const cx of candidatesX) {
      const box = { x: cx, y: host.y + host.height / 2 - a.height / 2, width: a.width, height: a.height };
      if (!occupied.some((o) => boxesOverlap(box, o, ANNOT_GAP))) {
        placed = box;
        break;
      }
    }
    if (!placed) {
      let y = host.y;
      let guard = 0;
      while (occupied.some((o) => boxesOverlap({ x: leftX, y, width: a.width, height: a.height }, o, ANNOT_GAP)) && guard++ < 200) {
        y += a.height + ANNOT_GAP;
      }
      placed = { x: leftX, y, width: a.width, height: a.height };
    }
    positions.set(a.id, placed);
    occupied.push(placed);
  }

  if (positions.size > 0) {
    let minX = Infinity;
    let minY = Infinity;
    for (const p of positions.values()) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
    }
    const shiftX = origin.x - minX;
    const shiftY = origin.y - minY;
    if (Math.abs(shiftX) > 0.01 || Math.abs(shiftY) > 0.01) {
      for (const [id, p] of positions) {
        positions.set(id, { ...p, x: p.x + shiftX, y: p.y + shiftY });
      }
    }
  }

  const fixedBoxes: Array<{ id: string; box: CircuitLayoutBox }> = [];
  for (const n of logicalNodes) {
    if (!n.fixed) continue;
    const box = { x: n.fixed.position.x, y: n.fixed.position.y, width: n.fixed.width, height: n.fixed.height };
    positions.set(n.id, box);
    fixedBoxes.push({ id: n.id, box });
  }
  if (fixedBoxes.length > 0) {
    for (const n of logicalNodes) {
      if (n.fixed) continue;
      const box = positions.get(n.id);
      if (!box) continue;
      let y = box.y;
      let guard = 0;
      while (guard++ < 300) {
        const hit = fixedBoxes.find((f) => boxesOverlap({ ...box, y }, f.box, 4));
        if (!hit) break;
        y = hit.box.y + hit.box.height + mainGap;
      }
      if (y !== box.y) positions.set(n.id, { ...box, y });
    }
  }

  const edgePlans = new Map<string, CircuitEdgePlan>();
  const allPos = [...positions.values()];
  let loopIdx = 0;
  const leftCorridors: Array<{ yMin: number; yMax: number }> = [];
  const rightCorridors: Array<{ yMin: number; yMax: number }> = [];
  const countCorridorOverlaps = (corridors: Array<{ yMin: number; yMax: number }>, yMin: number, yMax: number) =>
    corridors.filter((c) => c.yMin <= yMax && yMin <= c.yMax).length;

  const hasObstacleBetween = (a: CircuitLayoutBox, b: CircuitLayoutBox, sourceId: string, targetId: string): boolean => {
    const cx = a.x + a.width / 2;
    const yTop = a.y + a.height;
    const yBot = b.y;
    if (yBot <= yTop + 4) return false;
    for (const [id, box] of positions) {
      if (id === sourceId || id === targetId) continue;
      if (cx > box.x - 4 && cx < box.x + box.width + 4 && box.y + box.height > yTop && box.y < yBot) return true;
    }
    return false;
  };

  const hasHorizObstacleBetween = (a: CircuitLayoutBox, b: CircuitLayoutBox, sourceId: string, targetId: string): boolean => {
    const cy = a.y + a.height / 2;
    const xLeft = Math.min(a.x + a.width, b.x + b.width);
    const xRight = Math.max(a.x, b.x);
    if (xRight <= xLeft + 4) return false;
    for (const [id, box] of positions) {
      if (id === sourceId || id === targetId) continue;
      if (cy > box.y - 4 && cy < box.y + box.height + 4 && box.x + box.width > xLeft && box.x < xRight) return true;
    }
    return false;
  };

  const countHorizObstacles = (x1: number, x2: number, y: number, sourceId: string, targetId: string): number => {
    const xMin = Math.min(x1, x2) + 2;
    const xMax = Math.max(x1, x2) - 2;
    if (xMax <= xMin) return 0;
    let hits = 0;
    for (const [id, box] of positions) {
      if (id === sourceId || id === targetId) continue;
      if (y > box.y - 6 && y < box.y + box.height + 6 && box.x + box.width > xMin && box.x < xMax) hits++;
    }
    return hits;
  };

  const fanOutCount = new Map<string, number>();
  const fanInCount = new Map<string, number>();
  for (const e of edges) {
    const kind = e.kind ?? 'next';
    const key = `${e.from}|${e.to}|${kind}`;
    if (kind === 'annotate' || kind === 'loop' || topo.backEdgeKeys.has(key) || bypassEdgeKeys.has(key)) continue;
    const a = positions.get(e.from);
    const b = positions.get(e.to);
    if (!a || !b) continue;
    const scy = a.y + a.height / 2;
    const tcy = b.y + b.height / 2;
    const sameHorizRow = Math.abs(scy - tcy) <= 2 && (b.x >= a.x + a.width - 1 || b.x + b.width <= a.x + 1);
    if (sameHorizRow || b.y < a.y + a.height) continue;
    fanOutCount.set(e.from, (fanOutCount.get(e.from) ?? 0) + 1);
    fanInCount.set(e.to, (fanInCount.get(e.to) ?? 0) + 1);
  }

  const outTrackCounter = new Map<string, number>();
  const inTrackCounter = new Map<string, number>();

  for (const e of edges) {
    const kind = e.kind ?? 'next';
    const key = `${e.from}|${e.to}|${kind}`;
    const a = positions.get(e.from);
    const b = positions.get(e.to);
    if (!a || !b) continue;

    let plan: CircuitEdgePlan;
    const isBack = kind === 'loop' || topo.backEdgeKeys.has(key);
    const isBypass = bypassEdgeKeys.has(key);
    const scx = a.x + a.width / 2;
    const scy = a.y + a.height / 2;
    const tcx = b.x + b.width / 2;
    const tcy = b.y + b.height / 2;
    const sameHorizRow = Math.abs(scy - tcy) <= 2 && (b.x >= a.x + a.width - 1 || b.x + b.width <= a.x + 1);

    if (kind === 'annotate') {
      const toLeft = b.x + b.width <= a.x + a.width / 2;
      const sourceHandle = toLeft ? 'left' : 'right';
      const targetHandle = toLeft ? 'right' : 'left';
      if (routingMode === 'straight') {
        plan = { sourceHandle, targetHandle, routingType: 'straight' };
      } else {
        const midX = toLeft ? Math.round((b.x + b.width + a.x) / 2) : Math.round((a.x + a.width + b.x) / 2);
        plan = {
          sourceHandle,
          targetHandle,
          routingType: 'orthogonal',
          waypoints: [
            { x: midX, y: a.y + a.height / 2 },
            { x: midX, y: b.y + b.height / 2 },
          ],
        };
      }
    } else if (isBack) {
      const sameBand = a.y < b.y + b.height && b.y < a.y + a.height && a.x > b.x;
      if (sameBand) {
        const riseY = Math.min(a.y, b.y) - Math.round(mainGap * 0.45);
        plan = {
          sourceHandle: 'top',
          targetHandle: 'top',
          routingType: 'orthogonal',
          waypoints: [
            { x: scx, y: riseY },
            { x: tcx, y: riseY },
          ],
        };
      } else {
        const yMin = Math.min(a.y, b.y) - 20;
        const yMax = Math.max(a.y + a.height, b.y + b.height) + 20;
        let localMaxRight = Math.max(a.x + a.width, b.x + b.width);
        for (const p of allPos) {
          if (p.y + p.height >= yMin && p.y <= yMax) localMaxRight = Math.max(localMaxRight, p.x + p.width);
        }
        const corridorX = localMaxRight + LOOP_SIDE + loopIdx++ * REG_LANE_STEP;
        plan = {
          sourceHandle: 'right',
          targetHandle: 'right',
          routingType: 'orthogonal',
          waypoints: [
            { x: corridorX, y: a.y + a.height / 2 },
            { x: corridorX, y: b.y + b.height / 2 },
          ],
        };
      }
    } else if (isBypass) {
      const blockedStraight = Math.abs(scx - tcx) < 24 && hasObstacleBetween(a, b, e.from, e.to);
      if ((routingMode === 'straight' || routingMode === 'brace') && !blockedStraight) {
        plan = { sourceHandle: 'bottom', targetHandle: 'top', routingType: routingMode };
      } else {
        const isCoaxial = Math.abs(tcx - scx) <= 16;
        const yMin = Math.min(a.y, b.y) - 20;
        const yMax = Math.max(a.y + a.height, b.y + b.height) + 20;
        let localMinLeft = Math.min(a.x, b.x);
        let localMaxRight = Math.max(a.x + a.width, b.x + b.width);
        for (const p of allPos) {
          if (p.y + p.height >= yMin && p.y <= yMax) {
            localMinLeft = Math.min(localMinLeft, p.x);
            localMaxRight = Math.max(localMaxRight, p.x + p.width);
          }
        }
        const leftLaneIdx = countCorridorOverlaps(leftCorridors, yMin, yMax);
        const rightLaneIdx = countCorridorOverlaps(rightCorridors, yMin, yMax);
        const leftX = localMinLeft - LOOP_SIDE - leftLaneIdx * REG_LANE_STEP;
        const rightX = localMaxRight + LOOP_SIDE + rightLaneIdx * REG_LANE_STEP;
        const makeCandidate = (side: 'left' | 'right', cx: number) => {
          const anchorAx = side === 'left' ? a.x : a.x + a.width;
          const anchorBx = side === 'left' ? b.x : b.x + b.width;
          const crossings =
            countHorizObstacles(anchorAx, cx, scy, e.from, e.to) +
            countHorizObstacles(anchorBx, cx, tcy, e.from, e.to);
          const dist = Math.abs(anchorAx - cx) + Math.abs(scy - tcy) + Math.abs(cx - anchorBx);
          const sideBias = isCoaxial
            ? 0
            : tcx < scx - 16 ? (side === 'left' ? 0 : 120) : side === 'right' ? 0 : 120;
          return { side, cx, crossings, score: crossings * 10000 + dist + sideBias };
        };
        const leftCand = makeCandidate('left', leftX);
        const rightCand = makeCandidate('right', rightX);
        const chosen = leftCand.score <= rightCand.score ? leftCand : rightCand;
        if (!isCoaxial && chosen.crossings > 0 && b.y >= a.y + a.height) {
          const directSide: 'left' | 'right' = tcx < scx ? 'left' : 'right';
          const directAx = directSide === 'left' ? a.x : a.x + a.width;
          const approachY = b.y - Math.min(28, Math.round(mainGap * 0.45));
          const topHits =
            countHorizObstacles(directAx, tcx, scy, e.from, e.to) +
            countHorizObstacles(directAx, tcx, approachY, e.from, e.to);
          if (topHits === 0) {
            plan = {
              sourceHandle: directSide,
              targetHandle: 'top',
              routingType: 'orthogonal',
              waypoints: [
                { x: tcx, y: scy },
                { x: tcx, y: approachY },
              ],
            };
          } else {
            if (chosen.side === 'left') leftCorridors.push({ yMin, yMax });
            else rightCorridors.push({ yMin, yMax });
            plan = {
              sourceHandle: chosen.side,
              targetHandle: chosen.side,
              routingType: 'orthogonal',
              waypoints: [
                { x: chosen.cx, y: scy },
                { x: chosen.cx, y: tcy },
              ],
            };
          }
        } else {
          if (chosen.side === 'left') leftCorridors.push({ yMin, yMax });
          else rightCorridors.push({ yMin, yMax });
          plan = {
            sourceHandle: chosen.side,
            targetHandle: chosen.side,
            routingType: 'orthogonal',
            waypoints: [
              { x: chosen.cx, y: scy },
              { x: chosen.cx, y: tcy },
            ],
          };
        }
      }
    } else if (sameHorizRow) {
      const sideLabel = crossFormattedLabels.get(key);
      if (sideLabel !== undefined) formattedLabels.set(key, sideLabel);
      const toRight = b.x >= a.x + a.width - 1;
      if (hasHorizObstacleBetween(a, b, e.from, e.to)) {
        const riseY = Math.min(a.y, b.y) - Math.round(mainGap * 0.45);
        const isDirect = routingMode === 'straight' || routingMode === 'brace';
        plan = {
          sourceHandle: 'top',
          targetHandle: 'top',
          routingType: isDirect ? routingMode : 'orthogonal',
          ...(isDirect
            ? {}
            : {
                waypoints: [
                  { x: scx, y: riseY },
                  { x: tcx, y: riseY },
                ],
              }),
        };
      } else {
        plan = {
          sourceHandle: toRight ? 'right' : 'left',
          targetHandle: toRight ? 'left' : 'right',
          routingType: 'straight',
        };
      }
    } else if (routingMode === 'straight' || routingMode === 'brace') {
      plan = { sourceHandle: 'bottom', targetHandle: 'top', routingType: routingMode };
    } else {
      const outDeg = (cfAdj.get(e.from) ?? []).length;
      const inDeg = (cfParents.get(e.to) ?? []).length;
      const isWideFan =
        b.y >= a.y + a.height &&
        ((fanOutCount.get(e.from) ?? 0) >= WIDE_FAN_BRACE_THRESHOLD || (fanInCount.get(e.to) ?? 0) >= WIDE_FAN_BRACE_THRESHOLD);
      const axisBlocked = Math.abs(scx - tcx) <= 2 && hasObstacleBetween(a, b, e.from, e.to);
      if (isWideFan && !axisBlocked) {
        plan = { sourceHandle: 'bottom', targetHandle: 'top', routingType: 'brace' };
      } else if (Math.abs(scx - tcx) <= 2 && b.y >= a.y + a.height) {
        if (axisBlocked) {
          const corridorX = Math.min(a.x, b.x) - LOOP_SIDE;
          plan = {
            sourceHandle: 'left',
            targetHandle: 'left',
            routingType: 'orthogonal',
            waypoints: [
              { x: corridorX, y: a.y + a.height / 2 },
              { x: corridorX, y: b.y + b.height / 2 },
            ],
          };
        } else {
          plan = { sourceHandle: 'bottom', targetHandle: 'top', routingType: 'orthogonal' };
        }
      } else if (outDeg >= 2 && b.y >= a.y + a.height) {
        const idx = outTrackCounter.get(e.from) ?? 0;
        outTrackCounter.set(e.from, idx + 1);
        const busY = computeFanBusY(idx, Math.max(1, fanOutCount.get(e.from) ?? outDeg), a.y + a.height, b.y);
        plan = {
          sourceHandle: 'bottom',
          targetHandle: 'top',
          routingType: 'orthogonal',
          waypoints: [
            { x: scx, y: busY },
            { x: tcx, y: busY },
          ],
        };
      } else if (inDeg >= 2 && b.y >= a.y + a.height) {
        const idx = inTrackCounter.get(e.to) ?? 0;
        inTrackCounter.set(e.to, idx + 1);
        const busY = computeFanBusY(idx, Math.max(1, fanInCount.get(e.to) ?? inDeg), a.y + a.height, b.y);
        plan = {
          sourceHandle: 'bottom',
          targetHandle: 'top',
          routingType: 'orthogonal',
          waypoints: [
            { x: scx, y: busY },
            { x: tcx, y: busY },
          ],
        };
      } else {
        plan = { sourceHandle: 'bottom', targetHandle: 'top', routingType: 'orthogonal' };
      }
    }

    edgePlans.set(key, plan);
  }

  if (!isRight) {
    return { positions, edgePlans, backEdgeKeys: topo.backEdgeKeys, formattedLabels, warnings };
  }

  const finalPositions = new Map<string, CircuitLayoutBox>();
  for (const [id, p] of positions) {
    finalPositions.set(id, { x: p.y, y: p.x, width: p.height, height: p.width });
  }
  const finalPlans = new Map<string, CircuitEdgePlan>();
  for (const [key, plan] of edgePlans) {
    finalPlans.set(key, {
      sourceHandle: flipSide(plan.sourceHandle),
      targetHandle: flipSide(plan.targetHandle),
      routingType: plan.routingType,
      ...(plan.waypoints ? { waypoints: plan.waypoints.map((pt) => ({ x: pt.y, y: pt.x })) } : {}),
    });
  }

  return { positions: finalPositions, edgePlans: finalPlans, backEdgeKeys: topo.backEdgeKeys, formattedLabels, warnings };
}
