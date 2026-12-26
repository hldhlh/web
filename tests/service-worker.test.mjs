import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const handlers = {};
const context = { URL, Request, self: { location: { origin: 'https://example.test' }, addEventListener: (name, fn) => { handlers[name] = fn; } } };
vm.runInNewContext(readFileSync('sw.js', 'utf8'), context);
test('same-origin backend APIs are never served by the static cache', () => {
  for (const name of ['rest', 'auth', 'storage', 'functions', 'realtime']) {
    assert.equal(context.canCache(new Request(`https://example.test/${name}/v1/data`)), false);
  }
  assert.equal(context.canCache(new Request('https://example.test/apps/academy/app.js')), true);
});
test('version manifests, ranged media, writes and raw data bypass static caching', () => {
  assert.equal(context.canCache(new Request('https://example.test/version.json')), false);
  assert.equal(context.canCache(new Request('https://example.test/media.mp4', { headers: { Range: 'bytes=0-' } })), false);
  assert.equal(context.canCache(new Request('https://example.test/app.js', { method: 'POST' })), false);
  assert.equal(context.canCache(new Request('https://example.test/data.csv')), false);
});

function worker(fetcher, cached) {
  const callbacks = {}, writes = [], waits = [], timers = [];
  const cache = { match: async () => cached, put: async (request, response) => { writes.push(await response.text()); } };
  const ctx = { URL, Request, Promise, fetch: fetcher, caches: { open: async () => cache },
    setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {},
    self: { location: { origin: 'https://example.test' }, addEventListener: (name, fn) => { callbacks[name] = fn; } } };
  vm.runInNewContext(readFileSync('sw.js', 'utf8'), ctx);
  return { writes, waits, timers, async request(url, navigation = false, cacheMode = 'default') {
    let response;
    const request = new Request(url, {cache:cacheMode});
    if (navigation) Object.defineProperty(request, 'mode', {value:'navigate'});
    callbacks.fetch({ request, waitUntil: promise => waits.push(promise), respondWith: promise => { response = promise; } });
    await new Promise(resolve => setImmediate(resolve));
    return { response };
  } };
}
test('ordinary Auto Office revisits use the cached page while revalidating', async () => {
  let finish;
  const fixture = worker(() => new Promise(resolve => { finish = resolve; }), basicResponse('cached'));
  const {response} = await fixture.request('https://example.test/apps/academy/index.html', true);
  assert.equal(await (await response).text(), 'cached');
  assert.equal(fixture.timers.length,0);
  finish(basicResponse('fresh'));
  await Promise.all(fixture.waits);
  assert.deepEqual(fixture.writes,['fresh']);
});
test('explicit reload, version refresh and other site entries keep network-first behavior', async () => {
  for (const [path, cacheMode] of [
    ['/apps/academy/index.html','reload'],
    ['/apps/academy/index.html?_cache_refresh=new','default'],
    ['/index.html','default']
  ]) {
    const fixture = worker(async () => basicResponse('fresh'), basicResponse('cached'));
    const {response} = await fixture.request('https://example.test'+path,true,cacheMode);
    assert.equal(await (await response).text(),'fresh');
  }
});
function basicResponse(body) {
  const response = new Response(body);
  Object.defineProperty(response, 'type', { value: 'basic' });
  return response;
}
test('versioned Auto scripts load from local cache without a network roundtrip', async () => {
  let calls = 0;
  const fixture = worker(async () => { calls++; return basicResponse('new'); }, basicResponse('cached'));
  const { response } = await fixture.request('https://example.test/apps/academy/app.js?v=abcdef1');
  assert.equal(await (await response).text(), 'cached');
  assert.equal(calls, 0);
});
test('direct Auto Office cache preparation separates the page and hashed assets and excludes APIs', async () => {
  const callbacks = {}, stores = new Map();
  const caches = {open: async name => {
    if (!stores.has(name)) {
      const keys = [];
      stores.set(name, {
        keys: async () => keys,
        match: async request => keys.find(key => key.url === request.url),
        add: async request => keys.push(request)
      });
    }
    return stores.get(name);
  }};
  vm.runInNewContext(readFileSync('sw.js', 'utf8'), {
    URL, Request, caches, self: {location:{origin:'https://example.test'},addEventListener:(name, fn)=>{callbacks[name]=fn;}}
  });
  let work;
  const urls = ['/apps/academy/index.html','/apps/academy/app.js?v=0123456789abcdef',
    '/rest/v1/private.js','/version.json','https://other.test/app.js'];
  callbacks.message({data:{type:'CACHE_PAGE',urls},waitUntil:promise=>{work=promise;}});
  await work;
  const shell = await stores.get('web-shell-__BUILD_VERSION__-static-assets-v7').keys();
  const content = await stores.get('web-content-assets-v1').keys();
  assert.deepEqual(shell.map(r=>r.url),['https://example.test/apps/academy/index.html']);
  assert.deepEqual(content.map(r=>r.url),['https://example.test/apps/academy/app.js?v=0123456789abcdef']);
  assert.equal(content[0].cache,'force-cache');
});
test('slow unversioned scripts fall back promptly and still finish cache refresh', async () => {
  let finish;
  const fixture = worker(() => new Promise(resolve => { finish = resolve; }), basicResponse('cached'));
  const { response } = await fixture.request('https://example.test/apps/academy/app.js');
  fixture.timers[0]();
  assert.equal(await (await response).text(), 'cached');
  finish(basicResponse('updated'));
  await Promise.all(fixture.waits);
  assert.deepEqual(fixture.writes, ['updated']);
});
test('unversioned scripts serve the current network response when it is fast', async () => {
  let mode;
  const fixture = worker(async (request, init) => { mode = init.cache; return basicResponse('updated'); }, basicResponse('cached'));
  const { response } = await fixture.request('https://example.test/apps/network.js');
  assert.equal(await (await response).text(), 'updated');
  assert.equal(mode, 'no-cache');
});

test('activation removes old shell caches without deleting persistent project images', async () => {
  const callbacks = {}, deleted = []; let work, claimed = false;
  const ctx = { self: { clients: { claim: async () => { claimed = true; } }, addEventListener: (name, fn) => callbacks[name] = fn },
    caches: { keys: async () => ['web-shell-old', 'dimension-images-v1', 'another-app-cache'], delete: async key => deleted.push(key) } };
  vm.runInNewContext(readFileSync('sw.js', 'utf8'), ctx);
  callbacks.activate({ waitUntil: promise => work = promise }); await work;
  assert.deepEqual(deleted, ['web-shell-old']); assert.equal(claimed, true);
});

test('content-hashed assets survive a deployment while changed assets are fetched', async () => {
  const stores = new Map(), calls = [];
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const entries = stores.get(name);
      return {
        match: async request => entries.get(request.url)?.clone(),
        put: async (request, response) => entries.set(request.url, response.clone()),
        keys: async () => [...entries.keys()].map(url => new Request(url)),
        delete: async request => entries.delete(request.url)
      };
    },
    keys: async () => [...stores.keys()],
    delete: async name => stores.delete(name)
  };
  function release(version) {
    const callbacks = {};
    const ctx = { URL, Request, Promise, caches, setTimeout, clearTimeout,
      fetch: async request => { calls.push(request.url); return basicResponse(request.url); },
      self: { location: { origin: 'https://example.test' }, clients: { claim: async () => {} }, addEventListener: (name, fn) => callbacks[name] = fn } };
    vm.runInNewContext(readFileSync('sw.js', 'utf8').replace('__BUILD_VERSION__', version), ctx);
    return {
      async activate() { let work; callbacks.activate({ waitUntil: promise => { work = promise; } }); await work; },
      async request(url) {
        let response; const waits = [];
        callbacks.fetch({ request: new Request(url), respondWith: promise => { response = promise; }, waitUntil: promise => waits.push(promise) });
        await response; await Promise.all(waits);
      }
    };
  }
  const asset = 'https://example.test/apps/academy/app.js?v=0123456789abcdef';
  const changed = 'https://example.test/apps/academy/app.js?v=fedcba9876543210';
  const old = release('1111111'); await old.activate(); await old.request(asset);
  const next = release('2222222'); await next.activate(); await next.request(asset); await next.request(changed);
  assert.deepEqual(calls, [asset, changed]);
  assert.ok(stores.has('web-content-assets-v1'));
});
