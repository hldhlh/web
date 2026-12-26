(() => {
  "use strict";

  const FILE = "academy/schedule.json";
  const CACHE_KEY = "academy-schedule-cache-v1";
  const SHIFTS = {
    morning: { label: "早班", short: "早" },
    middle: { label: "中班", short: "中" },
    evening: { label: "晚班", short: "晚" },
    full: { label: "全天", short: "全天" },
    off: { label: "休息", short: "休" }
  };
  const COLORS = ["#007aff", "#ff3b30", "#34c759", "#af52de", "#ff9500", "#00a7b5", "#5856d6", "#d14f86", "#5c6f82", "#8a6d3b"];
  const state = {
    session: null,
    people: [],
    data: readCachedData(),
    month: startOfMonth(new Date()),
    selected: dateKey(new Date()),
    filter: "all",
    channel: null,
    saving: false
  };

  const $ = (selector) => document.querySelector(selector);
  const app = $("#schedule-app");
  const wideDetails = window.matchMedia("(min-width: 960px)");
  let detailsWide = null;
  let pullPromise = null;
  let pullAgain = false;
  let writeGeneration = 0;

  function startOfMonth(value) {
    return new Date(value.getFullYear(), value.getMonth(), 1);
  }

  function dateKey(value) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }

  function parseDate(key) {
    const [year, month, day] = String(key).split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  const monthFormat = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
  const dayFormat = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" });

  function formatMonth(value) {
    return monthFormat.format(value);
  }

  function formatDay(value) {
    return dayFormat.format(value);
  }

  let indexedPeople, peopleById, colors;

  function indexPeople() {
    if (indexedPeople === state.people) return;
    peopleById = new Map();
    for (const person of state.people) {
      if (!peopleById.has(person.id)) peopleById.set(person.id, person);
    }
    const ids = [...new Set(state.people.map((person) => String(person.id)))].sort();
    const assigned = new Map(), used = new Set();
    for (const [position, personId] of ids.entries()) {
      let hash = 0;
      for (const char of personId) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0;
      let index = (hash >>> 0) % COLORS.length;
      if (used.size < COLORS.length) {
        while (used.has(index)) index = (index + 1) % COLORS.length;
        used.add(index);
        assigned.set(personId, COLORS[index]);
      } else {
        assigned.set(personId, `hsl(${Math.round((position * 137.508) % 360)} 65% 38%)`);
      }
    }
    colors = assigned;
    indexedPeople = state.people;
  }

  function personColor(id) {
    indexPeople();
    return colors.get(String(id)) || COLORS[0];
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[char]);
  }

  function normalizeData(raw, previous) {
    const assignments = {};
    if (raw?.assignments && typeof raw.assignments === "object") {
      Object.entries(raw.assignments).forEach(([key, list]) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !Array.isArray(list)) return;
        const old = previous?.assignments[key];
        if (old && old.length === list.length && list.every((item, index) =>
          item?.userId && old[index].userId === String(item.userId) && old[index].shift === item.shift &&
          old[index].updatedAt === (Number(item.updatedAt) || 0) && old[index].updatedBy === String(item.updatedBy || "")
        )) {
          assignments[key] = old;
          return;
        }
        assignments[key] = list.filter((item) => item?.userId && SHIFTS[item.shift]).map((item) => ({
          userId: String(item.userId),
          shift: item.shift,
          updatedAt: Number(item.updatedAt) || 0,
          updatedBy: String(item.updatedBy || "")
        }));
      });
    }
    const rev = Number(raw?.rev) || 0;
    const updatedAt = Number(raw?.updatedAt) || 0;
    if (previous && previous.rev === rev && previous.updatedAt === updatedAt) {
      const keys = Object.keys(assignments);
      if (keys.length === Object.keys(previous.assignments).length &&
          keys.every(key => assignments[key] === previous.assignments[key])) return previous;
    }
    return { rev, updatedAt, assignments };
  }

  function readCachedData() {
    try {
      return normalizeData(JSON.parse(localStorage.getItem(CACHE_KEY) || "null"));
    } catch (_) {
      return { rev: 0, updatedAt: 0, assignments: {} };
    }
  }

  function writeCachedData(data, snapshot) {
    try {
      localStorage.setItem(CACHE_KEY, snapshot ?? JSON.stringify(data));
    } catch (_) { }
  }

  function isManager() {
    return Boolean(window.AcademyAuth?.isManager(state.session));
  }

  function activeAssignments(key) {
    indexPeople();
    const list = state.data.assignments[key] || [];
    if (state.filter === "mine") {
      const id = state.session?.id;
      return peopleById.has(id) ? list.filter(item => item.userId === id) : [];
    }
    if (state.filter === "off") return list.filter(item => item.shift === "off" && peopleById.has(item.userId));
    return list.filter(item => peopleById.has(item.userId));
  }

  function personById(id) {
    indexPeople();
    return peopleById.get(id);
  }

  function renderHeader() {
    const manager = isManager();
    $("#edit-day").hidden = !manager;
    $("#month-title").textContent = formatMonth(state.month);
  }

  let lastSummary;
  function renderSummary() {
    if (lastSummary?.month === state.month && lastSummary.data === state.data) return;
    const prefix = `${state.month.getFullYear()}-${String(state.month.getMonth() + 1).padStart(2, "0")}-`;
    const people = new Set();
    let shifts = 0, offCount = 0;
    for (let day = 1; day <= 31; day++) {
      const list = state.data.assignments[prefix + String(day).padStart(2, "0")];
      if (!list) continue;
      shifts += list.length;
      for (const item of list) {
        people.add(item.userId);
        if (item.shift === "off") offCount++;
      }
    }
    const summary = $("#schedule-summary");
    const html = `
      <span class="summary-item"><strong>${people.size}</strong> 人已有安排</span>
      <span class="summary-item"><strong>${shifts}</strong> 条班次</span>
      <span class="summary-item"><strong>${offCount}</strong> 个休息日</span>`;
    if (summary.innerHTML !== html) summary.innerHTML = html;
    lastSummary = { month: state.month, data: state.data };
  }

  let calendar;
  function renderCalendar() {
    const year = state.month.getFullYear();
    const month = state.month.getMonth();
    const offset = (new Date(year, month, 1).getDay() + 6) % 7;
    const first = new Date(year, month, 1 - offset);
    const today = dateKey(new Date());
    const grid = $("#calendar-grid");
    const wide = wideDetails.matches;
    const open = !$("#day-popover").hidden;
    const sameGrid = calendar?.month === state.month && calendar.wide === wide && grid.children.length === 42;
    const reuse = sameGrid && calendar.people === state.people &&
      calendar.filter === state.filter && calendar.account === state.session?.id &&
      calendar.today === today && calendar.selected === state.selected && calendar.open === open;
    const cells = [], visibleIds = new Set();
    for (let index = 0; index < 42; index += 1) {
      let day = calendar?.month === state.month ? calendar.cells[index].day : null;
      if (!day) {
        const date = new Date(first);
        date.setDate(first.getDate() + index);
        day = { key: dateKey(date), number: date.getDate(), outside: date.getMonth() !== month, label: formatDay(date) };
      }
      const key = day.key;
      const source = state.data.assignments[key];
      const previous = reuse && calendar.cells[index];
      if (previous && previous.source === source) {
        cells.push(previous);
        for (const id of previous.ids) visibleIds.add(id);
        continue;
      }
      const assignments = activeAssignments(key);
      const ids = assignments.map(item => item.userId);
      for (const id of ids) visibleIds.add(id);
      const eventRows = assignments.slice(0, 3).map((assignment) => {
        const person = personById(assignment.userId);
        if (!person) return "";
        const shift = SHIFTS[assignment.shift];
        return `<span class="calendar-event" style="--person-color:${personColor(person.id)}"><i></i><span>${escapeHtml(person.name)} · ${shift.short}</span></span>`;
      }).join("");
      const label = `${day.label}，${assignments.length ? `${assignments.length}项安排` : "暂无安排"}`;
      cells.push({ day, source, ids, label, eventRows, html: `
        <button class="calendar-day ${day.outside ? "outside" : ""} ${key === today ? "today" : ""} ${key === state.selected ? "selected" : ""}"
          type="button" role="gridcell" data-date="${key}" aria-label="${escapeHtml(label)}" aria-selected="${key === state.selected}" aria-controls="day-popover" ${wide ? "" : `aria-haspopup="dialog" aria-expanded="${open && key === state.selected}"`}>
          <span class="day-number">${day.number}</span>
          <span class="calendar-events">${eventRows}</span>
          ${assignments.length > 1 ? `<span class="more-events">+${assignments.length - 1}</span>` : ""}
        </button>` });
    }
    const stable = window.AcademyStableView;
    if (!sameGrid) {
      stable.html(grid, cells.map(cell => cell.html).join(""));
    } else if (cells.some((cell, i) => cell !== calendar.cells[i])) {
      stable.preserveScroll(grid, () => {
        cells.forEach((cell, index) => {
          const previous = calendar.cells[index];
          if (cell === previous) return;
          const button = grid.children[index];
          const selected = cell.day.key === state.selected;
          button.classList.toggle("today", cell.day.key === today);
          button.classList.toggle("selected", selected);
          if (button.getAttribute("aria-selected") !== String(selected)) button.setAttribute("aria-selected", String(selected));
          if (!wide && button.getAttribute("aria-expanded") !== String(open && selected)) {
            button.setAttribute("aria-expanded", String(open && selected));
          }
          if (cell.label !== previous.label) button.setAttribute("aria-label", cell.label);
          if (cell.eventRows !== previous.eventRows) button.querySelector(".calendar-events").innerHTML = cell.eventRows;
          if (cell.ids.length !== previous.ids.length) {
            const more = button.querySelector(".more-events");
            if (cell.ids.length <= 1) more?.remove();
            else if (more) more.textContent = `+${cell.ids.length - 1}`;
            else button.insertAdjacentHTML("beforeend", `<span class="more-events">+${cell.ids.length - 1}</span>`);
          }
        });
      });
    }
    if (!reuse || visibleIds.size !== calendar.visibleIds.size || [...visibleIds].some(id => !calendar.visibleIds.has(id))) {
      renderLegend(visibleIds);
    }
    calendar = {
      month: state.month, people: state.people, filter: state.filter, account: state.session?.id,
      today, selected: state.selected, wide, open, cells, visibleIds
    };
  }

  function renderLegend(visibleIds) {
    const assigned = state.people.filter((person) => visibleIds.has(person.id));
    const legend = $("#schedule-legend");
    legend.hidden = assigned.length === 0;
    // With no cached schedule, let the verified roster size the hidden
    // placeholder using the same wrapping as the real legend.
    const waiting = legend.hidden && app.hasAttribute("data-loading") && !state.data.rev &&
      !Object.keys(state.data.assignments).length;
    const people = waiting ? state.people : assigned;
    window.AcademyStableView.html(legend, people.length ? `<span class="schedule-legend__title">排班人员</span><div class="schedule-legend__items">${people.map((person) => `<span class="schedule-legend__item"><i aria-hidden="true" style="--person-color:${personColor(person.id)}"></i><span>${escapeHtml(person.name)}</span></span>`).join("")}</div>` : "");
  }

  function renderSelectedDay() {
    const date = parseDate(state.selected);
    const assignments = activeAssignments(state.selected);
    $("#selected-day-title").textContent = formatDay(date);
    $("#editor-title").textContent = formatDay(date);
    $("#selected-day-count").textContent = assignments.length ? `${assignments.length} 人` : "";
    $("#selected-day-count").hidden = !assignments.length;
    if (!assignments.length) {
      const message = state.filter === "mine" ? "当天没有你的排班" : state.filter === "off" ? "当天没有休息安排" : "当天暂无排班";
      window.AcademyStableView.html($("#day-schedule"), `<div class="empty-state">${message}</div>`);
      return;
    }
    window.AcademyStableView.html($("#day-schedule"), assignments.map((assignment) => {
      const person = personById(assignment.userId);
      if (!person) return "";
      const shift = SHIFTS[assignment.shift];
      return `<article class="schedule-person" data-sync-key="${escapeHtml(person.id)}" style="--person-color:${personColor(person.id)}">
        <span class="person-avatar">${escapeHtml(person.name.slice(0, 1))}</span>
        <span class="person-copy"><strong>${escapeHtml(person.name)}</strong></span>
        <span class="shift-badge ${assignment.shift === "off" ? "off" : ""}">${shift.label}</span>
      </article>`;
    }).join(""));
  }

  function render() {
    syncDetailsMode();
    state.renderDay = new Date().toDateString();
    renderHeader();
    renderSummary();
    renderCalendar();
    renderSelectedDay();
    document.querySelectorAll("[data-filter]").forEach((button) => {
      button.classList.toggle("active", button.dataset.filter === state.filter);
      button.setAttribute("aria-pressed", String(button.dataset.filter === state.filter));
    });
    placeDayPopover();
  }

  function syncDetailsMode() {
    const popover = $("#day-popover");
    const wide = wideDetails.matches;
    if (detailsWide === wide) return;
    detailsWide = wide;
    popover.hidden = !wide;
    popover.setAttribute("role", wide ? "region" : "dialog");
    $("#close-day-popover").hidden = wide;
    for (const property of ["width", "maxHeight", "left", "top"]) popover.style[property] = "";
  }

  function placeDayPopover() {
    const popover = $("#day-popover");
    if (popover.hidden || wideDetails.matches) return;
    const anchor = $("#calendar-grid").querySelector(`[data-date="${state.selected}"]`);
    if (!anchor) return closeDayPopover();
    const rect = anchor.getBoundingClientRect();
    const gap = 8, edge = 12;
    const width = Math.min(320, window.innerWidth - edge * 2);
    popover.style.width = `${width}px`;
    popover.style.maxHeight = `${Math.max(120, window.innerHeight - edge * 2)}px`;
    const height = popover.offsetHeight;
    const below = window.innerHeight - rect.bottom - gap - edge;
    const above = rect.top - gap - edge;
    const top = below >= height || below >= above ? rect.bottom + gap : rect.top - height - gap;
    popover.style.left = `${Math.max(edge, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - edge))}px`;
    popover.style.top = `${Math.max(edge, Math.min(top, window.innerHeight - height - edge))}px`;
  }

  function closeDayPopover(restoreFocus = false) {
    const popover = $("#day-popover");
    if (popover.hidden || wideDetails.matches) return;
    popover.hidden = true;
    const anchor = $("#calendar-grid").querySelector(`[data-date="${state.selected}"]`);
    anchor?.setAttribute("aria-expanded", "false");
    if (restoreFocus) anchor?.focus();
  }

  let editorPeople;
  function openEditor() {
    if (!isManager()) return showToast("只有店长可以编辑排班");
    closeDayPopover();
    // Refreshes replace the snapshot. Keep the version the editor opened on.
    state.editBase = state.data;
    state.editDay = state.selected;
    const current = new Map((state.data.assignments[state.selected] || []).map((item) => [item.userId, item.shift]));
    const editor = $("#people-editor");
    if (editorPeople !== state.people) {
      const options = Object.entries(SHIFTS).map(([value, shift]) => `<option value="${value}">${shift.label}</option>`).join("");
      editor.innerHTML = state.people.map((person) => `
      <label class="person-editor-row" style="--person-color:${personColor(person.id)}">
        <span class="person-avatar">${escapeHtml(person.name.slice(0, 1))}</span>
        <span><strong>${escapeHtml(person.name)}</strong><small>${person.role === "manager" ? "店长" : "员工"}</small></span>
        <select data-user-id="${escapeHtml(person.id)}" aria-label="${escapeHtml(person.name)}的班次">
          <option value="">未安排</option>
          ${options}
        </select>
      </label>`).join("");
      editorPeople = state.people;
    }
    for (const select of editor.querySelectorAll("select")) {
      select.value = current.get(select.dataset.userId) || "";
    }
    $("#editor-backdrop").hidden = false;
    $("#editor-sheet").hidden = false;
    document.body.style.overflow = "hidden";
    $("#cancel-edit").focus();
  }

  function closeEditor() {
    $("#editor-backdrop").hidden = true;
    $("#editor-sheet").hidden = true;
    document.body.style.overflow = "";
    $("#edit-day").focus();
  }

  async function saveEditor() {
    if (!isManager() || state.saving) return;
    state.saving = true;
    writeGeneration++;
    const saveButton = $("#save-edit");
    saveButton.disabled = true;
    saveButton.textContent = "保存中";
    try {
      const latest = state.editBase || state.data;
      const now = Date.now();
      const list = Array.from(document.querySelectorAll("#people-editor select"))
        .filter((select) => SHIFTS[select.value])
        .map((select) => ({ userId: select.dataset.userId, shift: select.value, updatedAt: now, updatedBy: state.session.id }));
      const assignments = { ...latest.assignments };
      if (list.length) assignments[state.editDay] = list;
      else delete assignments[state.editDay];
      const next = { rev: now, updatedAt: now, assignments };
      const saved = await window.AcademyStore.putJSON(FILE, next, { base: latest, returnSnapshot: true, scheduleDay: state.editDay });
      state.data = next;
      writeCachedData(state.data, saved?.snapshot);
      state.channel?.send({ type: "broadcast", event: "schedule-version", payload: { rev: now } });
      $("#sync-status").textContent = "已存本机，正在同步";
      closeEditor();
      render();
      showToast("排班已存本机，后台同步中");
    } catch (error) {
      showToast(`保存失败：${error?.message || "请检查网络"}`);
    } finally {
      state.saving = false;
      if (pullAgain) pullSchedule(true);
      saveButton.disabled = false;
      saveButton.textContent = "保存";
    }
  }

  let toastTimer = 0;
  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2200);
  }

  async function pullSchedule(silent = false) {
    if (state.saving || pullPromise) {
      pullAgain = true;
      return pullPromise;
    }
    pullPromise = (async () => {
      // Collapse notifications delivered in the same event turn before the
      // request starts. Only later events require another network read.
      await Promise.resolve();
      if (state.saving) {
        pullAgain = true;
        return;
      }
      do {
        pullAgain = false;
        const generation = writeGeneration;
        try {
          const raw = await window.AcademyStore.getJSON(FILE);
          if (state.saving || writeGeneration !== generation) {
            pullAgain = true;
            continue;
          }
          let changed = false;
          if (raw) {
            const next = normalizeData(raw, state.data);
            if (next !== state.data && (!next.rev || next.rev >= state.data.rev)) {
              state.data = next;
              writeCachedData(state.data);
              changed = true;
            }
          }
          $("#sync-status").textContent = "";
          if (changed || state.renderDay !== new Date().toDateString()) render();
        } catch (_) {
          if (!silent) $("#sync-status").textContent = "当前离线，显示上次读取的排班";
        }
      } while (pullAgain && !state.saving);
    })();
    try { await pullPromise; } finally { pullPromise = null; }
  }

  function bindEvents() {
    $("#previous-month").addEventListener("click", () => {
      closeDayPopover();
      state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1);
      state.selected = dateKey(state.month);
      render();
    });
    $("#next-month").addEventListener("click", () => {
      closeDayPopover();
      state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1);
      state.selected = dateKey(state.month);
      render();
    });
    $("#month-title").addEventListener("click", () => {
      closeDayPopover();
      state.month = startOfMonth(new Date());
      state.selected = dateKey(new Date());
      render();
    });
    $("#calendar-grid").addEventListener("click", (event) => {
      const day = event.target.closest("[data-date]");
      if (!day) return;
      const previous = state.selected;
      state.selected = day.dataset.date;
      const selectedDate = parseDate(state.selected);
      const monthChanged = selectedDate.getMonth() !== state.month.getMonth() || selectedDate.getFullYear() !== state.month.getFullYear();
      if (monthChanged) state.month = startOfMonth(selectedDate);
      $("#day-popover").hidden = false;
      if (monthChanged || detailsWide !== wideDetails.matches || state.renderDay !== new Date().toDateString()) {
        render();
      } else {
        const oldDay = $("#calendar-grid").querySelector(`[data-date="${previous}"]`);
        if (oldDay && oldDay !== day) {
          oldDay.classList.remove("selected");
          oldDay.setAttribute("aria-selected", "false");
          if (!detailsWide) oldDay.setAttribute("aria-expanded", "false");
        }
        day.classList.add("selected");
        day.setAttribute("aria-selected", "true");
        if (!detailsWide) day.setAttribute("aria-expanded", "true");
        renderSelectedDay();
        placeDayPopover();
      }
      if (event.detail === 0 && !wideDetails.matches) $("#close-day-popover").focus({ preventScroll: true });
      else if (event.detail === 0) $("#calendar-grid").querySelector(`[data-date="${state.selected}"]`)?.focus({ preventScroll: true });
    });
    document.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => {
      state.filter = button.dataset.filter;
      render();
    }));
    $("#close-day-popover").addEventListener("click", () => closeDayPopover(true));
    document.addEventListener("click", (event) => {
      const path = event.composedPath();
      if (!path.includes($("#day-popover")) && !path.includes($("#calendar-grid"))) closeDayPopover();
    });
    window.addEventListener("resize", () => {
      if (detailsWide !== wideDetails.matches) render();
      else placeDayPopover();
    });
    window.addEventListener("scroll", placeDayPopover, { passive: true });
    $("#edit-day").addEventListener("click", openEditor);
    $("#cancel-edit").addEventListener("click", closeEditor);
    $("#editor-backdrop").addEventListener("click", closeEditor);
    $("#save-edit").addEventListener("click", saveEditor);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !$("#editor-sheet").hidden) closeEditor();
      else if (event.key === "Escape") closeDayPopover(true);
    });
  }

  function refreshPeople() {
    const next = window.AcademyAuth.list().filter(person => person.access !== "blocked");
    if (next.length === state.people.length && next.every((person, i) => person === state.people[i])) return false;
    state.people = next;
    return true;
  }

  async function boot() {
    bindEvents();
    try {
      const inheritedRuntime = window.SCHEDULE_USES_PARENT_RUNTIME === true;
      if (!inheritedRuntime) {
        await window.AcademyAuth.start({ waitForPeople: false });
      }
      state.session = window.AcademyAuth.session;
      if (!state.session) {
        app.innerHTML = `<div class="empty-state">请先返回 Auto Office 登录，再打开排班。</div>`;
        return;
      }
      refreshPeople();
      const cacheRead = window.AcademyStore.getJSON(FILE, { cached: true });
      // Show the saved calendar while IndexedDB loads, but wait for it before editing.
      const preview = state.data.rev && state.people.length;
      if (preview) {
        $("#edit-day").disabled = true;
        $("#sync-status").textContent = "已显示上次排班，正在同步…";
        render();
      }
      const cached = await cacheRead;
      if (window.AcademyAuth.session?.id !== state.session.id) {
        location.reload();
        return;
      }
      const sessionChanged = state.session !== window.AcademyAuth.session;
      state.session = window.AcademyAuth.session;
      const peopleChanged = refreshPeople();
      const previous = state.data;
      if (cached) state.data = normalizeData(cached, state.data);
      $("#edit-day").disabled = false;
      $("#sync-status").textContent = state.data.rev ? "已显示上次排班，正在同步…" : "正在同步最新排班…";
      if (!preview || sessionChanged || peopleChanged || previous !== state.data || state.renderDay !== new Date().toDateString()) render();
      app.setAttribute("aria-busy", "false");
      state.channel = window.AcademyStore.channel("academy-schedule-live", {
        connected: () => pullSchedule(true),
        "schedule-version": (payload) => {
          if (Number(payload?.rev) > state.data.rev) pullSchedule(true);
        }
      });
      const auth = window.AcademyAuth;
      const people = inheritedRuntime || !auth.secure
        ? (auth.ensurePeople ? auth.ensurePeople() : auth.pull()) : auth.peoplePending;
      const peopleRefresh = people?.then(() => {
        if (refreshPeople()) render();
      }).catch(() => {});
      await Promise.all([pullSchedule(), peopleRefresh]);
      const poll = window.AcademyStore.poll(() => pullSchedule(true), { interval: () => state.channel?.connected ? 60000 : 5000 });
      window.addEventListener("academy-data-updated", event => {
        const paths = event.detail?.paths;
        if (!Array.isArray(paths) || !paths.length || paths.includes(FILE)) pullSchedule(true);
      });
      if (!poll?.refresh) {
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") pullSchedule(true);
        });
      }
      const stopAuth = window.AcademyAuth.onChange((session) => {
        state.session = session;
        if (!session) location.reload();
        else render();
      });
      window.addEventListener("pagehide", event => { if (!event.persisted) { poll.stop(); stopAuth(); state.channel?.unsubscribe?.(); } });
    } catch (error) {
      $("#sync-status").textContent = "暂时无法连接排班服务";
      showToast(error?.message || "加载失败");
      app.setAttribute("aria-busy", "false");
    } finally {
      app.removeAttribute("data-loading");
      const legend = $("#schedule-legend");
      if (legend?.hidden) legend.replaceChildren();
      if (legend && state.session && !$("#sync-status").textContent) {
        requestAnimationFrame(() => {
          if (!legend.isConnected || state.filter !== "all") return;
          const height = legend.hidden ? 0 : legend.getBoundingClientRect().height + parseFloat(getComputedStyle(legend).marginTop);
          try {
            sessionStorage.setItem("academy-schedule-legend-size", JSON.stringify({
              width: innerWidth, month: state.month.getFullYear() * 12 + state.month.getMonth(), height
            }));
          } catch (_) { }
        });
      }
    }
  }

  boot();
})();
