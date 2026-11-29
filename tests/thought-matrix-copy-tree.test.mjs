import test from 'node:test';
import assert from 'node:assert/strict';
import { formatNodeTree } from '../apps/thought-matrix/copy-tree.mjs';

const node = (id, text = id, x = 0, y = 0) => ({ id, text, x, y });
const edge = (from_id, to_id) => ({ from_id, to_id });

test('formats the chosen root and descendants in visual order as plain text', () => {
    const nodes = [
        node('parent', '上一级'),
        node('root', 'F转译器'),
        node('second', '编译与链接', 0, 200),
        node('right', '右侧', 200, 100),
        node('left', '网页行为', 100, 100),
        node('leaf', '首屏：fetch\r\n保留 <b>文字</b>'),
        node('unrelated', '无关节点')
    ];
    const connections = [
        edge('parent', 'root'),
        edge('root', 'second'),
        edge('root', 'right'),
        edge('root', 'left'),
        edge('left', 'leaf'),
        edge('root', 'missing'),
        edge('root', 'right')
    ];
    assert.equal(formatNodeTree('root', nodes, connections), [
        'F转译器',
        '├── 网页行为',
        '│   └── 首屏：fetch',
        '│       保留 <b>文字</b>',
        '├── 右侧',
        '└── 编译与链接'
    ].join('\n'));
    assert.equal(formatNodeTree('second', nodes, connections), '编译与链接');
});

test('represents cycles and shared descendants without repeating their subtrees', () => {
    const nodes = ['root', 'a', 'b', 'shared'].map(id => node(id));
    const connections = [
        edge('root', 'a'), edge('root', 'b'), edge('a', 'shared'),
        { fromId: 'b', toId: 'shared' }, edge('shared', 'root')
    ];
    assert.equal(formatNodeTree('root', nodes, connections), [
        'root',
        '├── a',
        '│   └── shared',
        '│       └── root（引用）',
        '└── b',
        '    └── shared（引用）'
    ].join('\n'));
});
