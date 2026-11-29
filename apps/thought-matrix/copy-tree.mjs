export function formatNodeTree(rootId, nodes, connections) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    if (!byId.has(rootId)) return '';

    const childrenById = new Map();
    for (const connection of connections) {
        const parent = connection.from_id ?? connection.fromId;
        const child = connection.to_id ?? connection.toId;
        if (!byId.has(parent) || !byId.has(child)) continue;
        if (!childrenById.has(parent)) childrenById.set(parent, new Set());
        childrenById.get(parent).add(child);
    }

    const expanded = new Set();
    const lines = [];
    const stack = [{ id: rootId, indent: '', last: true, root: true }];
    while (stack.length) {
        const { id, indent, last, root } = stack.pop();
        const label = String(byId.get(id).text ?? '').split(/\r\n?|\n/);
        const isReference = expanded.has(id);
        const connector = root ? '' : last ? '└── ' : '├── ';
        const continuation = root ? '' : indent + (last ? '    ' : '│   ');
        lines.push(indent + connector + label[0] + (isReference ? '（引用）' : ''));
        for (const line of label.slice(1)) lines.push(continuation + line);
        if (isReference) continue;

        // A shared descendant or cycle becomes a reference after its first expansion.
        expanded.add(id);
        const children = [...(childrenById.get(id) ?? [])].sort((a, b) => {
            const left = byId.get(a);
            const right = byId.get(b);
            return left.y - right.y || left.x - right.x || a.localeCompare(b);
        });
        for (let i = children.length - 1; i >= 0; i--) {
            stack.push({ id: children[i], indent: continuation, last: i === children.length - 1 });
        }
    }
    return lines.join('\n');
}
