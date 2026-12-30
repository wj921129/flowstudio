import type { DiagramSpec, Paradigm, SpecEdgeRouting, SwimlaneOrientation } from '@flowstudio/shared';

export type DrawingTemplateType = 'flowchart' | 'swimlane' | 'tree' | 'topology' | 'timeline';

export type DrawingTemplateInputType =
  | DrawingTemplateType
  | 'circuit-flow'
  | 'tiered-dag'
  | 'timeline-annotated'
  | 'org-chart';

export interface GetDrawingTemplateInput {
  diagramType: DrawingTemplateInputType;
  edgeRouting: SpecEdgeRouting;
  orientation?: SwimlaneOrientation;
}

export interface DrawingTemplateResult {
  diagramType: DrawingTemplateType;
  paradigm: Paradigm;
  edgeRouting: SpecEdgeRouting;
  orientation: SwimlaneOrientation;
  routingSummary: string;
  rules: string[];
  template: DiagramSpec;
  nextStep: string;
}

const TYPE_TO_CANONICAL: Record<DrawingTemplateInputType, DrawingTemplateType> = {
  flowchart: 'flowchart',
  'circuit-flow': 'flowchart',
  swimlane: 'swimlane',
  tree: 'tree',
  'org-chart': 'tree',
  topology: 'topology',
  'tiered-dag': 'topology',
  timeline: 'timeline',
  'timeline-annotated': 'timeline',
};

const TYPE_TO_PARADIGM: Record<DrawingTemplateType, Paradigm> = {
  flowchart: 'circuit-flow',
  swimlane: 'swimlane',
  tree: 'tree',
  topology: 'tiered-dag',
  timeline: 'timeline-annotated',
};

const COMMON_RULES = [
  '节点详情分层：title 写 4~14 字短标题，content 写纯业务总述；关键状态/判断/阈值放 keyRules（默认可见）；detailItems 仅放同一原子步骤内不改走向的同构校验明细并逐项绑 sourceLocation/implLocation（右下角一键复制，公共位置支持“业务标签|文件名:行号”，同类多处行号亦须逐条写全文件名:行号）；方法/SQL 放 techDetail（默认折叠）。',
  '原子节点与分层铁律：凡改变流程走向、路由到不同主体或产生独立早退的判断必须拆为画布独立 decision 与分支节点，严禁折叠进单节点 detailItems；跨业务域超大体系可按 L1 全景总图 + L2 子图拆分并挂载链接。',
  '整图初始化必须一次调用 scaffold_diagram，禁止用 apply_ops 逐点拼装整图；局部微调再用 apply_ops。',
];

function buildRoutingSummary(type: DrawingTemplateType, routing: SpecEdgeRouting): string {
  if (routing === 'orthogonal') {
    if (type === 'tree') {
      return '正交折线：树状层级按 90° 直角分叉连接；如需极简调用链视觉，可改选 straight 或单边指定 routingType:"straight"。';
    }
    return '正交折线（推荐）：主干直连、分支直角对齐汇合、循环与跨段连线自动避让；个别边可用 routingType:"straight" 单独覆盖。';
  }
  if (routing === 'brace') {
    return '弧线汇流曲线（推荐一对多 / 多对一及多支线分流展示）：同一端共享居中锚点，每条边以对称平滑弧线优雅展开并保留独立标签与高亮；可对单边用 routingType:"orthogonal" 覆盖回环边。';
  }
  if (type === 'tree') {
    return '纯直线（树状图推荐）：父子与多父共享汇聚节点直接直线连接；若存在回环边，可对该单边加 routingType:"orthogonal"。';
  }
  if (type === 'flowchart') {
    return '纯直线电路流：早退分支自动外置、短支路居内防穿切；若含循环回退边（kind:"loop"），建议对该单边指定 routingType:"orthogonal"。';
  }
  return '纯直线：全图默认直连减少折角；遇到跨泳道折返或循环回退边时，可对单边指定 routingType:"orthogonal" 避让。';
}

function buildRules(type: DrawingTemplateType, routing: SpecEdgeRouting, orientation: SwimlaneOrientation): string[] {
  const dirRule = `当前方向 orientation:"${orientation}"（${orientation === 'vertical' ? '自上而下纵向' : '自左向右横向'}），edgeRouting:"${routing}"。`;
  switch (type) {
    case 'flowchart':
      return [
        dirRule,
        '唯一入口与出口共主轴；单边守卫/throw/return 节点标 earlyExit:true（主流程直下、早退与判断同行向左右直线延伸）。',
        '平级多路分叉标 kind:"branch" 自动居中对称横展并在汇合点回归主轴（2~5 条支线动态拉长纵距并按独立平行正交轨道错开防重合，同级支线 ≥ 6 条时自动升级为 brace 弧线分流/汇合；长连线标签自动按业务语义换行并拉长连线避遮盖）；循环回退标 kind:"loop"；跨段跳过标 kind:"jump"（自动按目标相对方位选最短无障碍侧廊）；附注用 type:"comment" + attachTo + kind:"annotate"。',
        '单层 groups 克制原则（四不原则）：仅在 ≥20 业务节点且含高内聚复杂支线/独立子域时按需声明 groups（id/title/summary/collapsed/headerColor，每组宜 4~15 节点、跨组边少）；① 中小图（<20 节点）直接平铺不用 groups；② 入口、主干核心步骤、顶层路由 decision、关键汇合与出口必须留在画布顶层（不填 groupId），严禁全图装箱或单组套壳；③ 纯线性阶段不切盒；④ collapsed 默认 false 展开分区，仅 ≥35 节点或含多个高密度并行子通道时按需设 collapsed:true 配合画中画展开。',
        ...COMMON_RULES,
      ];
    case 'swimlane':
      return [
        dirRule,
        'swimlane 必填非空 lanes（按角色/系统/端顺序定义），每个业务节点必须指定合法 laneId；附注节点通过 attachTo 自动归属宿主泳道。',
        '同泳道决策的早退/结束分支可标 earlyExit:true 或作为分支旁路直连，保证主干居中直下不偏移；回退边标 kind:"loop"。',
        ...COMMON_RULES,
      ];
    case 'tree':
      return [
        dirRule,
        '树状层级自动居中展开，支持多个父节点汇聚到同一共享下游节点（如共享数据库/网关）；异步或弱依赖边可用 strokeStyle:"dashed"。',
        '普通树边省略 kind（默认 next）或标 kind:"tree"；不支持节点自环，附注用 type:"comment" + attachTo。',
        ...COMMON_RULES,
      ];
    case 'topology':
      return [
        dirRule,
        'tiered-dag 为严格无环分层 DAG，自动按入度依赖分层并同层居中；常用节点类型：io / arch-gateway / subprocess / database。',
        '硬性约束：禁止有向环，不允许附注节点或 kind:"branch"/"loop"/"jump"，所有连线必须使用默认 kind:"next"。',
        ...COMMON_RULES,
      ];
    case 'timeline':
      return [
        dirRule,
        '主干按时间/里程碑阶段严格顺序推进，支持给任意主干阶段挂载多条附注（type:"comment" + attachTo + kind:"annotate"）。',
        '回退整改标 kind:"loop"（必须指向更早阶段），跨阶段直达标 kind:"jump"（必须指向更晚阶段）。',
        ...COMMON_RULES,
      ];
  }
}

function buildTemplate(
  type: DrawingTemplateType,
  routing: SpecEdgeRouting,
  orientation: SwimlaneOrientation,
): DiagramSpec {
  switch (type) {
    case 'flowchart':
      return {
        paradigm: 'circuit-flow',
        orientation,
        edgeRouting: routing,
        nodes: [
          { id: 'entry', title: '接收业务请求', type: 'start-end', content: '接收发起请求并完成身份与状态准入。', techDetail: '验签并初始化上下文对象', sourceLocation: 'OrderController.java:42' },
          { id: 'guard', title: '参数与幂等？', type: 'decision', content: '检查必填信息是否完整并防重复提交。' },
          { id: 'err-exit', title: '返回参数异常', type: 'start-end', earlyExit: true, content: '校验不通过时直接退回请求。', techDetail: '返回 400 BAD_REQUEST' },
          {
            id: 'route',
            title: '业务策略分流',
            type: 'decision',
            content: '按业务规则分流至快速或标准通道。',
            keyRules: [
              { label: '通道上限', value: '快速 ≤ 5 万' },
              { label: '兜底策略', value: '默认标准通道' },
            ],
            detailItems: [
              { title: '快速通道', condition: '低风险小额', summary: '直连处理缩短耗时。', sourceLocation: 'FastRoute.java:24' },
              { title: '标准通道', condition: '高额或复核', summary: '补全风控核验后放行。', sourceLocation: 'StdRoute.java:36' },
            ],
          },
          { id: 'path-a', title: '快速通道处理' },
          { id: 'path-b', title: '标准校验处理' },
          { id: 'merge', title: '落库记账汇总', type: 'database', content: '保存业务单据并更新当前状态。', sourceLocation: 'OrderService.java:108', implLocation: 'OrderMapper.xml:30' },
          { id: 'sync-ok', title: '回调通知成功？', type: 'decision' },
          { id: 'retry', title: '退避重试补偿', type: 'io', content: '指数退避最多重试 3 次。' },
          { id: 'done', title: '处理完成返回', type: 'start-end' },
          { id: 'note-1', title: '守卫就近早退，双路对称汇合', type: 'comment', attachTo: 'route' },
        ],
        edges: [
          { from: 'entry', to: 'guard' },
          { from: 'guard', to: 'err-exit', kind: 'branch', label: '否' },
          { from: 'guard', to: 'route', label: '是' },
          { from: 'route', to: 'path-a', kind: 'branch', label: '快速' },
          { from: 'route', to: 'path-b', kind: 'branch', label: '标准' },
          { from: 'path-a', to: 'merge' },
          { from: 'path-b', to: 'merge' },
          { from: 'merge', to: 'sync-ok' },
          { from: 'sync-ok', to: 'retry', kind: 'branch', label: '超时' },
          { from: 'retry', to: 'sync-ok', kind: 'loop', label: '重试<3', ...(routing === 'straight' || routing === 'brace' ? { routingType: 'orthogonal' as const } : {}) },
          { from: 'sync-ok', to: 'done', label: '成功' },
          { from: 'route', to: 'note-1', kind: 'annotate' },
        ],
      };
    case 'swimlane':
      return {
        paradigm: 'swimlane',
        orientation,
        edgeRouting: routing,
        lanes: [
          { id: 'lane-client', label: '客户端' },
          { id: 'lane-server', label: '服务端' },
          { id: 'lane-admin', label: '管理端' },
        ],
        nodes: [
          { id: 'c-submit', title: '提交业务请求', type: 'start-end', laneId: 'lane-client' },
          { id: 's-check', title: '风控校验通过？', type: 'decision', laneId: 'lane-server', content: '核查权限与风险等级决定是否放行。', techDetail: '校验权限、频控与风险分值。', sourceLocation: 'RiskService.java:64' },
          { id: 's-reject', title: '拦截并拒绝', type: 'start-end', laneId: 'lane-server', earlyExit: true, content: '高风险请求直接拒绝并留痕审计。' },
          { id: 'a-review', title: '人工合规复核', laneId: 'lane-admin', content: '中风险工单由运营人员人工确认。' },
          { id: 's-exec', title: '落单记账发通知', type: 'database', laneId: 'lane-server', implLocation: 'OrderMapper.xml:42' },
          { id: 'c-result', title: '展示处理结果', type: 'start-end', laneId: 'lane-client' },
          { id: 's-note', title: '高危直拒，中风险转复核后回流', type: 'comment', attachTo: 's-check' },
        ],
        edges: [
          { from: 'c-submit', to: 's-check' },
          { from: 's-check', to: 's-reject', kind: 'branch', label: '高危' },
          { from: 's-check', to: 'a-review', kind: 'branch', label: '复核' },
          { from: 's-check', to: 's-exec', label: '通过' },
          { from: 'a-review', to: 's-exec', label: '复核通过' },
          { from: 's-exec', to: 'c-result' },
          { from: 's-check', to: 's-note', kind: 'annotate' },
        ],
      };
    case 'tree':
      return {
        paradigm: 'tree',
        orientation,
        edgeRouting: routing,
        nodes: [
          { id: 'api', title: '订单创建入口', type: 'arch-gateway', content: '统一受理订单创建请求。', techDetail: 'POST /api/order/create', sourceLocation: 'OrderController.java:28' },
          { id: 'auth', title: '鉴权与缓存校验', type: 'arch-cache' },
          { id: 'svc', title: '订单核心服务', type: 'arch-microservice', content: '协调扣库存、写流水与状态推进。', sourceLocation: 'OrderService.java:56' },
          { id: 'mq', title: '异步消息通知', type: 'io' },
          { id: 'stock', title: '扣减商品库存' },
          { id: 'save', title: '写入订单流水' },
          { id: 'db', title: '订单主表', type: 'database', content: '多个下游共同写入订单主记录。', techDetail: '表名：t_order', implLocation: 'OrderMapper.xml:20' },
        ],
        edges: [
          { from: 'api', to: 'auth' },
          { from: 'api', to: 'svc' },
          { from: 'api', to: 'mq', strokeStyle: 'dashed', label: '异步' },
          { from: 'svc', to: 'stock' },
          { from: 'svc', to: 'save' },
          { from: 'stock', to: 'db', label: '锁行' },
          { from: 'save', to: 'db', label: '落库' },
        ],
      };
    case 'topology':
      return {
        paradigm: 'tiered-dag',
        orientation,
        edgeRouting: routing,
        nodes: [
          { id: 'client', title: 'Web / App 端', type: 'io' },
          { id: 'gateway', title: 'API 网关鉴权', type: 'arch-gateway', content: '统一路由、限流与 TLS 卸载。' },
          { id: 'app-a', title: '交易核心集群', type: 'subprocess' },
          { id: 'app-b', title: '风控决策集群', type: 'subprocess' },
          { id: 'cache', title: 'Redis 缓存集群', type: 'database' },
          { id: 'db', title: '主从关系数据库', type: 'database' },
        ],
        edges: [
          { from: 'client', to: 'gateway' },
          { from: 'gateway', to: 'app-a' },
          { from: 'gateway', to: 'app-b' },
          { from: 'app-a', to: 'cache' },
          { from: 'app-a', to: 'db' },
          { from: 'app-b', to: 'db' },
        ],
      };
    case 'timeline':
      return {
        paradigm: 'timeline-annotated',
        orientation,
        edgeRouting: routing,
        nodes: [
          { id: 'p1', title: '需求立项评审', type: 'start-end', content: '明确业务目标、验收口径与里程碑。' },
          { id: 'p2', title: '架构与接口设计' },
          { id: 'p3', title: '核心开发与联调' },
          { id: 'p4', title: '压测与安全验收？', type: 'decision' },
          { id: 'p5', title: '灰度与全量发布', type: 'start-end' },
          { id: 'n1', title: '产研测三方签字锁定基线', type: 'comment', attachTo: 'p1' },
          { id: 'n4', title: '核心指标达标后方可放行', type: 'comment', attachTo: 'p4' },
        ],
        edges: [
          { from: 'p1', to: 'p2' },
          { from: 'p2', to: 'p3' },
          { from: 'p3', to: 'p4' },
          { from: 'p4', to: 'p5', label: '通过' },
          { from: 'p4', to: 'p3', kind: 'loop', label: '整改' },
          { from: 'p1', to: 'n1', kind: 'annotate' },
          { from: 'p4', to: 'n4', kind: 'annotate' },
        ],
      };
  }
}

export function getDrawingTemplate(input: GetDrawingTemplateInput): DrawingTemplateResult {
  const diagramType = TYPE_TO_CANONICAL[input.diagramType];
  const paradigm = TYPE_TO_PARADIGM[diagramType];
  const orientation: SwimlaneOrientation = input.orientation ?? 'vertical';
  const edgeRouting = input.edgeRouting;
  return {
    diagramType,
    paradigm,
    edgeRouting,
    orientation,
    routingSummary: buildRoutingSummary(diagramType, edgeRouting),
    rules: buildRules(diagramType, edgeRouting, orientation),
    template: buildTemplate(diagramType, edgeRouting, orientation),
    nextStep: '已完成模板与连线风格选型，勿再调用 resources/list 或重复请求模板；直接调用 create_diagram（如尚无 diagramId）与 scaffold_diagram 生成图表。',
  };
}
