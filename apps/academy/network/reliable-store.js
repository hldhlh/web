/* Durable local-first documents. Remote rows use the reserved doc: namespace in
 * academy_progress; real users retain their existing user_id and payload shape. */
window.AcademyReliable = (() => {
  'use strict';
  const DB_NAME = 'academy-reliable-v1';
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const equal = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const plain = v => v && typeof v === 'object' && !Array.isArray(v);
  let database, adapter, running, timer, attempts = 0;
  const subscribers = new Set();
  const migrated = new Set();
  const versionHints = new Map();
  const updates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('academy-reliable-updates') : null;
  function notifyUpdated(paths, broadcast = true) {
    window.dispatchEvent(new CustomEvent('academy-data-updated', { detail: { paths } }));
    if (broadcast) updates?.postMessage({ paths });
  }
  if (updates) updates.onmessage = () => {
    // Another tab acknowledged durable writes. Re-read locally and remotely;
    // never trust broadcast payloads as document data.
    emit().catch(() => {});
    notifyUpdated([], false);
    schedule();
  };
  const keyFor = path => `doc:${path}:`;
  const tracked = path => ['academy/content.json', 'academy/schedule.json', 'academy/daily-feedback.json'].includes(path);
  function merge(base, local, remote, path = '', policy = 'conflict') {
    if (equal(local, base)) return clone(remote);
    if (equal(remote, base) || equal(local, remote)) return clone(local);
    if (plain(local) && plain(remote) && (plain(base) || base == null)) {
      const result = {};
      for (const key of new Set([...Object.keys(base || {}), ...Object.keys(local), ...Object.keys(remote)])) {
        if (['rev', 'updatedAt'].includes(key)) { result[key] = Math.max(Number(local[key]) || 0, Number(remote[key]) || 0); continue; }
        const value = merge(base?.[key], local[key], remote[key], `${path}/${key}`, policy);
        if (value !== undefined) result[key] = value;
      }
      return result;
    }
    if ([base, local, remote].every(Array.isArray) && [...base, ...local, ...remote].every(v => plain(v) && typeof v.id === 'string') && [base, local, remote].every(list => new Set(list.map(v => v.id)).size === list.length)) {
      const maps = [base, local, remote].map(list => new Map(list.map(v => [v.id, v])));
      return [...new Set([...remote.map(v => v.id), ...local.map(v => v.id)])].map(id => merge(maps[0].get(id), maps[1].get(id), maps[2].get(id), `${path}/${id}`, policy)).filter(v => v !== undefined);
    }
    if (path.startsWith('progress:') && /\/(onlineSeconds|minutes|lastSeenAt|streak)$/.test(path) && typeof local === 'number' && typeof remote === 'number') return Math.max(local, remote);
    if (policy === 'local') return clone(local);
    const error = new Error(`同一内容已在其他设备修改：${path || '记录'}`);
    error.conflict = true;
    throw error;
  }
  function open() {
    if (!database) database = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('cache', { keyPath: 'key' });
        request.result.createObjectStore('queue', { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { database = null; reject(new Error('本机存储不可用，内容尚未保存，请勿关闭页面')); };
    });
    return database;
  }
  async function transaction(stores, mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('本机存储已满，内容尚未保存，请勿关闭页面'));
      action(tx, value => { result = value; });
    });
  }
  const get = (store, key) => transaction([store], 'readonly', (tx, done) => { tx.objectStore(store).get(key).onsuccess = e => done(e.target.result); });
  const all = store => transaction([store], 'readonly', (tx, done) => { tx.objectStore(store).getAll().onsuccess = e => done(e.target.result); });
  function hasPendingProgress(userId) {
    // split() uses the bare progress path as the queue key, including conflicts.
    return transaction(['queue'], 'readonly', (tx, done) => {
      tx.objectStore('queue').getKey(`progress:${userId}`).onsuccess = event => done(event.target.result !== undefined);
    });
  }
  function readPath(store, path, done) {
    const prefix = keyFor(path);
    // The prefix ends in ':'. The next code unit is an exclusive upper bound
    // for every suffix, including keys containing the highest UTF-16 units.
    const range = IDBKeyRange.bound(prefix, prefix.slice(0, -1) + ';', false, true);
    store.getAll(range).onsuccess = event => {
      const rows = event.target.result.filter(row => row.path === path);
      if (!path.startsWith('progress:')) {
        done(rows);
        return;
      }
      // Progress rows also use their bare key. Read it in the same transaction
      // and after the document prefix to preserve primary-key order.
      store.get(path).onsuccess = exact => {
        const row = exact.target.result;
        if (row?.path === path) rows.push(row);
        done(rows);
      };
    };
  }
  const putCache = row => transaction(['cache'], 'readwrite', tx => tx.objectStore('cache').put({ ...row, cachedAt: Date.now() }));
  async function reconcileCache(path, rows, startedAt, unchanged, hintsOnly = false) {
    return transaction(['cache', 'queue'], 'readwrite', (tx, done) => {
      const store = tx.objectStore('cache');
      readPath(store, path, records => {
        const current = new Map(records.map(row => [row.key, row]));
        const present = new Set(rows.map(row => row.key));
        const markerKey = keyFor(path) + '$ready';
        // Another tab may have cleared or replaced the cached data while the
        // version list was in flight. Never write a metadata-only row as data.
        if (hintsOnly && rows.some(row => unchanged.has(row) && current.get(row.key)?.version !== row.version)) {
          done(null);
          return;
        }
        // The marker records when the whole document was last confirmed.
        // A slower refresh must not delete rows confirmed by a newer tab.
        const newerSnapshot = (current.get(markerKey)?.cachedAt || 0) > startedAt;
        for (const old of current.values()) {
          if (!newerSnapshot && !old.key.endsWith('$legacy') && !present.has(old.key) && (old.cachedAt || 0) <= startedAt) {
            store.delete(old.key);
            current.delete(old.key);
          }
        }
        for (const row of rows) {
          const old = current.get(row.key);
          if (old && Number(old.version) > Number(row.version)) continue;
          // The adapter returns the exact known object for unchanged versions.
          // Keep the marker write even when all data rows are unchanged.
          const reused = unchanged?.has(row) && old && old.version === row.version && (hintsOnly || old.cachedAt === row.cachedAt);
          if (row.key !== markerKey && reused) continue;
          const record = { ...(reused ? old : row), path, cachedAt: Date.now() };
          store.put(record);
          current.set(row.key, record);
        }
        // Return the committed snapshot without cloning every payload again.
        // IndexedDB orders string keys by UTF-16 code units.
        const cache = [...current.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
        readPath(tx.objectStore('queue'), path, queue => done({ cache, queue }));
      });
    });
  }
  function split(path, value) {
    if (path.startsWith('progress:')) return { [path]: value };
    const prefix = keyFor(path);
    if (path.endsWith('/schedule.json')) return Object.fromEntries(Object.entries(value?.assignments || {}).map(([id, data]) => [prefix + id, data]));
    if (path.endsWith('/daily-feedback.json')) return Object.fromEntries((value?.items || []).map(item => [prefix + item.id, item]));
    return { [prefix + 'value']: value };
  }
  function join(path, records) {
    const rows = records.filter(row => row.value !== null && row.value !== undefined);
    const rev = Math.max(0, ...records.map(row => Number(row.updatedAt) || 0));
    if (path.endsWith('/schedule.json')) return { rev, updatedAt: rev, assignments: Object.fromEntries(rows.map(row => [row.key.slice(keyFor(path).length), row.value])) };
    if (path.endsWith('/daily-feedback.json')) return { rev, updatedAt: rev, items: rows.map(row => row.value).sort((a, b) => b.createdAt - a.createdAt) };
    return rows[0]?.value ?? null;
  }
  function publishStatus(queue) {
    const detail = { pending: queue.length, conflicts: queue.filter(row => row.conflict).length, entries: queue };
    subscribers.forEach(fn => {
      try { fn(detail); } catch (error) { console.warn('同步状态监听失败', error); }
    });
    window.dispatchEvent(new CustomEvent('academy-save-status', { detail }));
    return detail;
  }
  async function emit() {
    return publishStatus(await all('queue'));
  }
  async function read(path, { cached = false } = {}) {
    const prefix = keyFor(path);
    let snapshot;
    if (!cached) {
      const startedAt = Date.now();
      const hints = versionHints.get(path);
      const known = hints ?? (await transaction(['cache'], 'readonly', (tx, done) => {
        readPath(tx.objectStore('cache'), path, done);
      })).filter(row => !row.key.endsWith("$legacy"));
      const rows = await adapter.list(prefix, known);
      // The marker distinguishes a never-migrated file from an empty document.
      const marker = rows.find(row => row.key === prefix + '$ready');
      if (!marker) {
        const legacy = await adapter.legacy(path);
        const records = Object.entries(split(path, legacy)).map(([key, value]) => ({ key, path, value, version: null, updatedAt: Number(legacy?.rev) || 0 }));
        // Legacy base is captured locally. First write seeds all original records
        // with insert-if-absent before publishing the migration marker.
        await putCache({ key: prefix + '$legacy', path, value: legacy });
        snapshot = await reconcileCache(path, records, startedAt);
      } else {
        snapshot = await reconcileCache(path, rows, startedAt, new Set(known), Boolean(hints));
        if (!snapshot) {
          versionHints.delete(path);
          return read(path);
        }
      }
    }
    // One atomic local snapshot avoids repeated IndexedDB transactions and keeps
    // cache acknowledgement and pending edits consistent during startup reads.
    snapshot ??= await transaction(['cache', 'queue'], 'readonly', (tx, done) => {
      const result = {};
      for (const name of ['cache', 'queue']) readPath(tx.objectStore(name), path, rows => {
        result[name] = rows;
        if (result.cache && result.queue) done(result);
      });
    });
    const records = snapshot.cache.filter(row => !row.key.endsWith('$legacy') && !row.key.endsWith('$ready'));
    if (tracked(path)) {
      // Use only small version hints for the next network request. The
      // transaction above remains authoritative for data and pending edits.
      versionHints.set(path, snapshot.cache.filter(row => row.version != null)
        .map(({ key, version }) => ({ key, version })));
    }
    const map = new Map(records.map(row => [row.key, row]));
    for (const op of snapshot.queue) map.set(op.key, { ...op, value: op.next, updatedAt: op.createdAt });
    return join(path, [...map.values()]);
  }
  function changedRecords(path, value, { scheduleDay, feedbackId }) {
    if (path === 'academy/schedule.json' && /^\d{4}-\d{2}-\d{2}$/.test(scheduleDay)) {
      return { [keyFor(path) + scheduleDay]: value?.assignments?.[scheduleDay] };
    }
    if (path === 'academy/daily-feedback.json' && typeof feedbackId === 'string' && feedbackId) {
      return { [keyFor(path) + feedbackId]: value?.items?.find(item => item.id === feedbackId) };
    }
    return split(path, value);
  }
  async function enqueue(path, next, base, options = {}) {
    const before = changedRecords(path, base, options);
    const after = changedRecords(path, next, options);
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    // Snapshot only changed records before yielding to IndexedDB. Editors
    // share untouched rows between snapshots, so equality is constant-time.
    const changes = [];
    for (const key of keys) {
      const oldValue = before[key] ?? null, newValue = after[key] ?? null;
      if (!equal(oldValue, newValue)) changes.push({ key, oldValue: clone(oldValue), newValue: clone(newValue) });
    }
    let conflictError;
    try {
      await transaction(['queue', 'cache'], 'readwrite', tx => {
        for (const { key, oldValue, newValue } of changes) {
          const store = tx.objectStore('queue');
          store.get(key).onsuccess = e => {
            const old = e.target.result;
            try {
              const combined = old ? merge(oldValue, newValue, old.next, path) : newValue;
              store.put({ key, path, base: old ? old.base : oldValue, next: combined, token: crypto.randomUUID(), createdAt: Date.now(), conflict: false });
            } catch (error) { conflictError = error; tx.abort(); }
          };
        }
      });
    } catch (error) {
      const failure = conflictError || error;
      window.dispatchEvent(new CustomEvent('academy-save-error', { detail: failure.message }));
      throw failure;
    }
    await emit();
    schedule(180);
    return { queued: true };
  }
  async function ensureMigrated(path) {
    if (!tracked(path) || migrated.has(path)) return;
    const prefix = keyFor(path);
    if (await adapter.one(prefix + '$ready')) { migrated.add(path); return; }
    const legacy = await adapter.legacy(path);
    const entries = Object.entries(split(path, legacy));
    // Bounded batches and ignore-duplicates preserve concurrent initial writers.
    for (let start = 0; start < entries.length; start += 100) {
      await adapter.seed(entries.slice(start, start + 100).map(([key, value]) => ({ key, value })));
    }
    await adapter.seed([{ key: prefix + '$ready', value: true }]);
    migrated.add(path);
  }
  async function finish(op, remote) {
    await transaction(['queue', 'cache'], 'readwrite', tx => {
      tx.objectStore('cache').put({ ...remote, path: op.path, cachedAt: Date.now() });
      const q = tx.objectStore('queue');
      q.get(op.key).onsuccess = e => {
        const current = e.target.result;
        if (current?.token === op.token) q.delete(op.key);
        else if (current) q.put({ ...current, base: clone(op.next) });
      };
    });
  }
  async function flushOne(op) {
    await ensureMigrated(op.path);
    for (let attempt = 0; attempt < 4; attempt++) {
      const remote = await adapter.one(op.key);
      if (remote?.token === op.token) { await finish(op, remote); return; }
      const value = !remote && op.path.startsWith("progress:") ? clone(op.next) : merge(op.base, op.next, remote?.value ?? null, op.path);
      if (remote && equal(value, remote.value)) { await finish(op, remote); return; }
      const result = await adapter.compareAndSet(op.key, value, remote?.version ?? null, op.token);
      if (result) { await finish(op, result); return; }
    }
    throw new Error('记录正在更新，稍后自动重试');
  }
  async function drain() {
    // Conflicts need a user decision, not another send attempt. Re-read the
    // remaining operations just before sending to pick up concurrent edits.
    const queue = await all('queue');
    const keys = queue.filter(op => !op.conflict).map(op => op.key);
    const updatedPaths = new Set();
    let failed = false;
    for (const key of keys) {
      const op = await get('queue', key);
      if (!op || op.conflict) continue;
      try { await flushOne(op); updatedPaths.add(op.path); }
      catch (error) {
        failed = true;
        await transaction(['queue'], 'readwrite', tx => {
          const q = tx.objectStore('queue');
          q.get(op.key).onsuccess = e => {
            if (e.target.result?.token === op.token) q.put({ ...op, error: error.message, conflict: !!error.conflict });
          };
        });
      }
    }
    attempts = failed ? attempts + 1 : 0;
    const status = keys.length ? await emit() : publishStatus(queue);
    if (updatedPaths.size) notifyUpdated([...updatedPaths]);
    if (status.pending > status.conflicts) schedule(Math.min(30000, 1000 * 2 ** Math.min(attempts, 5)));
  }
  function schedule(ms = 0) { clearTimeout(timer); timer = setTimeout(() => flush().catch(() => {}), ms); }
  async function flush() {
    if (!adapter || navigator.onLine === false) return;
    if (running) return running;
    running = (navigator.locks ? navigator.locks.request(DB_NAME, drain) : drain()).finally(() => { running = null; });
    return running;
  }
  async function resolveConflict(key, choice) {
    const op = await get('queue', key);
    if (!op) return;
    const remote = await adapter.one(key);
    if (choice === 'remote') await finish(op, remote || { key, value: null, version: null });
    else await transaction(['queue'], 'readwrite', tx => {
      const q = tx.objectStore('queue');
      q.get(key).onsuccess = e => {
        if (e.target.result?.token === op.token) q.put({ ...op, base: remote?.value ?? null, next: merge(op.base, op.next, remote?.value ?? null, op.path, 'local'), token: crypto.randomUUID(), conflict: false, error: null });
      };
    });
    await emit(); schedule();
    notifyUpdated([op.path]);
  }
  function configure(next) { adapter = next; versionHints.clear(); schedule(); emit().catch(() => {}); }
  window.addEventListener('online', () => schedule());
  window.addEventListener('app-network-recovered', () => schedule());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  return { configure, tracked, read, enqueue, flush, hasPendingProgress, status: emit, resolveConflict, inspectConflict: key => adapter.one(key), merge, split, join,
    subscribe(fn) { subscribers.add(fn); emit().catch(() => {}); return () => subscribers.delete(fn); } };
})();
