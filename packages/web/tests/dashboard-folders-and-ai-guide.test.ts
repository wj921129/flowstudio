import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resolveDropFolderId, getFolderDropTargetId } from '../src/features/dashboard/folder-sidebar';
import {
  buildMcpConfigs,
  getClientConfigSnippet,
  getDefaultConnectMode,
  getDefaultGuideTab,
  isLocalOrigin,
  MCP_GUIDE_TOOLS,
  GITHUB_REPO_URL,
  GITHUB_QUICK_START_URL,
  GITHUB_QUICK_START_ZH_URL,
  ONLINE_TRIAL_URL,
  ONLINE_TRIAL_MCP_URL,
  ONLINE_TRIAL_BACKUP_URL,
  ONLINE_TRIAL_BACKUP_MCP_URL,
} from '../src/features/dashboard/ai-guide-panel';

describe('Dashboard folders & AI MCP guide helpers', () => {
  it('resolves folder drop target ids accurately', () => {
    expect(getFolderDropTargetId(null)).toBe('folder-drop:uncategorized');
    expect(getFolderDropTargetId('fld-123')).toBe('folder-drop:fld-123');
    expect(resolveDropFolderId('folder-drop:uncategorized')).toEqual({ valid: true, folderId: null });
    expect(resolveDropFolderId('folder-drop:fld-123')).toEqual({ valid: true, folderId: 'fld-123' });
    expect(resolveDropFolderId(undefined)).toEqual({ valid: false, folderId: null });
    expect(resolveDropFolderId('folder-drop:')).toEqual({ valid: false, folderId: null });
    expect(resolveDropFolderId('other-target')).toEqual({ valid: false, folderId: null });
  });

  it('builds valid JSON MCP configs using dynamic server origin', () => {
    const configs = buildMcpConfigs('http://192.168.1.10:3000/');
    expect(configs.mcpUrl).toBe('http://192.168.1.10:3000/mcp');
    expect(configs.healthUrl).toBe('http://192.168.1.10:3000/health');

    const stdio = JSON.parse(configs.stdioJson);
    expect(stdio.mcpServers.flowstudio.command).toBe('node');
    expect(stdio.mcpServers.flowstudio.args).toContain('<project-root>/mcp/flowstudio-mcp.cjs');
    expect(stdio.mcpServers.flowstudio.args).toContain('http://192.168.1.10:3000/mcp');

    const http = JSON.parse(configs.httpJson);
    expect(http.mcpServers.flowstudio.url).toBe('http://192.168.1.10:3000/mcp');

    const antigravity = JSON.parse(configs.antigravityHttpJson);
    expect(antigravity.mcpServers.flowstudio.serverUrl).toBe('http://192.168.1.10:3000/mcp');
  });

  it('matches the exact 9 exposed MCP_TOOLS from server mcp-server.ts without list_diagrams', () => {
    const serverMcpSource = fs.readFileSync(
      path.resolve(__dirname, '../../server/src/mcp/mcp-server.ts'),
      'utf8',
    );
    const listMatch = serverMcpSource.match(/export const MCP_TOOLS: McpToolDefinition\[\] = \[([\s\S]*?)\];/);
    expect(listMatch).not.toBeNull();
    const serverToolNames = [...listMatch![1].matchAll(/^\s{4}name:\s*'([^']+)'/gm)].map((m) => m[1]);
    const guideToolNames = MCP_GUIDE_TOOLS.map((t) => t.name);

    expect(guideToolNames).toHaveLength(9);
    expect(new Set(guideToolNames)).toEqual(new Set(serverToolNames));
    expect(guideToolNames).not.toContain('list_diagrams');
  });

  it('exposes the FlowStudio GitHub repository, Quick Start, and online trial URLs', () => {
    expect(GITHUB_REPO_URL).toBe('https://github.com/wj921129/flowstudio');
    expect(GITHUB_QUICK_START_URL).toBe('https://github.com/wj921129/flowstudio#quick-start');
    expect(GITHUB_QUICK_START_ZH_URL).toBe('https://github.com/wj921129/flowstudio/blob/master/README.zh-CN.md#快速开始');
    expect(ONLINE_TRIAL_URL).toBe('https://flowd.fastutil.cc.cd');
    expect(ONLINE_TRIAL_MCP_URL).toBe('https://flowd.fastutil.cc.cd/mcp');
    expect(ONLINE_TRIAL_BACKUP_URL).toBe('https://flow.fasttoweb.xyz');
    expect(ONLINE_TRIAL_BACKUP_MCP_URL).toBe('https://flow.fasttoweb.xyz/mcp');
  });

  it('generates accurate HTTP and stdio snippets for Claude, Codex, Antigravity, Cursor, and generic clients', () => {
    const remote = buildMcpConfigs(ONLINE_TRIAL_URL);

    const claudeHttp = getClientConfigSnippet('claude', 'http', remote);
    expect(claudeHttp.format).toBe('JSON');
    expect(JSON.parse(claudeHttp.content).mcpServers.flowstudio).toEqual({
      type: 'http',
      url: 'https://flowd.fastutil.cc.cd/mcp',
      headers: { 'x-user-sign': '<your-personal-sign>' },
    });
    expect(remote.claudeCliCmd).toBe(
      'claude mcp add --transport http --header "x-user-sign: <your-personal-sign>" flowstudio https://flowd.fastutil.cc.cd/mcp',
    );

    const codexHttp = getClientConfigSnippet('codex', 'http', remote);
    expect(codexHttp.format).toBe('TOML');
    expect(codexHttp.content).toBe(
      '[mcp_servers.flowstudio]\nurl = "https://flowd.fastutil.cc.cd/mcp"\nhttp_headers = { "x-user-sign" = "<your-personal-sign>" }',
    );
    expect(remote.codexCliCmd).toBe('codex mcp add flowstudio --url https://flowd.fastutil.cc.cd/mcp');

    const codexStdio = getClientConfigSnippet('codex', 'stdio', remote);
    expect(codexStdio.format).toBe('TOML');
    expect(codexStdio.content).toContain('command = "node"');
    expect(codexStdio.content).toContain('<project-root>/mcp/flowstudio-mcp.cjs');

    const antigravityHttp = getClientConfigSnippet('antigravity', 'http', remote);
    expect(JSON.parse(antigravityHttp.content).mcpServers.flowstudio.serverUrl).toBe(
      'https://flowd.fastutil.cc.cd/mcp',
    );

    const cursorHttp = getClientConfigSnippet('cursor', 'http', remote);
    expect(JSON.parse(cursorHttp.content).mcpServers.flowstudio.url).toBe(
      'https://flowd.fastutil.cc.cd/mcp',
    );

    const genericHttp = getClientConfigSnippet('generic', 'http', remote);
    expect(JSON.parse(genericHttp.content).mcpServers.flowstudio.url).toBe(
      'https://flowd.fastutil.cc.cd/mcp',
    );

    expect(remote.pingPowerShell).toContain('curl.exe ');
  });

  it('defaults to direct HTTP mode on public/remote origins and stdio on localhost', () => {
    expect(isLocalOrigin('http://127.0.0.1:3000')).toBe(true);
    expect(isLocalOrigin('http://localhost:5173')).toBe(true);
    expect(isLocalOrigin('http://[::1]:3000')).toBe(true);
    expect(isLocalOrigin('https://flowd.fastutil.cc.cd')).toBe(false);
    expect(isLocalOrigin('not-a-url')).toBe(true);

    expect(getDefaultConnectMode('http://127.0.0.1:3000')).toBe('stdio');
    expect(getDefaultConnectMode('https://flowd.fastutil.cc.cd')).toBe('http');

    expect(getDefaultGuideTab('http://127.0.0.1:3000')).toBe('stdio');
    expect(getDefaultGuideTab('https://flowd.fastutil.cc.cd')).toBe('online');
    expect(getDefaultGuideTab('https://flow.fasttoweb.xyz/')).toBe('online');
    expect(getDefaultGuideTab('https://self-hosted.example.com')).toBe('http');

    const remote = buildMcpConfigs('https://flowd.fastutil.cc.cd/');
    expect(remote.mcpUrl).toBe('https://flowd.fastutil.cc.cd/mcp');
    expect(JSON.parse(remote.antigravityHttpJson).mcpServers.flowstudio.serverUrl).toBe(
      'https://flowd.fastutil.cc.cd/mcp',
    );
    expect(JSON.parse(remote.httpJson).mcpServers.flowstudio.url).toBe(
      'https://flowd.fastutil.cc.cd/mcp',
    );
  });
});
