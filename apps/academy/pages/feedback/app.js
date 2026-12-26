(() => {
  "use strict";

  const FILE = "academy/daily-feedback.json";
  const CACHE_KEY = "academy-daily-feedback-cache-v1";
  const CATEGORIES = {
    service: "服务",
    product: "产品",
    environment: "环境",
    equipment: "设备",
    wish: "愿望",
    other: "其他"
  };
  const STATUSES = {
    open: "待处理",
    processing: "处理中",
    resolved: "已解决"
  };
  const state = {
    session: null,
    data: readCachedData(),
    filter: "pending",
    channel: null,
    editingId: null,
    saving: false
  };
  const $ = (selector) => document.querySelector(selector);
  const app = $("#feedback-app");
  const timeFormat = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  let hydrated = false;
  let writeGeneration = 0;
  let pullPromise = null;
  let pullAgain = false;

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]);
  }

  function normalizeData(raw, previous) {
    const items = [];
    const prior = previous?.items || [];
    let known;
    for (const item of Array.isArray(raw?.items) ? raw.items : []) {
      const id = String(item?.id || "");
      const title = String(item?.title || "").trim();
      const detail = String(item?.detail || "").trim();
      if (!id || !title || !detail) continue;
      const category = CATEGORIES[item.category] ? item.category : "other";
      const status = STATUSES[item.status] ? item.status : "open";
      const createdAt = Number(item.createdAt) || 0;
      const updatedAt = Number(item.updatedAt) || createdAt;
      const updatedBy = String(item.updatedBy || "");
      const authorId = String(item.createdBy?.id || "");
      const authorName = String(item.createdBy?.name || "未知用户");
      let old = prior[items.length];
      if (old?.id !== id && prior.length) {
        known ??= new Map(prior.map(entry => [entry.id, entry]));
        old = known.get(id);
      }
      if (old && old.title === title && old.detail === detail &&
          old.category === category && old.status === status && old.createdAt === createdAt &&
          old.updatedAt === updatedAt && old.updatedBy === updatedBy &&
          old.createdBy.id === authorId && old.createdBy.name === authorName) {
        items.push(old);
      } else {
        items.push({ id, title, detail, category, status, createdAt,
          createdBy: { id: authorId, name: authorName }, updatedAt, updatedBy });
      }
    }
    return { rev: Number(raw?.rev) || 0, updatedAt: Number(raw?.updatedAt) || 0, items };
  }

  function readCachedData() {
    try {
      return normalizeData(JSON.parse(localStorage.getItem(CACHE_KEY) || "null"));
    } catch (_) {
      return { rev: 0, updatedAt: 0, items: [] };
    }
  }

  function cacheData(snapshot) {
    try { localStorage.setItem(CACHE_KEY, snapshot ?? JSON.stringify(state.data)); } catch (_) { }
  }

  function isManager() {
    return Boolean(window.AcademyAuth?.isManager(state.session));
  }

  const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
  function localDateKey(timestamp = Date.now()) {
    return dayFormat.format(new Date(timestamp));
  }

  function canEdit(item, now = Date.now()) {
    const session = window.AcademyAuth?.session;
    return Boolean(hydrated && session?.id && session.id === state.session?.id &&
      item?.createdBy?.id === session.id && item.createdAt > 0 &&
      localDateKey(item.createdAt) === localDateKey(now));
  }

  function timeLabel(timestamp) {
    const value = Number(timestamp) || 0;
    if (!value) return "时间未知";
    const date = new Date(value);
    if (localDateKey(value) === localDateKey()) {
      return `今天 ${timeFormat.format(date)}`;
    }
    return dateFormat.format(date);
  }

  let sortedItems;
  function visibleItems() {
    const source = state.data.items;
    if (sortedItems?.source !== source) {
      const ordered = source.every((item, index) => !index || source[index - 1].createdAt >= item.createdAt);
      sortedItems = { source, items: ordered ? source : [...source].sort((a, b) => b.createdAt - a.createdAt) };
    }
    const items = sortedItems.items;
    if (state.filter === "pending") return items.filter((item) => item.status !== "resolved");
    if (state.filter === "resolved") return items.filter((item) => item.status === "resolved");
    return items;
  }

  const createdDays = new WeakMap();
  function renderOverview() {
    let today = 0, resolved = 0;
    for (const item of state.data.items) {
      let day = createdDays.get(item);
      if (!day) {
        day = localDateKey(item.createdAt);
        createdDays.set(item, day);
      }
      if (day === state.renderDay) today++;
      if (item.status === "resolved") resolved++;
    }
    $("#today-count").textContent = today;
    $("#pending-count").textContent = state.data.items.length - resolved;
    $("#resolved-count").textContent = resolved;
  }

  function managerActions(item) {
    if (!hydrated || !isManager()) return "";
    if (item.status === "open") return `<button class="ao-button ao-button--quiet" type="button" data-status-action="processing" data-id="${escapeHtml(item.id)}">开始处理</button>`;
    if (item.status === "processing") return `<button class="ao-button ao-button--quiet" type="button" data-status-action="resolved" data-id="${escapeHtml(item.id)}">标记解决</button>`;
    return `<button class="ao-button ao-button--quiet" type="button" data-status-action="open" data-id="${escapeHtml(item.id)}">重新打开</button>`;
  }

  function feedbackActions(item) {
    return `${canEdit(item) ? `<button class="ao-button ao-button--quiet" type="button" data-edit-id="${escapeHtml(item.id)}">编辑</button><button type="button" class="delete-feedback ao-button ao-button--danger" data-delete-id="${escapeHtml(item.id)}">删除</button>` : ""}${managerActions(item)}`;
  }

  const cards = new WeakMap();
  let displayed = [];
  function firstVisibleCard(list) {
    const children = list.children;
    let low = 0, high = children.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (children[middle].getBoundingClientRect().bottom > 0) high = middle;
      else low = middle + 1;
    }
    return children[low] || null;
  }

  function renderList() {
    const list = $("#feedback-list");
    const stable = window.AcademyStableView;
    const items = visibleItems();
    if (!items.length) {
      const message = state.filter === "resolved" ? "暂无已解决的问题" : state.filter === "pending" ? "暂无待处理问题" : "暂无反馈";
      displayed = [];
      stable.html(list, `<div class="empty-state"><strong>${message}</strong></div>`);
      return;
    }
    const context = {
      day: state.renderDay, manager: hydrated && isManager(),
      account: hydrated && window.AcademyAuth?.session?.id === state.session?.id ? state.session?.id : null
    };
    const rows = items.map(item => {
      const previous = cards.get(item);
      if (previous && previous.day === context.day && previous.manager === context.manager &&
          previous.account === context.account) return previous;
      const actions = feedbackActions(item);
      const content = previous?.day === context.day ? previous.content : `
      <article class="feedback-item status-${item.status}" data-sync-key="${escapeHtml(item.id)}">
        <header>
          <span class="category-label">${CATEGORIES[item.category]}</span>
          <span class="status-label">${STATUSES[item.status]}</span>
        </header>
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.detail)}</p>
        <footer>
          <span><b>${escapeHtml(item.createdBy.name)}</b> · ${escapeHtml(timeLabel(item.createdAt))}</span>
          `;
      const card = { ...context, id: item.id, item, actions, content, html: `${content}<div class="feedback-actions">${actions}</div>
        </footer>
      </article>` };
      cards.set(item, card);
      return card;
    });
    const aligned = list.children.length === displayed.length &&
      displayed.every((row, i) => list.children[i].dataset.syncKey === row.id);
    if (aligned && displayed.length && rows.length === displayed.length && rows.every((row, i) => row.id === displayed[i].id)) {
      const changed = [];
      for (let i = 0; i < rows.length; i++) {
        if (rows[i] !== displayed[i]) changed.push(i);
      }
      if (changed.length) {
        const template = document.createElement("template");
        stable.preserveScroll(list, () => {
          for (const index of changed) {
            const row = rows[index];
            const old = displayed[index];
            if (row.item === old.item && row.day === old.day) {
              if (row.actions !== old.actions) list.children[index].querySelector(".feedback-actions").innerHTML = row.actions;
              continue;
            }
            template.innerHTML = row.html;
            stable.patchRow(list.children[index], template.content.firstElementChild);
          }
        }, firstVisibleCard(list));
      }
      displayed = rows;
      return;
    }
    const unique = new Set(rows.map(row => row.id)).size === rows.length;
    if (!displayed.length || !aligned || !unique) {
      stable.html(list, rows.map(row => row.html).join(""));
    } else {
      updateList(list, rows, stable);
    }
    displayed = unique ? rows : [];
  }

  function updateList(list, rows, stable) {
    const existing = new Map(displayed.map((row, i) => [row.id, { row, node: list.children[i] }]));
    const retained = new Set(rows.map(row => row.id));
    const template = document.createElement("template");
    stable.preserveScroll(list, () => {
      // Each generated article has a leading whitespace node. Keep that pair
      // together so inserts and removals match the initial full render.
      for (const [id, { node }] of existing) {
        if (retained.has(id)) continue;
        if (node.previousSibling?.nodeType === Node.TEXT_NODE) node.previousSibling.remove();
        node.remove();
      }
      let cursor = list.firstChild;
      for (const row of rows) {
        const current = existing.get(row.id);
        if (!current) {
          template.innerHTML = row.html;
          list.insertBefore(template.content, cursor);
          continue;
        }
        const node = current.node;
        if (row !== current.row) {
          template.innerHTML = row.html;
          stable.patchRow(node, template.content.firstElementChild);
        }
        const leading = node.previousSibling;
        if (leading !== cursor) {
          if (leading?.nodeType === Node.TEXT_NODE) list.insertBefore(leading, cursor);
          list.insertBefore(node, cursor);
        }
        cursor = node.nextSibling;
      }
    }, firstVisibleCard(list));
  }

  function render() {
    state.renderDay = localDateKey();
    renderOverview();
    renderList();
    document.querySelectorAll("[data-filter]").forEach((button) => {
      const selected = button.dataset.filter === state.filter;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
  }

  function openCompose(id = null) {
    if (state.saving) return;
    const item = typeof id === "string" ? state.data.items.find(item => item.id === id) : null;
    if (typeof id === "string" && !canEdit(item)) return showToast("仅可编辑本人当天提交的反馈");
    state.editingId = item?.id || null;
    $("#feedback-form").reset();
    $("#compose-title").textContent = item ? "编辑反馈" : "反馈问题";
    $("#submit-feedback").textContent = item ? "保存修改" : "提交";
    if (item) {
      $("#feedback-title").value = item.title;
      $("#feedback-detail").value = item.detail;
      $("#feedback-category").value = item.category;
    }
    $("#compose-backdrop").hidden = false;
    $("#compose-sheet").hidden = false;
    document.body.style.overflow = "hidden";
    $("#feedback-title").focus();
  }

  function closeCompose() {
    if (state.saving) return;
    state.editingId = null;
    $("#compose-backdrop").hidden = true;
    $("#compose-sheet").hidden = true;
    document.body.style.overflow = "";
    $("#open-compose").focus();
  }

  async function readLatest() {
    // Edits replace the changed item and leave the previous snapshot intact.
    return state.data;
  }

  async function writeData(next, base, feedbackId) {
    writeGeneration++;
    const saved = await window.AcademyStore.putJSON(FILE, next, { base, returnSnapshot: true, feedbackId });
    state.data = next;
    cacheData(saved?.snapshot);
    // Broadcast/refresh follows the durable cloud acknowledgement, not enqueue.
  }

  async function submitFeedback() {
    if (!hydrated || state.saving) return;
    const title = $("#feedback-title").value.trim();
    const detail = $("#feedback-detail").value.trim();
    const category = $("#feedback-category").value;
    if (!title) return showToast("请填写问题标题");
    if (!detail) return showToast("请说明具体情况");
    const editingId = state.editingId;
    state.saving = true;
    const button = $("#submit-feedback");
    button.disabled = true;
    button.textContent = "提交中";
    try {
      const latest = await readLatest();
      const now = Date.now();
      const existing = editingId ? latest.items.find(item => item.id === editingId) : null;
      if (editingId && !canEdit(existing, now)) throw new Error("仅可编辑本人当天提交的反馈");
      if (!window.AcademyAuth?.session?.id || window.AcademyAuth.session.id !== state.session?.id) throw new Error("登录状态已变化，请重新登录");
      const item = {
        id: (crypto.randomUUID && crypto.randomUUID()) || `feedback-${now}-${Math.random().toString(36).slice(2)}`,
        title,
        detail,
        category: CATEGORIES[category] ? category : "other",
        status: "open",
        createdAt: now,
        createdBy: { id: state.session.id, name: state.session.name },
        updatedAt: now,
        updatedBy: state.session.id
      };
      const items = editingId ? latest.items.map(entry => entry.id === editingId
        ? { ...entry, title, detail, category: item.category, updatedAt: now, updatedBy: state.session.id } : entry)
        : [item, ...latest.items];
      await writeData({ rev: now, updatedAt: now, items }, latest, editingId || item.id);
      state.saving = false;
      closeCompose();
      if (!editingId) state.filter = "pending";
      render();
      $("#sync-status").textContent = "";
      showToast(editingId ? "修改已保存" : "反馈已保存");
    } catch (error) {
      showToast(`提交失败：${error?.message || "请检查网络"}`);
    } finally {
      state.saving = false;
      writeGeneration++;
      if (pullAgain) pullFeedback(true);
      button.disabled = false;
      button.textContent = state.editingId ? "保存修改" : "提交";
    }
  }

  async function deleteFeedback(id) {
    if (!hydrated || state.saving) return;
    const item = state.data.items.find(item => item.id === id);
    if (!canEdit(item)) return showToast("仅可删除本人当天提交的反馈");
    if (!window.confirm(`确定删除反馈“${item.title}”？删除后无法恢复。`)) return;
    state.saving = true;
    try {
      const latest = await readLatest();
      if (!canEdit(latest.items.find(item => item.id === id))) throw new Error("仅可删除本人当天提交的反馈");
      const now = Date.now();
      await writeData({ rev: now, updatedAt: now, items: latest.items.filter(item => item.id !== id) }, latest, id);
      render();
      showToast("反馈已删除");
    } catch (error) {
      showToast(`删除失败：${error?.message || "请检查网络"}`);
    } finally {
      state.saving = false;
      writeGeneration++;
      if (pullAgain) pullFeedback(true);
    }
  }

  async function updateStatus(id, status) {
    if (!hydrated || !isManager() || !STATUSES[status] || state.saving) return;
    state.saving = true;
    try {
      const latest = await readLatest();
      const now = Date.now();
      const items = latest.items.map((item) => item.id === id
        ? { ...item, status, updatedAt: now, updatedBy: state.session.id }
        : item);
      await writeData({ rev: now, updatedAt: now, items }, latest, id);
      render();
      showToast(`已改为“${STATUSES[status]}”`);
    } catch (error) {
      showToast(`更新失败：${error?.message || "请检查网络"}`);
    } finally {
      state.saving = false;
      writeGeneration++;
      if (pullAgain) pullFeedback(true);
    }
  }

  async function pullFeedback(silent = false) {
    if (state.saving) { pullAgain = true; return; }
    if (pullPromise) { pullAgain = true; return pullPromise; }
    pullPromise = (async () => {
      do {
        pullAgain = false;
        const generation = writeGeneration;
        try {
          const raw = await window.AcademyStore.getJSON(FILE);
          if (state.saving || generation !== writeGeneration) { pullAgain = true; continue; }
          let changed = false;
          if (raw) {
            const next = normalizeData(raw, state.data);
            const unchanged = next.rev === state.data.rev && next.updatedAt === state.data.updatedAt &&
              next.items.length === state.data.items.length && next.items.every((item, i) => item === state.data.items[i]);
            if ((!next.rev || next.rev >= state.data.rev) && !unchanged) {
              state.data = next;
              cacheData();
              changed = true;
            }
          }
          $("#sync-status").textContent = "";
          if (changed || state.renderDay !== localDateKey()) render();
        } catch (_) {
          if (!silent) $("#sync-status").textContent = "当前离线，显示上次同步的问题";
        }
      } while (pullAgain && !state.saving && !document.hidden);
    })();
    try { await pullPromise; } finally { pullPromise = null; }
  }

  let toastTimer = 0;
  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2200);
  }

  function bindEvents() {
    $("#open-compose").addEventListener("click", openCompose);
    $("#cancel-compose").addEventListener("click", closeCompose);
    $("#compose-backdrop").addEventListener("click", closeCompose);
    $("#submit-feedback").addEventListener("click", submitFeedback);
    $("#feedback-form").addEventListener("submit", (event) => { event.preventDefault(); submitFeedback(); });
    document.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => {
      state.filter = button.dataset.filter;
      render();
    }));
    $("#feedback-list").addEventListener("click", (event) => {
      const remove = event.target.closest("[data-delete-id]");
      if (remove) return deleteFeedback(remove.dataset.deleteId);
      const edit = event.target.closest("[data-edit-id]");
      if (edit) return openCompose(edit.dataset.editId);
      const button = event.target.closest("[data-status-action]");
      if (button) updateStatus(button.dataset.id, button.dataset.statusAction);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !$("#compose-sheet").hidden) closeCompose();
    });
  }

  async function boot() {
    bindEvents();
    try {
      const inheritedRuntime = window.FEEDBACK_USES_PARENT_RUNTIME === true;
      if (!inheritedRuntime) {
        await window.AcademyAuth.start();
        // Background account refresh is started by Auth.start().
      }
      state.session = window.AcademyAuth.session;
      if (!state.session) {
        app.innerHTML = `<div class="empty-state"><strong>请先登录</strong><span>返回 Auto Office 登录后即可反馈和查看问题。</span></div>`;
        return;
      }
      // Paint the lightweight cache before waiting for IndexedDB hydration.
      $("#submit-feedback").disabled = true;
      $("#sync-status").textContent = "";
      render();
      app.setAttribute("aria-busy", "false");
      const cached = await window.AcademyStore.getJSON(FILE, { cached: true });
      if (window.AcademyAuth.session?.id !== state.session.id) { location.reload(); return; }
      state.session = window.AcademyAuth.session;
      if (cached) state.data = normalizeData(cached, state.data);
      hydrated = true;
      $("#submit-feedback").disabled = false;
      render();
      state.channel = window.AcademyStore.channel("academy-feedback-live", {
        connected: () => pullFeedback(true),
        "feedback-version": (payload) => {
          if (Number(payload?.rev) > state.data.rev) pullFeedback(true);
        }
      });
      const poll = window.AcademyStore.poll(() => pullFeedback(true), { interval: () => state.channel?.connected ? 60000 : 5000 });
      if (!poll?.refresh) {
        window.addEventListener("online", () => pullFeedback(true));
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") pullFeedback(true);
        });
      }
      window.addEventListener("academy-data-updated", event => {
        const paths = event.detail?.paths;
        if (!Array.isArray(paths) || !paths.length || paths.includes(FILE)) pullFeedback(true);
      });
      const stopAuth = window.AcademyAuth.onChange((session) => {
        state.session = session;
        if (!session) location.reload();
        else render();
      });
      window.addEventListener("pagehide", event => { if (!event.persisted) { poll.stop(); stopAuth(); state.channel?.unsubscribe?.(); } });
      pullFeedback();
    } catch (error) {
      $("#sync-status").textContent = "暂时无法连接问题反馈服务";
      showToast(error?.message || "加载失败");
      app.setAttribute("aria-busy", "false");
    }
  }

  boot();
})();
