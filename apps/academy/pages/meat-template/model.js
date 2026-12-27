(function (root) {
  "use strict";
  const items = ["吊龙", "板腱", "花趾", "碎肉", "胸口油", "极品雪花"];
  const countItems = [...items, "牛大肚"];
  const orderItems = [...items, "牛大肚", "牛小肠", "牛肋条"];
  const tangtianItems = ["毛肚", "千层肚", "牛肉丸", "虾滑150g", "响铃卷", "笋尖", "番茄料包", "酸菜金汤料包", "千丝蟹柳", "福袋", "安格斯肥牛", "炸豆皮"];
  const tangtianUnits = ["包", "包", "", "袋", "袋", "", "", "", "", "", "", ""];
  const defaultStock = kind => kind === "tangtian" ? tangtianItems : kind === "arrival" ? orderItems : kind === "morning" ? items.slice(0, -1) : countItems;
  const defaultOrders = kind => kind === "tangtian" ? tangtianItems : orderItems;
  const workflows = {
    count: { title: "盘肉报货", storageKey: "academy-meat-count-v1", primary: "剩余库存", step: "库存", done: "已盘", pending: "待盘", zero: "无库存 · 0", verb: "盘点", preview: "报货预览", copy: "复制报货文本", compound: true },
    arrival: { title: "到货", storageKey: "academy-meat-arrival-v1", primary: "实收重量", step: "到货", done: "已核对", pending: "待核对", zero: "未到货 · 0", verb: "核对", preview: "到货预览", copy: "复制到货文本", compound: false },
    tangtian: { title: "周订报货", storageKey: "academy-meat-tangtian-v1", primary: "剩余库存", step: "库存", done: "已盘", pending: "待盘", zero: "无库存 · 0", verb: "盘点", preview: "周订报货预览", copy: "复制报货文本", compound: true },
    morning: { title: "明早报货", storageKey: "academy-meat-morning-v1", primary: "明早需订数量", step: "明早订货", done: "已确认", pending: "待填写", zero: "不订此项", verb: "填写", preview: "明早报货预览", copy: "复制报货文本", compound: false }
  };
  const valid = value => typeof value === "string" && /^\d{1,5}(?:\.\d{1,3})?$/.test(value);
  const normalize = value => valid(value) ? String(Number(value)) : "";
  const configured = new Map();
  function defaultCatalog(kind) {
    return {
      stock: defaultStock(kind).map((name, i) => ({
        id: `${kind}-stock-${i}`, name,
        unit: kind === "tangtian" ? tangtianUnits[i] : "kg"
      })),
      orders: defaultOrders(kind).map((name, i) => ({
        id: `${kind}-orders-${i}`, name,
        unit: kind === "tangtian" ? tangtianUnits[i] : ""
      }))
    };
  }
  let activeUnits = null;
  const NO_UNIT = "无单位";
  const unitSuffix = unit => unit === NO_UNIT ? "" : unit || "";
  // Older drafts predate server unit configuration and only used these labels.
  const legacyUnits = new Set(["", "kg", "斤", "条", "件", "份", "包", "袋", "箱"]);
  const unitOptions = () => activeUnits || [];
  const validUnit = value => typeof value === "string" && /^[^\s<>&]{0,12}$/u.test(value);
  function configureUnits(units) { activeUnits = units; }
  function catalogFor(kind) {
    const catalog = configured.get(kind) || defaultCatalog(kind);
    if (!activeUnits) return catalog;
    function resolve(item) {
      if (item.unit === NO_UNIT) return item;
      const unit = item.unitId
        ? activeUnits.find(unit => unit.id === item.unitId)
        : activeUnits.find(unit => unit.legacy === item.unit || unit.name === item.unit);
      return { ...item, unit: unit?.name || "", unitId: unit?.id };
    }
    return { stock: catalog.stock.map(resolve), orders: catalog.orders.map(resolve) };
  }
  const itemsFor = kind => catalogFor(kind).stock.map(item => item.name);
  const ordersFor = kind => catalogFor(kind).orders.map(item => item.name);
  function configure(kind, catalog) {
    if (Object.hasOwn(workflows, kind)) configured.set(kind, catalog);
  }
  function requiredIndex(draft, kind) {
    return kind === "count" ? catalogFor(kind).stock.findIndex((item, i) =>
      ["count-stock-0", "count-stock-6"].includes(item.id) && !valid(draft.stock[i])) : -1;
  }
  function empty(kind = "count") {
    const { stock: visibleStock, orders } = catalogFor(kind);
    const morning = kind === "morning";
    const stock = morning && !configured.has(kind)
      ? [...visibleStock, { id: "morning-stock-5", unit: "kg" }] : visibleStock;
    return {
      ...(kind === "tangtian" ? { itemOrderVersion: 2 } : {}),
      ...(activeUnits ? { unitSnapshot: true } : {}),
      stockIds: stock.map(item => item.id), orderIds: orders.map(item => item.id),
      stock: stock.map(() => ""), checked: stock.map(() => false), stockUnits: stock.map(item => item.unit),
      orders: orders.map(() => ""),
      units: morning ? stock.map(item => item.unit) : orders.map(item => item.unit),
      updatedAt: ""
    };
  }
  const stockUnit = (draft, kind, i) => kind === "morning" ? draft.units[i] : draft.stockUnits[i];
  function initial(kind = "count") {
    return empty(kind);
  }
  function restore(raw, kind = "count") {
    if (!raw || typeof raw !== "object") return initial(kind);
    // Older weekly drafts stored crab sticks and lucky bags before golden soup.
    if (kind === "tangtian" && raw.itemOrderVersion !== 2) {
      const previousIndexes = [0, 1, 2, 3, 4, 5, 6, 9, 7, 8, 10];
      raw = { ...raw, ...Object.fromEntries(["stock", "orders", "units", "stockUnits"].map(field => [field, previousIndexes.map(i => raw[field]?.[i])])) };
    }
    const draft = empty(kind);
    if (raw.unitSnapshot === true) draft.unitSnapshot = true;
    const defaults = defaultCatalog(kind);
    const belongsToKind = id => typeof id === "string" && id.startsWith(kind + "-");
    const stockIds = Array.isArray(raw.stockIds) && raw.stockIds.some(belongsToKind)
      ? raw.stockIds : defaults.stock.map(item => item.id);
    const orderIds = Array.isArray(raw.orderIds) && raw.orderIds.some(belongsToKind)
      ? raw.orderIds : defaults.orders.map(item => item.id);
    const oldStocks = new Map(stockIds.map((id, index) => [id, index]));
    const oldOrders = new Map(orderIds.map((id, index) => [id, index]));
    function readUnit(value, fallback, quantity, original) {
      const storedUnit = validUnit(value) && (value === NO_UNIT || raw.unitSnapshot === true || legacyUnits.has(value));
      if (valid(quantity)) return storedUnit ? value : original ?? fallback;
      return !activeUnits && !configured.has(kind) && storedUnit ? value : fallback;
    }
    draft.stockIds.forEach((id, i) => {
      const previous = oldStocks.get(id);
      draft.stock[i] = normalize(raw.stock?.[previous]);
      draft.checked[i] = valid(draft.stock[i]);
      const original = defaults.stock.find(item => item.id === id)?.unit;
      draft.stockUnits[i] = readUnit(raw.stockUnits?.[previous], draft.stockUnits[i], draft.stock[i], original);
      if (kind === "morning") draft.units[i] = readUnit(raw.units?.[previous], draft.units[i], draft.stock[i], original);
    });
    draft.orderIds.forEach((id, i) => {
      const previous = oldOrders.get(id);
      draft.orders[i] = normalize(raw.orders?.[previous]);
      if (kind !== "morning") draft.units[i] = readUnit(raw.units?.[previous], draft.units[i], draft.orders[i]);
    });
    draft.updatedAt = typeof raw.updatedAt === "string" && Number.isFinite(Date.parse(raw.updatedAt)) ? raw.updatedAt : "";
    if (typeof raw.archiveRound === "string" && /^[0-9a-f-]{36}$/.test(raw.archiveRound) &&
        typeof raw.archiveDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.archiveDay)) {
      draft.archiveRound = raw.archiveRound;
      draft.archiveDay = raw.archiveDay;
      draft.archiveOwner = typeof raw.archiveOwner === "string" ? raw.archiveOwner : "";
      draft.archiveCopiedAt = Number.isFinite(Date.parse(raw.archiveCopiedAt)) ? raw.archiveCopiedAt : "";
    }
    return draft;
  }
  function setValue(draft, mode, index, value) {
    if (!Number.isInteger(index) || index < 0 || index >= (mode === "orders" ? draft.orders.length : draft.stock.length) || !["stock", "orders"].includes(mode)) return false;
    if (value !== "" && !valid(value)) return false;
    draft[mode][index] = normalize(value);
    if (mode === "stock") draft.checked[index] = valid(draft.stock[index]);
    return true;
  }
  function confirmStock(draft, index) {
    if (!valid(draft.stock[index])) return false;
    draft.checked[index] = true;
    return true;
  }
  function missing(draft, kind = "count") {
    return itemsFor(kind).map((_, i) => i).filter(i => !valid(draft.stock[i]));
  }
  function weeklyOrderTitle(date = new Date()) {
    const parts = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric" }).formatToParts(date);
    const value = type => parts.find(part => part.type === type).value;
    return `缦云店${value("month")}月${value("day")}日报货：`;
  }
  function report(draft, kind = "count", date = new Date()) {
    const confirmed = i => valid(draft.stock[i]);
    if (kind === "tangtian") {
      const lines = itemsFor(kind).flatMap((name, i) => confirmed(i) ? [`${name}剩${normalize(draft.stock[i])}${unitSuffix(stockUnit(draft, kind, i))}`] : []);
      const orders = ordersFor(kind).flatMap((name, i) => valid(draft.orders[i]) && Number(draft.orders[i]) > 0 ? [`${name}${normalize(draft.orders[i])}${unitSuffix(draft.units[i])}`] : []);
      if (!lines.length && !orders.length) return "";
      const sections = lines.length ? [`剩余库存\n${lines.join("\n")}`] : [];
      sections.push(`${weeklyOrderTitle(date)}\n${orders.length ? orders.join("\n") : "不需要货"}`);
      return sections.join("\n\n");
    }
    if (kind === "arrival" || kind === "morning") {
      const lines = itemsFor(kind).flatMap((name, i) => {
        if (!confirmed(i) || (kind === "morning" && Number(draft.stock[i]) === 0)) return [];
        const value = `${normalize(draft.stock[i])}${unitSuffix(stockUnit(draft, kind, i))}`;
        return [`${name}：${value}`];
      });
      if (!lines.length) return "";
      return kind === "arrival" ? `缦云店到货:\n${lines.join("\n")}` : `缦云店明早报货:\n${lines.join("\n")}`;
    }
    // The order template requires a real, confirmed tenderloin remainder.
    if (requiredIndex(draft, kind) >= 0) return "";
    const stock = itemsFor(kind).flatMap((name, i) => confirmed(i) ? [`${name}：${normalize(draft.stock[i])}${unitSuffix(stockUnit(draft, kind, i))}`] : []);
    const orders = ordersFor(kind).flatMap((name, i) => valid(draft.orders[i]) && Number(draft.orders[i]) > 0 ? [`${name}${normalize(draft.orders[i])}${unitSuffix(draft.units[i])}`] : []);
    const sections = [];
    if (stock.length) sections.push(`剩余库存\n${stock.join("\n")}`);
    sections.push(`明日订货：\n${orders.length ? orders.join("\n") : "不需要货"}`);
    const summary = catalogFor(kind).stock.findIndex(item => item.id === "count-stock-0");
    const tail = summary < 0 ? "" : `\n缦云${itemsFor(kind)[summary]}剩余${normalize(draft.stock[summary])}${unitSuffix(stockUnit(draft, kind, summary))}`;
    return `缦云店报货:\n${sections.join("\n\n")}${tail}`;
  }
  const api = { NO_UNIT, configure, configureUnits, unitOptions, validUnit, catalogFor, requiredIndex, stockUnit, weeklyOrderTitle, ordersFor, tangtianUnits, workflows, items, itemsFor, orderItems, valid, normalize, empty, initial, restore, setValue, confirmStock, missing, report };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.MeatTemplate = api;
})(globalThis);
