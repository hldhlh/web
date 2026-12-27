(() => {
  "use strict";
  const M = window.MeatTemplate;
  const archive = window.MeatArchive;
  const catalogKey = "academy-meat-catalog-v1";
  const unitKey = "academy-meat-units-v1";
  let configs = {};
  let unitConfig;
  try {
    if (archive.accountId()) {
      configs = JSON.parse(localStorage.getItem(catalogKey) || "{}");
      unitConfig = JSON.parse(localStorage.getItem(unitKey) || "null");
      if (Array.isArray(unitConfig?.units)) M.configureUnits(unitConfig.units);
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
  function showUnits(select, value, preserve = false) {
    const options = [M.NO_UNIT, ...M.unitOptions().map(item => item.name).filter(name => name !== M.NO_UNIT)];
    const signature = JSON.stringify([options, preserve && value && !options.includes(value) ? value : ""]);
    if (select.dataset.unitOptions !== signature) {
      select.replaceChildren(...options.map(unit => new Option(unit, unit)));
      if (preserve && value && !options.includes(value)) select.add(new Option(`${value}（原单位）`, value));
      select.dataset.unitOptions = signature;
    }
    select.value = value && (options.includes(value) || preserve) ? value : M.NO_UNIT;
  }
  const unitField = () => mode === "stock" && kind !== "morning" ? draft.stockUnits : draft.units;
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
    const currentUnit = mode === "stock" ? M.stockUnit(draft, kind, index) : draft.units[index];
    const canChoose = mode === "orders" || ["morning", "tangtian"].includes(kind) ||
      !M.catalogFor(kind).stock[index]?.unit;
    $("stock-unit").textContent = currentUnit || "";
    $("stock-unit").hidden = canChoose;
    $("order-unit").hidden = !canChoose;
    $("order-unit").setAttribute("aria-label", mode === "stock" && kind !== "morning" ? "库存单位" : "订货单位");
    if (canChoose) showUnits($("order-unit"), currentUnit || "", true);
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
    if (normalizedInput && !unitField()[index]) unitField()[index] = M.NO_UNIT;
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
    return null;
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
    unitField()[index] = event.target.value; save(); render();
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
  const history = $("report-history");
  const historyDay = $("report-day");
  let historyRequest = 0, lastReportDay, historyTimer;
  let selectedReportDay = window.AcademyCalendar.today();
  const reportCalendar = window.AcademyCalendar.mount($("reportCalendar"), {
    markerLabel: "有报货记录",
    loadMarked: archive.markedDays,
    select(day) {
      selectedReportDay = day;
      readReportDay();
    }
  });
  history.hidden = !archive.accountId();
  async function readReportDay() {
    const day = selectedReportDay;
    historyDay.querySelector("span").textContent = day;
    historyDay.setAttribute("aria-label", `选择营业日，当前 ${day}`);
    const status = $("report-history-status"), list = $("report-history-list");
    const request = ++historyRequest;
    const changedDay = lastReportDay !== day;
    lastReportDay = day;
    if (changedDay) {
      list.replaceChildren();
      status.textContent = "正在读取当天报货记录…";
    }
    try {
      const { reports, reason } = await archive.list(day);
      if (history.hidden || request !== historyRequest) return;
      const reasons = {
        offline: "当前处于离线状态。",
        not_deployed: "报货记录的服务器接口尚未部署。",
        unavailable: "暂时无法读取服务器报货记录。"
      };
      status.textContent = reason
        ? reasons[reason] + (reports.length ? "下方是当天的本机待同步记录。" : "当天没有本机待同步记录。")
        : reports.length ? `当天共 ${reports.length} 条记录` : "当天没有报货记录。";
      const open = new Set([...list.querySelectorAll("details[open]")].map(item => item.dataset.round));
      list.replaceChildren();
      for (const report of reports) {
        const item = document.createElement("details");
        item.dataset.round = report.round_id;
        item.open = open.has(report.round_id);
        const title = document.createElement("summary");
        const text = document.createElement("pre");
        title.textContent = `${report.business_date} · ${M.workflows[report.kind]?.title || "报货"} · ${report.actor_name}${report.pending ? " · 待同步" : ""}`;
        text.textContent = report.report_text;
        item.append(title, text);
        list.append(item);
      }
    } catch (error) { if (!history.hidden && request === historyRequest) status.textContent = error.message; }
  }
  historyDay.addEventListener("click", () => reportCalendar.open(selectedReportDay));
  function refreshReportDay() {
    if (history.hidden) return;
    clearTimeout(historyTimer);
    historyTimer = setTimeout(readReportDay, 120);
  }
  window.addEventListener("meat-archive-updated", event => {
    if (event.detail.day === selectedReportDay) refreshReportDay();
  });
  window.addEventListener("online", refreshReportDay);
  window.addEventListener("offline", refreshReportDay);
  if (!history.hidden) requestAnimationFrame(refreshReportDay);

  const catalogDialog = $("catalog-dialog"), catalogLists = $("catalog-lists"), catalogStatus = $("catalog-status");
  let pendingConfigs, pendingUnits, catalogFlight;
  const unitRefreshers = new Set();
  $("catalog-admin").hidden = !archive.isManager();

  function applyConfigs() {
    if ((!pendingConfigs && !pendingUnits) || editor.open || preview.open || reset.open) return;
    const next = pendingConfigs || configs, nextUnits = pendingUnits || unitConfig;
    pendingConfigs = pendingUnits = null;
    if (JSON.stringify(next) === JSON.stringify(configs) && JSON.stringify(nextUnits) === JSON.stringify(unitConfig)) return;
    if (Array.isArray(nextUnits?.units) && JSON.stringify(nextUnits) !== JSON.stringify(unitConfig)) {
      unitConfig = nextUnits;
      M.configureUnits(unitConfig.units);
      try { localStorage.setItem(unitKey, JSON.stringify(unitConfig)); } catch {}
      unitRefreshers.forEach(refresh => refresh());
    }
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
    catalogFlight = archive.catalog("read").then(({configs: next, unitConfig: nextUnits}) => {
      if (!next || typeof next !== "object" || Array.isArray(next)) throw Error("清单格式无效");
      pendingConfigs = next;
      if (Array.isArray(nextUnits?.units)) pendingUnits = nextUnits;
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
    if (![catalogKey, unitKey].includes(event.key) || !event.newValue || !archive.accountId() || catalogDialog.open) return;
    try {
      if (event.key === unitKey) pendingUnits = JSON.parse(event.newValue);
      else pendingConfigs = JSON.parse(event.newValue);
      applyConfigs();
    } catch {}
  });

  function drawCatalogItems(container, items, key, mode) {
    container.replaceChildren();
    const options = M.unitOptions();
    for (const [i, item] of items.entries()) {
      const row = document.createElement("div");
      const name = document.createElement("input"), unit = document.createElement("select"), remove = document.createElement("button");
      row.className = "catalog-row";
      name.value = item.name; name.maxLength = 40; name.className = "ao-field";
      unit.className = "ao-field";
      name.setAttribute("aria-label", `第 ${i + 1} 项名称`);
      name.oninput = () => { item.name = name.value; };
      const current = item.unitId ? options.find(option => option.id === item.unitId)
        : options.find(option => option.name === item.unit || option.legacy === item.unit);
      if (unitConfig && item.unit !== M.NO_UNIT) {
        item.unit = current?.name || M.NO_UNIT;
        item.unitId = current?.id;
      }
      showUnits(unit, item.unit, !unitConfig);
      unit.setAttribute("aria-label", `第 ${i + 1} 项默认单位`);
      unit.onchange = () => {
        item.unit = unit.value;
        item.unitId = options.find(option => option.name === unit.value)?.id;
      };
      remove.type = "button"; remove.className = "ao-button ao-button--quiet"; remove.textContent = "删除";
      remove.setAttribute("aria-label", `删除第 ${i + 1} 项`);
      remove.disabled = mode === "stock" && items.length === 1;
      remove.onclick = () => { items.splice(i, 1); drawCatalogItems(container, items, key, mode); };
      row.append(name, unit, remove);
      container.append(row);
    }
    const add = document.createElement("button");
    add.className = "ao-button ao-button--quiet"; add.type = "button"; add.textContent = "+ 新增品项";
    add.disabled = items.length >= 40;
    add.onclick = () => {
      items.push({ id: `${key}-${mode}-${crypto.randomUUID()}`, name: "", unit: M.NO_UNIT });
      drawCatalogItems(container, items, key, mode);
      container.querySelector(".catalog-row:last-of-type input")?.focus();
    };
    container.append(add);
  }
  function renderCatalogSection(key, workflow) {
    const draft = structuredClone(M.catalogFor(key));
    let revision = configs[key]?.revision || 0;
    const section = document.createElement("section");
    section.className = "catalog-workflow";
    section.dataset.catalogWorkflow = key;
    const heading = document.createElement("h3");
    heading.textContent = workflow.title;
    section.append(heading);
    const fields = document.createElement("fieldset");
    const drawers = [];
    for (const mode of workflow.compound ? ["stock", "orders"] : ["stock"]) {
      const group = document.createElement("section"), title = document.createElement("h4"), rows = document.createElement("div");
      title.textContent = mode === "stock" ? workflow.primary : key === "count" ? "明日订货" : "订货品项";
      const draw = () => drawCatalogItems(rows, draft[mode], key, mode);
      drawers.push(draw);
      draw();
      group.append(title, rows);
      fields.append(group);
    }
    unitRefreshers.add(() => drawers.forEach(draw => draw()));
    const footer = document.createElement("div"), status = document.createElement("p"), saveButton = document.createElement("button");
    footer.className = "catalog-workflow-footer";
    status.setAttribute("role", "status");
    saveButton.type = "button"; saveButton.className = "primary ao-primary"; saveButton.textContent = `保存${workflow.title}`;
    footer.append(saveButton, status);
    fields.append(footer);
    section.append(fields);
    saveButton.onclick = async () => {
      if (!archive.isManager()) return;
      for (const items of Object.values(draft)) {
        for (const item of items) item.name = item.name.trim();
        if (items.some(item => !item.name) ||
            new Set(items.map(item => item.name)).size !== items.length) {
          status.textContent = "请填写品项名称，同一段内名称不能重复。";
          return;
        }
      }
      fields.disabled = true;
      status.textContent = "正在保存…";
      try {
        const entry = await archive.catalog("save", { kind: key, revision, catalog: draft });
        revision = entry.revision;
        pendingConfigs = { ...(pendingConfigs || configs), [key]: entry };
        applyConfigs();
        status.textContent = "清单已保存。";
      } catch (error) { status.textContent = error.message; }
      finally { fields.disabled = false; }
    };
    return section;
  }
  function renderUnitSection() {
    const section = document.createElement("section"), heading = document.createElement("h3");
    section.className = "catalog-workflow";
    section.id = "catalog-units";
    heading.textContent = "单位管理";
    section.append(heading);
    if (!unitConfig) {
      const notice = document.createElement("p");
      notice.textContent = "服务器尚未提供单位配置。";
      section.append(notice);
      return section;
    }
    const units = structuredClone(unitConfig.units);
    let revision = unitConfig.revision;
    const fields = document.createElement("fieldset"), list = document.createElement("div");
    const footer = document.createElement("div"), status = document.createElement("p");
    const saveButton = document.createElement("button");
    footer.className = "catalog-workflow-footer";
    status.setAttribute("role", "status");
    saveButton.type = "button";
    saveButton.className = "primary ao-primary";
    saveButton.textContent = "保存单位";
    footer.append(saveButton, status);
    fields.append(list, footer);
    section.append(fields);
    function draw() {
      list.replaceChildren();
      units.forEach((unit, index) => {
        const row = document.createElement("div"), input = document.createElement("input"), remove = document.createElement("button");
        row.className = "catalog-row catalog-unit-row";
        input.className = "ao-field";
        input.value = unit.name;
        input.maxLength = 12;
        input.setAttribute("aria-label", `第 ${index + 1} 个单位`);
        input.oninput = () => { unit.name = input.value; };
        remove.type = "button";
        remove.className = "ao-button ao-button--quiet";
        remove.textContent = "删除";
        remove.setAttribute("aria-label", `删除第 ${index + 1} 个单位`);
        remove.disabled = units.length === 1;
        remove.onclick = () => { units.splice(index, 1); draw(); };
        row.append(input, remove);
        list.append(row);
      });
      const add = document.createElement("button");
      add.type = "button";
      add.className = "ao-button ao-button--quiet";
      add.textContent = "+ 新增单位";
      add.disabled = units.length >= 40;
      add.onclick = () => {
        units.push({ id: `unit-${crypto.randomUUID()}`, name: "" });
        draw();
        list.querySelector(".catalog-unit-row:last-of-type input")?.focus();
      };
      list.append(add);
    }
    saveButton.onclick = async () => {
      if (!archive.isManager()) return;
      units.forEach(unit => { unit.name = unit.name.trim(); });
      if (units.some(unit => !unit.name || unit.name === M.NO_UNIT || !M.validUnit(unit.name)) || new Set(units.map(unit => unit.name)).size !== units.length) {
        status.textContent = "单位名称需为 1–12 个字符，且不能重复或含空格。";
        return;
      }
      fields.disabled = true;
      status.textContent = "正在保存…";
      try {
        const savedUnits = await archive.catalog("save_units", { revision, units });
        revision = savedUnits.revision;
        pendingUnits = savedUnits;
        applyConfigs();
        draw();
        status.textContent = "单位已保存。";
      } catch (error) { status.textContent = error.message; }
      finally { fields.disabled = false; }
    };
    draw();
    return section;
  }
  $("catalog-admin").addEventListener("click", async () => {
    if (!archive.isManager()) return;
    unitRefreshers.clear();
    catalogLists.replaceChildren();
    catalogStatus.textContent = "正在读取清单…";
    catalogDialog.showModal();
    try {
      await readConfigs();
      if (!catalogDialog.open) return;
      catalogLists.replaceChildren(renderUnitSection(), ...Object.entries(M.workflows).map(([key, workflow]) => renderCatalogSection(key, workflow)));
      catalogStatus.textContent = "";
    } catch (error) { catalogStatus.textContent = error.message; }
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
