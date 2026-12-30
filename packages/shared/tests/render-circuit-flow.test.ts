import { describe, it, expect } from 'vitest';
import { renderSpec } from '../src/render/index.js';
import { assignParallelEdgeTracks } from '../src/render/parallel-track-router.js';
import { layoutCircuitFlowGraph } from '../src/render/circuit-flow-layout.js';
import { layoutTreeGraph } from '../src/render/tree-layout.js';
import type { DiagramSpec } from '../src/spec/types.js';
import { byId, noOverlap, buildYeepaySpec } from './helpers/render-asserts.js';

const cxOf = (n: { position: { x: number }; width?: number }) => Math.round(n.position.x + (n.width ?? 0) / 2);
const cyOf = (n: { position: { y: number }; height?: number }) => Math.round(n.position.y + (n.height ?? 0) / 2);

describe('circuit-flow 电路式控制流引擎与树状加固', () => {
  it('方式 A：单边守卫早退保持入口与出口共直线，早退侧翼同水平齐平且不回连', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 'exit', label: '返回成功', type: 'start-end' },
        { id: 'err2', label: 'throw 余额不足', type: 'start-end' },
        { id: 'd2', label: '余额充足？', type: 'decision' },
        { id: 'err1', label: 'return 401 未授权', type: 'start-end' },
        { id: 'd1', label: '鉴权通过？', type: 'decision' },
        { id: 'entry', label: '请求入口', type: 'start-end' },
      ],
      edges: [
        { from: 'entry', to: 'd1' },
        { from: 'd1', to: 'err1', kind: 'branch', label: '否' },
        { from: 'd1', to: 'd2', label: '是' },
        { from: 'd2', to: 'err2', kind: 'branch', label: '否' },
        { from: 'd2', to: 'exit', label: '是' },
      ],
    };
    const r = renderSpec(spec);
    expect(noOverlap(r.nodes)).toBe(true);
    expect(r.nodes.every((n) => n.position.x >= 50 && n.position.y >= 50)).toBe(true);
    const entry = byId(r, 'entry');
    const d1 = byId(r, 'd1');
    const d2 = byId(r, 'd2');
    const exit = byId(r, 'exit');
    expect(new Set([cxOf(entry), cxOf(d1), cxOf(d2), cxOf(exit)]).size).toBe(1);
    const err1 = byId(r, 'err1');
    const err2 = byId(r, 'err2');
    expect(cyOf(err1)).toBe(cyOf(d1));
    expect(cyOf(err2)).toBe(cyOf(d2));
    expect(err1.position.x).toBeGreaterThan(d1.position.x + d1.width!);
    expect(err2.position.x).toBeGreaterThan(d2.position.x + d2.width!);
    const eExit1 = r.edges.find((e) => e.source === 'd1' && e.target === 'err1')!;
    const eExit2 = r.edges.find((e) => e.source === 'd2' && e.target === 'err2')!;
    const eMain = r.edges.find((e) => e.source === 'd1' && e.target === 'd2')!;
    expect(eExit1.sourceHandle).toBe('right');
    expect(eExit1.targetHandle).toBe('left');
    expect(eExit1.type).toBe('straight');
    expect(eExit2.sourceHandle).toBe('right');
    expect(eExit2.targetHandle).toBe('left');
    expect(eExit2.type).toBe('straight');
    expect(eMain.sourceHandle).toBe('bottom');
    expect(eMain.targetHandle).toBe('top');
  });

  it('方式 A：平级多路分支起点水平齐平，嵌套含早退不破坏外层汇合点对齐最复杂分支底部', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 'start', label: '入口', type: 'start-end' },
        { id: 'split', label: '策略分流', type: 'decision' },
        { id: 'fast', label: '快付直连' },
        { id: 'bank', label: '网银通道' },
        { id: 'check', label: '额度检查？', type: 'decision' },
        { id: 'fail', label: 'throw 超限异常', type: 'start-end', earlyExit: true },
        { id: 'book', label: '同步落库' },
        { id: 'merge', label: '结果汇总' },
        { id: 'end', label: '出口', type: 'start-end' },
      ],
      edges: [
        { from: 'start', to: 'split' },
        { from: 'split', to: 'fast', kind: 'branch', label: '快付' },
        { from: 'split', to: 'bank', kind: 'branch', label: '网银' },
        { from: 'fast', to: 'merge' },
        { from: 'bank', to: 'check' },
        { from: 'check', to: 'fail', kind: 'branch', label: '超限' },
        { from: 'check', to: 'book', label: '正常' },
        { from: 'book', to: 'merge' },
        { from: 'merge', to: 'end' },
      ],
    };
    const r = renderSpec(spec);
    expect(noOverlap(r.nodes)).toBe(true);
    const start = byId(r, 'start');
    const split = byId(r, 'split');
    const merge = byId(r, 'merge');
    const end = byId(r, 'end');
    expect(new Set([cxOf(start), cxOf(split), cxOf(merge), cxOf(end)]).size).toBe(1);
    const fast = byId(r, 'fast');
    const bank = byId(r, 'bank');
    const book = byId(r, 'book');
    expect(fast.position.y).toBe(bank.position.y);
    expect(merge.position.y).toBeGreaterThanOrEqual(book.position.y + book.height! + 50);
  });

  it('非严格 SPG 子集共享节点零重叠且每节点仅落位一次', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 's', label: '开始', type: 'start-end' },
        { id: 'd', label: '三路判断', type: 'decision' },
        { id: 'b1', label: '支路A' },
        { id: 'b2', label: '支路B' },
        { id: 'b3', label: '支路C' },
        { id: 'sub', label: 'A/B 共用兜底' },
        { id: 'e', label: '最终出口', type: 'start-end' },
      ],
      edges: [
        { from: 's', to: 'd' },
        { from: 'd', to: 'b1', kind: 'branch' },
        { from: 'd', to: 'b2', kind: 'branch' },
        { from: 'd', to: 'b3', kind: 'branch' },
        { from: 'b1', to: 'sub' },
        { from: 'b2', to: 'sub' },
        { from: 'sub', to: 'e' },
        { from: 'b3', to: 'e' },
      ],
    };
    const r = renderSpec(spec);
    expect(r.nodes.length).toBe(7);
    expect(noOverlap(r.nodes)).toBe(true);
    expect(cxOf(byId(r, 's'))).toBe(cxOf(byId(r, 'e')));
    const sub = byId(r, 'sub');
    expect(sub.position.y).toBeGreaterThan(byId(r, 'b1').position.y);
    expect(byId(r, 'e').position.y).toBeGreaterThan(sub.position.y + sub.height!);
  });

  it('横向 LR 对称转置保持入口出口同水平中心线且无重叠', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      orientation: 'horizontal',
      nodes: [
        { id: 's', label: '输入', type: 'start-end' },
        { id: 'd', label: '模式', type: 'decision' },
        { id: 'a', label: '支路1' },
        { id: 'b', label: '支路2' },
        { id: 'm', label: '汇聚' },
        { id: 'e', label: '输出', type: 'start-end' },
      ],
      edges: [
        { from: 's', to: 'd' },
        { from: 'd', to: 'a', kind: 'branch', label: '1' },
        { from: 'd', to: 'b', kind: 'branch', label: '2' },
        { from: 'a', to: 'm' },
        { from: 'b', to: 'm' },
        { from: 'm', to: 'e' },
      ],
    };
    const r = renderSpec(spec);
    expect(noOverlap(r.nodes)).toBe(true);
    expect(new Set([cyOf(byId(r, 's')), cyOf(byId(r, 'd')), cyOf(byId(r, 'm')), cyOf(byId(r, 'e'))]).size).toBe(1);
    expect(byId(r, 'a').position.x).toBe(byId(r, 'b').position.x);
    expect(byId(r, 'm').position.x).toBeGreaterThan(byId(r, 'a').position.x + byId(r, 'a').width!);
    const fwd = r.edges.find((edge) => edge.source === 's' && edge.target === 'd')!;
    expect(fwd.sourceHandle).toMatch(/^right(@|$)/);
    expect(fwd.targetHandle).toMatch(/^left(@|$)/);
  });

  it('纯直线模式下早退外置、短支路居内防穿切且 loop/共轴 jump 自动保正交通道', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      edgeRouting: 'straight',
      nodes: [
        { id: 's', label: '入口', type: 'start-end' },
        { id: 'd', label: '分支', type: 'decision' },
        { id: 'short', label: '短分支' },
        { id: 'long1', label: '长分支1' },
        { id: 'long2', label: '长分支2' },
        { id: 'err', label: 'throw 错误', type: 'start-end', earlyExit: true },
        { id: 'm', label: '汇合节点' },
        { id: 'e', label: '出口', type: 'start-end' },
      ],
      edges: [
        { from: 's', to: 'd' },
        { from: 'd', to: 'long1', kind: 'branch', label: '长' },
        { from: 'd', to: 'short', kind: 'branch', label: '短' },
        { from: 'd', to: 'err', kind: 'branch', label: '异常' },
        { from: 'long1', to: 'long2' },
        { from: 'long2', to: 'm' },
        { from: 'short', to: 'm' },
        { from: 'm', to: 'd', kind: 'loop', label: '重试' },
        { from: 'm', to: 'e' },
        { from: 's', to: 'e', kind: 'jump', label: '直跳' },
      ],
    };
    const r = renderSpec(spec);
    expect(noOverlap(r.nodes)).toBe(true);
    const shortN = byId(r, 'short');
    const long1N = byId(r, 'long1');
    const errN = byId(r, 'err');
    const mergeN = byId(r, 'm');
    expect(Math.abs(cxOf(shortN) - cxOf(mergeN))).toBeLessThan(Math.abs(cxOf(long1N) - cxOf(mergeN)));
    expect(errN.position.x).toBeGreaterThan(Math.max(shortN.position.x, long1N.position.x));
    const loopEdge = r.edges.find((ed) => ed.data?.kind === 'loop')!;
    const jumpEdge = r.edges.find((ed) => ed.data?.kind === 'jump')!;
    const straightEdge = r.edges.find((ed) => ed.source === 'short' && ed.target === 'm')!;
    expect(loopEdge.type).toBe('orthogonal');
    expect(jumpEdge.type).toBe('orthogonal');
    expect(straightEdge.type).toBe('straight');
  });

  it('乱序复杂真实流程（fmmpay 渠道出金链路 & buildYeepaySpec）零重叠零负坐标且正向不逆流', () => {
    const fmmpay: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 'end_succ', label: '出金成功返回', type: 'start-end' },
        { id: 'ret_risk', label: 'return 风控拦截', type: 'start-end' },
        { id: 'n_split', label: '路由模式判断', type: 'decision' },
        { id: 'n_api_1', label: '组装渠道报文' },
        { id: 'n_api_2', label: '签名发起 HTTP' },
        { id: 'n_batch', label: '写入银企直连批处理' },
        { id: 'n_shared_fail', label: '统一异常登记' },
        { id: 'n_callback', label: '等待异步回调' },
        { id: 'n_entry', label: '代付请求入口', type: 'start-end' },
        { id: 'n_note', label: '资金出金核心路由说明', attachTo: 'n_split' },
      ],
      edges: [
        { from: 'n_entry', to: 'n_split' },
        { from: 'n_split', to: 'ret_risk', kind: 'branch', label: '风控拒绝' },
        { from: 'n_split', to: 'n_api_1', kind: 'branch', label: 'API 直连' },
        { from: 'n_split', to: 'n_batch', kind: 'branch', label: '网银批量' },
        { from: 'n_api_1', to: 'n_api_2' },
        { from: 'n_api_2', to: 'n_shared_fail', kind: 'branch', label: '通道失败' },
        { from: 'n_batch', to: 'n_shared_fail', kind: 'branch', label: '打批失败' },
        { from: 'n_shared_fail', to: 'n_callback' },
        { from: 'n_api_2', to: 'n_callback', label: '受理' },
        { from: 'n_batch', to: 'n_callback', label: '受理' },
        { from: 'n_callback', to: 'end_succ' },
      ],
    };
    const r = renderSpec(fmmpay);
    expect(noOverlap(r.nodes)).toBe(true);
    expect(r.nodes.every((n) => n.position.x >= 50 && n.position.y >= 50)).toBe(true);
    expect(cxOf(byId(r, 'n_entry'))).toBe(cxOf(byId(r, 'end_succ')));

    const yeepay = renderSpec(buildYeepaySpec());
    expect(yeepay.nodes.length).toBe(48);
    expect(noOverlap(yeepay.nodes)).toBe(true);
    expect(yeepay.nodes.every((n) => n.position.x >= 50 && n.position.y >= 50)).toBe(true);
  });

  it('fixed 锁节点保留坐标且其余节点避让，不发生重叠', () => {
    const res = layoutCircuitFlowGraph(
      [
        { id: 'a', width: 160, height: 80, type: 'start-end' },
        { id: 'b', width: 160, height: 80, fixed: { position: { x: 50, y: 50 }, width: 160, height: 80 } },
        { id: 'c', width: 160, height: 80, type: 'start-end' },
      ],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
      ],
    );
    expect(res.positions.get('b')).toEqual({ x: 50, y: 50, width: 160, height: 80 });
    const list = [...res.positions.entries()].map(([id, box]) => ({
      id,
      type: 'process' as const,
      position: { x: box.x, y: box.y },
      width: box.width,
      height: box.height,
      data: { label: id, type: 'process' as const },
    }));
    expect(noOverlap(list)).toBe(true);
  });

  it('tree-layout 加固：入口优先破环、fixed 锁节点不撞穿、多父汇聚与附注左置防掉底', () => {
    const res = layoutTreeGraph(
      [
        { id: 'tail', width: 160, height: 80 },
        { id: 'mid1', width: 160, height: 80, fixed: { position: { x: 250, y: 190 }, width: 160, height: 80 } },
        { id: 'mid2', width: 160, height: 80 },
        { id: 'entry', width: 160, height: 80, type: 'start-end', label: '请求入口' } as any,
        { id: 'note', width: 200, height: 120, role: 'annotation', attachTo: 'mid1' },
      ],
      [
        { from: 'entry', to: 'mid1' },
        { from: 'entry', to: 'mid2' },
        { from: 'mid1', to: 'tail' },
        { from: 'mid2', to: 'tail' },
        { from: 'tail', to: 'entry' },
      ],
    );
    expect(res.depths.get('entry')).toBe(0);
    expect(res.positions.get('mid1')).toEqual({ x: 250, y: 190, width: 160, height: 80 });
    const nodes = [...res.positions.entries()].map(([id, box]) => ({
      id,
      type: 'process' as const,
      position: { x: box.x, y: box.y },
      width: box.width,
      height: box.height,
      data: { label: id, type: 'process' as const },
    }));
    expect(noOverlap(nodes)).toBe(true);
  });

  it('单决策多早退按 1右/2左/3+右外延 水平直线展开且主流程保持底出顶入', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 's', label: '入口', type: 'start-end' },
        { id: 'd', label: '请求校验？', type: 'decision' },
        { id: 'e1', label: 'return 401', type: 'start-end', earlyExit: true },
        { id: 'e2', label: 'return 403', type: 'start-end', earlyExit: true },
        { id: 'e3', label: 'return 429', type: 'start-end', earlyExit: true },
        { id: 'ok', label: '正常处理' },
      ],
      edges: [
        { from: 's', to: 'd' },
        { from: 'd', to: 'e1', kind: 'branch', label: '未登录' },
        { from: 'd', to: 'e2', kind: 'branch', label: '无权限' },
        { from: 'd', to: 'e3', kind: 'branch', label: '限流' },
        { from: 'd', to: 'ok', label: '通过' },
      ],
    };
    const r = renderSpec(spec);
    expect(noOverlap(r.nodes)).toBe(true);
    const d = byId(r, 'd');
    const e1 = byId(r, 'e1');
    const e2 = byId(r, 'e2');
    const e3 = byId(r, 'e3');
    const ok = byId(r, 'ok');
    expect(e1.position.x).toBeGreaterThan(d.position.x + d.width!);
    expect(e2.position.x + e2.width!).toBeLessThan(d.position.x);
    expect(e3.position.x).toBeGreaterThan(e1.position.x + e1.width!);
    expect(cyOf(e1)).toBe(cyOf(d));
    expect(cyOf(e2)).toBe(cyOf(d));
    expect(cyOf(e3)).toBe(cyOf(d));
    expect(ok.position.y).toBeGreaterThan(d.position.y + d.height!);
    const edge1 = r.edges.find((e) => e.target === 'e1')!;
    const edge2 = r.edges.find((e) => e.target === 'e2')!;
    const edgeMain = r.edges.find((e) => e.target === 'ok')!;
    expect(edge1.type).toBe('straight');
    expect(edge1.sourceHandle).toBe('right');
    expect(edge1.targetHandle).toBe('left');
    expect(edge2.type).toBe('straight');
    expect(edge2.sourceHandle).toBe('left');
    expect(edge2.targetHandle).toBe('right');
    expect(edgeMain.sourceHandle).toBe('bottom');
    expect(edgeMain.targetHandle).toBe('top');
  });

  it('形态2并行分叉同时支持早退水平直连且不等高同级兄弟中心线齐平', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 's', title: '入口', type: 'start-end' },
        { id: 'd', title: '策略分发', type: 'decision' },
        { id: 'err', title: '非法请求早退', type: 'start-end', earlyExit: true },
        { id: 'b1', title: '短分支', type: 'start-end', width: 140, height: 60 },
        { id: 'b2', title: '高分支', type: 'decision', width: 160, height: 120 },
        { id: 'm', title: '汇总' },
      ],
      edges: [
        { from: 's', to: 'd' },
        { from: 'd', to: 'err', kind: 'branch', label: '异常' },
        { from: 'd', to: 'b1', kind: 'branch', label: 'A' },
        { from: 'd', to: 'b2', kind: 'branch', label: 'B' },
        { from: 'b1', to: 'm' },
        { from: 'b2', to: 'm' },
      ],
    };
    const r = renderSpec(spec);
    expect(noOverlap(r.nodes)).toBe(true);
    const d = byId(r, 'd');
    const err = byId(r, 'err');
    const b1 = byId(r, 'b1');
    const b2 = byId(r, 'b2');
    expect(cyOf(err)).toBe(cyOf(d));
    expect(err.position.x).toBeGreaterThan(d.position.x + d.width!);
    expect(cyOf(b1)).toBe(cyOf(b2));
    expect(r.edges.find((e) => e.target === 'err')!.type).toBe('straight');
  });

  it('横向 circuit-flow 对称转置：主链右进左出、早退上下直线垂直对齐且同类回边避让同行节点', () => {
    const hSpec: DiagramSpec = {
      paradigm: 'circuit-flow',
      orientation: 'horizontal',
      nodes: [
        { id: 's', title: '入口', type: 'start-end' },
        { id: 'd', title: '检验？', type: 'decision' },
        { id: 'err1', title: '报错返回', type: 'start-end', earlyExit: true },
        { id: 'err2', title: '降级返回', type: 'start-end', earlyExit: true },
        { id: 'end', title: '成功', type: 'start-end' },
      ],
      edges: [
        { from: 's', to: 'd' },
        { from: 'd', to: 'err1', kind: 'branch', label: '失败' },
        { from: 'd', to: 'err2', kind: 'branch', label: '超时' },
        { from: 'd', to: 'end', label: '通过' },
      ],
    };
    const hr = renderSpec(hSpec);
    expect(noOverlap(hr.nodes)).toBe(true);
    const hd = byId(hr, 'd');
    const herr1 = byId(hr, 'err1');
    const herr2 = byId(hr, 'err2');
    expect(cxOf(herr1)).toBe(cxOf(hd));
    expect(cxOf(herr2)).toBe(cxOf(hd));
    expect(herr1.position.y).toBeGreaterThan(hd.position.y + hd.height!);
    expect(herr2.position.y + herr2.height!).toBeLessThan(hd.position.y);
    const hEdge1 = hr.edges.find((e) => e.target === 'err1')!;
    expect(hEdge1.type).toBe('straight');
    expect(hEdge1.sourceHandle).toBe('bottom');
    expect(hEdge1.targetHandle).toBe('top');

    const retrySpec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 's', title: '开始', type: 'start-end' },
        { id: 'd', title: '状态判断', type: 'decision' },
        { id: 'retry', title: '退避重试' },
        { id: 'end', title: '结束', type: 'start-end' },
      ],
      edges: [
        { from: 's', to: 'd' },
        { from: 'd', to: 'retry', kind: 'branch', label: '重试' },
        { from: 'retry', to: 'd', kind: 'loop', label: '重查' },
        { from: 'd', to: 'end', label: '成功' },
      ],
    };
    const rr = renderSpec(retrySpec);
    const rd = byId(rr, 'd');
    const rretry = byId(rr, 'retry');
    expect(cyOf(rretry)).toBe(cyOf(rd));
    const loopEdge = rr.edges.find((e) => e.data!.kind === 'loop')!;
    expect(loopEdge.sourceHandle).toMatch(/^top(@|$)/);
    expect(loopEdge.targetHandle).toMatch(/^top(@|$)/);
    expect(loopEdge.data!.waypoints!.every((p) => p.y < rd.position.y)).toBe(true);
  });

  it('高扇出/扇入支线自动拉长纵距并优先升级为 brace 弧线，同时 jump 按目标方位走最短无障碍侧廊', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 'd-prd', title: '附带需求文档/PRD？', type: 'decision' },
        { id: 'd-scene', title: '场景识别分流', type: 'decision' },
        { id: 's-feature', title: 'feature 需求改造', type: 'subprocess' },
        { id: 's-refactor', title: 'refactor 存量重构', type: 'subprocess' },
        { id: 's-epic', title: 'epic 宏大目标', type: 'subprocess' },
        { id: 's-bug', title: 'bug 缺陷排障', type: 'subprocess' },
        { id: 's-batch', title: 'batch 并行任务', type: 'subprocess' },
        { id: 's-review', title: 'review 代码审查', type: 'subprocess' },
        { id: 's-explore', title: 'explore 模块深挖', type: 'subprocess' },
        { id: 's-ui', title: 'ui 页面改版', type: 'subprocess' },
        { id: 's-skill', title: 'skill 技能维护', type: 'subprocess' },
        { id: 'exec', title: '按节点执行' },
        { id: 'note-multi', title: '多场景命中取靠前者', type: 'comment', attachTo: 'd-scene' },
      ],
      edges: [
        { from: 'd-prd', to: 'd-scene', label: '否' },
        { from: 'd-prd', to: 's-feature', kind: 'jump', label: '是（铁律直达）' },
        { from: 'd-scene', to: 's-feature', kind: 'branch', label: '新功能' },
        { from: 'd-scene', to: 's-refactor', kind: 'branch', label: '重构' },
        { from: 'd-scene', to: 's-epic', kind: 'branch', label: '宏大' },
        { from: 'd-scene', to: 's-bug', kind: 'branch', label: '排障' },
        { from: 'd-scene', to: 's-batch', kind: 'branch', label: '并行' },
        { from: 'd-scene', to: 's-review', kind: 'branch', label: '审查' },
        { from: 'd-scene', to: 's-explore', kind: 'branch', label: '深挖' },
        { from: 'd-scene', to: 's-ui', kind: 'branch', label: 'UI' },
        { from: 'd-scene', to: 's-skill', kind: 'branch', label: 'skill' },
        { from: 's-feature', to: 'exec' },
        { from: 's-refactor', to: 'exec' },
        { from: 's-epic', to: 'exec' },
        { from: 's-bug', to: 'exec' },
        { from: 's-batch', to: 'exec' },
        { from: 's-review', to: 'exec' },
        { from: 's-explore', to: 'exec' },
        { from: 's-ui', to: 'exec' },
        { from: 's-skill', to: 'exec' },
        { from: 'd-scene', to: 'note-multi', kind: 'annotate' },
      ],
    };
    const r = renderSpec(spec);
    expect(noOverlap(r.nodes)).toBe(true);
    const dScene = byId(r, 'd-scene');
    const sFeature = byId(r, 's-feature');
    const exec = byId(r, 'exec');
    expect(sFeature.position.y - (dScene.position.y + dScene.height!)).toBeGreaterThanOrEqual(120);
    expect(exec.position.y - (sFeature.position.y + sFeature.height!)).toBeGreaterThanOrEqual(120);

    const fanOutEdges = r.edges.filter((e) => e.source === 'd-scene' && e.data?.kind === 'branch');
    const fanInEdges = r.edges.filter((e) => e.target === 'exec');
    expect(fanOutEdges).toHaveLength(9);
    expect(fanInEdges).toHaveLength(9);
    for (const edge of [...fanOutEdges, ...fanInEdges]) {
      expect(edge.type).toBe('brace');
      expect(edge.data?.routingType).toBe('brace');
      expect(edge.data?.waypoints).toBeUndefined();
    }
    expect(new Set(fanOutEdges.map((e) => e.sourceHandle))).toEqual(new Set(['bottom']));
    expect(new Set(fanInEdges.map((e) => e.targetHandle))).toEqual(new Set(['top']));

    const jumpEdge = r.edges.find((e) => e.source === 'd-prd' && e.target === 's-feature')!;
    expect(jumpEdge.sourceHandle).toMatch(/^left(@|$)/);
    expect(jumpEdge.targetHandle).toMatch(/^left(@|$)/);
    expect(jumpEdge.data?.waypoints?.every((p) => p.x < sFeature.position.x)).toBe(true);

    const rightJumpSpec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 'd0', title: '前置判断', type: 'decision' },
        { id: 'd1', title: '分流', type: 'decision' },
        { id: 'b1', title: '左分支' },
        { id: 'b2', title: '右分支' },
        { id: 'm', title: '汇合' },
      ],
      edges: [
        { from: 'd0', to: 'd1' },
        { from: 'd0', to: 'b2', kind: 'jump' },
        { from: 'd1', to: 'b1', kind: 'branch' },
        { from: 'd1', to: 'b2', kind: 'branch' },
        { from: 'b1', to: 'm' },
        { from: 'b2', to: 'm' },
      ],
    };
    const rj = renderSpec(rightJumpSpec);
    const rJumpEdge = rj.edges.find((e) => e.source === 'd0' && e.target === 'b2')!;
    const b2 = byId(rj, 'b2');
    expect(rJumpEdge.sourceHandle).toMatch(/^right(@|$)/);
    expect(rJumpEdge.targetHandle).toMatch(/^right(@|$)/);
    expect(rJumpEdge.data?.waypoints?.every((p) => p.x > b2.position.x + b2.width!)).toBe(true);
    const b1 = byId(rj, 'b1');
    const b1Edge = rj.edges.find((e) => e.source === 'd1' && e.target === 'b1')!;
    expect(b1Edge.type).toBe('orthogonal');
    expect(b1.position.y - (byId(rj, 'd1').position.y + byId(rj, 'd1').height!)).toBeGreaterThanOrEqual(50);
  });

  it('长标签按业务语义换行并动态拉长纵向/横向与侧翼连线间距避免遮挡元素', () => {
    const longLabel = '订单状态=01/06 && 金额>=50000（需二级合规复核后放行）';
    const sideLabel = '风控命中黑名单规则且连续失败>=3次自动熔断拦截';
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 'd1', title: '准入核验', type: 'decision' },
        { id: 'err', title: '拦截拒单', type: 'start-end', earlyExit: true },
        { id: 'ok', title: '核心处理' },
      ],
      edges: [
        { from: 'd1', to: 'ok', label: longLabel },
        { from: 'd1', to: 'err', kind: 'branch', label: sideLabel },
      ],
    };
    const v = renderSpec(spec);
    const vd1 = byId(v, 'd1');
    const vok = byId(v, 'ok');
    const verr = byId(v, 'err');
    const vMainEdge = v.edges.find((e) => e.source === 'd1' && e.target === 'ok')!;
    const vSideEdge = v.edges.find((e) => e.source === 'd1' && e.target === 'err')!;
    expect(vMainEdge.data?.label).toContain('\n');
    expect(vSideEdge.data?.label).toContain('\n');
    const vMainGap = vok.position.y - (vd1.position.y + vd1.height!);
    const vSideGap = verr.position.x - (vd1.position.x + vd1.width!);
    expect(vMainGap).toBeGreaterThanOrEqual(70);
    expect(vSideGap).toBeGreaterThanOrEqual(160);

    const h = renderSpec({ ...spec, orientation: 'horizontal' });
    const hd1 = byId(h, 'd1');
    const hok = byId(h, 'ok');
    expect(hok.position.x - (hd1.position.x + hd1.width!)).toBeGreaterThanOrEqual(150);
  });

  it('2~5 分支保持平行正交轨道不转弧线，且同通道中段彼此错开零重合', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 'd', title: '策略分流', type: 'decision' },
        { id: 'b1', title: '分支1' },
        { id: 'b2', title: '分支2' },
        { id: 'b3', title: '分支3' },
        { id: 'b4', title: '分支4' },
        { id: 'm', title: '汇总节点' },
      ],
      edges: [
        { from: 'd', to: 'b1', kind: 'branch' },
        { from: 'd', to: 'b2', kind: 'branch' },
        { from: 'd', to: 'b3', kind: 'branch' },
        { from: 'd', to: 'b4', kind: 'branch' },
        { from: 'b1', to: 'm' },
        { from: 'b2', to: 'm' },
        { from: 'b3', to: 'm' },
        { from: 'b4', to: 'm' },
      ],
    };
    const r = renderSpec(spec);
    const d = byId(r, 'd');
    const b1 = byId(r, 'b1');
    const m = byId(r, 'm');
    expect(b1.position.y - (d.position.y + d.height!)).toBeGreaterThanOrEqual(86);
    expect(m.position.y - (b1.position.y + b1.height!)).toBeGreaterThanOrEqual(86);

    const outEdges = r.edges.filter((e) => e.source === 'd');
    expect(outEdges).toHaveLength(4);
    expect(outEdges.every((e) => e.type === 'orthogonal')).toBe(true);
    const outYs = outEdges
      .map((e) => e.data?.waypoints?.[0]?.y)
      .filter((y): y is number => typeof y === 'number')
      .sort((a, b) => a - b);
    expect(outYs).toHaveLength(4);
    for (let i = 1; i < outYs.length; i++) {
      expect(outYs[i] - outYs[i - 1]).toBeGreaterThanOrEqual(12);
    }

    const inEdges = r.edges.filter((e) => e.target === 'm');
    expect(inEdges).toHaveLength(4);
    expect(inEdges.every((e) => e.type === 'orthogonal')).toBe(true);
    const inYs = inEdges
      .map((e) => e.data?.waypoints?.[0]?.y)
      .filter((y): y is number => typeof y === 'number')
      .sort((a, b) => a - b);
    expect(inYs).toHaveLength(4);
    for (let i = 1; i < inYs.length; i++) {
      expect(inYs[i] - inYs[i - 1]).toBeGreaterThanOrEqual(12);
    }
  });

  it('同节点对多条连线（含双向边）自动增距并保持平行不重合', () => {
    const spec: DiagramSpec = {
      paradigm: 'circuit-flow',
      nodes: [
        { id: 'a', title: '服务A' },
        { id: 'b', title: '服务B' },
      ],
      edges: [
        { from: 'a', to: 'b', kind: 'next', label: '下单请求' },
        { from: 'a', to: 'b', kind: 'jump', label: '补偿同步' },
        { from: 'b', to: 'a', kind: 'loop', label: '回调通知' },
      ],
    };
    const r = renderSpec(spec);
    const a = byId(r, 'a');
    const b = byId(r, 'b');
    expect(b.position.y - (a.position.y + a.height!)).toBeGreaterThanOrEqual(78);
    const e1 = r.edges.find((e) => e.source === 'a' && e.target === 'b' && e.data?.kind === 'next')!;
    const e2 = r.edges.find((e) => e.source === 'a' && e.target === 'b' && e.data?.kind === 'jump')!;
    const e3 = r.edges.find((e) => e.source === 'b' && e.target === 'a' && e.data?.kind === 'loop')!;
    expect(e1.sourceHandle).not.toBe(e2.sourceHandle);
    expect(e1.targetHandle).not.toBe(e2.targetHandle);
    const e1MidY = e1.data?.waypoints?.[0]?.y;
    const e2MidY = e2.data?.waypoints?.[0]?.y;
    const e3MidX = e3.data?.waypoints?.[0]?.x;
    if (typeof e1MidY === 'number' && typeof e2MidY === 'number') {
      expect(Math.abs(e1MidY - e2MidY)).toBeGreaterThanOrEqual(12);
    }
    expect(typeof e3MidX).toBe('number');
  });

  it('平行轨道支持多中段分离、避让固定轨不越界与同侧回边不穿入节点', () => {
    const nodes = [
      { id: 'n1', type: 'process' as const, position: { x: 0, y: 0 }, width: 120, height: 60, data: { label: 'N1', type: 'process' as const } },
      { id: 'n2', type: 'process' as const, position: { x: 0, y: 260 }, width: 120, height: 60, data: { label: 'N2', type: 'process' as const } },
    ];
    const multiSeg = assignParallelEdgeTracks(nodes, [
      {
        id: 'm1',
        source: 'n1',
        target: 'n2',
        sourceHandle: 'bottom',
        targetHandle: 'top',
        type: 'orthogonal',
        data: { waypoints: [{ x: 60, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 180 }, { x: 60, y: 180 }] },
      },
      {
        id: 'm2',
        source: 'n1',
        target: 'n2',
        sourceHandle: 'bottom',
        targetHandle: 'top',
        type: 'orthogonal',
        data: { waypoints: [{ x: 60, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 180 }, { x: 60, y: 180 }] },
      },
    ]);
    const m1Seg2X = multiSeg[0].data!.waypoints![1].x;
    const m2Seg2X = multiSeg[1].data!.waypoints![1].x;
    expect(Math.abs(m1Seg2X - m2Seg2X)).toBeGreaterThanOrEqual(12);
    expect(Math.abs(multiSeg[0].data!.waypoints![2].y - multiSeg[1].data!.waypoints![2].y)).toBeGreaterThanOrEqual(12);

    const fixedAvoid = assignParallelEdgeTracks(
      [
        { id: 'a', type: 'process', position: { x: 0, y: 0 }, width: 120, height: 60, data: { label: 'A', type: 'process' } },
        { id: 'b', type: 'process', position: { x: 200, y: 180 }, width: 120, height: 60, data: { label: 'B', type: 'process' } },
      ],
      [
        {
          id: 'fix',
          source: 'a',
          target: 'b',
          sourceHandle: 'bottom',
          targetHandle: 'top',
          type: 'orthogonal',
          data: { manualRoute: true, waypoints: [{ x: 60, y: 120 }, { x: 260, y: 120 }] },
        },
        {
          id: 'auto1',
          source: 'a',
          target: 'b',
          sourceHandle: 'bottom',
          targetHandle: 'top',
          type: 'orthogonal',
          data: { waypoints: [{ x: 60, y: 120 }, { x: 260, y: 120 }] },
        },
        {
          id: 'auto2',
          source: 'a',
          target: 'b',
          sourceHandle: 'bottom',
          targetHandle: 'top',
          type: 'orthogonal',
          data: { waypoints: [{ x: 60, y: 120 }, { x: 260, y: 120 }] },
        },
      ],
    );
    const ys = fixedAvoid.map((e) => e.data!.waypoints![0].y);
    expect(ys[0]).toBe(120);
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(66);
      expect(y).toBeLessThanOrEqual(174);
    }
    const sortedYs = [...ys].sort((a, b) => a - b);
    expect(sortedYs[1] - sortedYs[0]).toBeGreaterThanOrEqual(12);
    expect(sortedYs[2] - sortedYs[1]).toBeGreaterThanOrEqual(12);

    const sameSideLoops = assignParallelEdgeTracks(nodes, [
      {
        id: 'loop1',
        source: 'n2',
        target: 'n1',
        sourceHandle: 'right',
        targetHandle: 'right',
        type: 'orthogonal',
        data: { kind: 'loop', waypoints: [{ x: 132, y: 290 }, { x: 132, y: 30 }] },
      },
      {
        id: 'loop2',
        source: 'n2',
        target: 'n1',
        sourceHandle: 'right',
        targetHandle: 'right',
        type: 'orthogonal',
        data: { kind: 'loop', waypoints: [{ x: 132, y: 290 }, { x: 132, y: 30 }] },
      },
    ]);
    const lx1 = sameSideLoops[0].data!.waypoints![0].x;
    const lx2 = sameSideLoops[1].data!.waypoints![0].x;
    expect(lx1).toBeGreaterThanOrEqual(120);
    expect(lx2).toBeGreaterThanOrEqual(120);
    expect(Math.abs(lx1 - lx2)).toBeGreaterThanOrEqual(12);
  });

  it('横向 circuit-flow 侧翼早退边按交叉轴同步折行并预留足够间距', () => {
    const r = renderSpec({
      paradigm: 'circuit-flow',
      orientation: 'horizontal',
      nodes: [
        { id: 'entry', title: '入口', type: 'start-end' },
        { id: 'd1', title: '风控校验', type: 'decision' },
        { id: 'err', title: 'throw 拦截失败', type: 'start-end', earlyExit: true },
        { id: 'ok', title: '继续处理', type: 'start-end' },
      ],
      edges: [
        { from: 'entry', to: 'd1' },
        { from: 'd1', to: 'err', kind: 'branch', label: '命中高风险规则且人工未放行需立刻拦截' },
        { from: 'd1', to: 'ok', label: '通过' },
      ],
    });
    const d1 = byId(r, 'd1');
    const err = byId(r, 'err');
    const sideEdge = r.edges.find((e) => e.source === 'd1' && e.target === 'err')!;
    const vertGap = Math.abs(err.position.y - (d1.position.y + d1.height!));
    expect(vertGap).toBeGreaterThanOrEqual(76);
    expect(sideEdge.data?.label).toContain('\n');
  });
});
