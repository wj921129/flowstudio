#!/usr/bin/env node
const readline = require('node:readline');
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const args = process.argv.slice(2);
let targetUrl = process.env.FLOWSTUDIO_MCP_URL || 'http://127.0.0.1:3000/mcp';
let autoStartEnabled = !['0', 'false', 'no'].includes(String(process.env.FLOWSTUDIO_MCP_AUTOSTART || '').toLowerCase());
let startupTimeoutMs = Number(process.env.FLOWSTUDIO_MCP_STARTUP_TIMEOUT_MS) || 20000;
let requestTimeoutMs = Number(process.env.FLOWSTUDIO_MCP_REQUEST_TIMEOUT_MS) || 30000;
let cliUserSign = '';
let serverEntry = path.resolve(__dirname, '../packages/server/dist/index.js');

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--url' && args[i + 1]) {
    targetUrl = args[++i];
  } else if (args[i] === '--no-autostart') {
    autoStartEnabled = false;
  } else if (args[i] === '--startup-timeout' && args[i + 1]) {
    startupTimeoutMs = Number(args[++i]) || startupTimeoutMs;
  } else if (args[i] === '--request-timeout' && args[i + 1]) {
    requestTimeoutMs = Number(args[++i]) || requestTimeoutMs;
  } else if (args[i] === '--sign' && args[i + 1]) {
    cliUserSign = args[++i];
  } else if (args[i] === '--server-entry' && args[i + 1]) {
    serverEntry = path.resolve(args[++i]);
  }
}

const userSign = String(process.env.FLOWSTUDIO_USER_SIGN || cliUserSign || '').trim();

const parsedUrl = new URL(targetUrl);
const repoRoot = path.resolve(__dirname, '..');
const httpClient = parsedUrl.protocol === 'https:' ? https : http;
const targetPort = parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80');
const retryableCodes = new Set(['ECONNREFUSED', 'ECONNRESET', 'EPIPE']);
let ensurePromise = null;

function isLocalHost(hostname) {
  return ['127.0.0.1', 'localhost', '::1', '[::1]', '0.0.0.0'].includes(String(hostname).toLowerCase());
}

function sendJsonRpcHttp(payload, timeoutMs, includeAuth = true) {
  return new Promise((resolve, reject) => {
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': payload.length,
    };
    if (includeAuth && userSign) {
      headers['x-user-sign'] = userSign;
    }
    const req = httpClient.request(
      {
        hostname: parsedUrl.hostname,
        port: targetPort,
        path: parsedUrl.pathname + parsedUrl.search,
        method: 'POST',
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({ statusCode: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => {
      const err = new Error(`请求超时 (${timeoutMs}ms)`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.write(payload);
    req.end();
  });
}

async function probeServer() {
  const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: '__flowstudio_probe__', method: 'ping' }), 'utf8');
  try {
    const res = await sendJsonRpcHttp(payload, 1500, false);
    if (res.statusCode !== 200) return 'occupied';
    const parsed = JSON.parse(res.body);
    return parsed && parsed.jsonrpc === '2.0' && !parsed.error ? 'ready' : 'occupied';
  } catch (err) {
    return err && err.code === undefined && err instanceof SyntaxError ? 'occupied' : 'offline';
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureBuiltEntry() {
  if (fs.existsSync(serverEntry)) return;
  if (process.platform === 'win32') {
    spawnSync('cmd.exe', ['/d', '/s', '/c', 'pnpm -r build'], {
      cwd: repoRoot,
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    spawnSync('pnpm', ['-r', 'build'], { cwd: repoRoot, stdio: 'ignore' });
  }
  if (!fs.existsSync(serverEntry)) {
    throw new Error(`服务端构建产物缺失: ${serverEntry}`);
  }
}

function spawnDetachedServer() {
  const dataDir = path.join(repoRoot, 'data');
  if (!process.env.DB_PATH) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  let logFd = null;
  let stdio = 'ignore';
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    logFd = fs.openSync(path.join(dataDir, 'server-autostart.log'), 'a');
    stdio = ['ignore', logFd, logFd];
  } catch {
    stdio = 'ignore';
  }
  try {
    const childEnv = { ...process.env, PORT: String(targetPort) };
    if (childEnv.NODE_ENV === 'test') {
      delete childEnv.NODE_ENV;
    }
    const child = spawn(process.execPath, [serverEntry], {
      cwd: repoRoot,
      env: childEnv,
      detached: true,
      stdio,
      windowsHide: true,
    });
    child.unref();
    return child;
  } finally {
    if (logFd !== null) {
      try {
        fs.closeSync(logFd);
      } catch {
      }
    }
  }
}

async function startAndWaitServer() {
  const initialState = await probeServer();
  if (initialState === 'ready') return;
  if (initialState === 'occupied') {
    throw new Error(`端口 ${targetPort} 已被其他非 FlowStudio 服务占用 (${targetUrl})`);
  }
  if (!autoStartEnabled || !isLocalHost(parsedUrl.hostname)) {
    throw new Error(`FlowStudio MCP 服务端未连接 (${targetUrl})`);
  }

  ensureBuiltEntry();
  const child = spawnDetachedServer();
  let exitedInfo = null;
  child.once('error', (err) => {
    exitedInfo = { reason: err.message };
  });
  child.once('exit', (code, signal) => {
    exitedInfo = { reason: `code=${code ?? 'null'}, signal=${signal ?? 'null'}` };
  });

  const deadline = Date.now() + startupTimeoutMs;
  while (Date.now() < deadline) {
    if (exitedInfo) {
      const stateAfterExit = await probeServer();
      if (stateAfterExit === 'ready') return;
      if (stateAfterExit === 'occupied') {
        throw new Error(`端口 ${targetPort} 已被其他非 FlowStudio 服务占用 (${targetUrl})`);
      }
      throw new Error(`自动拉起 FlowStudio 服务失败，进程提前退出 (${exitedInfo.reason})`);
    }
    await sleep(200);
    const state = await probeServer();
    if (state === 'ready') return;
    if (state === 'occupied') {
      throw new Error(`端口 ${targetPort} 已被其他非 FlowStudio 服务占用 (${targetUrl})`);
    }
  }
  throw new Error(`自动拉起 FlowStudio 服务超时 (${startupTimeoutMs}ms, ${targetUrl})`);
}

function ensureServerReady() {
  if (!ensurePromise) {
    ensurePromise = startAndWaitServer().finally(() => {
      ensurePromise = null;
    });
  }
  return ensurePromise;
}

async function forwardWithRecovery(payload) {
  if (ensurePromise) {
    await ensurePromise.catch(() => {});
  }
  try {
    return await sendJsonRpcHttp(payload, requestTimeoutMs);
  } catch (err) {
    if (err && retryableCodes.has(err.code) && autoStartEnabled && isLocalHost(parsedUrl.hostname)) {
      await ensureServerReady();
      return await sendJsonRpcHttp(payload, requestTimeoutMs);
    }
    throw err;
  }
}

function writeOut(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false,
});

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let jsonRpcReq;
  try {
    jsonRpcReq = JSON.parse(trimmed);
  } catch {
    writeOut({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON' },
    });
    return;
  }

  const isNotification = jsonRpcReq.id === undefined;
  const payload = Buffer.from(JSON.stringify(jsonRpcReq), 'utf8');

  try {
    const res = await forwardWithRecovery(payload);
    if (isNotification) return;
    const bodyStr = res.body.trim();
    if (!bodyStr) {
      writeOut({
        jsonrpc: '2.0',
        id: jsonRpcReq.id ?? null,
        error: { code: -32000, message: `FlowStudio MCP 服务端返回空响应 (HTTP ${res.statusCode})` },
      });
      return;
    }
    try {
      writeOut(JSON.parse(bodyStr));
    } catch {
      writeOut({
        jsonrpc: '2.0',
        id: jsonRpcReq.id ?? null,
        error: { code: -32000, message: `FlowStudio MCP 服务端响应格式异常 (HTTP ${res.statusCode})` },
      });
    }
  } catch (err) {
    if (isNotification) return;
    writeOut({
      jsonrpc: '2.0',
      id: jsonRpcReq.id ?? null,
      error: {
        code: -32000,
        message: `FlowStudio MCP 服务端连接失败 (${targetUrl}): ${err.message || String(err)}`,
      },
    });
  }
});

if (autoStartEnabled && isLocalHost(parsedUrl.hostname)) {
  ensureServerReady().catch(() => {});
}
