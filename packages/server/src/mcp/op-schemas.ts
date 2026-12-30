/**
 * @fileoverview MCP 工具入参 Zod 校验 Schema
 * @description 为 apply_ops 等高风险 AI 工具提供严格的运行期入参校验，避免畸形操作污染画布
 */

import { z } from 'zod';
import { borderHandleSchema, EDGE_ROUTING_TYPES, EDGE_STROKE_STYLES, FLOW_NODE_TYPES, diagramSpecSchema, nodeDetailItemSchema, nodeKeyRuleSchema } from '@flowstudio/shared';

const positionSchema = z.object({ x: z.number(), y: z.number() });

const styleSchema = z.record(z.string(), z.unknown());

const edgeStyleSchema = z.object({
  strokeColor: z.string().optional(),
  strokeWidth: z.number().positive().max(20).optional(),
  strokeStyle: z.enum(EDGE_STROKE_STYLES).optional(),
  animated: z.boolean().optional(),
}).passthrough();

const edgeStrokeStyleSchema = z.enum(EDGE_STROKE_STYLES);
const edgeRoutingSchema = z.enum(EDGE_ROUTING_TYPES);

const flowNodeTypeSchema = z.enum([...FLOW_NODE_TYPES]);

export const mcpOpSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('add_node'),
    type: flowNodeTypeSchema.optional(),
    title: z.string().min(1).optional().describe('节点简洁业务标题（4~14 字，面向产品/运营/开发直观可读）'),
    label: z.string().min(1).optional().describe('兼容展示文本（推荐优先使用 title）'),
    content: z.string().max(10000).optional().describe('面向产品、运营与开发的纯业务说明（不夹代码变量与文件行号）'),
    description: z.string().optional().describe('兼容详述字段（推荐优先使用 content）'),
    keyRules: z.array(nodeKeyRuleSchema).max(12).optional().describe('可选关键状态/判断/阈值摘要（默认直接展示）'),
    detailItems: z.array(nodeDetailItemSchema).max(20).optional().describe('可选同一原子步骤内的同构校验/规则明细列表（每条可绑专属代码位置；改变走向或主体分流的判断须拆为独立 decision 节点）'),
    techDetail: z.string().max(10000).optional().describe('可选开发实现细节（方法名、字段条件、SQL、错误码等，浮窗默认折叠）'),
    sourceLocation: z.string().max(1000).optional().describe('可选主源码位置，仅保留纯文件名:行号（同类多处行号须逐条写全文件名:行号，支持“业务标签|文件名:行号”逗号分隔）'),
    implLocation: z.string().max(1000).optional().describe('可选底层实现/XML 位置，纯文件名:行号（同类多处行号须逐条写全文件名:行号，支持“业务标签|文件名:行号”逗号分隔）'),
    id: z.string().min(1).optional(),
    laneId: z.string().min(1).optional(),
    groupId: z.string().min(1).optional(),
    isFrame: z.boolean().optional(),
    isCollapsed: z.boolean().optional(),
    headerColor: z.string().max(32).optional(),
    role: z.enum(['main', 'branch', 'annotation']).optional(),
    attachTo: z.string().min(1).optional(),
    earlyExit: z.boolean().optional(),
    style: styleSchema.optional(),
  }),
  z.object({
    op: z.literal('update_node'),
    id: z.string().min(1),
    title: z.string().min(1).optional(),
    label: z.string().min(1).optional(),
    content: z.string().max(10000).optional(),
    description: z.string().optional(),
    keyRules: z.array(nodeKeyRuleSchema).max(12).optional().describe('传 [] 可清空'),
    detailItems: z.array(nodeDetailItemSchema).max(20).optional().describe('传 [] 可清空'),
    techDetail: z.string().max(10000).optional(),
    sourceLocation: z.string().max(1000).optional(),
    implLocation: z.string().max(1000).optional(),
    groupId: z.string().min(1).nullable().optional(),
    isFrame: z.boolean().optional(),
    isCollapsed: z.boolean().optional(),
    headerColor: z.string().max(32).nullable().optional(),
    earlyExit: z.boolean().optional(),
    style: styleSchema.optional(),
  }),
  z.object({
    op: z.literal('delete_node'),
    id: z.string().min(1),
  }),
  z.object({
    op: z.literal('connect'),
    source: z.string().min(1),
    target: z.string().min(1),
    sourceHandle: borderHandleSchema.optional(),
    targetHandle: borderHandleSchema.optional(),
    label: z.string().optional(),
    kind: z.enum(['next', 'branch', 'loop', 'jump', 'annotate', 'tree']).optional(),
    strokeStyle: edgeStrokeStyleSchema.optional(),
    routingType: edgeRoutingSchema.optional(),
    style: edgeStyleSchema.optional(),
  }),
  z.object({
    op: z.literal('disconnect'),
    edgeId: z.string().min(1).optional(),
    source: z.string().min(1).optional(),
    target: z.string().min(1).optional(),
  }),
  z.object({
    op: z.literal('add_lane'),
    label: z.string().min(1),
    id: z.string().min(1).optional(),
    poolId: z.string().min(1).optional(),
  }),
  z.object({
    op: z.literal('move_to_lane'),
    nodeId: z.string().min(1),
    laneId: z.string().min(1),
  }),
  z.object({
    op: z.literal('move_node'),
    id: z.string().min(1),
    position: positionSchema,
  }),
  z.object({
    op: z.literal('update_edge'),
    id: z.string().min(1),
    label: z.string().optional(),
    sourceHandle: borderHandleSchema.optional(),
    targetHandle: borderHandleSchema.optional(),
    strokeStyle: edgeStrokeStyleSchema.optional(),
    routingType: edgeRoutingSchema.optional(),
    style: edgeStyleSchema.optional(),
  }),
  z.object({
    op: z.literal('insert_between'),
    source: z.string().min(1),
    target: z.string().min(1),
    node: z.object({
      id: z.string().min(1).optional(),
      type: flowNodeTypeSchema.optional(),
      title: z.string().min(1).optional(),
      label: z.string().min(1).optional(),
      content: z.string().max(10000).optional(),
      description: z.string().optional(),
      keyRules: z.array(nodeKeyRuleSchema).max(12).optional(),
      detailItems: z.array(nodeDetailItemSchema).max(20).optional(),
      techDetail: z.string().max(10000).optional(),
      sourceLocation: z.string().max(1000).optional(),
      implLocation: z.string().max(1000).optional(),
      laneId: z.string().min(1).optional(),
      groupId: z.string().min(1).optional(),
      style: styleSchema.optional(),
    }),
    edgeLabel: z.string().optional(),
    upstreamLabel: z.string().optional(),
    downstreamLabel: z.string().optional(),
    direction: z.enum(['RIGHT', 'DOWN']).optional(),
    strokeStyle: edgeStrokeStyleSchema.optional(),
    routingType: edgeRoutingSchema.optional(),
  }),
]);

export const applyOpsInputSchema = z.object({
  diagramId: z.string().min(1, 'diagramId 不能为空'),
  agentName: z.string().optional(),
  atomic: z.boolean().optional().default(false),
  ops: z.array(mcpOpSchema).min(1, 'ops 不能为空').max(100, '单次 ops 数量不能超过 100'),
}).superRefine((val, ctx) => {
  val.ops.forEach((op, idx) => {
    if (op.op === 'add_node' && !op.title?.trim() && !op.label?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ops', idx], message: 'add_node 必须提供非空 title 或 label' });
    }
    if (op.op === 'insert_between' && !op.node.title?.trim() && !op.node.label?.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['ops', idx, 'node'], message: 'insert_between.node 必须提供非空 title 或 label' });
    }
  });
});

export const getDrawingTemplateInputSchema = z.object({
  diagramType: z.enum([
    'flowchart',
    'swimlane',
    'tree',
    'topology',
    'timeline',
    'circuit-flow',
    'tiered-dag',
    'timeline-annotated',
    'org-chart',
  ]),
  edgeRouting: z.enum(EDGE_ROUTING_TYPES),
  orientation: z.enum(['vertical', 'horizontal']).optional(),
});

export const scaffoldDiagramInputSchema = z.object({
  diagramId: z.string().min(1),
  title: z.string().optional(),
  agentName: z.string().optional(),
  spec: diagramSpecSchema,
});

export const autoLayoutInputSchema = z.object({
  diagramId: z.string().min(1),
  direction: z.enum(['RIGHT', 'DOWN']).optional().describe('排版方向：DOWN (纵向默认) 或 RIGHT (横向)'),
  mode: z.enum(['circuit', 'layered', 'tree']).optional().describe('排版模式：circuit (电路控制流) / layered (ELK分层) / tree (树状纯直线)'),
  edgeRouting: z.enum(EDGE_ROUTING_TYPES).optional().describe('可选覆盖连线路由：orthogonal 正交折线 / straight 纯直线 / brace 弧线；省略则自动保留原图路由'),
  adaptiveEdgeLabels: z.boolean().optional().describe('是否启用长连线标签自适应换行与增距（默认沿用图表配置或 true）'),
  agentName: z.string().optional(),
});

export const getSelectionInputSchema = z.object({
  diagramId: z.string().min(1),
  nickname: z.string().optional(),
});

export const undoAiBatchInputSchema = z.object({
  diagramId: z.string().min(1),
  batchId: z.string().min(1).optional(),
});

export const listSnapshotsInputSchema = z.object({
  diagramId: z.string().min(1),
});

export const restoreSnapshotInputSchema = z.object({
  diagramId: z.string().min(1),
  snapshotId: z.string().min(1),
});

export const searchNodesInputSchema = z.object({
  diagramId: z.string().min(1),
  query: z.string().optional(),
  laneId: z.string().min(1).optional(),
  groupId: z.string().min(1).optional(),
  type: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

export const renameDiagramInputSchema = z.object({
  diagramId: z.string().min(1),
  title: z.string().min(1),
});

export const deleteDiagramInputSchema = z.object({
  diagramId: z.string().min(1),
});
