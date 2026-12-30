<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-light.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/logo-dark.svg" />
  <img src="assets/logo.svg" alt="FlowStudio logo" width="80" />
</picture>

# FlowStudio

**面向人类团队与 AI Agent 的实时协作画图平台（流程图 + 泳道图 · 人机共治）**

[![版本](https://img.shields.io/badge/version-0.1.0-2563EB?style=flat-square&labelColor=0F172A)](#快速开始)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-22C55E?style=flat-square&logo=node.js&logoColor=white&labelColor=0F172A)](#快速开始)
[![pnpm >= 9](https://img.shields.io/badge/pnpm-%3E%3D9-F69220?style=flat-square&logo=pnpm&logoColor=white&labelColor=0F172A)](#快速开始)
[![MCP 9 大核心工具](https://img.shields.io/badge/MCP-9%20core%20tools-8B5CF6?style=flat-square&labelColor=0F172A)](#ai-agent-接入mcp)
[![21 类节点与 5 范式](https://img.shields.io/badge/nodes-21%20types%20%C2%B7%205%20paradigms-0EA5E9?style=flat-square&labelColor=0F172A)](#确定性渲染范式与连线路由)
[![自动化测试](https://img.shields.io/badge/tests-96%20suites%20%C2%B7%20601%20cases-10B981?style=flat-square&labelColor=0F172A)](#自动化测试)
[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white&labelColor=0F172A)](#核心技术栈)
[![React 19](https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white&labelColor=0F172A)](#核心技术栈)
[![Fastify 5](https://img.shields.io/badge/Fastify-5-202020?style=flat-square&logo=fastify&logoColor=white&labelColor=0F172A)](#核心技术栈)

[English](README.md) · 简体中文 · [快速开始](#快速开始) · [渲染范式](#确定性渲染范式与连线路由) · [系统架构](#系统架构) · [MCP 接入](#ai-agent-接入mcp) · [权限与部署](#权限与环境变量)

</div>

<br />

**FlowStudio** 是一款全栈 TypeScript 实时协作画图平台，聚焦**流程图、泳道图、代码调用树、系统拓扑与时间线**，主打**人机共治（Human-AI Co-Governance）**。它结合 Yjs CRDT、Hocuspocus v4、React 19、Fastify 5、SQLite 与原生 [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) 端点，让人类团队与外部 AI Agent（Antigravity、Cursor、Claude Desktop 或自研 Agent）在同一画布上安全共治，并支持**本机运行、私有内网、自托管服务器与云端反向代理**等多场景部署。

| 节点类型 | 渲染范式 | 核心 MCP 工具 | 自动化测试 |
| :---: | :---: | :---: | :---: |
| **21**<br><sub>流程 · 泳道 · 架构 · UML · 形状</sub> | **5**<br><sub>13 套预设模板 · 3 种路由</sub> | **9**<br><sub>默认收口防无效探测</sub> | **96 / 601**<br><sub>单测 · E2E · 5 端 CRDT</sub> |

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/preview-canvas-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/preview-canvas-light.png" />
    <img src="assets/preview-canvas-light.png" alt="FlowStudio 画布实时渲染出金指令电路控制流预设（含双层节点详情、早退外延翼与 AI 批次控制条）" width="100%" />
  </picture>
  <br />
  <sub><em>编辑器画布实拍：内置 <code>flowchart-circuit-code</code> 预设，支持亮/暗主题自适应、双层节点详情、导航缩略图与 AI 批次审阅控制。</em></sub>
</p>

---

## 核心特性

| 维度 | 核心能力说明 |
| :--- | :--- |
| **多人实时协同** | 基于 Yjs CRDT + Hocuspocus v4 WebSocket，支持多人同时编辑、实时光标、彩色头像气泡、选区描边高亮、视角带看跟随（Spotlight）、客户端隔离撤销重做，以及锚定批注讨论串与评审模式（Review Mode）。 |
| **AI 人机共治** | Fastify 原生内置 `/mcp` 端点（JSON-RPC 2.0 / Streamable HTTP）并配套跨平台自动拉起 stdio 桥接脚本。AI 写入走真实 CRDT 在线事务，`AiBatchManager` 记录批次变更并提供 Visual Diff 审阅与**字段级防冲突撤回**（人类二次修改优先保留）。 |
| **21 类图元与画布体验** | 统一注册中心覆盖 **5 大分类**：流程（`start-end`、`process`、`decision`、`io`、`document`、`subprocess`、`database`）、泳道（`pool`、`lane`）、云原生架构（`arch-microservice`、`arch-gateway`、`arch-db-shard`、`arch-cache`、`arch-k8s-pod`、`arch-docker`）、UML 时序（`uml-lifeline`、`uml-activation`、`uml-message`）与形状（`comment`、`group`、`rich-card`）。支持四层业务与代码分离悬停详情（`title` + 纯业务 `content` + 默认直出 `keyRules` 关键状态/阈值 + `detailItems` 原子步骤同构校验明细卡片与专属右下角一键复制代码位置（改变走向/主体的判断须外化为画布 `decision` 与独立分支节点） + 默认折叠 `techDetail` + 节点级 `sourceLocation`/`implLocation` 支持 `业务标签|文件名:行号` 且 `:行号` 不截断，自动兼容格式化旧图列表/分号长段/内联行号）、IME 安全内联文本编辑、像素磁吸与对齐线、断线智能串接推挤，以及右侧属性栏单/多选三档锁定（未锁 / 坐标锁 / 完全锁）与删除。 |
| **确定性排版与路由** | 内置 5 大确定性渲染范式与 `elkjs` 泳道感知自动排版（先全局因果拓扑，再局部泳道投影，杜绝跨泳道倒流）。支持**正交折线 / 纯直线 / 弧线（`brace` 汇流与分流）** 3 种路由、实/虚/点 3 种线型、任意边框锚点吸附（`side@0.04~0.96`）、空间网格 A* 避障、跨线拱桥与共线重叠阶梯加粗。 |
| **工作台组织与引导** | 支持单层共享文件夹分类（SQLite v3 持久化，删文件夹自动归入「未分类」不丢图）、基于 `@dnd-kit/react` 的卡片右上角拖动手柄与 GPU `DragOverlay` 浮层跟随（菜单同步提供「移动到文件夹」兜底）、语义矢量缩略图、13 套内置模板，以及首页内置**「AI 接入说明」**面板（动态服务地址、一键复制配置、9 工具清单与排障指引）。 |
| **快照、导出与互通** | 无损差量快照引擎（单协同事务平滑恢复、全员不断连、支持另存为新图），变更感知自动快照与进度倒计时；支持 **Mermaid** 双向同频抽屉、**Draw.io** 与 **BPMN 2.0** 导入导出，离线独立 **HTML**、Retina 2x **PNG**、矢量 **SVG** 与 **JSON** 导出，以及全屏故事板演示与动态水印。 |
| **权限与超级管理员** | 每张图自动生成独立随机 `editSign`，前后端 REST 与 WebSocket 双层强拦写（无有效签名默认只读，MCP 写入默认放行）；分享菜单区分只读链接与可编辑链接（`#/diagram/:id?sign=...`，打开校验后立即从地址栏剔除）并支持一键重置签名踢旧连接降级；内置隐秘超级管理员入口（`Ctrl+Shift+Alt+A` 或 2 秒内连点左上角 Logo 5 次）与 SQLite SHA-256 哈希会话。 |

---

## 确定性渲染范式与连线路由

人类交互与 AI MCP 调用共享 [`packages/shared/src/render/`](packages/shared/src/render/) 下的同一套确定性排版与端口分摊内核。全范式默认**纵向（`vertical`）**排版，并支持显式**横向（`horizontal`）**正交转置同步。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/paradigms-zh-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/paradigms-zh-light.svg" />
    <img src="assets/paradigms-zh-light.svg" alt="FlowStudio 5 大确定性渲染范式与 3 种连线路由示意图" width="100%" />
  </picture>
</p>

| 范式名称 | 适用场景 | 核心排版特性 |
| :--- | :--- | :--- |
| **`circuit-flow`** | 业务与代码控制流（首选） | 入口出口共轴、同级分支居中横展、单边守卫 `earlyExit` 左右纯直线外延、2~5 条支线动态扩距并走独立平行正交轨道（`14px` 间距零重合）、支线 ≥ 6 条自动升级 `brace` 弧线分流/汇合、长标签按业务语义换行与动态增距、跨段 `jump` 就近无障碍侧廊绕行、`loop` 回环弧线，以及**单层平级 `groups` 分组容器**（仅大图按需封装局部高内聚复杂子域，主干与顶层路由外露、`collapsed` 默认展开按需折叠，支持纯本地折叠紧凑全景与 `__proxy__` 代理边、独立 **画中画 PiP** 子画板图层、上下游桥接跳转与编辑态拖拽自动扩容父框实时同步）。 |
| **`swimlane`** | 跨角色 / 跨端泳道图 | 毛玻璃 `pool → lane → node` 层级（支持横/竖双方向），主干严格居中共轴、门禁早退与结束边左右旁路直连、附注自动居中并列。 |
| **`tree`** | 接口调用链 / 组织架构 | 默认纯直线展开，支持多父共享汇聚节点以及单边正交回环覆盖。 |
| **`tiered-dag`** | 分层系统与部署拓扑 | 纯 DAG 居中分层，规整呈现网关、服务集群、消息队列、缓存与数据库层级。 |
| **`timeline-annotated`** | 阶段演进与时间线 | 严格线性主干阶段串联，附注说明自动对齐宿主节点。 |

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/preview-swimlane-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/preview-swimlane-light.png" />
    <img src="assets/preview-swimlane-light.png" alt="FlowStudio 竖向毛玻璃泳道图画布实拍（跨端订单风控审批流）" width="100%" />
  </picture>
  <br />
  <sub><em>编辑器画布实拍：内置 <code>swimlane-vertical-business</code> 竖向泳道预设，展示毛玻璃多泳道分栏、跨道正交走线与附注关联。</em></sub>
</p>

---

## 快速开始

### 环境要求

- **Node.js** `>= 20.0.0`
- **pnpm** `>= 9.0.0`

### 1. 克隆、安装与编译

```bash
git clone https://github.com/wj921129/flowstudio.git
cd flowstudio

# 安装工作区依赖
pnpm install

# Monorepo 全局编译（shared / server / web）
pnpm build
```

### 2. 单进程生产启动（推荐）

FlowStudio 在**单一 Node.js 进程**内统一托管前端静态资源、REST API、Hocuspocus WebSocket（`/collaboration`）、健康检查（`/health`）与 MCP 端点（`/mcp`）：

```bash
# 方式一：Windows 前台交互启动（自动构建、检测端口并唤起浏览器）
scripts\start.bat
# 或：
pnpm start

# 方式二：无交互后台启停（适合服务器部署 / CI / Agent 自动化）
pnpm restart                    # 等价于 stop.bat --yes && start.bat --background
scripts\restart.bat --skip-build
scripts\start.bat --background
scripts\stop.bat --yes

# 方式三：跨平台直接启动（Linux / macOS / 容器 / 云主机）
NODE_ENV=production PORT=3000 HOST=0.0.0.0 node packages/server/dist/index.js
```

启动后验证健康检查接口：

```bash
curl http://127.0.0.1:3000/health
# {"status":"ok","service":"flowstudio"}
```

服务默认监听 `0.0.0.0:3000`，控制台会同步输出本机地址与自动探测的 IPv4 地址，既可本机/内网直连，也可挂接 Nginx / SLB / HTTPS 反向代理面向远程团队或云上部署。

### 3. 开发模式

```bash
# 前端 Vite 热更新（默认端口 5173）
pnpm dev

# 后端开发服务
pnpm dev:server

# Windows 双窗口前后端联调启动
scripts\dev-all.bat
```

---

## 系统架构

项目采用 `pnpm workspace` Monorepo 架构，全栈 TypeScript 开发；人类浏览器会话与外部 AI Agent 的 MCP 请求最终汇流至同一 Yjs CRDT 协同事务内核：

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-zh-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/architecture-zh-light.svg" />
    <img src="assets/architecture-zh-light.svg" alt="FlowStudio 人机共治协同架构图" width="100%" />
  </picture>
</p>

### 工作区模块

| 模块 | 路径 | 职责说明 |
| :--- | :--- | :--- |
| **共享契约层** | [`packages/shared/`](packages/shared) | Zod 4 数据契约、21 类节点 SSOT 注册表、5 范式确定性渲染器、端口分摊算法，以及 Mermaid / Draw.io / BPMN 2.0 互通桥接。 |
| **服务端内核** | [`packages/server/`](packages/server) | Fastify 5 REST API、`/health`、原生 `/mcp` 端点（9 大核心工具）、Hocuspocus v4 WebSocket 协同、`DocumentWriter`、`AiBatchManager`、SQLite v3 仓储与双层鉴权服务。 |
| **Web 前端** | [`packages/web/`](packages/web) | React 19 + `@xyflow/react` 12 + Tailwind CSS v4 画布、Yjs 双向桥接与 Awareness、文件夹拖拽工作台（`@dnd-kit/react`）、内置 AI 接入说明、快照/批注/演示与多格式导出。 |
| **MCP Stdio 桥接** | [`mcp/flowstudio-mcp.cjs`](mcp/flowstudio-mcp.cjs) | 跨平台 stdio ↔ Streamable HTTP 转发脚本，支持本机自动探测拉起、单飞锁与断连自恢复。 |
| **运维与验收脚本** | [`scripts/`](scripts) | 无交互启停/联调脚本（`start.bat`、`stop.bat`、`restart.bat`、`dev-all.bat`、`pull.bat`）与 SVG 几何断言验收脚本（`render-acceptance-svg.mjs`）。 |

<details>
<summary>展开完整目录结构</summary>

```text
flowstudio/
├── packages/
│   ├── shared/
│   │   ├── src/edge-label-layout.ts # 长连线标签业务语义换行与间距估算
│   │   ├── src/schemas/          # 统一 Zod 4 契约（图表、文件夹、操作、快照）
│   │   ├── src/render/           # 5 大确定性渲染器 + 平行轨道路由(parallel-track-router) + 单层分组打包(circuit-flow-grouped) + 正交转置 + tree/circuit 布局引擎
│   │   ├── src/spec/             # DiagramSpec 归一化与 13 套内置预设模板
│   │   ├── src/interop/          # Draw.io / BPMN 2.0 XML 互通与安全熔断阈值
│   │   └── tests/                # 共享层契约、路由、端口分摊与渲染单测
│   ├── server/
│   │   ├── src/auth/             # editSign 校验、SHA-256 管理员会话与防爆破限流
│   │   ├── src/db/               # SQLite v4 仓储（图表、文件夹、快照、签名、管理员会话）
│   │   ├── src/collaboration/    # Hocuspocus v4、DocumentWriter、AiBatchManager、安全压缩
│   │   ├── src/mcp/              # Fastify /mcp 插件、绘图模板与解耦执行器
│   │   ├── src/routes/           # REST 路由（图表、文件夹、签名、管理员）
│   │   └── tests/                # 单测、API、权限、MCP 与 5 端 CRDT E2E 测试
│   └── web/
│       ├── src/stores/           # flow-store 与纯本地 group-view-store（折叠全景/PiP 视图态）
│       ├── src/features/
│       │   ├── auth/             # 签名本地存储、URL 剥离、隐秘管理员触发器与弹窗
│       │   ├── canvas/           # 21 类节点、毛玻璃泳道、分组折叠与画中画(group-pip-overlay/group-portal-node/context/投影)、A* 避障、折线/直线/弧线路由
│       │   ├── collaboration/    # YjsDocBridge、光标/头像、AI 批次横幅与 Visual Diff
│       │   ├── comments/         # 批注图钉、讨论串、Reaction 与评审模式
│       │   ├── dashboard/        # 文件夹侧栏、@dnd-kit/react 拖拽归类、模板库与 AI 接入说明
│       │   ├── layout/           # elkjs 泳道感知自动排版与间距调节
│       │   ├── snapshot/         # 快照时间线抽屉、无损差量恢复与 Visual Diff
│       │   └── theme/            # 亮暗双色设计令牌（tokens.css）
│       └── tests/                # 前端算法、互通与组件测试
├── .github/workflows/            # CI 预构建与 GitHub Release 工作流（release.yml）
├── assets/                       # README 品牌 Logo、矢量架构/范式图与亮暗界面预览图
├── data/                         # 运行时 SQLite 数据库与 WAL（已 gitignore）
├── mcp/                          # stdio ↔ HTTP MCP 桥接脚本（flowstudio-mcp.cjs）
├── scripts/                      # 运维启停与几何验收脚本
└── .work/                        # 产品需求文档与功能/Bug 时间轴记录
```

</details>

---

## AI Agent 接入（MCP）

FlowStudio 原生暴露 **`/mcp`** 端点（JSON-RPC 2.0 / Streamable HTTP），并提供跨平台转发桥接脚本 [`mcp/flowstudio-mcp.cjs`](mcp/flowstudio-mcp.cjs)。也可在启动后的首页左侧点击**「AI 接入说明」**，动态读取当前服务地址并一键复制配置。

### 方式一：本机 Stdio 桥接（自动拉起与断连自愈）

当 `--url` 指向本机（`127.0.0.1` / `localhost` / `::1`）时，`flowstudio-mcp.cjs` 会自动探测 `/health`、产物缺失时自动构建并在后台静默拉起服务，服务端重启或意外断连后自动重拉自愈。

在 Antigravity（`~/.gemini/config/mcp_config.json`）、Cursor（`~/.cursor/mcp.json`）或 Claude Desktop 配置中添加（替换 `<project-root>` 为仓库路径）：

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

### 方式二：HTTP 直连（远程 / 自托管 / 云端部署）

对于远程服务器部署或支持 Streamable HTTP 的 MCP 客户端，无需在客户端克隆仓库，直接指向目标实例的 `/mcp` 端点即可：

```json
{
  "mcpServers": {
    "flowstudio": {
      "url": "https://your-flowstudio-host/mcp"
    }
  }
}
```

*（在 Antigravity 中直连 HTTP MCP 时，请将字段名 `"url"` 替换为 `"serverUrl"`。）*

<details>
<summary>桥接脚本参数与入口收口策略</summary>

- **可选参数**（`mcp/flowstudio-mcp.cjs`）：`--url <url>`、`--no-autostart`、`--startup-timeout <ms>`、`--request-timeout <ms>`、`--server-entry <path>`。
- **桥接环境变量**：`FLOWSTUDIO_MCP_URL`、`FLOWSTUDIO_MCP_AUTOSTART`（设为 `0`/`false`/`no` 可关闭本机自动拉起）。
- **默认入口收口**：为防止模型画图前空跑全库探测浪费 Token，`list_diagrams` 与 `resources/list` / `resources/read` **默认隐藏**（返回 JSON-RPC `-32601`）；确需开启时可在服务端设置 `FLOWSTUDIO_MCP_ENABLE_LIST=1` 或 `FLOWSTUDIO_MCP_ENABLE_RESOURCES=1`。

</details>

### 9 大核心 MCP 协作工具

| 工具名称 | 调用时机 | 功能说明 |
| :--- | :--- | :--- |
| `get_drawing_template` | **画图前优先单次调用** | 一次性明确图类型（`flowchart` / `swimlane` / `tree` / `topology` / `timeline`）、连线风格（`orthogonal` 折线 / `straight` 直线 / `brace` 弧线）与可选方向（默认 `vertical`），直接返回唯一匹配的精简标杆模板与规范。 |
| `create_diagram` | 确定新建图表时 | 创建空白图表并返回 `diagramId` 与浏览器直连 URL，紧接调用 `scaffold_diagram` 写入内容。 |
| `get_diagram` | 已知 ID 且需改全图 | 读取指定图表的全部节点（含 `title` / `content` / `keyRules` / `detailItems` / `techDetail` / `sourceLocation` / `implLocation` / `laneId` / `groupId`）、连线与泳道/分组结构（`lanes` / `groups`，局部查找优先用 `search_nodes`）。 |
| `search_nodes` | 局部检索 | 按关键词（同步匹配 `title` / `label` / `content` / `keyRules` / `detailItems` / `techDetail` / `sourceLocation` / `implLocation`）、`laneId`、`groupId` 或 `type` 局部检索节点及直接关联连线，节省上下文。 |
| `get_selection` | 仅用户提及选区时 | 经 Awareness 实时获取某位或全体在线同事当前选中的节点，禁止作为前置探测。 |
| `scaffold_diagram` | 整图生成 / 重渲染 | 依据 `DiagramSpec` 语义规范生成整图（支持 5 大范式、四层分层详情结构与 `业务标签|文件名:行号`（`detailItems` 严守原子边界，改变走向或主体分流的判断须拆为画布 `decision` 节点；`circuit-flow` 单层 `groups` 遵循主干外露、局部子域按需分组与 `collapsed` 默认展开原则）、`earlyExit` 纯直线外延、自适应长标签换行与增距（`adaptiveEdgeLabels` 默认 `true`）、2~5 条平行正交轨道与 ≥ 6 条 `brace` 弧线分流/汇合，附带几何/语义、单节点过载折叠及分组结构健康度软体检 `warnings`）。 |
| `apply_ops` | 局部增量编辑 | 原子事务执行批量增量操作（`add_node` / `update_node` / `delete_node` / `connect` / `disconnect` / `move_node` / `move_to_lane` / `update_edge` / `add_lane` / `insert_between`），含自动端口避让与软体检告警。 |
| `auto_layout` | 结构大改后收拢 | 触发服务端 `circuit`（含单层 `groups` 三阶段分组排版与锁保护）/ `layered` / `tree` 自动排版（省略 `edgeRouting` 时保留原图折线/直线/弧线不误洗），保留 `manualRoute: true` 人工固定连线，支持 `adaptiveEdgeLabels` 控制长标签换行增距并按平行轨道刷新未手调连线与端口分布。 |
| `undo_ai_batch` | 防冲突撤回 | 撤回指定或最近一条活跃 AI 批次，**字段级跳过**并保留人类同事的二次修改。 |

---

## 权限与环境变量

### 个人签名、图表授权与隐秘超级管理员模式

- **个人签名（`fs_sig_...`）**：首次访问弹窗询问是否已有签名，支持输入绑定、一键自助生成或跳过仅浏览；顶部栏持续保留「绑定签名 / 我的签名」入口。服务端在 `user_signatures` 表仅存 SHA-256 哈希，明文仅生成时返回一次并缓存于浏览器；网页与 MCP 新建图表自动记录 `owner_sign_hash`，凭同一签名即可跨端维护自己名下全部图表。未绑定签名时网页纯只读（新建、模板创建、创建副本与文件夹管理会弹窗引导绑定或生成）。
- **每图随机 `editSign`（单图临时协作）**：分享菜单区分「只读链接」（`#/diagram/:id`）与「可编辑授权链接」（`#/diagram/:id?sign=...`）；校验通过后立即从地址栏剔除 `sign` 并缓存至本地。临时协作者（`collaborator`）可编辑画布、保存、快照与 AI 撤回，但不可删除图表、移动文件夹或重置分享链接；重置 `editSign` 不影响本人个人签名与 MCP 维护权限。
- **MCP 个人签名鉴权**：`/mcp` 写工具默认校验 `x-user-sign` 或 `Authorization: Bearer <sign>`（stdio 桥接支持环境变量 `FLOWSTUDIO_USER_SIGN` 或 `--sign`）。仅公开免配置试用节点建议设置 `FLOWSTUDIO_MCP_ALLOW_ANONYMOUS=1`；即使在匿名兼容模式下，传入无效或已吊销签名仍会被拒绝。
- **隐秘超级管理员入口**：按快捷键 `Ctrl+Shift+Alt+A`，或在 2 秒内连点左上角 Logo 5 次。管理员会话在 SQLite `admin_sessions` 表中仅存 Token 的 SHA-256 哈希，12 小时过期且登出即吊销；登录后可查看、主动派发、吊销（即时断开在线 WS 连接降级只读）与恢复全部个人签名。
- **公网 / 云上部署建议**：务必设置 `FLOWSTUDIO_ADMIN_PASSWORD`；建议设置 `FLOWSTUDIO_PUBLIC_URL`（如 `https://flow.example.com`）以保证 MCP 返回准确的公网 `/#/diagram/:id` 链接；将 `FLOWSTUDIO_TRUST_PROXY` 配置为可信反代 IP/CIDR（避免盲目设为 `true` 导致 `X-Forwarded-For` 被伪造）。

### 环境变量一览

| 变量名 | 作用域 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `PORT` | 服务端 | `3000` | HTTP / WebSocket 监听端口。 |
| `HOST` | 服务端 | `0.0.0.0` | 绑定的网络接口地址。 |
| `DB_PATH` | 服务端 | `./data/flowstudio.sqlite` | SQLite 数据库文件路径（WAL 模式）。 |
| `WEB_DIST` | 服务端 | `packages/web/dist` | 前端构建产物静态目录。 |
| `AUTO_SNAPSHOT_INTERVAL_MS` | 服务端 | *(关闭)* | 可选服务端定时变更感知自动快照间隔（毫秒）。 |
| `FLOWSTUDIO_ADMIN_PASSWORD` | 服务端 | *(开发默认)* | **公网/生产必配**，覆盖超级管理员登录密码。 |
| `FLOWSTUDIO_PUBLIC_URL` | 服务端 | *(按请求自动推导)* | 可选对外访问基址（如 `https://flow.example.com`），用于生成 MCP 返回的 `/#/diagram/:id` 链接；未设置时自动按 `X-Forwarded-Host`/`Forwarded`/`Host` 与 `X-Forwarded-Proto`/`Cf-Visitor` 推导。 |
| `FLOWSTUDIO_TRUST_PROXY` | 服务端 | `false` | Fastify `trustProxy`（建议填写可信 Nginx/SLB IP 或 CIDR），用于登录限流识别真实客户端 IP。 |
| `FLOWSTUDIO_MCP_ALLOW_ANONYMOUS` | 服务端 | `0` | 设为 `1` 时允许未传凭证的 MCP 写操作（公开试用节点）；无效或已吊销签名仍会被拒绝。 |
| `FLOWSTUDIO_MCP_ENABLE_LIST` | 服务端 | `0` | 设为 `1` 时在 `tools/list` 中重新暴露 `list_diagrams`（带个人签名时仅返回本人名下图表）。 |
| `FLOWSTUDIO_MCP_ENABLE_RESOURCES` | 服务端 | `0` | 设为 `1` 时启用 `resources/list` 与 `resources/read`。 |
| `FLOWSTUDIO_MCP_URL` | 桥接脚本 | `http://127.0.0.1:3000/mcp` | `flowstudio-mcp.cjs` 默认连接的 MCP 端点地址。 |
| `FLOWSTUDIO_USER_SIGN` | 桥接脚本 | *(无)* | 透传给 `/mcp` 的个人签名请求头 `x-user-sign`（同时支持 `--sign <sig>`，环境变量优先）。 |
| `FLOWSTUDIO_MCP_AUTOSTART` | 桥接脚本 | `1` | 设为 `0`/`false`/`no` 时禁用本机自动拉起服务。 |

---

## 自动化测试

项目内置 **98 个测试文件（618 个测试用例）**，覆盖 Zod 契约、确定性排版不变量、REST 与鉴权接口、Hocuspocus 协同同步、5 客户端并发协作及 MCP 人机共治端到端测试：

```bash
# 运行全部自动化测试
pnpm test

# 运行统一质量门禁（shared 编译 + server/web 类型检查 + 全量测试）
pnpm gate
```

---

## 核心技术栈

- **Frontend**：React 19、[@xyflow/react](https://reactflow.dev/) 12、Vite 6、Tailwind CSS v4、Zustand 5、[@dnd-kit/react](https://dndkit.com/) 0.5、Lucide React
- **Backend**：Fastify 5、[@hocuspocus/server](https://tiptap.dev/docs/hocuspocus) 4、[Yjs](https://yjs.dev/) 13、[better-sqlite3](https://github.com/WiseLibs/better-sqlite3) 13、[elkjs](https://github.com/kieler/elkjs) 0.12
- **Shared & Tooling**：TypeScript 5.7、Zod 4、Vitest 5、pnpm workspaces

## 规则与规范

面向贡献者与 AI Agent 的开发红线、交付流程与架构不变量请参阅 [AGENTS.md](AGENTS.md)。
