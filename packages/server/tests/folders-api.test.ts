import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildServer } from '../src/server.js';
import type { FastifyInstance } from 'fastify';
import { issueTestUserSign, userSignHeaders } from './helpers/auth-fixture.js';

describe('Folders REST API & Diagram folder assignment', () => {
  let app: FastifyInstance;
  let ownerHeaders: Record<string, string>;

  beforeEach(async () => {
    const built = await buildServer({ dbPath: ':memory:' });
    app = built.app;
    ownerHeaders = userSignHeaders(await issueTestUserSign(app));
  });

  afterEach(async () => {
    await app.close();
  });

  it('supports folder CRUD, validation, conflict detection, and safe delete fallback', async () => {
    const blankRes = await app.inject({
      method: 'POST',
      url: '/api/folders',
      headers: ownerHeaders,
      payload: { name: '   ' },
    });
    expect(blankRes.statusCode).toBe(400);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/folders',
      headers: ownerHeaders,
      payload: { name: '  核心业务  ' },
    });
    expect(createRes.statusCode).toBe(201);
    const folder = createRes.json();
    expect(folder.name).toBe('核心业务');
    expect(folder.diagramCount).toBe(0);

    const dupRes = await app.inject({
      method: 'POST',
      url: '/api/folders',
      headers: ownerHeaders,
      payload: { name: '核心业务' },
    });
    expect(dupRes.statusCode).toBe(409);

    const f2 = (
      await app.inject({
        method: 'POST',
        url: '/api/folders',
        headers: ownerHeaders,
        payload: { name: '风控' },
      })
    ).json();

    const conflictRename = await app.inject({
      method: 'PATCH',
      url: `/api/folders/${f2.id}`,
      headers: ownerHeaders,
      payload: { name: '核心业务' },
    });
    expect(conflictRename.statusCode).toBe(409);

    const renameRes = await app.inject({
      method: 'PATCH',
      url: `/api/folders/${folder.id}`,
      headers: ownerHeaders,
      payload: { name: '支付清算' },
    });
    expect(renameRes.statusCode).toBe(200);
    expect(renameRes.json().name).toBe('支付清算');

    const diagram = (
      await app.inject({
        method: 'POST',
        url: '/api/diagrams',
        headers: ownerHeaders,
        payload: { title: '代付流程' },
      })
    ).json();

    const deniedPatch = await app.inject({
      method: 'PATCH',
      url: `/api/diagrams/${diagram.id}`,
      payload: { title: '未授权改名' },
    });
    expect(deniedPatch.statusCode).toBe(403);

    const missingFolderMove = await app.inject({
      method: 'PATCH',
      url: `/api/diagrams/${diagram.id}/folder`,
      headers: ownerHeaders,
      payload: { folderId: 'fld-missing' },
    });
    expect(missingFolderMove.statusCode).toBe(404);

    const moveRes = await app.inject({
      method: 'PATCH',
      url: `/api/diagrams/${diagram.id}/folder`,
      headers: ownerHeaders,
      payload: { folderId: folder.id },
    });
    expect(moveRes.statusCode).toBe(200);
    expect(moveRes.json().folderId).toBe(folder.id);
    expect(moveRes.json().updatedAt).toBe(diagram.updatedAt);

    const listFoldersRes = await app.inject({ method: 'GET', url: '/api/folders' });
    expect(listFoldersRes.statusCode).toBe(200);
    expect(listFoldersRes.json().folders.find((f: any) => f.id === folder.id).diagramCount).toBe(1);
    expect(listFoldersRes.json().uncategorizedCount).toBe(0);

    const filteredRes = await app.inject({ method: 'GET', url: `/api/diagrams?folderId=${folder.id}` });
    expect(filteredRes.statusCode).toBe(200);
    expect(filteredRes.json().diagrams.map((d: any) => d.id)).toEqual([diagram.id]);

    const emptyUncatRes = await app.inject({ method: 'GET', url: '/api/diagrams?folderId=uncategorized' });
    expect(emptyUncatRes.statusCode).toBe(200);
    expect(emptyUncatRes.json().diagrams).toEqual([]);

    const delRes = await app.inject({ method: 'DELETE', url: `/api/folders/${folder.id}`, headers: ownerHeaders });
    expect(delRes.statusCode).toBe(204);

    const afterDelDiag = (await app.inject({ method: 'GET', url: `/api/diagrams/${diagram.id}` })).json();
    expect(afterDelDiag.folderId).toBeNull();

    const uncatRes = await app.inject({ method: 'GET', url: '/api/diagrams?folderId=uncategorized' });
    expect(uncatRes.statusCode).toBe(200);
    expect(uncatRes.json().diagrams.map((d: any) => d.id)).toEqual([diagram.id]);

    const afterDelFolders = await app.inject({ method: 'GET', url: '/api/folders' });
    expect(afterDelFolders.json().uncategorizedCount).toBe(1);

    const moveBackNull = await app.inject({
      method: 'PATCH',
      url: `/api/diagrams/${diagram.id}/folder`,
      headers: ownerHeaders,
      payload: { folderId: null },
    });
    expect(moveBackNull.statusCode).toBe(200);
    expect(moveBackNull.json().folderId).toBeNull();

    const missingDiag = await app.inject({
      method: 'PATCH',
      url: '/api/diagrams/diag-missing/folder',
      headers: ownerHeaders,
      payload: { folderId: null },
    });
    expect(missingDiag.statusCode).toBe(404);
  });
});
