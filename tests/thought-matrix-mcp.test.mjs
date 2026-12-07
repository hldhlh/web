import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { MatrixBackend } from '../tools/thought-matrix-mcp/backend.mjs';
import { createServer } from '../tools/thought-matrix-mcp/server.mjs';

const url = 'https://matrix-test.example';
const key = 'sb_publishable_fixture';
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = '2026-11-29T01:00:00+00:00';

function fixture({ roundCoordinates = false } = {}) {
  const tables = { canvas_nodes: [], canvas_connections: [], canvas_state: [] };
  const writes = [];
  let beforeWrite;
  const backend = new MatrixBackend({ url, key, request: async (target, init) => {
    assert.equal(target.origin, url);
    assert.equal(init.headers.apikey, key);
    assert.equal(init.headers.Authorization, undefined);
    const table = target.pathname.split('/').at(-1);
    assert.ok(Object.hasOwn(tables, table));
    const rows = tables[table];
    const matches = row => [...target.searchParams.entries()].every(([field, filter]) => {
      if (['select', 'order', 'limit'].includes(field)) return true;
      if (field === 'and') {
        return filter.slice(1, -1).split(',').every(part => {
          const [, column, op, operand] = /^([a-z_]+)\.(gte|gt|lte|lt)\.(.+)$/.exec(part);
          const limit = Number(operand);
          if (op === 'gte') return row[column] >= limit;
          if (op === 'gt') return row[column] > limit;
          if (op === 'lte') return row[column] <= limit;
          return row[column] < limit;
        });
      }
      if (filter === 'is.null') return row[field] === null;
      if (filter.startsWith('eq.')) return String(row[field]) === filter.slice(3);
      if (filter.startsWith('gt.')) return row[field] > filter.slice(3);
      assert.fail('Unexpected query filter');
    });
    const project = row => Object.fromEntries(target.searchParams.get('select').split(',').map(field => {
      const value = row[field];
      return [field, roundCoordinates && ['x', 'y', 'scale'].includes(field) && typeof value === 'number'
        ? Number(value.toPrecision(15)) : value];
    }));
    if (init.method === 'GET') {
      // Enforce a shorter server limit than requested to catch truncated walks.
      return Response.json(rows.filter(matches).sort((a, b) => String(a.id).localeCompare(String(b.id)))
        .slice(0, Math.min(Number(target.searchParams.get('limit')), 2)).map(project));
    }
    assert.equal(init.headers.Prefer, 'return=representation');
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    writes.push({ table, method: init.method, body, search: target.searchParams });
    const fault = beforeWrite?.({ table, method: init.method, body, rows });
    if (fault instanceof Response) return fault;
    if (init.method === 'POST') {
      if (rows.some(row => row.id === body.id)) return Response.json({ code: '23505' }, { status: 409 });
      const row = table === 'canvas_state' ? { updated_at: stamp, ...body } : { created_at: stamp, ...body };
      rows.push(row);
      if (fault === 'lost') throw new Error('secret network diagnostic');
      return Response.json([project(row)], { status: 201 });
    }
    const filtered = rows.filter(matches);
    if (init.method === 'PATCH') {
      filtered.forEach(row => Object.assign(row, body));
    } else if (init.method === 'DELETE') {
      tables[table] = rows.filter(row => !matches(row));
      if (table === 'canvas_nodes') {
        const removed = new Set(filtered.map(row => row.id));
        tables.canvas_connections = tables.canvas_connections.filter(row => !removed.has(row.from_id) && !removed.has(row.to_id));
      }
    } else assert.fail('Unexpected request method');
    return Response.json(filtered.map(project));
  } });
  return { backend, tables, writes, setFault: fn => { beforeWrite = fn; } };
}

async function wire(t, backend, options) {
  const server = createServer(backend, options);
  const client = new Client({ name: 'matrix-test', version: '1.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(st);
  await client.connect(ct);
  const raw = (name, args = {}) => client.callTool({ name: `matrix_${name}`, arguments: args });
  const call = async (name, args) => {
    const result = await raw(name, args);
    assert.notEqual(result.isError, true, JSON.stringify(result));
    return result.structuredContent;
  };
  return { client, raw, call };
}

const node = (n, x = n * 10, y = n * 20) => ({ id: id(n), text: `节点 ${n}`, x, y });
const edge = (n, a, b) => ({ id: id(n), from_id: id(a), to_id: id(b) });

test('all 18 MCP tools are discoverable and the guide is served', async t => {
  const { client, call } = await wire(t, fixture().backend);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 18);
  assert.equal(tools.find(x => x.name === 'matrix_delete_apply').annotations.destructiveHint, true);
  assert.equal(tools.find(x => x.name === 'matrix_delete_preview').annotations.readOnlyHint, true);
  const guide = await client.readResource({ uri: 'thought-matrix://guide' });
  assert.match(guide.contents[0].text, /matrix_status/);
  assert.deepEqual(await call('status'), { ok: true, readOnly: false, nodeCount: 0, connectionCount: 0, hasSavedView: false });
});

test('node CRUD, strict inputs, paging, literal search and concurrent CAS', async t => {
  const { backend, writes, setFault } = fixture();
  const { raw, call } = await wire(t, backend);
  const input = { ...node(1), text: '1 < 2；汉 字 & . , " \\ _ % +', color: 'c2' };
  const { item } = await call('node_create', input);
  assert.equal(item.text, input.text);
  assert.equal((await raw('node_create', { ...node(2), text: '<b>不是格式</b>' })).isError, true);
  assert.equal((await call('node_create', { ...input, id: input.id.toUpperCase() })).alreadyApplied, true);
  assert.equal((await raw('node_create', { ...input, text: 'different' })).structuredContent.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal((await raw('node_create', { ...node(2), extra: true })).isError, true);
  for (const n of [2, 3, 4]) {
    assert.equal((await call('node_create', node(n))).item.id, id(n));
  }
  assert.deepEqual((await call('nodes_list', { offset: 1, limit: 2 })).items.map(x => x.id), [id(2), id(3)]);
  assert.equal((await call('nodes_list', { query: '_ % +' })).total, 1);
  const args = { id: input.id, expectedVersion: item.version, changes: { text: '新内容', x: 40, y: -50, color: null, bold: true, italic: true } };
  assert.equal((await raw('node_update', { ...args, changes: {} })).isError, true);
  const updated = await call('node_update', args);
  assert.equal(updated.item.bold, true);
  assert.notEqual(updated.item.version, item.version);
  assert.equal(writes.at(-1).search.get('text'), `eq.${input.text}`);
  assert.equal((await raw('node_update', args)).structuredContent.code, 'CONFLICT');
  setFault(({ method, rows }) => { if (method === 'PATCH') rows.find(row => row.id === id(1)).text = '网页刚编辑'; });
  assert.equal((await raw('node_update', { ...args, expectedVersion: updated.item.version, changes: { x: 80 } })).structuredContent.code, 'CONFLICT');
  assert.equal((await call('node_get', { id: id(1) })).text, '网页刚编辑');
});

test('connection CRUD, child creation, safe retry and rich snapshot', async t => {
  const { backend, setFault } = fixture();
  const { raw, call } = await wire(t, backend);
  await call('node_create', node(1));
  await call('node_create', node(2));
  assert.equal((await raw('connection_create', edge(10, 1, 3))).structuredContent.code, 'NOT_FOUND');
  assert.equal((await raw('connection_create', edge(10, 1, 1))).structuredContent.code, 'INVALID_CONNECTION');
  setFault(({ method, body }) => method === 'POST' && body.id === id(10) ? 'lost' : undefined);
  const link = { ...edge(10, 1, 2), label: '箭头', color: 'c9' };
  assert.equal((await call('connection_create', link)).alreadyApplied, true);
  assert.equal((await raw('connection_create', edge(11, 2, 1))).structuredContent.code, 'CONNECTION_EXISTS');
  const current = await call('connection_get', { id: id(10) });
  await call('connection_update', { id: id(10), expectedVersion: current.version, changes: { label: '更新标签', color: null } });
  const child = { parentId: id(1), node: node(3), connectionId: id(12) };
  assert.equal((await call('child_create', child)).complete, true);
  assert.ok((await call('child_create', child)).results.every(result => result.alreadyApplied));
  assert.equal((await call('connections_list', { nodeId: id(1) })).total, 2);
  assert.equal((await call('connections_list', { query: '更新' })).items[0].id, id(10));
  const snapshot = await call('snapshot');
  assert.equal(snapshot.nodes.length, 3);
  assert.equal(snapshot.connections.length, 2);
  assert.equal(snapshot.view, null);
});

test('layout variants, dry-run, batch validation and partial results', async t => {
  const { backend, setFault, writes } = fixture();
  const { raw, call } = await wire(t, backend);
  const operations = [node(1, 10, 70), node(2, 19, 80), node(3, 30, 100)]
    .map(n => ({ type: 'node_create', ...n }));
  operations.push({ type: 'connection_create', ...edge(10, 1, 2) });
  assert.equal((await call('batch_preview', { operations })).items.length, 4);
  assert.equal(writes.length, 0);
  assert.equal((await raw('batch_apply', { operations: [operations[3], operations[0]] })).structuredContent.code, 'NOT_FOUND');
  assert.equal((await raw('batch_preview', { operations: [operations[0], operations[0]] })).structuredContent.code, 'INVALID_BATCH');
  assert.equal((await call('batch_apply', { operations })).complete, true);
  const ids = [id(1), id(2), id(3)];
  for (const [mode, axis, positions] of [['left','x',[10,10,10]], ['top','y',[70,70,70]], ['horizontal','x',[10,20,30]], ['vertical','y',[70,85,100]]]) {
    const layout = await call('layout_preview', { ids, mode });
    assert.deepEqual(layout.operations.map(op => op.changes[axis]), positions);
  }
  const layout = await call('layout_preview', { ids, mode: 'left' });
  setFault(({ method, body }) => method === 'PATCH' && body.x === 10 ? Response.json({ message: 'secret' }, { status: 500 }) : undefined);
  const result = await call('batch_apply', layout);
  assert.equal(result.complete, false);
  assert.equal(result.results[0].unchanged, true);
  assert.equal(result.results[1].code, 'WRITE_UNCERTAIN');
  assert.equal(result.notAttempted, 1);
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});

test('delete confirms exact effects and handles cycles, shared descendants and cascading edges', async t => {
  const { backend, writes } = fixture();
  const { raw, call } = await wire(t, backend);
  for (const n of [1, 2, 3, 4]) await call('node_create', node(n));
  for (const e of [edge(11, 1, 2), edge(12, 2, 3), edge(13, 3, 1), edge(14, 4, 2)]) await call('connection_create', e);
  const unlink = { connectionIds: [id(13)] };
  let preview = await call('delete_preview', { targets: unlink });
  assert.equal(preview.nodes.length, 0);
  assert.equal(preview.connections.length, 1);
  assert.equal((await call('delete_apply', { targets: unlink, token: preview.token })).complete, true);
  await call('connection_create', edge(13, 3, 1));
  const targets = { nodeIds: [id(1)], descendants: true };
  preview = await call('delete_preview', { targets });
  assert.deepEqual(preview.nodes.map(x => x.id), [id(1), id(2), id(3)]);
  assert.equal(preview.connections.length, 4);
  await call('node_update', { id: id(2), expectedVersion: preview.nodes[1].version, changes: { text: 'Edited' } });
  const count = writes.length;
  assert.equal((await raw('delete_apply', { targets, token: preview.token })).structuredContent.code, 'CONFLICT');
  assert.equal(writes.length, count);
  preview = await call('delete_preview', { targets });
  const applied = await call('delete_apply', { targets, token: preview.token });
  assert.equal(applied.complete, true);
  assert.equal(applied.deletedConnectionIds.length, 4);
  assert.deepEqual((await call('snapshot')).nodes.map(x => x.id), [id(4)]);
});

test('view create and update, guarded writes in read-only mode', async t => {
  const { backend, writes } = fixture();
  const { raw, call } = await wire(t, backend);
  assert.deepEqual(await call('view_get'), { item: null });
  const { item } = await call('view_update', { expectedVersion: null, changes: { scale: 2 } });
  assert.equal(item.x, 0);
  assert.equal((await raw('view_update', { expectedVersion: null, changes: { scale: 1 } })).structuredContent.code, 'CONFLICT');
  assert.equal((await raw('view_update', { expectedVersion: item.version, changes: { scale: 10 } })).isError, true);
  assert.equal((await call('view_update', { expectedVersion: item.version, changes: { x: 90 } })).item.x, 90);
  assert.equal((await call('view_get')).item.scale, 2);
  const readonly = await wire(t, backend, { readOnly: true });
  const count = writes.length;
  assert.equal((await readonly.call('status')).readOnly, true);
  assert.equal((await readonly.raw('node_create', node(1))).structuredContent.code, 'READ_ONLY');
  assert.equal((await readonly.raw('delete_apply', { targets: { nodeIds: [id(1)] }, token: item.version })).structuredContent.code, 'READ_ONLY');
  assert.equal(writes.length, count);
});

test('stdio starts a real SDK process, without contacting the project for discovery', async t => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../tools/thought-matrix-mcp/index.mjs', import.meta.url))],
    env: { THOUGHT_MATRIX_SUPABASE_URL: url, THOUGHT_MATRIX_SUPABASE_ANON_KEY: key }
  });
  const client = new Client({ name: 'matrix-stdio-test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport);
  assert.equal(client.getServerVersion().name, 'thought-matrix');
  assert.equal((await client.listTools()).tools.length, 18);
  assert.equal((await client.listResources()).resources[0].uri, 'thought-matrix://guide');
});

test('adapter rejects secret/service-role keys and unsafe URLs', () => {
  const service = `e30.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.test`;
  for (const k of [service, 'sb_secret_fixture', undefined]) {
    assert.throws(() => new MatrixBackend({ url, key: k }));
  }
  assert.throws(() => new MatrixBackend({ url: 'http://matrix-test.example', key }));
  assert.throws(() => new MatrixBackend({ url: 'https://user@matrix-test.example', key }));
});

test('web canvas follows additional DB pages and aborts on a failed page', async () => {
  const html = readFileSync(new URL('../apps/thought-matrix/index.html', import.meta.url), 'utf8');
  const source = html.match(/async function readCanvasRows\([\s\S]+?(?=\n        async function loadCanvasSnapshot)/)[0];
  const rows = [1, 2, 3, 4, 5].map(n => ({ id: id(n) }));
  const error = new Error('page unavailable');
  let failAfterFirst = false;
  const requests = [];
  const mock = {
    from(table) {
      let lower;
      let wantsCount;
      const q = {
        select(_, options) { wantsCount = options.count === 'exact'; return q; },
        order(field) { assert.equal(field, 'id'); return q; },
        limit() { return q; },
        gt(field, value) { assert.equal(field, 'id'); lower = value; return q; },
        then(resolve) {
          requests.push({ table, lower, wantsCount });
          resolve(lower && failAfterFirst ? { error } : {
            data: rows.filter(row => !lower || row.id > lower).slice(0, 2),
            count: wantsCount ? rows.length : null
          });
        }
      };
      return q;
    }
  };
  const load = runInNewContext(`${source}\nreadCanvasRows`, { _client: mock });
  const result = await load('canvas_nodes', 'id');
  assert.deepEqual(Array.from(result.data), rows);
  assert.equal(requests[0].wantsCount, true);
  assert.equal(requests[1].lower, id(2));
  failAfterFirst = true;
  assert.equal((await load('canvas_connections', 'id')).error, error);
});

test('web tag initialization writes node text as text instead of HTML', async () => {
  const html = readFileSync(new URL('../apps/thought-matrix/index.html', import.meta.url), 'utf8');
  const source = html.match(/async create\(text, x, y,[\s\S]+?(?=,\n            async deleteRecursive)/)[0];
  const span = { style: {} };
  const button = { addEventListener() {} };
  const element = { classList: { add() {} }, dataset: {}, style: {}, querySelector: selector => selector === 'span' ? span : button };
  const context = { document: { createElement: () => element }, DOM: { content: { appendChild: node => assert.equal(node, element) } } };
  const Tag = runInNewContext(`({ ${source}, bind() {} })`, context);
  const text = '<b>纯文本</b>';
  assert.equal(await Tag.create(text, 0, 0, id(1)), element);
  assert.equal(span.textContent, text);
  assert.doesNotMatch(element.innerHTML, /纯文本/);
});

test('Streamable HTTP authenticates each request, restricts origins and serves the same MCP tools', async t => {
  const { createHash } = await import('node:crypto');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  const { createHttpHandler } = await import('../tools/thought-matrix-mcp/http.mjs');
  const { backend, writes } = fixture();
  const token = 'a'.repeat(43);
  const allowedOrigin = 'https://hldhlh.github.io';
  const handle = createHttpHandler(backend, {
    tokenSha256: createHash('sha256').update(token).digest('hex'),
    allowedOrigins: [allowedOrigin],
    readOnly: true
  });
  const endpoint = new URL('https://matrix-test.example/mcp');
  assert.equal((await handle(new Request(endpoint, { method: 'POST' }))).status, 401);
  assert.equal((await handle(new Request(endpoint, {
    method: 'POST', headers: { Authorization: 'Bearer ' + 'x'.repeat(43) }
  }))).status, 401);
  assert.equal((await handle(new Request(endpoint, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, Origin: 'https://other.example' }
  }))).status, 403);
  const preflight = await handle(new Request(endpoint, { method: 'OPTIONS', headers: { Origin: allowedOrigin } }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), allowedOrigin);
  const client = new Client({ name: 'matrix-http-test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: 'Bearer ' + token, Origin: allowedOrigin } },
    fetch: async (input, init) => {
      const response = await handle(new Request(input, init));
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      return response;
    }
  }));
  assert.equal((await client.listTools()).tools.length, 18);
  assert.equal((await client.readResource({ uri: 'thought-matrix://guide' })).contents[0].mimeType, 'text/plain');
  assert.equal((await client.callTool({ name: 'matrix_status', arguments: {} })).structuredContent.readOnly, true);
  const result = await client.callTool({ name: 'matrix_node_create', arguments: node(1) });
  assert.equal(result.structuredContent.code, 'READ_ONLY');
  assert.equal(writes.length, 0);
});


test('CAS updates coordinates with rounded PostgREST JSON, while rejecting a later move', async t => {
  const { backend, tables, writes, setFault } = fixture({ roundCoordinates: true });
  const { call, raw } = await wire(t, backend);
  const x = 25148.20445598783;
  const y = -22681.14845840263;
  await call('node_create', node(1, x, y));
  const before = await call('node_get', { id: id(1) });
  assert.equal(before.x, Number(x.toPrecision(15)));
  assert.notEqual(before.x, x);
  const edited = await call('node_update', {
    id: id(1), expectedVersion: before.version, changes: { text: 'after' }
  });
  assert.equal(edited.item.text, 'after');
  assert.equal(tables.canvas_nodes[0].x, x);
  assert.equal(tables.canvas_nodes[0].y, y);
  assert.match(writes.at(-1).search.get('and'), /x.gte.+x.lte.+y.gte.+y.lte/);

  setFault(({ method, rows }) => { if (method === 'PATCH') rows[0].x = x + 1; });
  const stale = await raw('node_update', {
    id: id(1), expectedVersion: edited.item.version, changes: { text: 'stale' }
  });
  assert.equal(stale.structuredContent.code, 'CONFLICT');
  assert.equal(tables.canvas_nodes[0].text, 'after');
});
