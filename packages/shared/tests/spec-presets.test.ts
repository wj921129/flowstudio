import { describe, it, expect } from 'vitest';
import { renderSpec } from '../src/render/index.js';
import { DIAGRAM_PRESETS } from '../src/spec/presets.js';
import { noOverlap, byId, preset, laneContainsAllChildren } from './helpers/render-asserts.js';

describe('renderSpec 入口与范式预设', () => {
  it('13 个预设齐全且覆盖 4 个分类', () => {
    expect(DIAGRAM_PRESETS.length).toBe(13);
    expect(new Set(DIAGRAM_PRESETS.map((p) => p.category)).size).toBe(4);
  });

  it('所有预设渲染无重叠且泳道容纳子节点', () => {
    for (const p of DIAGRAM_PRESETS) {
      const r = renderSpec(p.spec);
      if (p.spec.paradigm === 'swimlane') {
        expect(laneContainsAllChildren(r)).toBe(true);
        const lanes = r.nodes.filter((n) => n.type === 'lane');
        const world = r.nodes
          .filter((n) => !['pool', 'lane'].includes(n.type))
          .map((n) => {
            const lane = lanes.find((l) => l.id === n.parentId)!;
            return { ...n, position: { x: n.position.x + lane.position.x, y: n.position.y + lane.position.y } };
          });
        expect(noOverlap(world)).toBe(true);
      } else {
        expect(noOverlap(r.nodes)).toBe(true);
      }
    }
  });

  it('电路重试补偿预设满足入口出口共轴与附注左置约定', () => {
    const r = renderSpec(preset('flowchart-retry-compensation'));
    const mains = r.nodes.filter((n) => ['start-2', 'proc-task', 'dec-status', 'end-success'].includes(n.id));
    expect(new Set(mains.map((n) => Math.round(n.position.x + n.width! / 2))).size).toBe(1);
    expect(mains[1].position.y - (mains[0].position.y + mains[0].height!)).toBe(50);
    const d1 = byId(r, 'dec-status');
    const d2 = byId(r, 'dec-retry');
    expect(Math.round(d2.position.y + d2.height! / 2)).toBe(Math.round(d1.position.y + d1.height! / 2));
    expect(d2.position.x).toBeGreaterThan(d1.position.x + d1.width!);
    const retryBranch = r.edges.find((e) => e.source === 'dec-status' && e.target === 'dec-retry')!;
    expect(retryBranch.sourceHandle).toBe('right');
    expect(retryBranch.targetHandle).toBe('left');
    expect(retryBranch.type).toBe('straight');
    const loop = r.edges.find((e) => e.data!.kind === 'loop')!;
    const maxMainRight = Math.max(...mains.map((n) => n.position.x + n.width!));
    expect(loop.data!.waypoints!.every((p) => p.x > maxMainRight)).toBe(true);
  });

  it('重试补偿预设附注左置且 annotate 边显式连接桩', () => {
    const r = renderSpec(preset('flowchart-retry-compensation'));
    const note = byId(r, 'note-2');
    const host = byId(r, 'dec-status');
    expect(note.position.x + note.width!).toBeLessThan(host.position.x);
    const annot = r.edges.find((e) => e.data!.kind === 'annotate')!;
    expect(annot.source).toBe('dec-status');
    expect(annot.target).toBe('note-2');
    expect(annot.sourceHandle).toMatch(/^left(@|$)/);
    expect(annot.targetHandle).toMatch(/^right(@|$)/);
    expect(noOverlap(r.nodes)).toBe(true);
  });

  it('泳道预设业务节点挂 lane（修复旧模板挂 pool 缺陷）', () => {
    const r = renderSpec(preset('swimlane-cross-department'));
    expect(r.nodes.filter((n) => !['pool', 'lane'].includes(n.type)).every((n) => n.parentId!.startsWith('lane'))).toBe(true);
  });

  it('idPrefix 产出互不相同的实体 id', () => {
    const p = DIAGRAM_PRESETS[0];
    const a = renderSpec(p.spec, { idPrefix: 'x_' });
    const b = renderSpec(p.spec, { idPrefix: 'y_' });
    expect(a.nodes[0].id).not.toBe(b.nodes[0].id);
    expect(a.nodes.every((n) => n.id.startsWith('x_'))).toBe(true);
  });

  it('空 spec 渲染为空结果', () => {
    expect(renderSpec({ paradigm: 'circuit-flow', nodes: [], edges: [] }).nodes).toEqual([]);
  });

  it('双父敏捷阵型以 tiered-dag 渲染且同层不重叠', () => {
    const r = renderSpec(preset('org-agile-squad'));
    const be = byId(r, 'squad-be');
    const fe = byId(r, 'squad-fe');
    expect(be.position.y).toBe(fe.position.y);
    expect(noOverlap(r.nodes)).toBe(true);
  });

  it('竖向泳道预设与纯直线代码调用树预设语义与几何正常', () => {
    const vert = renderSpec(preset('swimlane-vertical-business'));
    const pool = vert.nodes.find((n) => n.type === 'pool')!;
    expect(pool.data.orientation).toBe('vertical');
    expect(laneContainsAllChildren(vert)).toBe(true);

    const callTree = renderSpec(preset('flowchart-code-call-tree'));
    expect(noOverlap(callTree.nodes)).toBe(true);
    expect(callTree.edges.every((e) => e.type === 'straight' && e.data?.routingType === 'straight' && !e.data?.waypoints)).toBe(true);
    const dbOrder = byId(callTree, 'db-order');
    const stepStock = byId(callTree, 'step-stock');
    const stepSave = byId(callTree, 'step-save');
    expect(dbOrder.position.y).toBeGreaterThan(stepStock.position.y + stepStock.height!);
    expect(dbOrder.position.y).toBeGreaterThan(stepSave.position.y + stepSave.height!);
  });

  it('三套新增 circuit-flow 标杆预设无重叠且入口出口共轴', () => {
    const code = renderSpec(preset('flowchart-circuit-code'));
    const entry = byId(code, 'entry');
    const exit = byId(code, 'exit');
    expect(Math.round(entry.position.x + entry.width! / 2)).toBe(Math.round(exit.position.x + exit.width! / 2));
    expect(noOverlap(code.nodes)).toBe(true);

    const straight = renderSpec(preset('flowchart-circuit-straight'));
    expect(straight.edges.every((e) => e.type === 'straight' && !e.data?.waypoints)).toBe(true);
    expect(noOverlap(straight.nodes)).toBe(true);

    const horiz = renderSpec(preset('flowchart-circuit-horizontal'));
    const hs = byId(horiz, 'h-start');
    const he = byId(horiz, 'h-end');
    expect(Math.round(hs.position.y + hs.height! / 2)).toBe(Math.round(he.position.y + he.height! / 2));
    expect(he.position.x).toBeGreaterThan(hs.position.x);
    expect(noOverlap(horiz.nodes)).toBe(true);
  });
});