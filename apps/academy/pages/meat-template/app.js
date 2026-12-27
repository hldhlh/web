(() => {
  "use strict";
  const M = window.MeatTemplate;
  const archive = window.MeatArchive;
  const catalogKey = "academy-meat-catalog-v1";
  let configs = {};
  try {
    if (archive.accountId()) {
      configs = JSON.parse(localStorage.getItem(catalogKey) || "{}");
      for (const [key, entry] of Object.entries(configs)) {
        if (entry?.catalog && Array.isArray(entry.catalog.stock) && Array.isArray(entry.catalog.orders)) M.configure(key, entry.catalog);
      }
    }
  } catch { configs = {}; }
  const $ = id => document.getElementById(id);
  let kind = "count";
  let workflow = M.workflows[kind];
  let storageKey = workflow.storageKey;
  let storageError = false;
  const sessions = new Map();
  function loadDraft() {
    let value = M.initial(kind);
    storageError = false;
    try { const saved = localStorage.getItem(storageKey); if (saved) value = M.restore(JSON.parse(saved), kind); } catch { storageError = true; }
    return value;
  }
  let draft = loadDraft();
  let mode = "stock";
  let index = M.missing(draft, kind)[0] ?? 0;
  let buffer = draft.stock[index];
  let replaceOnType = true;
  let copyBusy = false;
  const grid = $("item-grid");
  const quantity = $("quantity");
  const preview = $("preview-dialog");
  const reset = $("reset-dialog");
  const editor = $("entry-dialog");
  document.title = "报货模版 · Auto Office";
  function configureWorkflow() {
    document.querySelectorAll("[data-kind]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.kind === kind)));
    $("daily-reminder").hidden = kind !== "count";
    $("orders-section").hidden = !workflow.compound || !M.ordersFor(kind).length;
    $("preview-title").textContent = workflow.preview;
    $("reset-title").textContent = `开始新一轮${workflow.verb}？`;
    reset.querySelector("p").textContent = workflow.compound ? `当前${workflow.title}库存和订货会清空，其他报货类型保留。` : `当前${workflow.title}数据会清空，其他报货类型保留。`;
  }
  configureWorkflow();
  function switchWorkflow(next) {
    if (!Object.hasOwn(M.workflows, next) || next === kind) return;
    sessions.set(kind, { draft, mode, index, buffer, replaceOnType, storageError });
    kind = next;
    workflow = M.workflows[kind];
    storageKey = workflow.storageKey;
    const retained = sessions.get(kind);
    if (retained) ({ draft, mode, index, buffer, replaceOnType, storageError } = retained);
    else {
      draft = loadDraft();
      mode = "stock";
      index = M.missing(draft, kind)[0] ?? 0;
      buffer = draft.stock[index];
      replaceOnType = true;
    }
    configureWorkflow();
    render();
    message("");
  }
  document.querySelectorAll("[data-kind]").forEach(button => button.addEventListener("click", () => switchWorkflow(button.dataset.kind)));
  const namesFor = rowMode => rowMode === "orders" ? M.ordersFor(kind) : M.itemsFor(kind);
  function makeRows(container, rowMode) {
    container.replaceChildren();
    const capacity = Math.max(...Object.keys(M.workflows).map(key => (rowMode === "orders" ? M.ordersFor(key) : M.itemsFor(key)).length));
    return Array.from({ length: capacity }, (_, i) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "item-row";
    card.innerHTML = '<span class="item-name"></span><span class="item-value"></span><span class="item-state" aria-hidden="true"></span><span class="row-chevron" aria-hidden="true">›</span>';
    card.addEventListener("click", () => { selectItem(i, rowMode); openEditor(); });
    container.append(card);
    return card;
  }); }
  let cards = makeRows(grid, "stock");
  let orderCards = makeRows($("orders-list"), "orders");

  function syncTheme() {
    try { document.documentElement.dataset.theme = localStorage.getItem("app-theme") || "light"; } catch {}
    document.querySelector('meta[name="theme-color"]').content = document.documentElement.dataset.theme === "dark" ? "#111315" : "#f2f2f7";
  }
  syncTheme();
  window.addEventListener("storage", event => { if (event.key === "app-theme" || event.key === null) syncTheme(); });

  function message(text, error = false) {
    $("entry-status").textContent = text;
    $("entry-status").dataset.error = String(error);
  }
  function save() {
    draft.updatedAt = new Date().toISOString();
    try { localStorage.setItem(storageKey, JSON.stringify(draft)); storageError = false; } catch { storageError = true; }
  }
  function render() {
    const total = M.itemsFor(kind).length;
    const count = total - M.missing(draft, kind).length;
    $("list-title").textContent = workflow.primary;
    const orderTitle = kind === "tangtian" ? M.weeklyOrderTitle() : "明日订货";
    $("orders-title").textContent = orderTitle;
    $("editor-context").textContent = mode === "stock" ? workflow.primary : orderTitle;
    $("progress-label").textContent = `${workflow.done} ${count} / ${total}`;
    $("overview-action").textContent = count === total ? "预览并复制" : `${count ? "继续" : "开始"}${workflow.verb}`;
    $("preview-button").textContent = "预览";
    function renderRows(rows, rowMode) { rows.forEach((card, i) => {
      card.hidden = i >= namesFor(rowMode).length;
      if (card.hidden) return;
      const value = draft[rowMode][i];
      const done = rowMode === "stock" ? M.valid(draft.stock[i]) : Number(value) > 0;
      const unit = rowMode === "stock" ? M.stockUnit(draft, kind, i) : draft.units[i];
      card.querySelector(".item-name").textContent = namesFor(rowMode)[i];
      const valueNode = card.querySelector(".item-value");
      valueNode.textContent = value === "" ? (rowMode === "stock" ? "待填写" : "不订") : value;
      if (value !== "" && unit) { const small = document.createElement("small"); small.textContent = unit; valueNode.append(small); }
      const state = card.querySelector(".item-state");
      const stateLabel = rowMode === "stock" ? (done ? workflow.done : workflow.pending) : (done ? "已填写" : "留空不订");
      state.textContent = done ? "✓" : "";
      state.setAttribute("aria-hidden", "true");
      state.classList.toggle("done", done);
      card.setAttribute("aria-pressed", String(editor.open && i === index && mode === rowMode));
      card.setAttribute("aria-label", `${namesFor(rowMode)[i]}，${value === "" ? "未填写" : value + unit}，${stateLabel}`);
    }); }
    renderRows(cards, "stock");
    renderRows(orderCards, "orders");
    $("entry-label").textContent = namesFor(mode)[index];
    $("entry-hint").textContent = `${mode === "stock" ? workflow.step : "订货"} · ${index + 1} / ${namesFor(mode).length}`;
    quantity.value = buffer;
    $("stock-unit").textContent = M.stockUnit(draft, kind, index);
    $("stock-unit").hidden = mode !== "stock" || kind === "morning" || kind === "tangtian";
    $("order-unit").hidden = mode !== "orders" && kind !== "morning" && kind !== "tangtian";
    $("order-unit").setAttribute("aria-label", kind === "tangtian" && mode === "stock" ? "库存单位" : kind === "morning" ? "明早订货单位" : "订货单位");
    $("order-unit").value = kind === "tangtian" && mode === "stock" ? draft.stockUnits[index] : draft.units[index];
    $("previous-item").disabled = index === 0;
    $("zero-value").textContent = mode === "stock" ? workflow.zero : "不订此项";
    $("next-item").textContent = mode === "stock" ? (index === M.itemsFor(kind).length - 1 ? (!$("orders-section").hidden ? "去填写订货" : "预览报货") : "下一项 ›") : (index === M.ordersFor(kind).length - 1 ? "完成 · 预览报货" : "下一项 ›");
    if (storageError) $("draft-status").textContent = "本机保存不可用，请在离开前复制报货文本。";
    else if (draft.updatedAt) {
      const time = new Date(draft.updatedAt);
      const stamp = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(time);
      $("draft-status").textContent = time.toDateString() === new Date().toDateString() ? "已存本机" : `上次草稿 · ${stamp}`;
    } else $("draft-status").textContent = kind === "count" || kind === "tangtian" ? "填写剩余数量，无库存填 0。" : kind === "arrival" ? "填写实收重量，未到货填 0。" : "填写明早需订数量，不订填 0。";
  }
  function openEditor() {
    if (!editor.open) editor.showModal();
    render();
  }
  function selectItem(next, nextMode = mode) {
    index = next;
    mode = nextMode;
    buffer = draft[mode][index];
    replaceOnType = true;
    render();
    message("");
  }
  function updateBuffer(value) {
    const normalizedInput = value.endsWith(".") ? value.slice(0, -1) : value;
    if (!M.setValue(draft, mode, index, normalizedInput)) return;
    buffer = value;
    save();
    render();
  }
  function key(key) {
    let next = buffer;
    if (key === "backspace") next = next.slice(0, -1);
    else if (key === ".") next = replaceOnType || !next ? "0." : next.includes(".") ? next : `${next}.`;
    else if (/^\d$/.test(key)) next = replaceOnType || next === "0" ? key : next + key;
    else return;
    if (next && !/^\d{1,5}(?:\.\d{0,3})?$/.test(next)) { message("最多输入 5 位整数和 3 位小数。", true); return; }
    replaceOnType = false;
    updateBuffer(next);
    message("");
  }
  function nextItem() {
    if (mode === "stock") {
      if (!M.confirmStock(draft, index)) { message(`请先输入${kind === "morning" || kind === "tangtian" ? "数量" : "重量"}，或点“${workflow.zero}”。`, true); return; }
      save();
      if (index === M.itemsFor(kind).length - 1) { if (!$("orders-section").hidden) selectItem(0, "orders"); else { render(); openPreview(); } }
      else selectItem(index + 1);
    } else if (index === M.ordersFor(kind).length - 1) openPreview();
    else selectItem(index + 1);
  }
  function copyBlocker() {
    const required = M.requiredIndex(draft, kind);
    if (required >= 0) return { mode: "stock", index: required, label: "填写余量" };
    const section = kind === "morning" ? "stock" : "orders";
    if (section === "orders" && !workflow.compound) return null;
    const missingUnit = namesFor(section).findIndex((_, i) => Number(draft[section][i]) > 0 && !draft.units[i]);
    return missingUnit < 0 ? null : { mode: section, index: missingUnit, label: "补选单位" };
  }
  function openPreview() {
    if (editor.open) editor.close();
    const text = M.report(draft, kind);
    $("template-text").textContent = text;
    $("template-text").hidden = !text;
    const blocker = copyBlocker();
    const missing = M.missing(draft, kind);
    const label = blocker ? `${namesFor(blocker.mode)[blocker.index]} · ${blocker.label}` : "";
    $("preview-hint").textContent = missing.length && text ? `还有 ${missing.length} 项未填写，报货文本会略过这些项目。` : text ? "" : "暂无可预览内容，请先填写数量。";
    $("fill-missing").hidden = !missing.length || !text;
    $("copy-button").textContent = label || workflow.copy;
    $("copy-button").disabled = !text && !blocker;
    $("copy-status").textContent = blocker ? "补齐这一项后即可复制。" : text ? "复制后可直接粘贴发送。" : "填写后即可复制。";
    $("manual-copy").hidden = true;
    preview.showModal();
  }
  function legacyCopy(text) {
    $("manual-text").value = text;
    $("manual-copy").hidden = false;
    $("manual-text").focus({ preventScroll: true });
    $("manual-text").select();
    $("manual-text").setSelectionRange(0, text.length);
    try { return document.execCommand("copy"); } catch { return false; }
  }
  const businessDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
  function archiveCopy(text, copiedDraft, copiedKind, sourceDraft, owner) {
    if (!owner || archive.accountId() !== owner) return "";
    if (copiedDraft.archiveOwner !== owner || !copiedDraft.archiveRound) {
      copiedDraft.archiveOwner = owner;
      copiedDraft.archiveRound = crypto.randomUUID();
      copiedDraft.archiveDay = businessDate.format(new Date());
      copiedDraft.archiveCopiedAt = "";
    }
    copiedDraft.archiveCopiedAt = new Date(Math.max(Date.now(), (Date.parse(copiedDraft.archiveCopiedAt) || 0) + 1)).toISOString();
    for (const field of ["archiveOwner", "archiveRound", "archiveDay", "archiveCopiedAt"]) {
      sourceDraft[field] = copiedDraft[field];
    }
    if (draft === sourceDraft) save();
    const stock = M.itemsFor(copiedKind).flatMap((name, i) => M.valid(copiedDraft.stock[i]) ? [{
      name, value: copiedDraft.stock[i], unit: M.stockUnit(copiedDraft, copiedKind, i)
    }] : []);
    const orders = M.workflows[copiedKind].compound ? M.ordersFor(copiedKind).flatMap((name, i) => Number(copiedDraft.orders[i]) > 0
      ? [{ name, value: copiedDraft.orders[i], unit: copiedDraft.units[i] }] : []) : [];
    return archive.queue({
      round_id: copiedDraft.archiveRound, business_date: copiedDraft.archiveDay, kind: copiedKind,
      quantities: { stock, orders }, report_text: text, copied_at: copiedDraft.archiveCopiedAt
    }) ? " · 报货记录后台同步" : "";
  }
  $("copy-button").addEventListener("click", async () => {
    const blocker = copyBlocker();
    if (blocker) {
      preview.close(); selectItem(blocker.index, blocker.mode); openEditor();
      if (blocker.label === "补选单位") $("order-unit").focus();
      return;
    }
    const sourceDraft = draft, copiedDraft = structuredClone(draft), copiedKind = kind;
    const owner = archive.accountId();
    const text = M.report(copiedDraft, copiedKind);
    if (copyBusy || !text) return;
    copyBusy = true;
    const button = $("copy-button");
    button.disabled = true;
    button.textContent = "正在复制…";
    let copied = false;
    try {
      if (navigator.clipboard?.writeText && window.isSecureContext) { await navigator.clipboard.writeText(text); copied = true; }
    } catch {}
    if (!copied) copied = legacyCopy(text);
    copyBusy = false;
    button.disabled = false;
    button.textContent = copied ? "✓ 已复制，再次复制" : "重试复制";
    $("copy-status").textContent = copied ? "已复制到剪贴板，可以去粘贴了。" : "自动复制未成功，请手动复制上方文字。";
    if (copied) {
      try { $("copy-status").textContent += archiveCopy(text, copiedDraft, copiedKind, sourceDraft, owner); }
      catch { $("copy-status").textContent += " · 报货记录未能存入本机"; }
      const restoreFocus = !$("manual-copy").hidden;
      $("manual-copy").hidden = true;
      if (restoreFocus) button.focus({ preventScroll: true });
    } else $("manual-text").scrollIntoView({ block: "center" });
  });
  document.querySelectorAll("[data-key]").forEach(button => button.addEventListener("click", () => key(button.dataset.key)));
  $("previous-item").addEventListener("click", () => { if (index > 0) selectItem(index - 1); });
  $("next-item").addEventListener("click", nextItem);
  $("zero-value").addEventListener("click", () => { updateBuffer("0"); nextItem(); });
  $("order-unit").addEventListener("change", event => {
    const targetUnits = kind === "tangtian" && mode === "stock" ? draft.stockUnits : draft.units;
    targetUnits[index] = event.target.value; save(); render();
  });
  $("preview-button").addEventListener("click", openPreview);
  $("overview-action").addEventListener("click", () => {
    const missing = M.missing(draft, kind);
    if (!missing.length) openPreview();
    else { selectItem(missing[0], "stock"); openEditor(); }
  });
  $("close-entry").addEventListener("click", () => editor.close());
  editor.addEventListener("close", render);
  $("close-preview").addEventListener("click", () => preview.close());
  $("fill-missing").addEventListener("click", () => {
    const [first] = M.missing(draft, kind);
    preview.close(); selectItem(first, "stock"); openEditor();
  });
  $("new-round").addEventListener("click", () => reset.showModal());
  $("cancel-reset").addEventListener("click", () => reset.close());
  $("confirm-reset").addEventListener("click", () => { draft = M.empty(kind); save(); reset.close(); selectItem(0, "stock"); });
  const history = $("report-history-dialog");
  const historyDay = $("report-day");
  let historyRequest = 0;
  $("reports-history").hidden = !archive.accountId();
  async function readReportDay() {
    const day = historyDay.value;
    const status = $("report-history-status"), list = $("report-history-list");
    const request = ++historyRequest;
    list.replaceChildren();
    if (!day || !historyDay.validity.valid) { status.textContent = "请选择营业日。"; return; }
    status.textContent = "正在读取当天报货记录…";
    try {
      const { reports, reason } = await archive.list(day);
      if (!history.open || request !== historyRequest) return;
      const reasons = {
        offline: "当前处于离线状态。",
        not_deployed: "报货记录的服务器接口尚未部署。",
        unavailable: "暂时无法读取服务器报货记录。"
      };
      status.textContent = reason
        ? reasons[reason] + (reports.length ? "下方是当天的本机待同步记录。" : "当天没有本机待同步记录。")
        : reports.length ? `当天共 ${reports.length} 条记录` : "当天没有报货记录。";
      for (const report of reports) {
        const item = document.createElement("details");
        const title = document.createElement("summary");
        const text = document.createElement("pre");
        title.textContent = `${report.business_date} · ${M.workflows[report.kind]?.title || "报货"} · ${report.actor_name}${report.pending ? " · 待同步" : ""}`;
        text.textContent = report.report_text;
        item.append(title, text);
        list.append(item);
      }
    } catch (error) { if (history.open && request === historyRequest) status.textContent = error.message; }
  }
  function moveReportDay(direction) {
    const date = new Date((historyDay.value || businessDate.format(new Date())) + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + direction);
    historyDay.value = date.toISOString().slice(0, 10);
    readReportDay();
  }
  $("reports-history").addEventListener("click", () => {
    historyDay.value = businessDate.format(new Date());
    history.showModal();
    readReportDay();
  });
  historyDay.addEventListener("change", readReportDay);
  $("report-prev-day").addEventListener("click", () => moveReportDay(-1));
  $("report-next-day").addEventListener("click", () => moveReportDay(1));
  $("report-today").addEventListener("click", () => {
    historyDay.value = businessDate.format(new Date());
    readReportDay();
  });

  const catalogDialog = $("catalog-dialog"), catalogKind = $("catalog-kind");
  const catalogLists = $("catalog-lists"), catalogStatus = $("catalog-status"), catalogSave = $("catalog-save");
  let pendingConfigs, adminDraft, adminKind, catalogBusy = false, catalogFlight;
  $("catalog-admin").hidden = !archive.isManager();
  Object.entries(M.workflows).forEach(([key, item]) => catalogKind.add(new Option(item.title, key)));

  function applyConfigs() {
    if (!pendingConfigs || editor.open || preview.open || reset.open) return;
    const next = pendingConfigs;
    pendingConfigs = null;
    if (JSON.stringify(next) === JSON.stringify(configs)) return;
    for (const [key, entry] of Object.entries(next)) {
      if (entry?.catalog && Array.isArray(entry.catalog.stock) && Array.isArray(entry.catalog.orders)) M.configure(key, entry.catalog);
    }
    configs = next;
    try { localStorage.setItem(catalogKey, JSON.stringify(next)); } catch {}
    for (const [key, session] of sessions) {
      session.draft = M.restore(session.draft, key);
      session.mode = "stock";
      session.index = M.missing(session.draft, key)[0] ?? 0;
      session.buffer = session.draft.stock[session.index];
      session.replaceOnType = true;
    }
    draft = M.restore(draft, kind);
    cards = makeRows(grid, "stock");
    orderCards = makeRows($("orders-list"), "orders");
    configureWorkflow();
    selectItem(M.missing(draft, kind)[0] ?? 0, "stock");
  }
  function readConfigs() {
    if (catalogFlight) return catalogFlight;
    catalogFlight = archive.catalog("read").then(({configs: next}) => {
      if (!next || typeof next !== "object" || Array.isArray(next)) throw Error("清单格式无效");
      pendingConfigs = next;
      applyConfigs();
      return next;
    }).finally(() => { catalogFlight = null; });
    return catalogFlight;
  }
  const refreshCatalog = () => {
    if (archive.accountId() && navigator.onLine !== false && !catalogDialog.open) readConfigs().catch(() => {});
  };
  for (const dialog of [editor, preview, reset]) dialog.addEventListener("close", applyConfigs);
  window.addEventListener("online", refreshCatalog);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshCatalog(); });
  window.addEventListener("storage", event => {
    if (event.key !== catalogKey || !event.newValue || !archive.accountId() || catalogDialog.open) return;
    try { pendingConfigs = JSON.parse(event.newValue); applyConfigs(); } catch {}
  });

  function drawAdmin() {
    catalogLists.replaceChildren();
    const sections = M.workflows[adminKind].compound ? ["stock", "orders"] : ["stock"];
    for (const mode of sections) {
      const section = document.createElement("section"), heading = document.createElement("h3");
      heading.textContent = mode === "stock" ? M.workflows[adminKind].primary : "订货品项";
      section.append(heading);
      for (const [i, item] of adminDraft[mode].entries()) {
        const row = document.createElement("div");
        const name = document.createElement("input"), unit = document.createElement("select"), remove = document.createElement("button");
        row.className = "catalog-row";
        name.value = item.name; name.maxLength = 40; name.className = "ao-field";
        unit.className = "ao-field";
        name.setAttribute("aria-label", `第 ${i + 1} 项名称`);
        name.oninput = () => { item.name = name.value; };
        const units = mode === "stock" && ["count", "arrival"].includes(adminKind) ? M.units.filter(Boolean) : M.units;
        units.forEach(value => unit.add(new Option(value || "请选择", value)));
        unit.value = item.unit;
        unit.setAttribute("aria-label", `第 ${i + 1} 项默认单位`);
        unit.onchange = () => { item.unit = unit.value; };
        remove.type = "button"; remove.className = "ao-button ao-button--quiet"; remove.textContent = "删除";
        remove.setAttribute("aria-label", `删除第 ${i + 1} 项`);
        remove.disabled = mode === "stock" && adminDraft.stock.length === 1;
        remove.onclick = () => { adminDraft[mode].splice(i, 1); drawAdmin(); };
        row.append(name, unit, remove);
        section.append(row);
      }
      const add = document.createElement("button");
      add.className = "ao-button ao-button--quiet"; add.type = "button"; add.textContent = "+ 新增品项";
      add.disabled = adminDraft[mode].length >= 40;
      add.onclick = () => {
        adminDraft[mode].push({ id: `${adminKind}-${mode}-${crypto.randomUUID()}`, name: "", unit: mode === "stock" ? "kg" : "" });
        drawAdmin();
        catalogLists.querySelectorAll("section")[sections.indexOf(mode)].querySelector(".catalog-row:last-of-type input")?.focus();
      };
      section.append(add);
      catalogLists.append(section);
    }
  }
  function editCatalog(key) {
    adminKind = key;
    adminDraft = structuredClone(M.catalogFor(key));
    catalogKind.value = key;
    catalogSave.disabled = false;
    drawAdmin();
  }
  $("catalog-admin").addEventListener("click", async () => {
    if (!archive.isManager()) return;
    catalogLists.replaceChildren();
    catalogStatus.textContent = "正在读取清单…";
    catalogSave.disabled = catalogKind.disabled = true;
    catalogDialog.showModal();
    try {
      await readConfigs();
      if (!catalogDialog.open) return;
      editCatalog(kind);
      catalogKind.disabled = false;
      catalogStatus.textContent = "";
    } catch (error) { catalogStatus.textContent = error.message; }
  });
  catalogKind.addEventListener("change", () => {
    const dirty = JSON.stringify(adminDraft) !== JSON.stringify(M.catalogFor(adminKind));
    if (dirty && !window.confirm("放弃这个场景的未保存修改？")) { catalogKind.value = adminKind; return; }
    editCatalog(catalogKind.value);
    catalogStatus.textContent = "";
  });
  catalogSave.addEventListener("click", async () => {
    if (catalogBusy || !archive.isManager()) return;
    for (const [mode, items] of Object.entries(adminDraft)) {
      for (const item of items) item.name = item.name.trim();
      if (items.some(item => !item.name || (mode === "stock" && ["arrival", "count"].includes(adminKind) && !item.unit)) ||
          new Set(items.map(item => item.name)).size !== items.length) {
        catalogStatus.textContent = "请填写品项名称和必填单位，同一栏中名称不能重复。";
        return;
      }
    }
    const key = adminKind, version = configs[key]?.revision || 0, catalog = structuredClone(adminDraft);
    catalogBusy = true;
    for (const input of catalogDialog.querySelectorAll("input,select,button")) input.disabled = true;
    catalogStatus.textContent = "正在保存…";
    try {
      const entry = await archive.catalog("save", { kind: key, revision: version, catalog });
      pendingConfigs = { ...configs, [key]: entry };
      applyConfigs();
      catalogStatus.textContent = "已保存，员工打开报货时会读取新清单。";
    } catch (error) { catalogStatus.textContent = error.message; }
    finally {
      for (const input of catalogDialog.querySelectorAll("input,select,button")) input.disabled = false;
      drawAdmin();
      catalogBusy = false;
    }
  });
  document.addEventListener("keydown", event => {
    if (!editor.open || preview.open || reset.open || event.metaKey || event.ctrlKey || event.altKey || event.target.matches("select, textarea")) return;
    if (/^\d$/.test(event.key) || event.key === "." || event.key === "Backspace") { event.preventDefault(); key(event.key === "Backspace" ? "backspace" : event.key); }
    if (event.key === "Enter" && event.target === quantity) { event.preventDefault(); nextItem(); }
  });

  const footer = document.querySelector(".overview-footer");
  new ResizeObserver(() => document.documentElement.style.setProperty("--footer-height", `${footer.getBoundingClientRect().height}px`)).observe(footer);
  render();
  refreshCatalog();
})();
