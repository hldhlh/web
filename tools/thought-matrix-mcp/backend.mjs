import { Buffer } from 'node:buffer';

// Only the three existing shared-canvas tables are reachable through this adapter.
export const TABLES = Object.freeze({
  node: { table: 'canvas_nodes', columns: 'id,text,x,y,color,bold,italic,created_at' },
  connection: { table: 'canvas_connections', columns: 'id,from_id,to_id,label,color,created_at' },
  view: { table: 'canvas_state', columns: 'id,x,y,scale,updated_at' }
});

export class MatrixError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function serializedFloatBounds(value) {
  if (!Number.isFinite(value) || value === 0 || Number(value.toPrecision(15)) !== value) return null;
  // Find the exact consecutive float8 values represented by this JSON decimal.
  // Bit order increases for positive doubles and decreases for negative ones.
  const bits = Buffer.alloc(8);
  function lastEquivalent(direction) {
    bits.writeDoubleBE(value);
    const step = BigInt(value > 0 ? direction : -direction);
    let word = bits.readBigUInt64BE();
    let boundary = value;
    while (true) {
      word += step;
      bits.writeBigUInt64BE(word);
      const next = bits.readDoubleBE();
      if (!Number.isFinite(next) || Number(next.toPrecision(15)) !== value) return boundary;
      boundary = next;
    }
  }
  return [lastEquivalent(-1), lastEquivalent(1)];
}

export class MatrixBackend {
  constructor({ url, key, request = fetch }) {
    const base = new URL(url);
    if (base.protocol !== 'https:' || base.pathname !== '/' || base.username || base.password || base.search || base.hash) {
      throw new Error('Expected HTTPS project origin');
    }
    // Reject both modern secret keys and legacy JWTs that aren't anonymous.
    let anonymous = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key ?? '');
    if (!anonymous && typeof key === 'string' && key.split('.').length === 3) {
      try { anonymous = JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role === 'anon'; } catch {}
    }
    if (!anonymous) throw new Error('Expected anon/publishable key');
    this.base = base.origin;
    this.key = key;
    this.request = request;
  }

  async rows(kind, { method = 'GET', filters = {}, body } = {}) {
    const { table, columns } = TABLES[kind];
    const url = new URL(`/rest/v1/${table}`, this.base);
    url.search = new URLSearchParams({ select: columns, ...filters });
    const headers = { apikey: this.key };
    if (!this.key.startsWith('sb_publishable_')) headers.Authorization = `Bearer ${this.key}`;
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers.Prefer = 'return=representation';
    }
    let response, data;
    try {
      response = await this.request(url, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error', signal: AbortSignal.timeout(15_000)
      });
      data = await response.json().catch(() => undefined);
    } catch {
      throw new MatrixError(method === 'GET' ? 'UNAVAILABLE' : 'WRITE_UNCERTAIN',
        method === 'GET' ? '无法读取画布，请检查网络后重试。' : '未能确认写入结果，请先回读，不要盲目重发。');
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new MatrixError('FORBIDDEN', '当前项目凭据无权执行该操作。');
      if (response.status === 414) throw new MatrixError('FILTER_TOO_LONG', '记录过长，数据库无法核对写入前的版本；没有写入。');
      if (data?.code === '23505') throw new MatrixError('DUPLICATE', '相同 ID 已存在。');
      if (data?.code === '23503') throw new MatrixError('CONFLICT', '连线端点已变化，请重新读取。');
      if (response.status >= 500 && method !== 'GET') throw new MatrixError('WRITE_UNCERTAIN', '未能确认写入结果，请先回读。');
      throw new MatrixError('BACKEND_ERROR', '画布数据库拒绝了该操作。');
    }
    if (!Array.isArray(data)) throw new MatrixError(method === 'GET' ? 'BACKEND_ERROR' : 'WRITE_UNCERTAIN', '数据库返回了非预期结果。');
    return data;
  }

  async get(kind, id) {
    return (await this.rows(kind, { filters: { id: `eq.${id}`, limit: '1' } }))[0] ?? null;
  }

  async all(kind) {
    const result = [];
    let last;
    // Use the stable primary key, not an offset that shifts on concurrent deletes.
    for (let page = 0; page < 200; page++) {
      const rows = await this.rows(kind, { filters: { order: 'id.asc', limit: '200', ...(last ? { id: `gt.${last}` } : {}) } });
      if (!rows.length) return result;
      last = rows.at(-1).id;
      result.push(...rows);
    }
    throw new MatrixError('CANVAS_TOO_LARGE', '画布超过单次全量读取上限。');
  }

  async insert(kind, body) {
    const [row] = await this.rows(kind, { method: 'POST', body });
    if (!row) throw new MatrixError('WRITE_UNCERTAIN', '数据库没有返回新增记录，请先回读。');
    return row;
  }

  async compareAndWrite(kind, before, changes) {
    // Filter by original field values in the same request as the write. No new version
    // column is needed, so edits made by existing browser clients participate too.
    const filters = Object.fromEntries(Object.entries(before)
      .map(([field, value]) => [field, value === null ? 'is.null' : `eq.${value}`]));
    const method = changes ? 'PATCH' : 'DELETE';
    const [row] = await this.rows(kind, { method, filters, body: changes });
    if (row) return row;

    // Some PostgREST sessions serialize float8 to 15 significant digits. The
    // original database float can then differ from the value used by version().
    // Retry only after an acknowledged zero-row write, limiting the match to
    // values that round back to the coordinate shown by the API.
    const roundedFilters = { ...filters };
    const ranges = [];
    for (const field of ['x', 'y', 'scale']) {
      const bounds = serializedFloatBounds(before[field]);
      if (!bounds) continue;
      const [lower, upper] = bounds;
      delete roundedFilters[field];
      ranges.push(`${field}.gte.${lower}`, `${field}.lte.${upper}`);
    }
    if (ranges.length) {
      roundedFilters.and = `(${ranges.join(',')})`;
      const [roundedMatch] = await this.rows(kind, { method, filters: roundedFilters, body: changes });
      if (roundedMatch) return roundedMatch;
    }
    throw new MatrixError('CONFLICT', '记录已变化或写入权限不足，请重新读取。');
  }
}
