# FlowStudio

> 局域网多人实时协作画图平台（流程图 + 泳道图），主打**人机共治（Human-AI Co-Governance）**。

FlowStudio 专为局域网团队设计，结合现代 Web 技术与分布式 CRDT 协同算法，支持人类团队与外部 AI Agent（Claude / Cursor / IDE 插件）在同一画布上无缝协作、安全共治。

---

## ✨ 核心功能与特性

- 👥 **多人实时协同**：基于 Yjs CRDT + Hocuspocus WebSocket，支持多人同时编辑、光标移动、头像气泡与实时选中高亮。
- 🗂 **首页文件夹分类、丝滑拖拽与 MCP 接入说明**：支持单层文件夹分类（SQLite v3 持久化、局域网全员共享，删文件夹自动归入「未分类」不丢图）；流程图预览卡右上角提供基于 `@dnd-kit/react` 的自由拖动手柄与 GPU `DragOverlay` 浮层跟随，可拖入左侧文件夹归类（菜单同步提供「移动到文件夹」兜底）；左侧新增第 4 项「AI 接入说明」，动态读取当前服务地址并提供本机桥接与局域网 HTTP 直连一键复制配置、5 步接入流程、9 工具清单与排障说明。
- 🔐 **签名编辑权限与超级管理员模式**：每张图自动生成独立随机编辑签名（`editSign`），未带有效签名默认仅可查看（前后端 REST 与 WebSocket 双层拦写，本机 MCP 默认放行）；分享菜单区分「只读链接」与「可编辑授权链接（`#/diagram/:id?sign=...`）」并支持一键重置签名踢旧连接降级；内置隐秘超级管理员入口（`Ctrl+Shift+Alt+A` 或 2 秒内连点左上角 Logo 5 次）与 SQLite 哈希会话（支持环境变量 `FLOWSTUDIO_ADMIN_PASSWORD` 与 `FLOWSTUDIO_TRUST_PROXY` 适配云上反代部署）。
- 🎨 **丰富图形与泳道**：支持 9 种基础流程节点（矩形、圆角、判定、圆形、菱形、圆柱体等）、横向/竖向毛玻璃 Pool/Lane 泳道、正交折线 / 纯直线 / 弧线（一对多/多支线汇流）三种连线方式（线段横/纵向拖拽，实线/虚线/点线线型），以及右侧属性栏单/多选三档锁定与删除控制。
- 🤖 **AI 人机共治**：通过 Fastify MCP 端点默认暴露 9 大核心 MCP 画布操作工具（首位内置 `get_drawing_template` 一步到位选型工具，单次明确图类型与折线/直线/弧线后直接返回对应精简模板与规范；默认隐藏全库列表 `list_diagrams` 与 `resources/list` 入口，防模型空跑探测浪费 token，需要时可通过环境变量按需开启）；全范式默认纵向排版，支持显式横向正交转置同步。支持 `circuit-flow` 电路式控制流排版（入口出口共轴、同级居中、单边早退左右纯直线延伸与对称汇合、多支线自动拉长间距并优先以 `brace` 弧线分流/汇合、跨段 `jump` 就近无障碍绕行）、`swimlane` 泳道确定性排版（主干居中直下、门禁早退/结束边左右旁路直连、附注居中并列）、纯直线 `tree` 展开、节点 `title + content` 双层结构与按需详情交互（`[i]` 角标 + 浮动详情卡）、方向感知端口分摊与语义/几何软体检；画布具备 AI 批次悬浮卡片与防冲突撤回。
- 📸 **无损差异快照引擎**：恢复历史快照时全员 WebSocket 连接不断连，通过单一协同事务平滑应用差量，并支持快照另存为新图。
- 📐 **泳道感知自动排版**：集成 `elkjs` 分层排版引擎，先拓扑计算因果流向再投影至局部泳道，杜绝跨泳道倒流重叠。
- 🚀 **局域网一键开箱即用**：自动探测局域网 IP，单进程拉起 Web 静态资源托管与后端协同服务，自动唤起浏览器。

---

## 🏗 项目架构与模块职责

本项目采用 `pnpm workspace` 现代化 Monorepo 架构，全栈 TypeScript 开发：

```text
flowstudio/
├── packages/
│   ├── shared/                 # 共享层：数据契约、Zod Schema 校验、几何边框与端口分摊引擎
│   │   ├── src/schemas/        # 节点、连线、泳道、快照、MCP 操作的统一 Zod 定义
│   │   ├── src/render/         # 5 范式确定性渲染器（统一拓扑核、正交转置同步、circuit-flow、横/竖泳道旁路与标注对齐、加固 tree-layout 与端口分摊）
│   │   └── tests/              # 共享层 Schema 与端口分摊单测
│   │
│   ├── server/                 # 服务端：Fastify 5 + Hocuspocus CRDT + SQLite + MCP
│   │   ├── src/auth/           # 独立鉴权服务（图表签名校验、超级管理员会话、防爆破限流）
│   │   ├── src/db/             # SQLite 仓储（better-sqlite3，含文件夹、快照存储、编辑签名与管理员会话表）
│   │   ├── src/collaboration/  # Hocuspocus WebSocket 协同、AI 批次防冲突账本 (AiBatchManager)
│   │   ├── src/mcp/            # Fastify /mcp 端点（JSON-RPC 2.0 / Streamable HTTP）及 9 大核心 MCP 工具
│   │   ├── src/routes/         # REST API 路由（图表/文件夹 CRUD、权限与管理员登录、快照时间线）
│   │   └── tests/              # 服务端单元测试与 5 客户端并发协作 / M4 人机共治 E2E 测试
│   │
│   └── web/                    # 前端：React 19 + Vite + Tailwind CSS + @xyflow/react
│       ├── src/features/
│       │   ├── auth/           # 本地签名存储、URL 签名剥离、管理员会话状态与隐秘验证弹窗
│       │   ├── canvas/         # React Flow 画布、9 种基础节点、毛玻璃 Pool/Lane 泳道、Waypoint 折点连线
│       │   ├── collaboration/  # YjsDocBridge 双向数据绑定、多人光标/头像/选中高亮、AI 批次悬浮卡片
│       │   ├── dashboard/      # 首页工作台（文件夹分类侧栏、@dnd-kit/react 拖拽归类、模板库与 MCP AI 接入说明）
│       │   ├── layout/         # elkjs 泳道感知自动排版引擎、泳道自动扩容与吸附计算
│       │   ├── snapshot/       # 快照抽屉面板（时间线卡片、无损恢复、另存为新图）
│       │   ├── shape-palette/  # 左侧图形库拖拽面板（含基础形状与泳道模板分组）
│       │   └── topbar/         # 顶部操作栏（图名称内联编辑、排版、导出、主题切换）
│       └── tests/              # 前端组件与算法测试套件
│
├── data/                       # 运行时持久化数据目录（SQLite 数据库与 WAL，已 gitignore）
├── scripts/                    # 运维与验收脚本（start.bat, dev-all.bat, stop.bat, restart.bat, pull.bat, render-acceptance-svg.mjs）
├── mcp/                        # MCP stdio 桥接脚本（flowstudio-mcp.cjs，支持 Agent 启动自动拉起与断连自恢复）
└── .work/                      # 项目标准文档中心（文件夹英文简称，文档中文）
    ├── prd/                    # 产品需求规格说明书与已实现功能全景清单
    └── dev/                    # 开发与测试文档（含强制维护的功能更新/修复Bug时间轴及 YYYY-MM-DD- 专题文档）
```

---

## 🚀 快速开始

### 环境要求
- **Node.js** >= 20.0.0
- **pnpm** >= 9.0.0

### 1. 安装依赖与编译
```bash
# 安装依赖
pnpm install

# Monorepo 全局编译
pnpm build
```

### 2. 生产单进程启动与无交互启停（推荐）
直接运行 `scripts/start.bat` 或通过 pnpm 脚本启停：
```bash
# 方式一：人工双击/前台启动（自动构建、检测端口并自动打开浏览器）
scripts\start.bat
pnpm start

# 方式二：无人值守后台启停（适合 Agent / CI 自动化，不弹浏览器、不阻塞交互）
pnpm restart                # 等价于 stop.bat --yes && start.bat --background
scripts\restart.bat --skip-build
scripts\start.bat --background
scripts\stop.bat --yes
```
启动成功后，控制台将输出本机直连与局域网访问地址（如 `http://192.168.x.x:3000`），后台模式会轮询 `/health` 就绪后返回；局域网内其他设备直接通过浏览器访问即可实时协同画图。

### 3. 开发模式
```bash
# 单独启动前端 Vite 热更新（默认端口 5173）
pnpm dev

# 或一键启动前后端双窗口开发模式
scripts\dev-all.bat
```

---

## 🧪 自动化测试

项目具备高覆盖率的自动化测试套件，涵盖共享 Schema、服务端 REST API、Hocuspocus 协同同步、5 客户端并发协作以及 M4 人机共治端到端测试：

```bash
# 运行全部 96 个测试文件（602 个测试用例）
pnpm test
```

---

## 🤖 外部 AI 工具接入（MCP Server）

FlowStudio 内置 Fastify 原生 MCP 服务（端点 `/mcp`，遵循 Model Context Protocol 标准），并提供跨平台 stdio 转发桥接脚本 [`mcp/flowstudio-mcp.cjs`](file:///e:/workspace/my-workspace/flowstudio/mcp/flowstudio-mcp.cjs)。

当 `--url` 指向本机（`127.0.0.1` / `localhost` / `::1`）时，Agent 启动 `flowstudio-mcp.cjs` 会**自动探测并在后台静默拉起 FlowStudio 服务**（产物缺失时先自动构建），且在服务端重启或意外断连后自动重拉自愈；常用可选参数：`--url <url>`、`--no-autostart`、`--startup-timeout <ms>`、`--request-timeout <ms>`。

### 在 Antigravity / Cursor / Claude Desktop 中配置

在 Agent / IDE 的 MCP 配置文件（如 `~/.gemini/config/mcp_config.json`、`~/.cursor/mcp.json` 或 Claude Desktop 配置）中添加（将路径替换为本机仓库实际路径）：

```json
{
  "mcpServers": {
    "flowstudio": {
      "command": "node",
      "args": [
        "<project-root>/mcp/flowstudio-mcp.cjs",
        "--url",
        "http://127.0.0.1:3000/mcp"
      ]
    }
  }
}
```

### 9 大标准 MCP 协作工具（默认收口冗余入口）

> **入口收口策略**：`list_diagrams`（全库列表）与 `resources/list` / `resources/read` 默认不暴露（返回 `-32601`），防止 AI 画图前顺手全量探测浪费 token；确需开启时可通过服务端环境变量 `FLOWSTUDIO_MCP_ENABLE_LIST=1`、`FLOWSTUDIO_MCP_ENABLE_RESOURCES=1` 按需放开。

| 工具名称 | 功能描述 |
|---|---|
| `get_drawing_template` | **画图前优先单次调用**：一次性明确图类型（`flowchart` / `swimlane` / `tree` / `topology` / `timeline`）、连线风格（`orthogonal` 折线 / `straight` 直线 / `brace` 弧线）与可选方向（默认 `vertical`），直接返回唯一匹配的精简标杆模板与绘图规范 |
| `create_diagram` | **仅确定新建图表时调用一次**：创建空白图表并返回访问直连 URL，紧接调用 `scaffold_diagram` 写入内容 |
| `get_diagram` | **仅已知 `diagramId` 且需改全图时调用**：获取指定图表的全部节点（含 `title` / `content`）、连线与泳道结构数据（局部查找优先 `search_nodes`） |
| `search_nodes` | 按关键词（同步匹配 `title`/`label`/`content`）、泳道或节点类型局部检索节点及直接关联连线 |
| `get_selection` | **仅用户提及选区时调用**：获取指定客户端或全体在线同事当前选中的节点 ID 与数据（禁止作为前置探测） |
| `scaffold_diagram` | 依据 DiagramSpec 语义规范生成或重渲染图表（支持 `title` + `content` 双层表达、`circuit-flow` 电路控制流与同级居中对齐、多支线自动拉长纵距与优先 `brace` 弧线、跨段 `jump` 最短无障碍侧廊、`tree` 纯直线树展开、横/竖泳道 `swimlane`、`tiered-dag` 与 `timeline-annotated` 五范式；支持 `earlyExit` 早退向左右纯直线延伸与 `edgeRouting` 折线/纯直线/弧线） |
| `apply_ops` | 原子事务级执行批量增量操作（仅用于局部增量编辑；`add_node`/`update_node`/`insert_between` 支持 `title` + `content` 与 `earlyExit`，`connect` 自动按流向选边并避让回环，含几何重叠/越界/逆流软体检 `warnings`） |
| `auto_layout` | 触发服务端智能排版（支持 `circuit` 电路控制流、`layered` 分层正交与 `tree` 树状纯直线；自动保留原图直线/折线/弧线不被误洗，多支线自动拉长间距并优先以弧线分流/汇合，跨段 `jump` 就近无障碍绕行，支持 `direction` 与 `meta` 回写并刷新端口分布） |
| `undo_ai_batch` | 撤回指定或最近一条活跃 AI 批次（字段级防冲突保留人类同事修改） |

---

## 📦 核心技术栈

- **Frontend**：React 19, [@xyflow/react](https://reactflow.dev/) (React Flow), Vite, Tailwind CSS v4, Zustand, Lucide React
- **Backend**：Fastify 5, [@hocuspocus/server](https://tiptap.dev/docs/hocuspocus), [better-sqlite3](https://github.com/WiseLibs/better-sqlite3), Yjs, [elkjs](https://github.com/kieler/elkjs)
- **Shared & Tooling**：TypeScript 5.7, Vitest 5, Zod 4, pnpm workspaces

---

## 🔐 权限与云上部署环境变量

- `FLOWSTUDIO_ADMIN_PASSWORD`：覆盖服务端超级管理员登录密码（**公网/企业云上部署时务必显式设置**）。
- `FLOWSTUDIO_TRUST_PROXY`：配置 Fastify `trustProxy`（**公网/企业部署建议填写可信反代 IP/CIDR，避免盲目设为 `true` 被伪造 `X-Forwarded-For`**），以便在 Nginx/SLB 反向代理后按真实客户端 IP 做登录限流。
- `/mcp` 端点默认对本机放行；若部署到公网云环境，建议通过内网或反向代理限制访问来源。
- 管理员会话仅在 SQLite `admin_sessions` 表存 Token 的 SHA-256 哈希，12 小时过期且支持登出吊销；URL 分享链接仅使用 `#/diagram/:id?sign=...`（校验通过后立即从地址栏剔除 `sign`）。

---

## 📄 规则与规范

- 面向 AI Agent 的规范与红线守则请参阅 [AGENTS.md](file:///e:/workspace/my-workspace/flowstudio/AGENTS.md)。
