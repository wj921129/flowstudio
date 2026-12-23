import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
  Bot,
  Check,
  Copy,
  Terminal,
  Globe,
  Wrench,
  Sparkles,
  AlertCircle,
  ExternalLink,
  Layers,
  Github,
  Star,
} from 'lucide-react';

export const GITHUB_REPO_URL = 'https://github.com/wj921129/flowstudio';
export const GITHUB_QUICK_START_URL = `${GITHUB_REPO_URL}/blob/dev/README.md#quick-start`;
export const GITHUB_QUICK_START_ZH_URL = `${GITHUB_REPO_URL}/blob/dev/README.zh-CN.md#快速开始`;
export const ONLINE_TRIAL_URL = 'https://flowd.fastutil.cc.cd';
export const ONLINE_TRIAL_MCP_URL = `${ONLINE_TRIAL_URL}/mcp`;

export interface McpGuideTool {
  name: string;
  stage: string;
  description: string;
}

export const MCP_GUIDE_TOOLS: readonly McpGuideTool[] = [
  { name: 'get_drawing_template', stage: '画图首调', description: '单次确定图类型（flowchart / swimlane / tree / topology / timeline）与连线方式（折线 / 直线 / 弧线），直接返回精简模板与规范' },
  { name: 'create_diagram', stage: '新建图', description: '仅在确定新建图表时调用一次，返回 diagramId 与浏览器直连访问 URL' },
  { name: 'get_diagram', stage: '全图读取', description: '已知 diagramId 且需修改或排查全图结构时读取全部节点（含 title/content）、连线与泳道' },
  { name: 'search_nodes', stage: '局部检索', description: '按关键词、泳道或节点类型局部检索节点及其直接关联连线，避免大图全量读取' },
  { name: 'get_selection', stage: '选区感知', description: '仅在用户提及当前选中节点或同事选区时读取 Awareness 实时选区' },
  { name: 'scaffold_diagram', stage: '整图生成', description: '依据 DiagramSpec 规范生成或重渲染整图（支持电路控制流、横/竖泳道、纯直线树、拓扑、时间线五范式）' },
  { name: 'apply_ops', stage: '局部增改', description: '原子事务执行批量增量操作（add/update/delete/connect/move_to_lane/insert_between），含软体检警告' },
  { name: 'auto_layout', stage: '智能排版', description: '触发服务端 circuit / layered / tree 自动排版并刷新未手调连线端口分布' },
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

export function buildMcpConfigs(rawOrigin: string): BuiltMcpConfigs {
  const origin = rawOrigin.replace(/\/+$/, '');
  const mcpUrl = `${origin}/mcp`;
  const healthUrl = `${origin}/health`;

  const stdioJson = JSON.stringify(
    {
      mcpServers: {
        flowstudio: {
          command: 'node',
          args: ['<project-root>/mcp/flowstudio-mcp.cjs', '--url', mcpUrl],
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
        },
      },
    },
    null,
    2,
  );

  const codexStdioToml = `[mcp_servers.flowstudio]\ncommand = "node"\nargs = ["<project-root>/mcp/flowstudio-mcp.cjs", "--url", "${mcpUrl}"]`;
  const codexHttpToml = `[mcp_servers.flowstudio]\nurl = "${mcpUrl}"`;
  const claudeCliCmd = `claude mcp add --transport http flowstudio ${mcpUrl}`;
  const codexCliCmd = `codex mcp add flowstudio --url ${mcpUrl}`;

  const pingCurl = `curl -sS -X POST "${mcpUrl}" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;
  const pingPowerShell = `curl.exe -sS -X POST "${mcpUrl}" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`;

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

const CLIENT_ORDER: readonly ClientKind[] = ['claude', 'codex', 'antigravity', 'cursor', 'generic'];

const CLIENT_CONFIG_PATHS: Record<ClientKind, { label: string; path: string; note: string }> = {
  claude: {
    label: 'Claude',
    path: '.mcp.json / ~/.claude.json（Desktop：claude_desktop_config.json）',
    note: 'Claude Code 支持下方 JSON 或 CLI 一键添加；Claude Desktop 本地 JSON 不直接支持 url，请在 Settings → Connectors 添加端点，或使用 npx -y mcp-remote 桥接。',
  },
  codex: {
    label: 'Codex',
    path: '~/.codex/config.toml（或项目 .codex/config.toml）',
    note: 'Codex 使用 TOML 配置；HTTP 模式亦可直接运行下方 CLI 命令添加，会话内输入 /mcp 或执行 codex mcp list 校验。',
  },
  antigravity: {
    label: 'Antigravity',
    path: '~/.gemini/config/mcp_config.json',
    note: 'HTTP 直连字段使用 serverUrl（免拉取代码即可试用）；本机开发推荐 stdio 桥接自动拉起服务。',
  },
  cursor: {
    label: 'Cursor',
    path: '~/.cursor/mcp.json（或项目 .cursor/mcp.json）',
    note: '保存后在 Cursor Settings → MCP 中点击刷新即可加载 9 个工具。',
  },
  generic: {
    label: '其他客户端',
    path: '各客户端 mcpServers 配置文件',
    note: '遵循标准 MCP stdio 或 Streamable HTTP（JSON-RPC 2.0）协议，仅响应 POST /mcp（浏览器 GET 打开返回 404 属正常）。',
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
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer shrink-0 ${
        copied
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
          : 'border-[var(--fs-border)] bg-[var(--fs-surface)] text-[var(--fs-text-muted)] hover:text-[var(--fs-text)] hover:border-fs-primary/40'
      }`}
    >
      {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
      <span>{copied ? '已复制' : label}</span>
    </button>
  );
}

export const AiGuidePanel: React.FC = () => {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3000';
  const [mode, setMode] = useState<ConnectMode>(() => getDefaultConnectMode(origin));
  const [client, setClient] = useState<ClientKind>('claude');

  const configs = useMemo(() => buildMcpConfigs(origin), [origin]);
  const onlineConfigs = useMemo(() => buildMcpConfigs(ONLINE_TRIAL_URL), []);
  const activeSnippet = getClientConfigSnippet(client, mode, configs);
  const onlineSnippet = getClientConfigSnippet(client, 'http', onlineConfigs);
  const activeCliCmd =
    mode === 'http'
      ? client === 'claude'
        ? configs.claudeCliCmd
        : client === 'codex'
          ? configs.codexCliCmd
          : null
      : null;
  const onlineCliCmd =
    client === 'claude' ? onlineConfigs.claudeCliCmd : client === 'codex' ? onlineConfigs.codexCliCmd : null;

  return (
    <div className="max-w-5xl space-y-6">
      <section
        className="rounded-2xl border p-6 shadow-xs"
        style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-fs-primary/10 text-fs-primary">
              <Bot className="w-3.5 h-3.5" />
              <span>Model Context Protocol (MCP) · 人机共治</span>
            </div>
            <h2 className="text-xl font-bold tracking-tight">AI 接入说明</h2>
            <p className="text-xs sm:text-sm leading-relaxed text-[var(--fs-text-muted)]">
              通过标准 MCP 协议将 Antigravity、Cursor、Claude Desktop 等 AI 助手接入 FlowStudio，让 AI 直接在实时画布上生成流程图与泳道图，并支持字段级防冲突批次撤回。无需拉取代码到本地，直连当前{' '}
              <code className="font-mono text-fs-primary">/mcp</code> 端点即可快速试用。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 transition-colors"
            >
              <Github className="w-3.5 h-3.5" />
              <span>GitHub</span>
              <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
              <span>Star</span>
            </a>
            <a
              href={configs.healthUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--fs-border)] hover:border-fs-primary/50 hover:text-fs-primary transition-colors"
            >
              <span>检查服务健康</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        <div
          className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
          style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[var(--fs-text-muted)] shrink-0">当前 MCP 端点</span>
            <code className="font-mono font-semibold text-fs-primary truncate">{configs.mcpUrl}</code>
          </div>
          <CopyButton text={configs.mcpUrl} label="复制地址" />
        </div>

        <div
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0">
              免拉取代码试用
            </span>
            <span className="text-[var(--fs-text-muted)] leading-relaxed">
              无需克隆仓库或安装 Node.js / pnpm，将下方「HTTP 直连」JSON 复制到支持 HTTP 的 AI 客户端即可直接对话画图（默认隐藏全库列表，避免误阅他人图表）。
            </span>
          </div>
        </div>

        <div
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
          style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Github className="w-3.5 h-3.5 text-[var(--fs-text-muted)] shrink-0" />
            <span className="text-[var(--fs-text-muted)] shrink-0">开源仓库</span>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="font-mono font-semibold text-fs-primary hover:underline truncate"
            >
              {GITHUB_REPO_URL}
            </a>
          </div>
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline shrink-0"
          >
            <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
            <span>觉得好用欢迎点个 Star 支持</span>
          </a>
        </div>
      </section>

      <section
        className="rounded-2xl border p-5 space-y-3"
        style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">接入前准备（Prerequisites）</h3>
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <a
              href={GITHUB_QUICK_START_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-fs-primary hover:underline font-medium"
            >
              <span>GitHub Quick Start</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={GITHUB_QUICK_START_ZH_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[var(--fs-text-muted)] hover:text-fs-primary hover:underline"
            >
              <span>中文快速开始</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs leading-relaxed text-[var(--fs-text-muted)]">
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2.5">
            <span className="font-semibold text-emerald-700 dark:text-emerald-300">在线试用（HTTP 直连）：</span>
            <span>无需拉取代码，无需 Node.js / pnpm；准备支持 HTTP MCP 的客户端（Claude / Codex / Antigravity / Cursor 等）即可直接试用。</span>
          </div>
          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
          >
            <span className="font-semibold text-[var(--fs-text)]">本地部署 / stdio 桥接：</span>
            <span>需安装 Node.js &gt;= 20 与 pnpm &gt;= 9，克隆仓库并执行 pnpm install &amp;&amp; pnpm build；详见上方 GitHub Quick Start。</span>
          </div>
        </div>
      </section>

      <section
        className="rounded-2xl border p-6 space-y-4"
        style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold flex items-center gap-2">
            <Layers className="w-4 h-4 text-fs-primary" />
            <span>选择接入方式与配置</span>
          </h3>
          <div
            className="inline-flex p-1 rounded-lg border"
            style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
          >
            <button
              type="button"
              onClick={() => setMode('http')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                mode === 'http' ? 'bg-fs-primary text-white shadow-xs' : 'text-[var(--fs-text-muted)] hover:text-[var(--fs-text)]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>HTTP 直连（免拉取代码）</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('stdio')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                mode === 'stdio' ? 'bg-fs-primary text-white shadow-xs' : 'text-[var(--fs-text-muted)] hover:text-[var(--fs-text)]'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>本机桥接（自动拉起）</span>
            </button>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[var(--fs-text-muted)]">
          {mode === 'stdio'
            ? '使用仓库内置脚本 mcp/flowstudio-mcp.cjs 作为 stdio 桥接：当 --url 指向本机（127.0.0.1 / localhost）时，Agent 启动会自动探测并后台静默拉起 FlowStudio 服务，断连重启后自动自愈。将 <project-root> 替换为本机仓库绝对路径。'
            : '无需拉取代码或安装 Node.js / pnpm，适合直接试用当前远程/公网实例（或局域网服务）。支持 Streamable HTTP（JSON-RPC 2.0）的 AI 客户端直接配置当前 /mcp 端点即可开始对话画图。'}
        </p>

        <div className="flex flex-wrap gap-1.5">
          {CLIENT_ORDER.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setClient(key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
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
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b text-[11px]"
            style={{ borderColor: 'var(--fs-border)' }}
          >
            <span className="font-mono text-[var(--fs-text-muted)] truncate">
              配置文件：{CLIENT_CONFIG_PATHS[client].path}
            </span>
            <CopyButton text={activeSnippet.content} label={`复制 ${activeSnippet.format}`} />
          </div>
          <pre className="p-4 text-xs font-mono leading-relaxed overflow-x-auto text-[var(--fs-text)]">
            <code>{activeSnippet.content}</code>
          </pre>
        </div>

        {activeCliCmd && (
          <div
            className="rounded-xl border overflow-hidden"
            style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
          >
            <div
              className="flex items-center justify-between gap-2 px-3.5 py-2 border-b text-[11px]"
              style={{ borderColor: 'var(--fs-border)' }}
            >
              <span className="text-[var(--fs-text-muted)]">{CLIENT_CONFIG_PATHS[client].label} CLI 一键添加</span>
              <CopyButton text={activeCliCmd} label="复制命令" />
            </div>
            <pre className="p-3.5 text-xs font-mono overflow-x-auto text-[var(--fs-text)]">
              <code>{activeCliCmd}</code>
            </pre>
          </div>
        )}

        <p className="text-[11px] text-[var(--fs-text-muted)]">{CLIENT_CONFIG_PATHS[client].note}</p>

        {mode === 'http' && (
          <div
            className="rounded-xl border overflow-hidden"
            style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
          >
            <div
              className="flex items-center justify-between gap-2 px-3.5 py-2 border-b text-[11px]"
              style={{ borderColor: 'var(--fs-border)' }}
            >
              <span className="text-[var(--fs-text-muted)]">连通性校验（预期返回 9 个工具；浏览器 GET 打开 /mcp 返回 404 属正常）</span>
            </div>
            <div className="divide-y" style={{ borderColor: 'var(--fs-border)' }}>
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                <div className="min-w-0 space-y-1">
                  <div className="text-[10px] font-medium text-[var(--fs-text-muted)]">Linux / macOS / Git Bash</div>
                  <pre className="font-mono overflow-x-auto text-[var(--fs-text)]"><code>{configs.pingCurl}</code></pre>
                </div>
                <CopyButton text={configs.pingCurl} label="复制" />
              </div>
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                <div className="min-w-0 space-y-1">
                  <div className="text-[10px] font-medium text-[var(--fs-text-muted)]">Windows PowerShell（使用 curl.exe）</div>
                  <pre className="font-mono overflow-x-auto text-[var(--fs-text)]"><code>{configs.pingPowerShell}</code></pre>
                </div>
                <CopyButton text={configs.pingPowerShell} label="复制" />
              </div>
            </div>
          </div>
        )}
      </section>

      <section
        className="rounded-2xl border p-6 space-y-4"
        style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
      >
        <h3 className="text-base font-semibold flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-fs-primary" />
          <span>详细接入流程（5 步完成）</span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            {
              step: '01',
              title: mode === 'http' ? '免拉取代码准备' : '准备运行环境',
              desc:
                mode === 'http'
                  ? '无需克隆仓库，也无需在本机安装 Node.js 或 pnpm；只需一个支持 HTTP MCP 的 AI 客户端（如 Antigravity、Cursor 等）即可直接试用。'
                  : '本机需安装 Node.js >= 20 与 pnpm >= 9；首次使用仓库桥接模式前在项目根目录执行 pnpm install && pnpm build。',
            },
            {
              step: '02',
              title: '确认服务端状态',
              desc: `HTTP 直连可先访问 ${configs.healthUrl}，确认返回 {"status":"ok","service":"flowstudio"}（本机桥接模式会自动拉起服务）。`,
            },
            {
              step: '03',
              title: '写入 MCP 配置',
              desc:
                mode === 'http'
                  ? `复制上方「${CLIENT_CONFIG_PATHS[client].label}」${activeSnippet.format} 配置粘贴至对应配置文件，无需修改本地路径。`
                  : '复制上方配置粘贴至对应 AI 客户端配置文件，将 <project-root> 替换为实际仓库路径。',
            },
            { step: '04', title: '重启并校验工具', desc: '重启或刷新 AI 客户端 MCP 服务列表，确认服务状态为已连接且可见 9 个 FlowStudio 核心工具。' },
            { step: '05', title: '对话共创画图', desc: '向 AI 描述业务流程，AI 会先调 get_drawing_template 选型，再落图并返回结果；若链接显示 127.0.0.1，请用当前域名打开 #/diagram/<diagramId> 或从首页进入。' },
          ].map((item) => (
            <div
              key={item.step}
              className="rounded-xl border p-4 space-y-1.5"
              style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
            >
              <div className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 rounded bg-fs-primary/10 text-fs-primary font-mono text-[11px] font-bold">
                  {item.step}
                </span>
                <span className="text-xs font-semibold">{item.title}</span>
              </div>
              <p className="text-xs leading-relaxed text-[var(--fs-text-muted)]">{item.desc}</p>
            </div>
          ))}
        </div>

        <div className="space-y-2 pt-2">
          <div className="text-xs font-semibold text-[var(--fs-text-muted)]">开箱即用对话示例</div>
          <div className="space-y-2">
            {PROMPT_EXAMPLES.map((prompt, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs"
                style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
              >
                <span className="leading-relaxed text-[var(--fs-text)]">{prompt}</span>
                <CopyButton text={prompt} />
              </div>
            ))}
          </div>
        </div>
      </section>

      <section
        className="rounded-2xl border p-6 space-y-4"
        style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold flex items-center gap-2">
            <Wrench className="w-4 h-4 text-fs-primary" />
            <span>9 大标准 MCP 工具清单</span>
          </h3>
          <span className="text-[11px] text-[var(--fs-text-muted)]">
            默认收口 list_diagrams 与 resources 防止模型空跑探测浪费 token
          </span>
        </div>
        <div className="overflow-x-auto rounded-xl border" style={{ borderColor: 'var(--fs-border)' }}>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }} className="border-b">
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">工具名称</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">调用阶段</th>
                <th className="py-2.5 px-3 font-semibold">功能说明</th>
              </tr>
            </thead>
            <tbody>
              {MCP_GUIDE_TOOLS.map((tool) => (
                <tr key={tool.name} className="border-b last:border-b-0" style={{ borderColor: 'var(--fs-border)' }}>
                  <td className="py-2.5 px-3 font-mono font-semibold text-fs-primary whitespace-nowrap">
                    {tool.name}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded-md text-[11px] bg-black/5 dark:bg-white/10 text-[var(--fs-text-muted)]">
                      {tool.stage}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 leading-relaxed text-[var(--fs-text-muted)]">{tool.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section
        className="rounded-2xl border p-6 space-y-3"
        style={{ backgroundColor: 'var(--fs-surface)', borderColor: 'var(--fs-border)' }}
      >
        <h3 className="text-base font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-fs-primary" />
          <span>进阶参数与常见排障</span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs leading-relaxed text-[var(--fs-text-muted)]">
          <div className="rounded-xl border p-3.5 space-y-1" style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}>
            <div className="font-semibold text-[var(--fs-text)]">桥接可选启动参数</div>
            <p>
              <code className="font-mono text-fs-primary">--no-autostart</code> 禁用自动拉起；
              <code className="font-mono text-fs-primary">--startup-timeout 20000</code> 调整等待就绪超时；
              <code className="font-mono text-fs-primary">--request-timeout 30000</code> 调整单次请求超时。
            </p>
          </div>
          <div className="rounded-xl border p-3.5 space-y-1" style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}>
            <div className="font-semibold text-[var(--fs-text)]">可选放开全库枚举</div>
            <p>
              确需 AI 检索全部历史图或模板资源时，在服务端设置环境变量{' '}
              <code className="font-mono text-fs-primary">FLOWSTUDIO_MCP_ENABLE_LIST=1</code> 或{' '}
              <code className="font-mono text-fs-primary">FLOWSTUDIO_MCP_ENABLE_RESOURCES=1</code>。
            </p>
          </div>
          <div className="rounded-xl border p-3.5 space-y-1" style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}>
            <div className="font-semibold text-[var(--fs-text)]">自动拉起失败 / 端口占用</div>
            <p>
              查看日志 <code className="font-mono text-fs-primary">data/server-autostart.log</code>，或运行{' '}
              <code className="font-mono text-fs-primary">pnpm restart</code> 无交互重启服务并核验端口未被其他进程占用。
            </p>
          </div>
          <div className="rounded-xl border p-3.5 space-y-1" style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}>
            <div className="font-semibold text-[var(--fs-text)]">公网试用与安全边界</div>
            <p>
              <code className="font-mono text-fs-primary">/mcp</code> 支持远程/公网直连协作试用，不受前端签名锁拦截；默认已关闭{' '}
              <code className="font-mono text-fs-primary">list_diagrams</code> 防止遍历他人图表，仅知道{' '}
              <code className="font-mono text-fs-primary">diagramId</code> 时才可读写已有图。自托管敏感数据时，建议在反向代理层增加 IP 白名单或鉴权保护。
            </p>
          </div>
        </div>
      </section>

      <section
        className="rounded-2xl border border-fs-primary/25 p-6 space-y-4"
        style={{ backgroundColor: 'var(--fs-surface)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 max-w-2xl">
            <h3 className="text-base font-semibold flex items-center gap-2">
              <Globe className="w-4 h-4 text-fs-primary" />
              <span>在线试用 MCP 配置（免拉取代码）</span>
            </h3>
            <p className="text-xs leading-relaxed text-[var(--fs-text-muted)]">
              无需本地克隆仓库或自建服务，直接将下方在线端点配置到{' '}
              <span className="font-semibold text-[var(--fs-text)]">{CLIENT_CONFIG_PATHS[client].label}</span>{' '}
              即可试用（切换上方客户端标签可同步切换配置格式；默认隐藏 <code className="font-mono text-fs-primary">list_diagrams</code> 保护他人图表隐私）。
            </p>
          </div>
          <a
            href={ONLINE_TRIAL_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-fs-primary text-white hover:opacity-90 transition-opacity shrink-0"
          >
            <span>打开在线试用</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
          style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[var(--fs-text-muted)] shrink-0">在线试用 MCP 端点</span>
            <code className="font-mono font-semibold text-fs-primary truncate">{ONLINE_TRIAL_MCP_URL}</code>
          </div>
          <CopyButton text={ONLINE_TRIAL_MCP_URL} label="复制地址" />
        </div>

        <div
          className="rounded-xl border overflow-hidden"
          style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
        >
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b text-[11px]"
            style={{ borderColor: 'var(--fs-border)' }}
          >
            <span className="font-mono text-[var(--fs-text-muted)] truncate">
              {CLIENT_CONFIG_PATHS[client].label} · 在线试用 {onlineSnippet.format}（{CLIENT_CONFIG_PATHS[client].path}）
            </span>
            <CopyButton text={onlineSnippet.content} label={`复制 ${onlineSnippet.format}`} />
          </div>
          <pre className="p-4 text-xs font-mono leading-relaxed overflow-x-auto text-[var(--fs-text)]">
            <code>{onlineSnippet.content}</code>
          </pre>
        </div>

        {onlineCliCmd && (
          <div
            className="rounded-xl border overflow-hidden"
            style={{ backgroundColor: 'var(--fs-bg)', borderColor: 'var(--fs-border)' }}
          >
            <div
              className="flex items-center justify-between gap-2 px-3.5 py-2 border-b text-[11px]"
              style={{ borderColor: 'var(--fs-border)' }}
            >
              <span className="text-[var(--fs-text-muted)]">{CLIENT_CONFIG_PATHS[client].label} 在线试用 CLI 命令</span>
              <CopyButton text={onlineCliCmd} label="复制命令" />
            </div>
            <pre className="p-3.5 text-xs font-mono overflow-x-auto text-[var(--fs-text)]">
              <code>{onlineCliCmd}</code>
            </pre>
          </div>
        )}
      </section>
    </div>
  );
};
