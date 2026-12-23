import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import WebSocket from 'ws';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { ADMIN_TOKEN_HEADER, EDIT_SIGN_HEADER } from '@flowstudio/shared';
import { buildServer, type ServerContext } from '../src/server.js';
import { DEFAULT_ADMIN_PASSWORD, sha256Hex } from '../src/auth/permission-service.js';
import { issueTestUserSign, userSignHeaders } from './helpers/auth-fixture.js';

describe('Signature edit permission & admin auth', () => {
  let ctx: ServerContext;
  let ownerHeaders: Record<string, string>;

  beforeEach(async () => {
    ctx = await buildServer({ dbPath: ':memory:', trustProxy: true });
    ownerHeaders = userSignHeaders(await issueTestUserSign(ctx.app));
  });

  afterEach(async () => {
    await ctx.app.close();
  });

  const loginAdmin = async (password = DEFAULT_ADMIN_PASSWORD, ip = '10.0.0.1') => {
    return ctx.app.inject({
      method: 'POST',
      url: '/api/admin/login',
      headers: { 'x-forwarded-for': ip },
      payload: { password },
    });
  };

  it('新图与副本返回独立 editSign，列表与详情绝不泄露签名原文', async () => {
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/diagrams',
      headers: ownerHeaders,
      payload: { title: '受保护图表' },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    expect(typeof created.editSign).toBe('string');
    expect(created.editSign.length).toBeGreaterThanOrEqual(20);

    const dupRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/diagrams/${created.id}/duplicate`,
      headers: ownerHeaders,
    });
    expect(dupRes.statusCode).toBe(201);
    const dup = dupRes.json();
    expect(dup.editSign).not.toBe(created.editSign);

    const listRes = await ctx.app.inject({ method: 'GET', url: '/api/diagrams' });
    for (const item of listRes.json().diagrams) {
      expect(item.editSign).toBeUndefined();
      expect(item.edit_sign).toBeUndefined();
    }

    const detailRes = await ctx.app.inject({ method: 'GET', url: `/api/diagrams/${created.id}` });
    expect(detailRes.json().editSign).toBeUndefined();

    const roPerm = await ctx.app.inject({ method: 'GET', url: `/api/diagrams/${created.id}/permission` });
    expect(roPerm.json()).toEqual({ canEdit: false, role: 'readonly', hasSign: true });

    const ownerPerm = await ctx.app.inject({
      method: 'GET',
      url: `/api/diagrams/${created.id}/permission`,
      headers: { [EDIT_SIGN_HEADER]: created.editSign },
    });
    expect(ownerPerm.json()).toEqual({
      canEdit: true,
      role: 'collaborator',
      hasSign: true,
      editSign: created.editSign,
    });
  });

  it('全部 REST 写接口无签/错签返回 403，旧图空签名拒写且管理员可编辑并重置签名', async () => {
    const created = (
      await ctx.app.inject({ method: 'POST', url: '/api/diagrams', headers: ownerHeaders, payload: { title: '写拦截测试' } })
    ).json();
    const snap = (
      await ctx.app.inject({
        method: 'POST',
        url: `/api/diagrams/${created.id}/snapshots`,
        headers: { [EDIT_SIGN_HEADER]: created.editSign },
        payload: { label: '初始快照' },
      })
    ).json();

    const writeCases = [
      { method: 'PATCH' as const, url: `/api/diagrams/${created.id}`, payload: { title: '偷改' } },
      { method: 'DELETE' as const, url: `/api/diagrams/${created.id}` },
      { method: 'POST' as const, url: `/api/diagrams/${created.id}/save` },
      { method: 'POST' as const, url: `/api/diagrams/${created.id}/snapshots`, payload: { label: '偷快照' } },
      { method: 'POST' as const, url: `/api/diagrams/${created.id}/snapshots/${snap.id}/restore` },
      { method: 'POST' as const, url: `/api/diagrams/${created.id}/ai-batches/b1/revert` },
      {
        method: 'POST' as const,
        url: `/api/diagrams/${created.id}/ai-batches/b1/revert-items`,
        payload: { entityIds: ['n1'] },
      },
      { method: 'POST' as const, url: `/api/diagrams/${created.id}/sign/rotate` },
    ];

    for (const req of writeCases) {
      const noSign = await ctx.app.inject(req);
      expect(noSign.statusCode).toBe(403);
      const wrongSign = await ctx.app.inject({
        ...req,
        headers: { [EDIT_SIGN_HEADER]: 'invalid-sign' },
      });
      expect(wrongSign.statusCode).toBe(403);
    }

    const legacy = ctx.repo.createDiagram({ title: '存量旧图', editSign: '' });
    const legacyPatch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/diagrams/${legacy.id}`,
      headers: { [EDIT_SIGN_HEADER]: '' },
      payload: { title: '空签绕过' },
    });
    expect(legacyPatch.statusCode).toBe(403);

    const loginRes = await loginAdmin();
    expect(loginRes.statusCode).toBe(200);
    const { token } = loginRes.json();

    const adminLegacyPerm = await ctx.app.inject({
      method: 'GET',
      url: `/api/diagrams/${legacy.id}/permission`,
      headers: { [ADMIN_TOKEN_HEADER]: token },
    });
    expect(adminLegacyPerm.json()).toEqual({ canEdit: true, role: 'admin', hasSign: false });

    const adminPatch = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/diagrams/${legacy.id}`,
      headers: { [ADMIN_TOKEN_HEADER]: token },
      payload: { title: '管理员修复旧图' },
    });
    expect(adminPatch.statusCode).toBe(200);

    const rotated = await ctx.app.inject({
      method: 'POST',
      url: `/api/diagrams/${legacy.id}/sign/rotate`,
      headers: { [ADMIN_TOKEN_HEADER]: token },
    });
    expect(rotated.statusCode).toBe(200);
    const newSign = rotated.json().editSign;
    expect(newSign.length).toBeGreaterThanOrEqual(20);

    const ownerAfterRotate = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/diagrams/${legacy.id}`,
      headers: { [EDIT_SIGN_HEADER]: newSign },
      payload: { title: '新签名修改成功' },
    });
    expect(ownerAfterRotate.statusCode).toBe(200);
  });

  it('管理员密码限流按真实 IP 隔离、数据库只存 Token 哈希且登出立即吊销', async () => {
    for (let i = 0; i < 4; i++) {
      const r = await loginAdmin('wrong-pass', '203.0.113.10');
      expect(r.statusCode).toBe(401);
    }
    const fifth = await loginAdmin('wrong-pass', '203.0.113.10');
    expect(fifth.statusCode).toBe(429);

    const lockedRight = await loginAdmin(DEFAULT_ADMIN_PASSWORD, '203.0.113.10');
    expect(lockedRight.statusCode).toBe(429);

    const otherIp = await loginAdmin(DEFAULT_ADMIN_PASSWORD, '203.0.113.20');
    expect(otherIp.statusCode).toBe(200);
    const { token } = otherIp.json();

    expect(ctx.repo.getAdminSession(token)).toBeNull();
    expect(ctx.repo.getAdminSession(sha256Hex(token))).not.toBeNull();

    const sessionOk = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/session',
      headers: { [ADMIN_TOKEN_HEADER]: token },
    });
    expect(sessionOk.json().isAdmin).toBe(true);

    await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/logout',
      headers: { [ADMIN_TOKEN_HEADER]: token },
    });
    const sessionAfterLogout = await ctx.app.inject({
      method: 'GET',
      url: '/api/admin/session',
      headers: { [ADMIN_TOKEN_HEADER]: token },
    });
    expect(sessionAfterLogout.json().isAdmin).toBe(false);
  });

  it('支持通过 adminPassword 配置覆盖默认管理员密码', async () => {
    const customCtx = await buildServer({ dbPath: ':memory:', adminPassword: 'corp-secret-password' });
    try {
      const fail = await customCtx.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: DEFAULT_ADMIN_PASSWORD },
      });
      expect(fail.statusCode).toBe(401);
      const ok = await customCtx.app.inject({
        method: 'POST',
        url: '/api/admin/login',
        payload: { password: 'corp-secret-password' },
      });
      expect(ok.statusCode).toBe(200);
    } finally {
      await customCtx.app.close();
    }
  });

  it('WebSocket 只读连接可收更新但写被拦截；重置签名踢旧连接降级；MCP 保持放行', async () => {
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = ctx.app.server.address() as { port: number };
    const wsUrl = `ws://127.0.0.1:${addr.port}/collaboration`;

    const diagram = ctx.repo.createDiagram({ title: 'WS权限测试' });
    const legacy = ctx.repo.createDiagram({ title: '旧图WS', editSign: '' });

    const connectClient = (name: string, token: string) => {
      const doc = new Y.Doc();
      const provider = new HocuspocusProvider({
        url: wsUrl,
        name,
        token,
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

    const legacyClient = connectClient(legacy.id, 'sign:');
    expect(await legacyClient.ready).toBe('readonly');
    legacyClient.provider.destroy();
    legacyClient.doc.destroy();

    const roClient = connectClient(diagram.id, '');
    const ownerClient = connectClient(diagram.id, `sign:${diagram.editSign}`);
    expect(await roClient.ready).toBe('readonly');
    expect(await ownerClient.ready).toBe('read-write');

    roClient.doc.getMap('nodes').set('ro-hack', 'nope');
    ownerClient.doc.getMap('nodes').set('owner-node', 'ok');
    await new Promise((r) => setTimeout(r, 250));

    expect(ownerClient.doc.getMap('nodes').get('ro-hack')).toBeUndefined();
    expect(roClient.doc.getMap('nodes').get('owner-node')).toBe('ok');

    const serverDoc = ctx.hocuspocus.documents.get(diagram.id);
    expect(serverDoc?.getMap('nodes').has('ro-hack')).toBe(false);
    expect(serverDoc?.getMap('nodes').get('owner-node')).toBe('ok');

    const { token: rotateAdminToken } = (await loginAdmin()).json();
    const rotateRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/diagrams/${diagram.id}/sign/rotate`,
      headers: { [ADMIN_TOKEN_HEADER]: rotateAdminToken },
    });
    expect(rotateRes.statusCode).toBe(200);
    const { editSign: nextSign } = rotateRes.json();

    await new Promise((r) => setTimeout(r, 200));
    ownerClient.provider.destroy();
    ownerClient.doc.destroy();
    roClient.provider.destroy();
    roClient.doc.destroy();

    const staleClient = connectClient(diagram.id, `sign:${diagram.editSign}`);
    expect(await staleClient.ready).toBe('readonly');
    staleClient.doc.getMap('nodes').set('stale-write', 'blocked');
    await new Promise((r) => setTimeout(r, 200));
    expect(ctx.hocuspocus.documents.get(diagram.id)?.getMap('nodes').has('stale-write')).toBe(false);
    staleClient.provider.destroy();
    staleClient.doc.destroy();

    const freshClient = connectClient(diagram.id, `sign:${nextSign}`);
    expect(await freshClient.ready).toBe('read-write');
    freshClient.doc.getMap('nodes').set('fresh-write', 'allowed');
    await new Promise((r) => setTimeout(r, 200));
    expect(ctx.hocuspocus.documents.get(diagram.id)?.getMap('nodes').get('fresh-write')).toBe('allowed');
    freshClient.provider.destroy();
    freshClient.doc.destroy();

    const mcpRes = await ctx.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: ownerHeaders,
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'create_diagram', arguments: { title: 'MCP鉴权放行测试' } },
      },
    });
    expect(mcpRes.statusCode).toBe(200);
    expect(mcpRes.json().result?.isError).toBeUndefined();
  });

  it('onTokenSync 支持同一 WebSocket 连接从只读动态升级管理员并可空 Token 降级', async () => {
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = ctx.app.server.address() as { port: number };
    const wsUrl = `ws://127.0.0.1:${addr.port}/collaboration`;

    const diagram = ctx.repo.createDiagram({ title: '动态升降级测试' });
    const { token: adminToken } = (await loginAdmin()).json();

    let currentToken = '';
    const doc = new Y.Doc();
    const provider = new HocuspocusProvider({
      url: wsUrl,
      name: diagram.id,
      token: () => currentToken,
      document: doc,
      WebSocketPolyfill: WebSocket as any,
    });
    await new Promise<void>((resolve) => {
      if (provider.isSynced) resolve();
      else provider.on('synced', () => resolve());
    });

    currentToken = `admin:${adminToken}`;
    await provider.sendToken();
    await new Promise((r) => setTimeout(r, 150));

    doc.getMap('nodes').set('n-admin', 'allowed');
    await new Promise((r) => setTimeout(r, 150));
    expect(ctx.hocuspocus.documents.get(diagram.id)?.getMap('nodes').get('n-admin')).toBe('allowed');

    currentToken = '';
    await provider.sendToken();
    await new Promise((r) => setTimeout(r, 150));

    doc.getMap('nodes').set('n-after-logout', 'blocked');
    await new Promise((r) => setTimeout(r, 150));
    expect(ctx.hocuspocus.documents.get(diagram.id)?.getMap('nodes').has('n-after-logout')).toBe(false);

    provider.destroy();
    doc.destroy();
  });
});
