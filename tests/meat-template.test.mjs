import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const M = require('../apps/academy/pages/meat-template/model.js');

test('new rounds start empty and explicit zero is reportable', () => {
  const draft = M.initial();
  assert.equal(M.missing(draft).length, 7);
  assert.ok(draft.orders.every(value => value === ''));
  M.setValue(draft, 'stock', 6, '0');
  assert.equal(M.missing(draft).length, 6);
  assert.equal(M.report(draft), '');
  assert.equal(M.confirmStock(M.empty(), 0), false);
  M.setValue(draft, 'stock', 0, '0');
  M.confirmStock(draft, 0);
  assert.match(M.report(draft), /吊龙：0kg/);
});
test('edited stock immediately updates both stock and trailing summary', () => {
  const draft = M.initial();
  draft.stock.forEach((_, i) => M.setValue(draft, 'stock', i, '0'));
  draft.stock.forEach((_, i) => M.confirmStock(draft, i));
  M.setValue(draft, 'stock', 0, '3.275');
  assert.deepEqual(M.missing(draft), []);
  M.confirmStock(draft, 0);
  assert.match(M.report(draft), /吊龙：3.275kg/);
  assert.match(M.report(draft), /缦云吊龙剩余3.275kg$/);
});
test('report includes only positive orders with the user-selected unit', () => {
  const draft = M.empty();
  M.setValue(draft, 'stock', 6, '0');
  draft.stock.forEach((_, i) => { M.setValue(draft, 'stock', i, '0'); M.confirmStock(draft, i); });
  M.setValue(draft, 'orders', 1, '2');
  draft.units[1] = '条';
  M.setValue(draft, 'orders', 2, '0');
  assert.equal(M.report(draft), '缦云店报货:\n剩余库存\n吊龙：0kg\n板腱：0kg\n花趾：0kg\n碎肉：0kg\n胸口油：0kg\n极品雪花：0kg\n牛大肚：0kg\n\n明日订货：\n板腱2条\n缦云吊龙剩余0kg');
});
test('draft restore preserves valid values and rejects malformed numbers, units and confirmations', () => {
  const draft = M.initial();
  M.setValue(draft, 'stock', 6, '0');
  draft.stock.forEach((_, i) => M.confirmStock(draft, i));
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft))), draft);
  const restored = M.restore({ stock: ['-1', 'Infinity', '2.1234', '<b>', '2.500', '0'], checked: [true, true, true, true, true, 'yes'], orders: ['2'], units: ['<script>'] });
  assert.deepEqual(restored.stock, ['', '', '', '', '2.5', '0', '']);
  assert.deepEqual(restored.checked, [false, false, false, false, true, true, false]);
  assert.equal(restored.units[0], '');
  for (const input of ['-1', '1e3', '2.1234', '100000', 'NaN']) assert.equal(M.setValue(draft, 'stock', 0, input), false);
});

test('arrival and morning start blank and have independent storage keys', () => {
  assert.equal(new Set(Object.values(M.workflows).map(w => w.storageKey)).size, 4);
  for (const kind of ['arrival', 'morning']) {
    const draft = M.initial(kind);
    assert.deepEqual(draft.stock, Array(kind === 'arrival' ? 9 : 6).fill(''));
    assert.equal(M.missing(draft, kind).length, kind === 'arrival' ? 9 : 5);
    assert.equal(M.report(draft, kind).includes('剩余库存'), false);
  }
  assert.deepEqual(M.initial('morning').units, Array(6).fill('kg'));
});

test('arrival report includes actual receipts and explicit zero without inventory or orders', () => {
  const draft = M.empty('arrival');
  ['5.25', '3', '0', '2.5', '1', '0'].forEach((v, i) => { M.setValue(draft, 'stock', i, v); M.confirmStock(draft, i); });
  assert.equal(M.report(draft, 'arrival'), '缦云店到货:\n吊龙：5.25kg\n板腱：3kg\n花趾：0kg\n碎肉：2.5kg\n胸口油：1kg\n极品雪花：0kg');
});

test('arrival covers all order items and expands legacy drafts without losing receipts', () => {
  const expected = ['吊龙', '板腱', '花趾', '碎肉', '胸口油', '极品雪花', '牛大肚', '牛小肠', '牛肋条'];
  assert.deepEqual(M.itemsFor('arrival'), expected);
  assert.deepEqual([...new Set([...M.orderItems, ...M.itemsFor('morning')])], expected);
  const draft = M.restore({ stock: ['1', '2', '3', '4', '5', '6'] }, 'arrival');
  assert.deepEqual(draft.stock, ['1', '2', '3', '4', '5', '6', '', '', '']);
  assert.deepEqual(M.missing(draft, 'arrival'), [6, 7, 8]);
  for (const [i, value] of [[6, '2.5'], [7, '0'], [8, '3.75']]) {
    assert.equal(M.setValue(draft, 'stock', i, value), true);
    assert.equal(M.confirmStock(draft, i), true);
  }
  assert.deepEqual(M.missing(draft, 'arrival'), []);
  assert.match(M.report(draft, 'arrival'), /牛大肚：2.5kg\n牛小肠：0kg\n牛肋条：3.75kg$/);
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft)), 'arrival'), draft);
  assert.equal(M.setValue(M.empty(), 'stock', 7, '1'), false);
});

test('morning report uses selected units and skips zero and unfinished items', () => {
  const draft = M.empty('morning');
  M.setValue(draft, 'stock', 0, '2');
  draft.units[0] = '条';
  M.confirmStock(draft, 0);
  M.setValue(draft, 'stock', 1, '0');
  M.confirmStock(draft, 1);
  assert.equal(M.report(draft, 'morning'), '缦云店明早报货:\n吊龙：2条');
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft)), 'morning'), draft);
});

test('morning excludes premium snow beef from legacy drafts and completion counts', () => {
  const draft = M.empty('morning');
  draft.stock = ['1', '2', '3', '4', '5', '9'];
  const restored = M.restore(draft, 'morning');
  assert.deepEqual(M.itemsFor('morning'), ['吊龙', '板腱', '花趾', '碎肉', '胸口油']);
  assert.equal(M.missing(M.empty('morning'), 'morning').length, 5);
  assert.deepEqual(M.missing(restored, 'morning'), []);
  assert.doesNotMatch(M.report(restored, 'morning'), /极品雪花/);
  assert.match(M.report(restored, 'arrival'), /极品雪花：9kg/);
  const daily = M.restore(restored);
  M.setValue(daily, 'stock', 6, '0');
  assert.match(M.report(daily, 'count'), /极品雪花：9kg/);
  restored.stock[5] = '';
  assert.deepEqual(M.missing(restored, 'morning'), []);
});

test('partial reports omit unconfirmed rows while count retains the order template', () => {
  for (const kind of ['count', 'arrival', 'morning']) {
    const draft = M.empty(kind);
    if (kind === 'count') M.setValue(draft, 'stock', 6, '0');
    assert.equal(M.report(draft, kind), '');
    M.setValue(draft, 'stock', 1, '2.5');
    if (kind !== 'count') assert.match(M.report(draft, kind), /板腱：2.5/);
    M.confirmStock(draft, 1);
    if (kind === 'count') { M.setValue(draft, 'stock', 0, '0'); M.confirmStock(draft, 0); }
    const report = M.report(draft, kind);
    assert.match(report, /板腱：2.5/);
    assert.doesNotMatch(report, /花趾|待填写|待盘|待核对|暂无订货/);
  }
});

test('tomorrow orders retain their heading and no-delivery text when blank or zero', () => {
  const draft = M.empty();
  M.setValue(draft, 'stock', 6, '0');
  M.setValue(draft, 'stock', 1, '2.5');
  M.confirmStock(draft, 1);
  M.setValue(draft, 'stock', 0, '0');
  M.confirmStock(draft, 0);
  const expected = '缦云店报货:\n剩余库存\n吊龙：0kg\n板腱：2.5kg\n牛大肚：0kg\n\n明日订货：\n不需要货\n缦云吊龙剩余0kg';
  assert.equal(M.report(draft), expected);
  M.setValue(draft, 'orders', 1, '0');
  assert.equal(M.report(draft), expected);
  M.setValue(draft, 'orders', 1, '2');
  assert.match(M.report(draft), /明日订货：\n板腱2\n缦云吊龙剩余0kg$/);
  assert.doesNotMatch(M.report(draft), /不需要货/);
});

test('tomorrow order reports always end in confirmed tenderloin remainder', () => {
  const draft = M.empty();
  M.setValue(draft, 'stock', 6, '0');
  M.setValue(draft, 'orders', 1, '2');
  assert.equal(M.report(draft), '');
  M.setValue(draft, 'stock', 0, '3.25');
  assert.match(M.report(draft), /缦云吊龙剩余3.25kg$/);
  M.confirmStock(draft, 0);
  assert.match(M.report(draft), /明日订货：\n板腱2\n缦云吊龙剩余3.25kg$/);
  M.setValue(draft, 'orders', 1, '');
  assert.match(M.report(draft), /明日订货：\n不需要货\n缦云吊龙剩余3.25kg$/);
});

test('tomorrow orders include tripe and intestines without expanding stock items', () => {
  const draft = M.empty();
  M.setValue(draft, 'stock', 6, '0');
  M.setValue(draft, 'stock', 0, '2');
  M.confirmStock(draft, 0);
  assert.equal(M.setValue(draft, 'orders', 6, '3'), true);
  assert.equal(M.setValue(draft, 'orders', 7, '1.5'), true);
  draft.units[6] = '份';
  draft.units[7] = 'kg';
  assert.equal(M.setValue(draft, 'stock', 7, '3'), false);
  assert.match(M.report(draft), /明日订货：\n牛大肚3份\n牛小肠1.5kg\n缦云吊龙剩余2kg$/);
  assert.equal(draft.stock.length, 7);
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft))), draft);
  const old = M.restore({ orders: ['1', '2', '', '', '', ''], units: ['条', '', '', '', '', ''] });
  assert.deepEqual(old.orders, ['1', '2', '', '', '', '', '', '', '']);
  assert.equal(old.units[6], '');
  assert.equal(old.units[7], '');
});

test('rib orders persist and appear before the required remainder line', () => {
  const draft = M.empty();
  M.setValue(draft, 'stock', 6, '0');
  M.setValue(draft, 'stock', 0, '2');
  M.confirmStock(draft, 0);
  const index = M.orderItems.indexOf('牛肋条');
  assert.equal(M.setValue(draft, 'orders', index, '3.5'), true);
  draft.units[index] = 'kg';
  assert.match(M.report(draft), /明日订货：\n牛肋条3.5kg\n缦云吊龙剩余2kg$/);
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft))), draft);
});

test('typed values and legacy unconfirmed drafts are reportable without next-item confirmation', () => {
  for (const kind of ['count', 'arrival', 'morning']) {
    const draft = M.empty(kind);
    if (kind === 'count') M.setValue(draft, 'stock', 6, '0');
    M.setValue(draft, 'stock', 0, '2.75');
    assert.match(M.report(draft, kind), /吊龙：2.75/);
    draft.checked[0] = false;
    const restored = M.restore(JSON.parse(JSON.stringify(draft)), kind);
    assert.match(M.report(restored, kind), /吊龙：2.75/);
    M.setValue(restored, 'stock', 0, '');
    assert.equal(M.report(restored, kind), '');
  }
});

test('weekly report combines remaining inventory and tomorrow orders with store heading', () => {
  const draft = M.empty('tangtian');
  assert.equal(M.workflows.tangtian.compound, true);
  assert.equal(M.ordersFor('tangtian').length, 12);
  assert.equal(M.report(draft, 'tangtian'), '');
  M.setValue(draft, 'stock', 0, '2');
  M.setValue(draft, 'stock', 3, '0');
  assert.equal(M.report(draft, 'tangtian', new Date('2026-10-24T04:00:00Z')), '剩余库存\n毛肚剩2包\n虾滑150g剩0袋\n\n缦云店10月24日报货：\n不需要货');
  M.setValue(draft, 'orders', 0, '3');
  M.setValue(draft, 'orders', 4, '2');
  M.setValue(draft, 'orders', 6, '1');
  draft.units[6] = '袋';
  assert.match(M.report(draft, 'tangtian'), /缦云店\d+月\d+日报货：\n毛肚3包\n响铃卷2袋\n番茄料包1袋$/);
  assert.equal(M.setValue(draft, 'orders', 12, '1'), false);
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft)), 'tangtian'), draft);
});


test('weekly soup packets stay together without shifting saved item quantities', () => {
  const raw = {
    stock: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
    orders: ['11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21'],
    units: ['', '', '', '', '', '', '袋', '包', '件', '份', 'kg']
  };
  const draft = M.restore(raw, 'tangtian');
  assert.deepEqual(M.itemsFor('tangtian').slice(6, 10), ['番茄料包', '酸菜金汤料包', '千丝蟹柳', '福袋']);
  assert.deepEqual(draft.stock.slice(6, 10), ['7', '10', '8', '9']);
  assert.deepEqual(draft.orders.slice(6, 10), ['17', '20', '18', '19']);
  assert.deepEqual(draft.units.slice(6, 10), ['袋', '份', '包', '件']);
  assert.match(M.report(draft, 'tangtian'), /番茄料包剩7\n酸菜金汤料包剩10/);
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft)), 'tangtian'), draft);
  assert.equal(M.restore({ stock: Array(9).fill('2') }, 'tangtian').stock[7], '');
});

test('weekly stock units are selectable independently of order units and persist', () => {
  const draft = M.empty('tangtian');
  M.setValue(draft, 'stock', 0, '2');
  M.setValue(draft, 'orders', 0, '3');
  draft.stockUnits[0] = '斤';
  draft.units[0] = '袋';
  assert.match(M.report(draft, 'tangtian'), /毛肚剩2斤/);
  assert.match(M.report(draft, 'tangtian'), /毛肚3袋$/);
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft)), 'tangtian'), draft);
  draft.stockUnits[0] = '';
  assert.match(M.report(draft, 'tangtian'), /毛肚剩2\n/);
  const legacy = M.restore({ stock: ['2'], stockUnits: ['invalid'] }, 'tangtian');
  assert.equal(legacy.stockUnits[0], '包');
  assert.match(M.report(legacy, 'tangtian'), /毛肚剩2包/);
});


test('weekly dated heading uses Shanghai date and does not change meat reports', () => {
  assert.equal(M.weeklyOrderTitle(new Date('2026-10-24T16:30:00Z')), '缦云店10月25日报货：');
  const draft = M.initial();
  M.setValue(draft, 'stock', 0, '2');
  M.setValue(draft, 'stock', 6, '0');
  assert.match(M.report(draft, 'count'), /明日订货：/);
  const weekly = M.empty('tangtian');
  M.setValue(weekly, 'orders', 0, '2');
  assert.equal(M.report(weekly, 'tangtian', new Date('2026-10-24T04:00:00Z')), '缦云店10月24日报货：\n毛肚2包');
});


test('weekly fried tofu skin supports boxes and extends existing drafts', () => {
  const draft = M.restore({ itemOrderVersion: 2, stock: Array(11).fill('2'), orders: Array(11).fill('') }, 'tangtian');
  assert.equal(draft.stock.length, 12);
  assert.equal(draft.stock[10], '2');
  assert.equal(draft.stock[11], '');
  assert.equal(M.itemsFor('tangtian')[11], '炸豆皮');
  M.setValue(draft, 'stock', 11, '1');
  M.setValue(draft, 'orders', 11, '3');
  draft.stockUnits[11] = '箱';
  draft.units[11] = '箱';
  assert.match(M.report(draft, 'tangtian'), /炸豆皮剩1箱/);
  assert.match(M.report(draft, 'tangtian'), /炸豆皮3箱$/);
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft)), 'tangtian'), draft);
});


test('daily remaining stock includes tripe and safely expands legacy drafts', () => {
  const draft = M.restore({ stock: ['1', '2', '3', '4', '5', '6'], orders: ['', '', '', '', '', '', '3'] });
  assert.equal(M.itemsFor('count')[6], '牛大肚');
  assert.deepEqual(draft.stock, ['1', '2', '3', '4', '5', '6', '']);
  assert.deepEqual(M.missing(draft), [6]);
  assert.equal(M.setValue(draft, 'stock', 6, '2.5'), true);
  assert.match(M.report(draft), /牛大肚：2.5kg/);
  assert.equal(draft.orders[6], '3');
  assert.deepEqual(M.missing(draft), []);
  assert.deepEqual(M.restore(JSON.parse(JSON.stringify(draft))), draft);
});


test('daily report requires tripe stock, accepts zero, and blocks cleared or legacy missing stock', () => {
  const draft = M.initial();
  M.setValue(draft, 'stock', 0, '2');
  assert.equal(M.report(draft), '');
  M.setValue(draft, 'stock', 6, '0');
  assert.match(M.report(draft), /牛大肚：0kg/);
  M.setValue(draft, 'stock', 6, '2.5');
  assert.match(M.report(draft), /牛大肚：2.5kg/);
  M.setValue(draft, 'stock', 6, '');
  assert.equal(M.report(draft), '');
  assert.equal(M.report(M.restore({ stock: ['2', '1', '1', '1', '1', '1'] })), '');
});

test('catalog edits preserve quantities by ID and do not reinterpret recorded units', () => {
  const draft = M.empty('count');
  M.setValue(draft, 'stock', 0, '5');
  M.setValue(draft, 'stock', 1, '2');
  const current = M.catalogFor('count');
  const next = {
    ...current,
    stock: [
      {...current.stock[1], name:'板腱新名', unit:'斤'},
      {id:'count-stock-new', name:'牛舌', unit:'包'},
      current.stock[0],
    ],
  };
  M.configure('count', next);
  const restored = M.restore(draft, 'count');
  assert.deepEqual(restored.stock, ['2', '', '5']);
  assert.deepEqual(restored.stockUnits, ['kg', '包', 'kg']);
  assert.match(M.report(restored), /板腱新名：2kg/);
  assert.match(M.report(restored), /缦云吊龙剩余5kg$/);
});

test('unit changes preserve existing numbers and historic unit labels', () => {
  const previous = M.empty('arrival');
  M.setValue(previous, 'stock', 0, '2');
  M.configureUnits([{id:'unit-1',name:'千克',legacy:'kg'},{id:'unit-new',name:'盒'}]);
  const restored = M.restore(previous, 'arrival');
  assert.equal(restored.stock[0], '2');
  assert.equal(M.stockUnit(restored, 'arrival', 0), 'kg');
  assert.equal(M.stockUnit(restored, 'arrival', 1), '千克');
  restored.stockUnits[0] = '盒';
  M.configureUnits([{id:'unit-1',name:'千克',legacy:'kg'}]);
  const afterRemoval = M.restore(restored, 'arrival');
  assert.equal(M.stockUnit(afterRemoval, 'arrival', 0), '盒');
  assert.match(M.report(afterRemoval, 'arrival'), /吊龙：2盒/);
});

test('explicit no unit is retained in drafts and omitted from copied text', () => {
  const report = M.empty('tangtian');
  M.setValue(report, 'stock', 0, '2');
  M.setValue(report, 'orders', 1, '3');
  report.stockUnits[0] = M.NO_UNIT;
  report.units[1] = M.NO_UNIT;
  const restored = M.restore(report, 'tangtian');
  assert.equal(restored.units[1], '无单位');
  assert.match(M.report(restored, 'tangtian'), /毛肚剩2\n/);
  assert.match(M.report(restored, 'tangtian'), /千层肚3$/);
  assert.doesNotMatch(M.report(restored, 'tangtian'), /无单位/);
});
