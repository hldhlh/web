import { createHash } from 'node:crypto';
import { MatrixError } from './backend.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stable = row => Object.entries(row).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
const version = row => hash(stable(row));
const wrap = row => ({ ...row, version: version(row) });
const fail = (code, message) => { throw new MatrixError(code, message); };
export const errorInfo = error => error instanceof MatrixError
  ? { code: error.code, message: error.message }
  : { code: 'INTERNAL_ERROR', message: '思维矩阵处理失败。' };
const same = (row, fields) => Object.entries(fields).every(([key, value]) => row[key] === value);
const assertVersion = (row, expected) => {
  if (version(row) !== expected) fail('CONFLICT', '记录已修改，请重新读取后再操作。');
};

const createFields = (kind, input) => kind === 'node'
  ? { color: null, bold: false, italic: false, ...input }
  : { label: null, color: null, ...input };
const pairMatches = (edge, row) => (edge.from_id === row.from_id && edge.to_id === row.to_id)
  || (edge.from_id === row.to_id && edge.to_id === row.from_id);

export class Matrix {
  constructor(backend) { this.db = backend; }

  async require(kind, id) {
    const row = await this.db.get(kind, id);
    if (!row) fail('NOT_FOUND', '找不到指定的画布记录。');
    return row;
  }

  async get(kind, id) { return wrap(await this.require(kind, id)); }

  async getView() {
    const row = await this.db.get('view', 1);
    return { item: row ? wrap(row) : null };
  }

  async rawSnapshot() {
    const [nodes, connections, view] = await Promise.all([this.db.all('node'), this.db.all('connection'), this.db.get('view', 1)]);
    return { nodes, connections, view };
  }

  async snapshot() {
    const { nodes, connections, view } = await this.rawSnapshot();
    return { nodes: nodes.map(wrap), connections: connections.map(wrap), view: view ? wrap(view) : null };
  }

  async list(kind, { query, nodeId, offset, limit }) {
    const q = query?.toLowerCase();
    const rows = (await this.db.all(kind)).filter(row =>
      (!nodeId || row.from_id === nodeId || row.to_id === nodeId)
      && (!q || (row.text ?? row.label ?? '').toLowerCase().includes(q)));
    return { items: rows.slice(offset, offset + limit).map(wrap), total: rows.length, offset, limit };
  }

  async verifyConnection(row) {
    if (row.from_id === row.to_id) fail('INVALID_CONNECTION', '节点不能连接自身。');
    const [a, b, edges] = await Promise.all([
      this.db.get('node', row.from_id), this.db.get('node', row.to_id), this.db.all('connection')
    ]);
    if (!a || !b) fail('NOT_FOUND', '连线的起点或终点不存在。');
    if (edges.some(edge => edge.id !== row.id && pairMatches(edge, row))) {
      fail('CONNECTION_EXISTS', '两节点之间已存在连线。');
    }
  }

  async create(kind, input) {
    const row = createFields(kind, input);
    const existing = await this.db.get(kind, row.id);
    if (existing) {
      if (same(existing, row)) return { item: wrap(existing), alreadyApplied: true };
      fail('IDEMPOTENCY_CONFLICT', '该 ID 已用于其他内容，请回读核对。');
    }
    if (kind === 'connection') await this.verifyConnection(row);
    try { return { item: wrap(await this.db.insert(kind, row)), alreadyApplied: false }; }
    catch (error) {
      if (error.code !== 'DUPLICATE' && error.code !== 'WRITE_UNCERTAIN') throw error;
      const found = await this.db.get(kind, row.id).catch(() => null);
      if (found && same(found, row)) return { item: wrap(found), alreadyApplied: true };
      if (found) fail('IDEMPOTENCY_CONFLICT', '该 ID 已用于其他内容，请回读核对。');
      throw error;
    }
  }

  async update(kind, { id, expectedVersion, changes }) {
    let row = await this.db.get(kind, id);
    if (kind === 'view' && !row && expectedVersion === null) {
      try {
        return { item: wrap(await this.db.insert(kind, { id, x: 0, y: 0, scale: 1, ...changes })) };
      } catch (error) {
        if (error.code === 'DUPLICATE') fail('CONFLICT', '画布视图已由其他客户端建立，请重新读取。');
        throw error;
      }
    }
    if (!row) fail('NOT_FOUND', '找不到指定的画布记录。');
    assertVersion(row, expectedVersion);
    if (same(row, changes)) return { item: wrap(row), unchanged: true };
    row = await this.db.compareAndWrite(kind, row, changes);
    return { item: wrap(row) };
  }

  async layout({ ids, mode }) {
    const rows = await Promise.all(ids.map(id => this.require('node', id)));
    const axis = ['left', 'horizontal'].includes(mode) ? 'x' : 'y';
    rows.sort((a, b) => a[axis] - b[axis] || a.id.localeCompare(b.id));
    const min = rows[0][axis], max = rows.at(-1)[axis];
    const distribute = mode === 'horizontal' || mode === 'vertical';
    return { operations: rows.map((row, i) => {
      const fraction = i / (rows.length - 1);
      const coordinate = !distribute || i === 0 ? min
        : i === rows.length - 1 ? max
        : Number.isFinite(max - min) ? min + (max - min) * fraction
        : min * (1 - fraction) + max * fraction;
      return { type: 'node_update', id: row.id, expectedVersion: version(row), changes: { [axis]: coordinate } };
    }) };
  }

  async batchPreview(operations) {
    const { nodes, connections } = await this.rawSnapshot();
    const maps = { node: new Map(nodes.map(n => [n.id, n])), connection: new Map(connections.map(e => [e.id, e])) };
    const seen = new Set();
    return { items: operations.map((operation, index) => {
      const { type, ...input } = operation;
      const [kind, action] = type.split('_');
      const map = maps[kind];
      const before = map.get(input.id) ?? null;
      if (seen.has(`${kind}:${input.id}`)) fail('INVALID_BATCH', '同一批次中每条记录只能操作一次。');
      seen.add(`${kind}:${input.id}`);
      let after;
      if (action === 'create') {
        after = createFields(kind, input);
        if (before && !same(before, after)) fail('IDEMPOTENCY_CONFLICT', '该 ID 已用于其他内容，请回读核对。');
        if (kind === 'connection' && !before) {
          if (after.from_id === after.to_id) fail('INVALID_CONNECTION', '节点不能连接自身。');
          if (!maps.node.has(after.from_id) || !maps.node.has(after.to_id)) fail('NOT_FOUND', '先创建节点，再创建引用该节点的连线。');
          if ([...map.values()].some(edge => pairMatches(edge, after))) fail('CONNECTION_EXISTS', '两节点之间已存在连线。');
        }
      } else {
        if (!before) fail('NOT_FOUND', '批次中的目标记录不存在。');
        assertVersion(before, input.expectedVersion);
        after = { ...before, ...input.changes };
      }
      map.set(input.id, after);
      return { index, type, before: before ? wrap(before) : null, after };
    }) };
  }

  async batchApply(operations) {
    await this.batchPreview(operations);
    const results = [];
    for (const [index, { type, ...input }] of operations.entries()) {
      const [kind, action] = type.split('_');
      try { results.push({ index, id: input.id, ok: true, ...await this[action](kind, input) }); }
      catch (error) {
        results.push({ index, id: input.id, ok: false, ...errorInfo(error) });
        return { complete: false, results, notAttempted: operations.length - index - 1 };
      }
    }
    return { complete: true, results, notAttempted: 0 };
  }

  async deletePlan({ nodeIds, connectionIds, descendants }) {
    const { nodes, connections } = await this.rawSnapshot();
    const nodeMap = new Map(nodes.map(row => [row.id, row]));
    const connectionMap = new Map(connections.map(row => [row.id, row]));
    if (nodeIds.some(id => !nodeMap.has(id)) || connectionIds.some(id => !connectionMap.has(id))) {
      fail('NOT_FOUND', '预览目标已不存在，请重新读取。');
    }
    const selected = new Set(nodeIds);
    if (descendants) {
      const outgoing = new Map();
      for (const { from_id, to_id } of connections) {
        if (!outgoing.has(from_id)) outgoing.set(from_id, []);
        outgoing.get(from_id).push(to_id);
      }
      // A Set iterator visits new additions and prevents loops in a cyclic graph.
      for (const id of selected) {
        for (const next of outgoing.get(id) ?? []) if (nodeMap.has(next)) selected.add(next);
      }
    }
    const explicit = new Set(connectionIds);
    const deletedNodes = [...selected].sort().map(id => nodeMap.get(id));
    const deletedEdges = connections.filter(edge => explicit.has(edge.id) || selected.has(edge.from_id) || selected.has(edge.to_id))
      .sort((a, b) => a.id.localeCompare(b.id));
    const token = hash({ nodes: deletedNodes.map(version), edges: deletedEdges.map(version), explicit: [...explicit].sort() });
    return { token, deletedNodes, deletedEdges, selected };
  }

  async deletePreview(input) {
    const plan = await this.deletePlan(input);
    return { token: plan.token, nodes: plan.deletedNodes.map(wrap), connections: plan.deletedEdges.map(wrap) };
  }

  async deleteApply(input, token) {
    const plan = await this.deletePlan(input);
    if (plan.token !== token) fail('CONFLICT', '删除范围或记录内容已变化，请重新预览。');
    const deletedNodeIds = [], deletedConnectionIds = [];
    // The existing foreign keys clean up incident edges in the same statement as
    // each node deletion. Never recursively follow new nodes during apply.
    const standalone = plan.deletedEdges.filter(edge => !plan.selected.has(edge.from_id) && !plan.selected.has(edge.to_id));
    let current;
    try {
      for (const row of standalone) {
        current = { kind: 'connection', id: row.id };
        await this.db.compareAndWrite('connection', row);
        deletedConnectionIds.push(row.id);
      }
      for (const row of plan.deletedNodes) {
        current = { kind: 'node', id: row.id };
        await this.db.compareAndWrite('node', row);
        deletedNodeIds.push(row.id);
        for (const edge of plan.deletedEdges) {
          if ((edge.from_id === row.id || edge.to_id === row.id) && !deletedConnectionIds.includes(edge.id)) {
            deletedConnectionIds.push(edge.id);
          }
        }
      }
    } catch (error) {
      return { complete: false, deletedNodeIds, deletedConnectionIds, failed: { ...current, ...errorInfo(error) } };
    }
    return { complete: true, deletedNodeIds, deletedConnectionIds };
  }
}
