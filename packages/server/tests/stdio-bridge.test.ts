import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as net from 'node:net';
import * as http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildServer } from '../src/server.js';

const scriptPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../mcp/flowstudio-mcp.cjs',
);

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      srv.close(() => resolve(addr.port));
    });
  });
}

function getListeningPidsByPort(port: number): number[] {
  if (port <= 0 || port === 3000) return [];
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `@(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) -join ','`,
        ],
        { encoding: 'utf8', windowsHide: true },
      ).trim();
      return out
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
    }
    const out = execFileSync('lsof', ['-t', `-iTCP:${port}`, '-sTCP:LISTEN'], {
      encoding: 'utf8',
    }).trim();
    return out
      .split(/\r?\n/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
  } catch {
    return [];
  }
}

function killServerOnPort(port: number) {
  for (const pid of getListeningPidsByPort(port)) {
    try {
      if (process.platform === 'win32') {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } else {
        process.kill(pid, 'SIGKILL');
      }
    } catch {
      // ignore
    }
  }
}

async function fetchJson(url: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            resolve({
              status: res.statusCode || 0,
              body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
            });
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

function spawnBridge(extraArgs: string[], envOverrides?: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [scriptPath, ...extraArgs], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...envOverrides },
    windowsHide: true,
  });

  const responses: any[] = [];
  const rawLines: string[] = [];
  let buffer = '';

  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      rawLines.push(line);
      if (line.trim()) {
        responses.push(JSON.parse(line.trim()));
      }
    }
  });

  return {
    child,
    responses,
    rawLines,
    send(msg: unknown) {
      child.stdin.write(JSON.stringify(msg) + '\n');
    },
    async waitForCount(count: number, timeoutMs = 18000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (responses.length >= count) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`Timed out waiting for ${count} responses, got ${responses.length}`);
    },
  };
}

describe('MCP stdio Bridge Script (flowstudio-mcp.cjs)', () => {
  let tmpDbPath: string;
  const portsToCleanup = new Set<number>();

  beforeEach(() => {
    tmpDbPath = path.join(os.tmpdir(), `flowstudio-stdio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.sqlite`);
  });

  afterEach(() => {
    for (const port of portsToCleanup) {
      killServerOnPort(port);
    }
    portsToCleanup.clear();

    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(tmpDbPath + suffix)) {
          fs.unlinkSync(tmpDbPath + suffix);
        }
      } catch {
        // ignore
      }
    }
  });

  it('exposes /health and injects custom serverBaseUrl into MCP tool responses', async () => {
    const server = await buildServer({
      dbPath: tmpDbPath,
      serverBaseUrl: 'http://127.0.0.1:4567',
      mcpAllowAnonymous: true,
    });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = server.app.server.address() as { port: number };

    try {
      const health = await fetchJson(`http://127.0.0.1:${addr.port}/health`);
      expect(health.status).toBe(200);
      expect(health.body).toEqual({ status: 'ok', service: 'flowstudio' });

      const createRes = await new Promise<any>((resolve, reject) => {
        const payload = Buffer.from(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'create_diagram', arguments: { title: 'Health Check Diagram' } },
          }),
          'utf8',
        );
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: addr.port,
            path: '/mcp',
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': payload.length,
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
          },
        );
        req.on('error', reject);
        req.write(payload);
        req.end();
      });

      const created = JSON.parse(createRes.result.content[0].text);
      expect(created.url).toMatch(/^http:\/\/127\.0\.0\.1:4567\/#\/diagram\//);
    } finally {
      await server.app.close();
    }
  });

  it('relays JSON-RPC stdio calls to HTTP MCP endpoint and receives tool definitions', async () => {
    const server = await buildServer({ dbPath: tmpDbPath });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = server.app.server.address() as { port: number };
    const mcpHttpUrl = `http://127.0.0.1:${addr.port}/mcp`;

    const bridge = spawnBridge(['--url', mcpHttpUrl, '--no-autostart']);

    try {
      bridge.send({ jsonrpc: '2.0', id: 1, method: 'initialize' });
      bridge.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });

      await bridge.waitForCount(2);

      const initRes = bridge.responses.find((r) => r.id === 1);
      expect(initRes).toBeDefined();
      expect(initRes.result.serverInfo.name).toBe('flowstudio-mcp-server');

      const toolsRes = bridge.responses.find((r) => r.id === 2);
      expect(toolsRes).toBeDefined();
      expect(toolsRes.result.tools.length).toBe(9);
      expect(toolsRes.result.tools.map((t: any) => t.name)).not.toContain('list_diagrams');
    } finally {
      bridge.child.kill();
      await server.app.close();
    }
  });

  it('auto-starts local server on launch, silences notifications, and recovers after disconnect', async () => {
    const port = await getFreePort();
    portsToCleanup.add(port);
    const mcpHttpUrl = `http://127.0.0.1:${port}/mcp`;

    const bridge = spawnBridge(
      ['--url', mcpHttpUrl, '--startup-timeout', '15000'],
      { DB_PATH: tmpDbPath },
    );

    try {
      bridge.send({ jsonrpc: '2.0', id: 1, method: 'initialize' });
      bridge.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      bridge.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });

      await bridge.waitForCount(2, 18000);
      await new Promise((r) => setTimeout(r, 200));

      expect(bridge.responses.length).toBe(2);
      expect(bridge.rawLines.filter((l) => l.trim().length > 0).length).toBe(2);
      const initRes = bridge.responses.find((r) => r.id === 1);
      const toolsRes = bridge.responses.find((r) => r.id === 2);
      expect(initRes?.error).toBeUndefined();
      expect(toolsRes?.error).toBeUndefined();
      expect(initRes?.result.serverInfo.name).toBe('flowstudio-mcp-server');
      expect(toolsRes?.result.tools.length).toBe(9);

      const health = await fetchJson(`http://127.0.0.1:${port}/health`);
      expect(health.status).toBe(200);
      expect(health.body).toEqual({ status: 'ok', service: 'flowstudio' });

      // 模拟服务端意外退出后，同一桥接进程自动拉起自愈
      killServerOnPort(port);
      await new Promise((r) => setTimeout(r, 300));
      expect(getListeningPidsByPort(port)).toEqual([]);

      bridge.send({ jsonrpc: '2.0', id: 3, method: 'ping' });
      await bridge.waitForCount(3, 18000);

      const pingRes = bridge.responses.find((r) => r.id === 3);
      expect(pingRes).toBeDefined();
      expect(pingRes.result).toEqual({});
    } finally {
      bridge.child.kill();
      killServerOnPort(port);
    }
  }, 45000);

  it('returns connection error without spawning server when --no-autostart is set', async () => {
    const port = await getFreePort();
    const mcpHttpUrl = `http://127.0.0.1:${port}/mcp`;
    const bridge = spawnBridge(['--url', mcpHttpUrl, '--no-autostart']);

    try {
      bridge.send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      await bridge.waitForCount(1, 5000);

      expect(bridge.responses[0].id).toBe(1);
      expect(bridge.responses[0].error.code).toBe(-32000);
      expect(getListeningPidsByPort(port)).toEqual([]);
    } finally {
      bridge.child.kill();
    }
  });
});
