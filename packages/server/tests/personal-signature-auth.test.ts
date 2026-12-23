import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as http from 'node:http';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import WebSocket from 'ws';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { ADMIN_TOKEN_HEADER, EDIT_SIGN_HEADER, USER_SIGN_HEADER } from '@flowstudio/shared';
import { buildServer, type ServerContext } from '../src/server.js';
import { DEFAULT_ADMIN_PASSWORD, sha256Hex } from '../src/auth/permission-service.js';

const bridgeScriptPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../mcp/flowstudio-mcp.cjs',
);

describe('Personal signature issuance, 4-role auth, folder gating & MCP auth', () => {
  let ctx: ServerContext;

  beforeEach(async () => {
    ctx = await buildServer({
      dbPath: ':memory:',
      trustProxy: true,
      signatureRateLimitMax: 5,
      enableMcpListDiagrams: true,
    });
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const loginAdmin = async (password = DEFAULT_ADMIN_PASSWORD) => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/login',
      payload: { password },
    });
    return res.json().token as string;
  };

  const issueSign = async (label = '张三', ip = '10.1.0.1') => {
    return ctx.app.inject({
      method: 'POST',
      url: '/api/signatures',
      headers: { 'x-forwarded-for': ip },
      payload: { label },
    });
  };

  const callMcp = async (
    name: string,
    args: Record<string, unknown>,
    headers?: Record<string, string>,
    targetApp = ctx.app,
  ) => {
    const res = await targetApp.inject({
      method: 'POST',
      url: '/mcp',
      headers,
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    return res.json();
  };

  it('自助签发仅返一次明文、库内只存哈希、支持校验改备注与 IP 限流 429', async () => {
    const res = await issueSign('王五', '203.0.113.50');
    expect(res.statusCode).toBe(201);
    const issued = res.json();
    expect(issued.sign).toMatch(/^fs_sig_[A-Za-z0-9_-]{32}$/);
    expect(issued.signPrefix).toMatch(/^fs_sig_.+\.\.\..+/);
    expect(issued.source).toBe('self');

    expect(ctx.repo.getUserSignatureByHash(issued.sign)).toBeNull();
    expect(ctx.repo.getUserSignatureByHash(sha256Hex(issued.sign))?.signPrefix).toBe(issued.signPrefix);

    const verifyOk = await ctx.app.inject({
      method: 'GET',
      url: '/api/signatures/verify',
      headers: { [USER_SIGN_HEADER]: issued.sign },
    });
    expect(verifyOk.json()).toMatchObject({ valid: true, status: 'active', label: '王五' });
    expect(verifyOk.json().signHash).toBeUndefined();

    const verifyBearer = await ctx.app.inject({
      method: 'GET',
      url: '/api/signatures/verify',
      headers: { authorization: `Bearer ${issued.sign}` },
    });
    expect(verifyBearer.json().valid).toBe(true);

    const renameRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/signatures/me',
      headers: { [USER_SIGN_HEADER]: issued.sign },
      payload: { label: '王五-架构' },
    });
    expect(renameRes.statusCode).toBe(200);
    expect(renameRes.json().label).toBe('王五-架构');

    for (let i = 0; i < 4; i++) {
      expect((await issueSign(`u${i}`, '203.0.113.50')).statusCode).toBe(201);
    }
    expect((await issueSign('blocked', '203.0.113.50')).statusCode).toBe(429);
    expect((await issueSign('other-ip', '203.0.113.51')).statusCode).toBe(201);
  });

  it('未绑签名纯只读拦截建图/副本/文件夹；owner/collaborator/admin/readonly 四级裁决正确', async () => {
    expect((await ctx.app.inject({ method: 'POST', url: '/api/diagrams', payload: { title: '匿名图' } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/diagrams', payload: { title: '匿名图' } })).json().code).toBe('USER_SIGN_REQUIRED');
    expect((await ctx.app.inject({ method: 'POST', url: '/api/folders', payload: { name: 'F1' } })).statusCode).toBe(403);

    const signA = (await issueSign('A', '10.0.0.1')).json().sign as string;
    const signB = (await issueSign('B', '10.0.0.2')).json().sign as string;

    const createdRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/diagrams',
      headers: { [USER_SIGN_HEADER]: signA },
      payload: { title: 'A的图' },
    });
    expect(createdRes.statusCode).toBe(201);
    const diagA = createdRes.json();

    expect((await ctx.app.inject({ method: 'POST', url: `/api/diagrams/${diagA.id}/duplicate` })).statusCode).toBe(403);

    const folderRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/folders',
      headers: { [USER_SIGN_HEADER]: signA },
      payload: { name: '核心业务' },
    });
    expect(folderRes.statusCode).toBe(201);
    const folderId = folderRes.json().id as string;

    const listMineA = await ctx.app.inject({
      method: 'GET',
      url: '/api/diagrams?scope=mine',
      headers: { [USER_SIGN_HEADER]: signA },
    });
    expect(listMineA.json().diagrams).toHaveLength(1);
    expect(listMineA.json().diagrams[0].accessRole).toBe('owner');
    expect(listMineA.json().diagrams[0].editSign).toBeUndefined();
    expect(listMineA.json().diagrams[0].ownerSignHash).toBeUndefined();

    const listMineGuest = await ctx.app.inject({ method: 'GET', url: '/api/diagrams?scope=mine' });
    expect(listMineGuest.json().diagrams).toEqual([]);

    const collabPerm = await ctx.app.inject({
      method: 'GET',
      url: `/api/diagrams/${diagA.id}/permission`,
      headers: { [USER_SIGN_HEADER]: signB, [EDIT_SIGN_HEADER]: diagA.editSign },
    });
    expect(collabPerm.json()).toMatchObject({ canEdit: true, role: 'collaborator', hasSign: true, editSign: diagA.editSign });

    expect(
      (await ctx.app.inject({
        method: 'PATCH',
        url: `/api/diagrams/${diagA.id}`,
        headers: { [EDIT_SIGN_HEADER]: diagA.editSign },
        payload: { title: '协作改名' },
      })).statusCode,
    ).toBe(200);

    expect(
      (await ctx.app.inject({
        method: 'PATCH',
        url: `/api/diagrams/${diagA.id}/folder`,
        headers: { [EDIT_SIGN_HEADER]: diagA.editSign },
        payload: { folderId },
      })).statusCode,
    ).toBe(403);
    expect(
      (await ctx.app.inject({
        method: 'POST',
        url: `/api/diagrams/${diagA.id}/sign/rotate`,
        headers: { [EDIT_SIGN_HEADER]: diagA.editSign },
      })).statusCode,
    ).toBe(403);
    expect(
      (await ctx.app.inject({
        method: 'DELETE',
        url: `/api/diagrams/${diagA.id}`,
        headers: { [EDIT_SIGN_HEADER]: diagA.editSign },
      })).statusCode,
    ).toBe(403);

    const rotateRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/diagrams/${diagA.id}/sign/rotate`,
      headers: { [USER_SIGN_HEADER]: signA },
    });
    expect(rotateRes.statusCode).toBe(200);

    expect(
      (await ctx.app.inject({
        method: 'PATCH',
        url: `/api/diagrams/${diagA.id}`,
        headers: { [EDIT_SIGN_HEADER]: diagA.editSign },
        payload: { title: '旧分享链接' },
      })).statusCode,
    ).toBe(403);

    expect(
      (await ctx.app.inject({
        method: 'PATCH',
        url: `/api/diagrams/${diagA.id}/folder`,
        headers: { [USER_SIGN_HEADER]: signA },
        payload: { folderId },
      })).statusCode,
    ).toBe(200);
  });

  it('管理员吊销个人签名即时断开 WS 并降级只读，且支持恢复', async () => {
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = ctx.app.server.address() as { port: number };
    const wsUrl = `ws://127.0.0.1:${addr.port}/collaboration`;

    const token = await loginAdmin();
    expect((await ctx.app.inject({ method: 'GET', url: '/api/admin/signatures' })).statusCode).toBe(401);

    const adminIssued = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/admin/signatures',
        headers: { [ADMIN_TOKEN_HEADER]: token },
        payload: { label: '管理员派发' },
      })
    ).json();
    expect(adminIssued.source).toBe('admin');

    const signB = (await issueSign('协作者B', '10.0.0.9')).json().sign as string;
    const diagA = (
      await ctx.app.inject({
        method: 'POST',
        url: '/api/diagrams',
        headers: { [USER_SIGN_HEADER]: adminIssued.sign },
        payload: { title: '归属A' },
      })
    ).json();

    const connectClient = (name: string, wsToken: string) => {
      const doc = new Y.Doc();
      const provider = new HocuspocusProvider({
        url: wsUrl,
        name,
        token: wsToken,
        document: doc,
        WebSocketPolyfill: WebSocket as any,
      });
      const ready = new Promise<string>((resolve) => {
        let scope = '';
        let synced = false;
        const done = () => {
          if (scope && synced) resolve(scope);
        };
        provider.on('authenticated', (e: { scope: string }) => {
          scope = e.scope;
          done();
        });
        provider.on('synced', ({ state }: { state: boolean }) => {
          if (state) {
            synced = true;
            done();
          }
        });
      });
      return { doc, provider, ready };
    };

    const comboClient = connectClient(diagA.id, `user:${signB};sign:${diagA.editSign}`);
    expect(await comboClient.ready).toBe('read-write');
    comboClient.provider.destroy();
    comboClient.doc.destroy();

    const bOnlyClient = connectClient(diagA.id, `user:${signB}`);
    expect(await bOnlyClient.ready).toBe('readonly');
    bOnlyClient.provider.destroy();
    bOnlyClient.doc.destroy();

    const ownerClient = connectClient(diagA.id, `user:${adminIssued.sign}`);
    expect(await ownerClient.ready).toBe('read-write');
    let closedAfterRevoke = false;
    ownerClient.provider.on('close', () => {
      closedAfterRevoke = true;
    });
    ownerClient.provider.on('disconnect', () => {
      closedAfterRevoke = true;
    });

    const revokeRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/signatures/${adminIssued.id}/revoke`,
      headers: { [ADMIN_TOKEN_HEADER]: token },
    });
    expect(revokeRes.statusCode).toBe(200);
    expect(revokeRes.json().status).toBe('revoked');

    await new Promise((r) => setTimeout(r, 200));
    expect(closedAfterRevoke).toBe(true);
    ownerClient.provider.destroy();
    ownerClient.doc.destroy();

    const revokedClient = connectClient(diagA.id, `user:${adminIssued.sign}`);
    expect(await revokedClient.ready).toBe('readonly');
    revokedClient.provider.destroy();
    revokedClient.doc.destroy();

    expect(
      (await ctx.app.inject({
        method: 'PATCH',
        url: `/api/diagrams/${diagA.id}`,
        headers: { [USER_SIGN_HEADER]: adminIssued.sign },
        payload: { title: '吊销后偷改' },
      })).statusCode,
    ).toBe(403);

    const restoreRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/admin/signatures/${adminIssued.id}/restore`,
      headers: { [ADMIN_TOKEN_HEADER]: token },
    });
    expect(restoreRes.json().status).toBe('active');
  });

  it('MCP 默认强制个人签名校验归属，anonymous 模式仅放行无凭证且仍拦截无效/已吊销签名', async () => {
    const signA = (await issueSign('MCP-A', '10.0.1.1')).json();
    const signB = (await issueSign('MCP-B', '10.0.1.2')).json();

    expect((await callMcp('get_drawing_template', { diagramType: 'flowchart', edgeRouting: 'orthogonal' })).result.isError).toBeUndefined();

    const noCredCreate = await callMcp('create_diagram', { title: '未配签' });
    expect(noCredCreate.result.isError).toBe(true);
    expect(noCredCreate.result.content[0].text).toContain('FLOWSTUDIO_USER_SIGN');

    const noCredMissingDiag = await callMcp('apply_ops', {
      diagramId: 'diag-does-not-exist-probe',
      ops: [{ op: 'add_node', id: 'n1', label: '探测' }],
    });
    expect(noCredMissingDiag.result.isError).toBe(true);
    expect(noCredMissingDiag.result.content[0].text).toContain('FLOWSTUDIO_USER_SIGN');

    const createARes = await callMcp('create_diagram', { title: 'A的MCP图' }, { authorization: `Bearer ${signA.sign}` });
    expect(createARes.result.isError).toBeUndefined();
    const diagA = JSON.parse(createARes.result.content[0].text);

    expect((await callMcp('get_diagram', { diagramId: diagA.id })).result.isError).toBeUndefined();
    expect((await callMcp('search_nodes', { diagramId: diagA.id })).result.isError).toBeUndefined();

    const listA = JSON.parse((await callMcp('list_diagrams', {}, { [USER_SIGN_HEADER]: signA.sign })).result.content[0].text);
    expect(listA.map((d: any) => d.id)).toEqual([diagA.id]);
    const listB = JSON.parse((await callMcp('list_diagrams', {}, { [USER_SIGN_HEADER]: signB.sign })).result.content[0].text);
    expect(listB).toEqual([]);

    const bUpdateA = await callMcp(
      'apply_ops',
      { diagramId: diagA.id, ops: [{ op: 'add_node', id: 'n1', label: '越权' }] },
      { [USER_SIGN_HEADER]: signB.sign },
    );
    expect(bUpdateA.result.isError).toBe(true);

    const aUpdateA = await callMcp(
      'apply_ops',
      { diagramId: diagA.id, ops: [{ op: 'add_node', id: 'n1', label: '正常' }] },
      { [USER_SIGN_HEADER]: signA.sign },
    );
    expect(aUpdateA.result.isError).toBeUndefined();

    const editSign = ctx.repo.getDiagramEditSign(diagA.id)!;
    const collabUpdateA = await callMcp(
      'apply_ops',
      { diagramId: diagA.id, ops: [{ op: 'add_node', id: 'n2', label: '协作' }] },
      { [EDIT_SIGN_HEADER]: editSign },
    );
    expect(collabUpdateA.result.isError).toBeUndefined();

    const anonCtx = await buildServer({ dbPath: ':memory:', mcpAllowAnonymous: true });
    try {
      const anonCreate = await callMcp('create_diagram', { title: '试用无主图' }, undefined, anonCtx.app);
      expect(anonCreate.result.isError).toBeUndefined();
      const anonDiag = JSON.parse(anonCreate.result.content[0].text);
      const anonOps = await callMcp(
        'apply_ops',
        { diagramId: anonDiag.id, ops: [{ op: 'add_node', id: 'x1', label: '试用' }] },
        undefined,
        anonCtx.app,
      );
      expect(anonOps.result.isError).toBeUndefined();

      const badSignCreate = await callMcp(
        'create_diagram',
        { title: '错签' },
        { [USER_SIGN_HEADER]: 'fs_sig_invalid' },
        anonCtx.app,
      );
      expect(badSignCreate.result.isError).toBe(true);

      const anonOwned = (
        await callMcp('create_diagram', { title: '已归属图' }, { [USER_SIGN_HEADER]: (await anonCtx.app.inject({ method: 'POST', url: '/api/signatures', payload: { label: 'AnonOwner' } })).json().sign }, anonCtx.app)
      );
      const anonOwnedId = JSON.parse(anonOwned.result.content[0].text).id as string;
      const anonOverwriteOwned = await callMcp(
        'apply_ops',
        { diagramId: anonOwnedId, ops: [{ op: 'add_node', id: 'hack', label: '越权' }] },
        undefined,
        anonCtx.app,
      );
      expect(anonOverwriteOwned.result.isError).toBe(true);

      const adminTok = (
        await anonCtx.app.inject({ method: 'POST', url: '/api/admin/login', payload: { password: DEFAULT_ADMIN_PASSWORD } })
      ).json().token as string;
      const revokedIss = (
        await anonCtx.app.inject({ method: 'POST', url: '/api/admin/signatures', headers: { [ADMIN_TOKEN_HEADER]: adminTok }, payload: { label: '待吊销' } })
      ).json();
      await anonCtx.app.inject({
        method: 'POST',
        url: `/api/admin/signatures/${revokedIss.id}/revoke`,
        headers: { [ADMIN_TOKEN_HEADER]: adminTok },
      });
      const revokedAnonCreate = await callMcp(
        'create_diagram',
        { title: '吊销签' },
        { [USER_SIGN_HEADER]: revokedIss.sign },
        anonCtx.app,
      );
      expect(revokedAnonCreate.result.isError).toBe(true);
    } finally {
      await anonCtx.app.close();
    }
  });

  it('flowstudio-mcp.cjs 将 FLOWSTUDIO_USER_SIGN 与 --sign 透传为 x-user-sign 且 env 优先', async () => {
    const received: Array<string | undefined> = [];
    const mockSrv = http.createServer((req, res) => {
      received.push(typeof req.headers['x-user-sign'] === 'string' ? req.headers['x-user-sign'] : undefined);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
    });
    await new Promise<void>((resolve) => mockSrv.listen(0, '127.0.0.1', resolve));
    const port = (mockSrv.address() as { port: number }).port;

    const runOnce = (args: string[], env: NodeJS.ProcessEnv) =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, [bridgeScriptPath, '--url', `http://127.0.0.1:${port}/mcp`, '--no-autostart', ...args], {
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, ...env },
          windowsHide: true,
        });
        child.stdout.once('data', () => {
          child.kill();
          resolve();
        });
        child.once('error', reject);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) + '\n');
      });

    try {
      await runOnce(['--sign', 'fs_sig_cli'], { FLOWSTUDIO_USER_SIGN: '' });
      await runOnce(['--sign', 'fs_sig_cli'], { FLOWSTUDIO_USER_SIGN: 'fs_sig_env' });
      expect(received).toEqual(['fs_sig_cli', 'fs_sig_env']);
    } finally {
      await new Promise<void>((resolve) => mockSrv.close(() => resolve()));
    }
  });
});
