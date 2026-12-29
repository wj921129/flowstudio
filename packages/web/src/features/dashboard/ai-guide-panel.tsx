import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  Bot,
  Check,
  Copy,
  Terminal,
  Globe,
  Cloud,
  Wrench,
  Sparkles,
  AlertCircle,
  ExternalLink,
  Layers,
  Github,
  Star,
  KeyRound,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useUserSignStore } from '../auth/index.js';

export const GITHUB_REPO_URL = 'https://github.com/wj921129/flowstudio';
export const GITHUB_QUICK_START_URL = `${GITHUB_REPO_URL}#quick-start`;
export const GITHUB_QUICK_START_ZH_URL = `${GITHUB_REPO_URL}/blob/master/README.zh-CN.md#快速开始`;
export const ONLINE_TRIAL_URL = 'https://flowd.fastutil.cc.cd';
export const ONLINE_TRIAL_MCP_URL = `${ONLINE_TRIAL_URL}/mcp`;
export const ONLINE_TRIAL_BACKUP_URL = 'https://flow.fasttoweb.xyz';
export const ONLINE_TRIAL_BACKUP_MCP_URL = `${ONLINE_TRIAL_BACKUP_URL}/mcp`;

export interface McpGuideTool {
  name: string;
  stage: string;
  description: string;
}

export const MCP_GUIDE_TOOLS: readonly McpGuideTool[] = [
  { name: 'get_drawing_template', stage: '画图首调', description: '单次确定图类型（flowchart / swimlane / tree / topology / timeline）与连线方式（折线 / 直线 / 弧线），直接返回精简模板与规范' },
  { name: 'create_diagram', stage: '新建图', description: '仅在确定新建图表时调用一次，返回 diagramId 与浏览器直连访问 URL' },
  { name: 'get_diagram', stage: '全图读取', description: '已知 diagramId 且需修改或排查全图结构时读取全部节点（含 title/content/keyRules/detailItems/techDetail/sourceLocation/implLocation/laneId/groupId）、连线与泳道/分组（lanes/groups，含 lockMode）' },
  { name: 'search_nodes', stage: '局部检索', description: '按关键词、泳道、分组（groupId）或节点类型局部检索节点及其直接关联连线，避免大图全量读取' },
  { name: 'get_selection', stage: '选区感知', description: '仅在用户提及当前选中节点或同事选区时读取 Awareness 实时选区' },
  { name: 'scaffold_diagram', stage: '整图生成', description: '依据 DiagramSpec 规范生成或重渲染整图（支持五范式、四层分层详情与克制使用单层 groups 原则：主干外露、collapsed 默认展开，附带几何/语义与分组健康度软体检）' },
  { name: 'apply_ops', stage: '局部增改', description: '原子事务执行批量增量操作（add/update/delete/connect/move_to_lane/insert_between），含软体检警告' },
  { name: 'auto_layout', stage: '智能排版', description: '触发服务端 circuit（含单层 groups 三阶段分组排版与锁保护）/ layered / tree 自动排版并刷新未手调连线端口分布' },
  { name: 'undo_ai_batch', stage: '防冲突撤回', description: '撤回指定或最近一条活跃 AI 批次，字段级跳过并保留人类二次修改' },
];

export interface BuiltMcpConfigs {
  origin: string;
  mcpUrl: string;
  healthUrl: string;
  stdioJson: string;
  httpJson: string;
  antigravityHttpJson: string;
  claudeHttpJson: string;
  codexStdioToml: string;
  codexHttpToml: string;
  claudeCliCmd: string;
  codexCliCmd: string;
  pingCurl: string;
  pingPowerShell: string;
}

export const PERSONAL_SIGN_PLACEHOLDER = '<your-personal-sign>';

export function buildMcpConfigs(rawOrigin: string, rawUserSign?: string | null): BuiltMcpConfigs {
  const origin = rawOrigin.replace(/\/+$/, '');
  const mcpUrl = `${origin}/mcp`;
  const healthUrl = `${origin}/health`;
  const sign = rawUserSign?.trim() || PERSONAL_SIGN_PLACEHOLDER;

  const stdioJson = JSON.stringify(
    {
      mcpServers: {
        flowstudio: {
          command: 'node',
          args: ['<project-root>/mcp/flowstudio-mcp.cjs', '--url', mcpUrl],
          env: {
            FLOWSTUDIO_USER_SIGN: sign,
          },
        },
      },
    },
    null,
    2,
  );

  const httpJson = JSON.stringify(
    {
      mcpServers: {
        flowstudio: {
          url: mcpUrl,
          headers: {
            'x-user-sign': sign,
          },
        },
      },
    },
    null,
    2,
  );

  const antigravityHttpJson = JSON.stringify(
    {
      mcpServers: {
        flowstudio: {
          serverUrl: mcpUrl,
          headers: {
            'x-user-sign': sign,
          },
        },
      },
    },
    null,
    2,
  );

  const claudeHttpJson = JSON.stringify(
    {
      mcpServers: {
        flowstudio: {
          type: 'http',
          url: mcpUrl,
          headers: {
            'x-user-sign': sign,
          },
        },
      },
    },
    null,
    2,
  );

  const codexStdioToml = `[mcp_servers.flowstudio]\ncommand = "node"\nargs = ["<project-root>/mcp/flowstudio-mcp.cjs", "--url", "${mcpUrl}"]\nenv = { FLOWSTUDIO_USER_SIGN = "${sign}" }`;
  const codexHttpToml = `[mcp_servers.flowstudio]\nurl = "${mcpUrl}"\nhttp_headers = { "x-user-sign" = "${sign}" }`;
  const claudeCliCmd = `claude mcp add --transport http --header "x-user-sign: ${sign}" flowstudio ${mcpUrl}`;
  const codexCliCmd = `codex mcp add flowstudio --url ${mcpUrl}`;

  const pingCurl = `curl -sS -X POST "${mcpUrl}" -H "Content-Type: application/json" -H "x-user-sign: ${sign}" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;
  const pingPowerShell = `curl.exe -sS -X POST "${mcpUrl}" -H "Content-Type: application/json" -H "x-user-sign: ${sign}" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;

  return {
    origin,
    mcpUrl,
    healthUrl,
    stdioJson,
    httpJson,
    antigravityHttpJson,
    claudeHttpJson,
    codexStdioToml,
    codexHttpToml,
    claudeCliCmd,
    codexCliCmd,
    pingCurl,
    pingPowerShell,
  };
}

export type ConnectMode = 'stdio' | 'http';
export type GuideTab = 'online' | 'http' | 'stdio';
export type OnlineNodeKind = 'primary' | 'aliyun';
export type ClientKind = 'claude' | 'codex' | 'antigravity' | 'cursor' | 'generic';

export function getClientConfigSnippet(
  client: ClientKind,
  mode: ConnectMode,
  configs: BuiltMcpConfigs,
): { format: 'JSON' | 'TOML'; content: string } {
  if (client === 'codex') {
    return { format: 'TOML', content: mode === 'stdio' ? configs.codexStdioToml : configs.codexHttpToml };
  }
  if (mode === 'stdio') {
    return { format: 'JSON', content: configs.stdioJson };
  }
  if (client === 'claude') {
    return { format: 'JSON', content: configs.claudeHttpJson };
  }
  if (client === 'antigravity') {
    return { format: 'JSON', content: configs.antigravityHttpJson };
  }
  return { format: 'JSON', content: configs.httpJson };
}

export function isLocalOrigin(rawOrigin: string): boolean {
  try {
    const { hostname } = new URL(rawOrigin);
    return ['127.0.0.1', 'localhost', '::1', '[::1]', '0.0.0.0'].includes(hostname.toLowerCase());
  } catch {
    return true;
  }
}

export function getDefaultConnectMode(rawOrigin: string): ConnectMode {
  return isLocalOrigin(rawOrigin) ? 'stdio' : 'http';
}

export function getDefaultGuideTab(rawOrigin: string): GuideTab {
  if (isLocalOrigin(rawOrigin)) return 'stdio';
  const normalized = rawOrigin.replace(/\/+$/, '');
  if (normalized === ONLINE_TRIAL_URL || normalized === ONLINE_TRIAL_BACKUP_URL) return 'online';
  return 'http';
}

const CLIENT_ORDER: readonly ClientKind[] = ['claude', 'codex', 'antigravity', 'cursor', 'generic'];

const CLIENT_CONFIG_PATHS: Record<ClientKind, { label: string; path: string; note: string }> = {
  claude: {
    label: 'Claude',
    path: '.mcp.json / ~/.claude.json（Desktop：claude_desktop_config.json）',
    note: 'Claude Code 支持上方 JSON 或 CLI 一键添加；Claude Desktop 本地 JSON 不直接支持 url，请在 Settings → Connectors 添加端点，或使用 npx -y mcp-remote 桥接。',
  },
  codex: {
    label: 'Codex',
    path: '~/.codex/config.toml（或项目 .codex/config.toml）',
    note: 'Codex 使用 TOML 配置；HTTP 模式推荐写入上述含 http_headers 的 TOML，或在环境变量中配置后通过会话 /mcp 校验。',
  },
  antigravity: {
    label: 'Antigravity',
    path: '~/.gemini/config/mcp_config.json',
    note: 'HTTP 直连字段使用 serverUrl；本机开发推荐 stdio 桥接自动拉起服务。',
  },
  cursor: {
    label: 'Cursor',
    path: '~/.cursor/mcp.json（或项目 .cursor/mcp.json）',
    note: '保存后在 Cursor Settings → MCP 中点击刷新即可加载 9 个工具。',
  },
  generic: {
    label: '其他客户端',
    path: '各客户端 mcpServers 配置文件',
    note: '遵循标准 MCP stdio 或 Streamable HTTP（JSON-RPC 2.0）协议，仅响应 POST /mcp。',
  },
};

const PROMPT_EXAMPLES = [
  '使用 FlowStudio MCP 新建一张「订单支付履约流程」电路式流程图，包含幂等校验、余额扣减、失败早退和回调通知。',
  '使用 FlowStudio MCP 画一张竖向泳道图，泳道为「用户 / 网关 / 交易服务 / 渠道」，展示异步支付与对账流程。',
  '读取 FlowStudio 图表 <diagramId> 并按局部增量方式在「风控审核」节点后插入「人工复核」判断分支。',
];

function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const scheduleReset = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setCopied(true);
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1800);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      scheduleReset();
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      scheduleReset();
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-primary/40 ${
        copied
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'border-[var(--fs-border)] bg-[var(--fs-surface)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:border-fs-primary/40'
      }`}
    >
      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      <span>{copied ? '已复制' : label}</span>
    </button>
  );
}

export const AiGuidePanel: React.FC = () => {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
  const [tab, setTab] = useState<GuideTab>(() => getDefaultGuideTab(origin));
  const [onlineNode, setOnlineNode] = useState<OnlineNodeKind>(() =>
    origin.replace(/\/+$/, '') === ONLINE_TRIAL_BACKUP_URL ? 'aliyun' : 'primary',
  );
  const [client, setClient] = useState<ClientKind>('claude');
  const userSign = useUserSignStore((s) => s.userSign);
  const openUserSignModal = useUserSignStore((s) => s.openModal);
  const [usePlaceholder, setUsePlaceholder] = useState(false);
  const injectedSign = userSign && !usePlaceholder ? userSign : null;

  const localConfigs = useMemo(() => buildMcpConfigs(origin, injectedSign), [origin, injectedSign]);
  const primaryOnlineConfigs = useMemo(() => buildMcpConfigs(ONLINE_TRIAL_URL, injectedSign), [injectedSign]);
  const backupOnlineConfigs = useMemo(() => buildMcpConfigs(ONLINE_TRIAL_BACKUP_URL, injectedSign), [injectedSign]);

  const isHttpLike = tab !== 'stdio';
  const effectiveMode: ConnectMode = isHttpLike ? 'http' : 'stdio';
  const activeConfigs =
    tab === 'online'
      ? onlineNode === 'aliyun'
        ? backupOnlineConfigs
        : primaryOnlineConfigs
      : localConfigs;

  const activeSnippet = getClientConfigSnippet(client, effectiveMode, activeConfigs);
  const activeCliCmd = isHttpLike
    ? client === 'claude'
      ? activeConfigs.claudeCliCmd
      : client === 'codex'
        ? activeConfigs.codexCliCmd
        : null
    : null;

  const onlineNodes: { id: OnlineNodeKind; label: string; badge: string; url: string; mcpUrl: string }[] = [
    {
      id: 'primary',
      label: '主节点',
      badge: '推荐',
      url: ONLINE_TRIAL_URL,
      mcpUrl: ONLINE_TRIAL_MCP_URL,
    },
    {
      id: 'aliyun',
      label: '备用节点（阿里云）',
      badge: '备用',
      url: ONLINE_TRIAL_BACKUP_URL,
      mcpUrl: ONLINE_TRIAL_BACKUP_MCP_URL,
    },
  ];

  const steps = [
    {
      step: '01',
      title: '确认服务状态',
      desc: isHttpLike ? (
        <>
          可先访问{' '}
          <a href={activeConfigs.healthUrl} target="_blank" rel="noreferrer" className="font-mono text-fs-primary hover:underline break-all">
            {activeConfigs.healthUrl}
          </a>
          ，确认返回 <code className="font-mono text-[13px] text-fs-primary">{'{"status":"ok","service":"flowstudio"}'}</code>。
        </>
      ) : (
        '本机桥接模式无需提前启动服务，AI 客户端启动时会自动探测并在后台拉起。'
      ),
    },
    {
      step: '02',
      title: '写入配置',
      desc: `复制左侧「${CLIENT_CONFIG_PATHS[client].label}」${activeSnippet.format} 配置粘贴至对应配置文件${tab === 'stdio' ? '并修正仓库路径' : ''}。`,
    },
    {
      step: '03',
      title: '刷新并校验',
      desc: '重启或刷新 AI 客户端 MCP 服务列表，确认状态为已连接且可见 9 个核心工具。',
    },
    {
      step: '04',
      title: '对话共创画图',
      desc: '直接描述业务流程（未点名 FlowStudio 也会优先命中），AI 会先调 get_drawing_template 选型落图，并返回 #/diagram/<diagramId> 直达链接。',
    },
  ];

  return (
    <div className="w-full space-y-5">
      <section
        className="rounded-2xl border p-6 shadow-xs space-y-4"
        style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 min-w-0 flex-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-fs-primary/10 text-fs-primary">
              <Bot className="w-3.5 h-3.5" />
              <span>Model Context Protocol (MCP) · 人机共治</span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight">AI 接入说明</h2>
            <p className="text-sm leading-relaxed text-[var(--fs-text-muted)]">
              将 Claude、Codex、Antigravity、Cursor 等 AI 助手接入 FlowStudio，直接在实时画布上生成或增量修改流程图与泳道图，并支持字段级防冲突批次撤回。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40"
            >
              <Github className="w-4 h-4" />
              <span>GitHub</span>
              <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
              <span>Star</span>
            </a>
            <a
              href={localConfigs.healthUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium border border-[var(--fs-border)] hover:border-fs-primary/50 hover:text-fs-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-primary/40"
            >
              <span>检查服务健康</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-sm"
          style={{ backgroundColor: 'var(--fs-bg)' }}
        >
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="text-[var(--fs-text-muted)] shrink-0">当前实例 MCP 端点</span>
            <code className="font-mono text-[13px] font-semibold text-fs-primary break-all">{localConfigs.mcpUrl}</code>
          </div>
          <CopyButton text={localConfigs.mcpUrl} label="复制地址" />
        </div>

        <div
          className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-4 py-2.5 text-sm ${
            userSign ? 'border-emerald-500/30 bg-emerald-500/8' : 'border-amber-500/35 bg-amber-500/8'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <KeyRound className={`w-4 h-4 shrink-0 ${userSign ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`} />
            {userSign ? (
              <span className="text-[var(--fs-text)]">
                {usePlaceholder
                  ? '配置片段当前使用占位符 <your-personal-sign>，点击右侧可切换回已绑定签名'
                  : '已自动将当前浏览器的个人签名注入下方所有 MCP 配置片段，可直接复制使用'}
              </span>
            ) : (
              <span className="text-[var(--fs-text)]">
                尚未绑定个人签名：配置中暂以 <code className="font-mono text-[13px] text-amber-700 dark:text-amber-300">{PERSONAL_SIGN_PLACEHOLDER}</code> 占位，生成/绑定后自动填入
              </span>
            )}
          </div>
          {userSign ? (
            <button
              type="button"
              onClick={() => setUsePlaceholder((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-[var(--fs-border)] bg-[var(--fs-surface)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] cursor-pointer shrink-0"
            >
              {usePlaceholder ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{usePlaceholder ? '填入真实签名' : '切换为占位符'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openUserSignModal('生成或绑定个人签名后，AI 接入说明会自动将其写入 MCP 配置')}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium bg-fs-primary text-white hover:opacity-90 cursor-pointer shrink-0"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>生成 / 绑定签名</span>
            </button>
          )}
        </div>
      </section>

      <section
        className="rounded-2xl border p-6 space-y-5"
        style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <Layers className="w-4.5 h-4.5 text-fs-primary" />
            <span>选择接入方式与配置</span>
          </h3>
          <div
            className="inline-flex flex-wrap p-1 rounded-xl"
            style={{ backgroundColor: 'var(--fs-bg)' }}
          >
            {(
              [
                { id: 'online', label: '在线试用', icon: Cloud },
                { id: 'http', label: 'HTTP 直连', icon: Globe },
                { id: 'stdio', label: '本机桥接', icon: Terminal },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-primary/40 ${
                  tab === id
                    ? 'bg-fs-primary text-white shadow-xs'
                    : 'text-[var(--fs-text-muted)] hover:text-[var(--fs-text)]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div
          className={`rounded-xl px-4 py-3 text-sm leading-relaxed space-y-3 ${
            tab === 'online' ? 'bg-emerald-500/8' : ''
          }`}
          style={tab !== 'online' ? { backgroundColor: 'var(--fs-bg)' } : undefined}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="text-[var(--fs-text-muted)] min-w-0 flex-1">
              {tab === 'online' ? (
                <>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">免拉取代码试用：</span>
                  无需克隆仓库或安装 Node.js / pnpm，直接选用下方在线端点配置到 AI 客户端即可对话画图。若主节点访问异常或较慢，可一键切换至备用阿里云节点。
                </>
              ) : tab === 'http' ? (
                <>
                  <span className="font-semibold text-[var(--fs-text)]">当前实例直连：</span>
                  适用于自托管的远程、公网或局域网 FlowStudio 实例，在支持 Streamable HTTP（JSON-RPC 2.0）的客户端写入当前实例端点 <code className="font-mono text-[13px] font-semibold text-fs-primary break-all">{localConfigs.mcpUrl}</code> 即可。
                </>
              ) : (
                <>
                  <span className="font-semibold text-[var(--fs-text)]">前置与说明：</span>
                  需 Node.js &gt;= 20 与 pnpm &gt;= 9，克隆仓库并执行{' '}
                  <code className="font-mono text-[13px] text-fs-primary">pnpm install &amp;&amp; pnpm build</code>。使用{' '}
                  <code className="font-mono text-[13px] text-fs-primary">mcp/flowstudio-mcp.cjs</code> 桥接本机服务（127.0.0.1 / localhost）时会自动拉起与断连自愈，将{' '}
                  <code className="font-mono text-[13px] text-fs-primary">&lt;project-root&gt;</code> 替换为仓库绝对路径。
                </>
              )}
            </p>
            {tab !== 'online' && (
              <div className="flex items-center gap-3 shrink-0 text-xs pt-0.5">
                <a
                  href={GITHUB_QUICK_START_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-fs-primary hover:underline font-medium"
                >
                  <span>Quick Start</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <a
                  href={GITHUB_QUICK_START_ZH_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--fs-text-muted)] hover:text-fs-primary hover:underline"
                >
                  <span>中文文档</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
          </div>

          {tab === 'online' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {onlineNodes.map((node) => {
                const selected = onlineNode === node.id;
                return (
                  <div
                    key={node.id}
                    onClick={() => setOnlineNode(node.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setOnlineNode(node.id);
                      }
                    }}
                    className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-primary/40 ${
                      selected
                        ? 'border-fs-primary bg-[var(--fs-surface)] shadow-xs'
                        : 'border-[var(--fs-border)] bg-[var(--fs-surface)]/70 hover:border-fs-primary/40'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--fs-text)]">{node.label}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-medium ${
                            node.id === 'primary'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {node.badge}
                        </span>
                        {selected && (
                          <span className="text-xs font-medium text-fs-primary">当前配置</span>
                        )}
                      </div>
                      <code className="block font-mono text-[13px] text-fs-primary break-all">{node.mcpUrl}</code>
                    </div>
                    <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <CopyButton text={node.mcpUrl} label="复制" />
                      <a
                        href={node.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-[var(--fs-border)] bg-[var(--fs-surface)] text-[var(--fs-text-muted)] hover:text-fs-primary hover:border-fs-primary/40 transition-colors"
                      >
                        <span>打开</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-7 min-w-0 space-y-4">
            <div className="flex flex-wrap gap-2">
              {CLIENT_ORDER.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setClient(key)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fs-primary/40 ${
                    client === key
                      ? 'border-fs-primary bg-fs-primary/10 text-fs-primary'
                      : 'border-[var(--fs-border)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)]'
                  }`}
                >
                  {CLIENT_CONFIG_PATHS[key].label}
                </button>
              ))}
            </div>

            <div
              className="rounded-xl border overflow-hidden"
              style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
            >
              <div
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b text-xs"
                style={{ borderColor: 'var(--fs-border)' }}
              >
                <span className="font-mono text-[var(--fs-text-muted)] break-all min-w-0">
                  配置文件：{CLIENT_CONFIG_PATHS[client].path}
                </span>
                <CopyButton text={activeSnippet.content} label={`复制 ${activeSnippet.format}`} />
              </div>
              <pre className="p-4 text-[13px] font-mono leading-relaxed overflow-x-auto text-[var(--fs-text)]">
                <code>{activeSnippet.content}</code>
              </pre>
            </div>

            {activeCliCmd && (
              <div
                className="rounded-xl border overflow-hidden"
                style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
              >
                <div
                  className="flex items-center justify-between gap-2 px-4 py-2.5 border-b text-xs"
                  style={{ borderColor: 'var(--fs-border)' }}
                >
                  <span className="text-[var(--fs-text-muted)]">{CLIENT_CONFIG_PATHS[client].label} CLI 一键添加</span>
                  <CopyButton text={activeCliCmd} label="复制命令" />
                </div>
                <pre className="p-3.5 text-[13px] font-mono overflow-x-auto text-[var(--fs-text)]">
                  <code>{activeCliCmd}</code>
                </pre>
              </div>
            )}

            <p className="text-xs leading-relaxed text-[var(--fs-text-muted)]">{CLIENT_CONFIG_PATHS[client].note}</p>

            {isHttpLike && (
              <div
                className="rounded-xl overflow-hidden"
                style={{ backgroundColor: 'var(--fs-bg)' }}
              >
                <div
                  className="px-4 py-2.5 border-b text-xs text-[var(--fs-text-muted)]"
                  style={{ borderColor: 'var(--fs-border)' }}
                >
                  连通性校验（预期返回 9 个工具；浏览器 GET 打开 /mcp 返回 404 属正常）
                </div>
                <div className="divide-y divide-[var(--fs-border)]">
                  <div className="px-4 py-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--fs-text-muted)]">Linux / macOS / Git Bash</span>
                      <CopyButton text={activeConfigs.pingCurl} label="复制" />
                    </div>
                    <pre className="text-[13px] font-mono overflow-x-auto text-[var(--fs-text)]"><code>{activeConfigs.pingCurl}</code></pre>
                  </div>
                  <div className="px-4 py-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--fs-text-muted)]">Windows PowerShell（使用 curl.exe）</span>
                      <CopyButton text={activeConfigs.pingPowerShell} label="复制" />
                    </div>
                    <pre className="text-[13px] font-mono overflow-x-auto text-[var(--fs-text)]"><code>{activeConfigs.pingPowerShell}</code></pre>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="xl:col-span-5 min-w-0 space-y-5">
            <div className="space-y-2.5">
              <h4 className="text-sm font-semibold flex items-center gap-1.5 text-[var(--fs-text)]">
                <Sparkles className="w-4 h-4 text-fs-primary" />
                <span>接入步骤（4 步完成）</span>
              </h4>
              <ol
                className="rounded-xl divide-y divide-[var(--fs-border)] overflow-hidden"
                style={{ backgroundColor: 'var(--fs-bg)' }}
              >
                {steps.map((item) => (
                  <li key={item.step} className="px-4 py-3 space-y-1">
                    <div className="flex items-center gap-2.5">
                      <span className="px-1.5 py-0.5 rounded bg-fs-primary/10 text-fs-primary font-mono text-xs font-bold tabular-nums">
                        {item.step}
                      </span>
                      <span className="text-sm font-semibold text-[var(--fs-text)]">{item.title}</span>
                    </div>
                    <p className="text-sm leading-relaxed text-[var(--fs-text-muted)]">{item.desc}</p>
                  </li>
                ))}
              </ol>
            </div>

            <div className="space-y-2.5">
              <h4 className="text-sm font-semibold text-[var(--fs-text)]">开箱即用对话示例</h4>
              <div
                className="rounded-xl divide-y divide-[var(--fs-border)] overflow-hidden"
                style={{ backgroundColor: 'var(--fs-bg)' }}
              >
                {PROMPT_EXAMPLES.map((prompt, idx) => (
                  <div key={idx} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                    <span className="leading-relaxed text-[var(--fs-text)]">{prompt}</span>
                    <CopyButton text={prompt} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 2xl:grid-cols-12 gap-5 items-start">
        <section
          className="2xl:col-span-8 min-w-0 rounded-2xl border p-6 space-y-4"
          style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Wrench className="w-4.5 h-4.5 text-fs-primary" />
              <span>9 大标准 MCP 工具清单</span>
            </h3>
            <span className="text-xs text-[var(--fs-text-muted)]">
              已默认收口全库枚举与 resources
            </span>
          </div>
          <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--fs-border)' }}>
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }} className="border-b">
                  <th className="py-3 px-4 font-semibold whitespace-nowrap">工具名称</th>
                  <th className="py-3 px-4 font-semibold whitespace-nowrap">调用阶段</th>
                  <th className="py-3 px-4 font-semibold">功能说明</th>
                </tr>
              </thead>
              <tbody>
                {MCP_GUIDE_TOOLS.map((tool) => (
                  <tr key={tool.name} className="border-b last:border-b-0" style={{ borderColor: 'var(--fs-border)' }}>
                    <td className="py-3 px-4 font-mono text-[13px] font-semibold text-fs-primary whitespace-nowrap">
                      {tool.name}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-md text-xs bg-black/5 dark:bg-white/10 text-[var(--fs-text-muted)]">
                        {tool.stage}
                      </span>
                    </td>
                    <td className="py-3 px-4 leading-relaxed text-[var(--fs-text-muted)]">{tool.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section
          className="2xl:col-span-4 min-w-0 rounded-2xl border p-6 space-y-4"
          style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
        >
          <h3 className="text-lg font-semibold flex items-center gap-2">
            <AlertCircle className="w-4.5 h-4.5 text-fs-primary" />
            <span>进阶参数与常见排障</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-1 gap-3 text-sm leading-relaxed text-[var(--fs-text-muted)]">
            <div className="rounded-xl p-4 space-y-1.5" style={{ backgroundColor: 'var(--fs-bg)' }}>
              <div className="font-semibold text-[var(--fs-text)]">桥接可选启动参数</div>
              <p>
                <code className="font-mono text-[13px] text-fs-primary">--no-autostart</code> 禁用自动拉起；
                <code className="font-mono text-[13px] text-fs-primary">--startup-timeout 20000</code> 调整就绪超时；
                <code className="font-mono text-[13px] text-fs-primary">--request-timeout 30000</code> 调整请求超时。
              </p>
            </div>
            <div className="rounded-xl p-4 space-y-1.5" style={{ backgroundColor: 'var(--fs-bg)' }}>
              <div className="font-semibold text-[var(--fs-text)]">可选放开全库枚举</div>
              <p>
                确需检索全部历史图或模板资源时，在服务端设置{' '}
                <code className="font-mono text-[13px] text-fs-primary">FLOWSTUDIO_MCP_ENABLE_LIST=1</code> 或{' '}
                <code className="font-mono text-[13px] text-fs-primary">FLOWSTUDIO_MCP_ENABLE_RESOURCES=1</code>。
              </p>
            </div>
            <div className="rounded-xl p-4 space-y-1.5" style={{ backgroundColor: 'var(--fs-bg)' }}>
              <div className="font-semibold text-[var(--fs-text)]">自动拉起失败 / 端口占用</div>
              <p>
                查看日志 <code className="font-mono text-[13px] text-fs-primary">data/server-autostart.log</code>，或运行{' '}
                <code className="font-mono text-[13px] text-fs-primary">pnpm restart</code> 重启服务并核验端口未被占用。
              </p>
            </div>
            <div className="rounded-xl p-4 space-y-1.5" style={{ backgroundColor: 'var(--fs-bg)' }}>
              <div className="font-semibold text-[var(--fs-text)]">个人签名与安全边界</div>
              <p>
                <code className="font-mono text-[13px] text-fs-primary">/mcp</code> 默认启用个人签名校验（兼容{' '}
                <code className="font-mono text-[13px] text-fs-primary">x-user-sign</code> 与{' '}
                <code className="font-mono text-[13px] text-fs-primary">Authorization: Bearer</code>），仅可新建或维护本人名下图表；stdio 桥接请配置环境变量{' '}
                <code className="font-mono text-[13px] text-fs-primary">FLOWSTUDIO_USER_SIGN</code>（或 <code className="font-mono text-[13px] text-fs-primary">--sign</code>）。公开免配置试用节点可设置{' '}
                <code className="font-mono text-[13px] text-fs-primary">FLOWSTUDIO_MCP_ALLOW_ANONYMOUS=1</code> 放行未传凭证的请求。
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
