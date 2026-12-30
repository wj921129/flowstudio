import { z } from 'zod';
import { EDGE_STROKE_STYLES } from '../constants.js';
import { nodeDetailItemSchema, nodeKeyRuleSchema } from '../schemas/diagram-schema.js';
import { FLOW_NODE_TYPES, type FlowNodeType } from '../types.js';

export const borderHandleSchema = z
  .string()
  .regex(/^(top|right|bottom|left)(@(\d+(?:\.\d+)?))?$/, '连接桩格式须为 top|right|bottom|left 或 side@0.04~0.96')
  .refine((val) => {
    const idx = val.indexOf('@');
    if (idx === -1) return true;
    const num = Number.parseFloat(val.slice(idx + 1));
    return Number.isFinite(num) && num >= 0.04 && num <= 0.96;
  }, '连接桩偏移量必须在 0.04~0.96 之间');

const specNodeTypeSchema = z.enum(
  FLOW_NODE_TYPES.filter((t) => t !== 'pool' && t !== 'lane') as unknown as [FlowNodeType, ...FlowNodeType[]],
);

export const specGroupSchema = z.object({
  id: z.string().min(1).describe('分组唯一 ID（不可与节点 ID 冲突）'),
  title: z.string().min(1).optional().describe('分组业务短标题（如独立子通道/子域名称）'),
  label: z.string().min(1).optional().describe('兼容标题字段（推荐优先使用 title）'),
  summary: z.string().max(500).optional().describe('分组纯业务摘要（折叠卡片展示）'),
  collapsed: z.boolean().optional().describe('是否默认折叠为全景卡片（默认 false 展开分区；仅全图 ≥35 节点或含多个高密度并行子通道时按需设 true，避免整图主干全折成盲盒）'),
  headerColor: z.string().max(32).optional().describe('可选分组标题栏色标'),
}).refine((g) => Boolean(g.title?.trim() || g.label?.trim()), {
  message: '分组必须提供非空 title 或 label',
});

export const specNodeSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).optional().describe('节点简洁业务标题（4~14 字，面向产品/运营/开发直观可读，避免英文方法名与晦涩缩写）'),
  label: z.string().min(1).optional().describe('兼容显示文本字段（推荐优先使用 title）'),
  type: specNodeTypeSchema.optional(),
  role: z.enum(['main', 'branch', 'annotation']).optional().describe('语义角色：main 主干 / branch 分支 / annotation 附注（circuit-flow 可省略）'),
  laneId: z.string().min(1).optional().describe('swimlane 所属泳道 ID'),
  groupId: z.string().min(1).optional().describe('可选，circuit-flow 所属单层分组 ID；入口、主干核心步骤、顶层路由 decision、关键汇合与出口应留空保持在画布顶层，仅将高内聚复杂支线/独立子域节点放入分组'),
  attachTo: z.string().min(1).optional().describe('附注宿主业务节点 ID'),
  content: z.string().max(10000).optional().describe('面向产品、运营与开发的纯业务说明（讲清业务总述与结果，不夹代码变量和文件路径/行号）'),
  description: z.string().optional().describe('兼容详述字段（推荐优先使用 content）'),
  keyRules: z.array(nodeKeyRuleSchema).max(12).optional().describe('可选关键状态/判断/阈值摘要（默认直接展示，不需展开开发细节）'),
  detailItems: z.array(nodeDetailItemSchema).max(20).optional().describe('可选同一原子步骤内的同构校验/规则明细列表（每条可含 title、condition、summary 及专属 sourceLocation/implLocation）；改变流程走向、路由到不同主体或产生独立早退的判断必须拆为画布独立 decision 与分支节点，勿折叠进单节点'),
  techDetail: z.string().max(10000).optional().describe('可选开发实现细节（方法名、字段条件、SQL、错误码等，画布浮窗默认折叠）'),
  sourceLocation: z.string().max(1000).optional().describe('可选主源码位置，仅保留纯文件名与行号（同类多处行号须逐条写全文件名:行号，支持“业务标签|文件名:行号”逗号分隔），画布右下角一键复制'),
  implLocation: z.string().max(1000).optional().describe('可选底层实现/XML/被调位置，纯文件名与行号（同类多处行号须逐条写全文件名:行号，支持“业务标签|文件名:行号”逗号分隔），画布右下角一键复制'),
  earlyExit: z.boolean().optional().describe('是否中途 throw/return 提前结束（不汇入主流程）'),
}).refine((n) => Boolean(n.title?.trim() || n.label?.trim()), {
  message: '节点必须提供非空 title 或 label',
});

export const specEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  kind: z.enum(['next', 'branch', 'loop', 'jump', 'annotate', 'tree']).optional().describe('边语义：next 顺延 / branch 分支 / loop 循环回退 / jump 跨段旁路 / annotate 附注 / tree 树边'),
  label: z.string().optional(),
  strokeStyle: z.enum(EDGE_STROKE_STYLES).optional().describe('线型：solid 实线 / dashed 虚线（异步/旁路）/ dotted 点线'),
  routingType: z.enum(['orthogonal', 'straight', 'brace']).optional().describe('单边路由覆盖：orthogonal 正交折线 / straight 纯直线 / brace 弧线'),
  sourceHandle: borderHandleSchema.optional(),
  targetHandle: borderHandleSchema.optional(),
});

export const diagramSpecSchema = z.object({
  paradigm: z.enum(['circuit-flow', 'timeline-annotated', 'swimlane', 'tiered-dag', 'tree']).describe('范式：circuit-flow 电路控制流(首选) / tree 树状直线调用图 / swimlane 跨角色泳道 / tiered-dag 分层拓扑 / timeline-annotated 纵向时间线'),
  orientation: z.enum(['horizontal', 'vertical']).optional().describe('主方向：默认 vertical(纵向)，显式指定 horizontal 可切换横向同步排版'),
  edgeRouting: z.enum(['orthogonal', 'straight', 'brace']).optional().describe('默认连线路由：orthogonal 正交折线(默认) / straight 纯直线 / brace 弧线'),
  adaptiveEdgeLabels: z.boolean().optional().describe('是否自适应按业务语义换行长连线标签并动态拉长连线避遮盖（默认 true）'),
  title: z.string().optional(),
  lanes: z.array(z.object({ id: z.string().min(1), label: z.string().min(1) })).optional().describe('swimlane 泳道有序定义列表'),
  groups: z.array(specGroupSchema).optional().describe('可选，circuit-flow 单层平级分组容器定义列表（仅建议全图 ≥20 业务节点且含高内聚复杂子通道/独立子域时按需使用，每组宜 4~15 节点；中小图与线性阶段直接平铺，严禁全图装箱或单组套壳）'),
  nodes: z.array(specNodeSchema).describe('节点集合'),
  edges: z.array(specEdgeSchema).describe('连线集合'),
}).refine((s) => s.paradigm !== 'swimlane' || Boolean(s.lanes && s.lanes.length > 0), {
  message: 'swimlane 范式必须提供非空 lanes',
});
