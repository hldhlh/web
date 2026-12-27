(() => {
  "use strict";
  const formatter = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
  const today = () => formatter.format(new Date());
  const asDate = day => new Date(day + "T00:00:00Z");
  const iso = date => date.toISOString().slice(0, 10);
  function shift(date, offset) {
    const result = new Date(date);
    result.setUTCDate(result.getUTCDate() + offset);
    return result;
  }

  function mount(dialog, { markerLabel, marked, loadMarked, select, clear }) {
    const titleId = dialog.id + "Title";
    const prefix = dialog.id === "orderCalendar" ? "calendar" : dialog.id;
    dialog.setAttribute("aria-labelledby", titleId);
    dialog.innerHTML = `
      <header><h2 id="${titleId}">选择日期</h2><button type="button" id="${prefix}Close" aria-label="关闭日历">×</button></header>
      <div class="order-calendar-navigation">
        <button type="button" id="${prefix}Previous" aria-label="上个月">‹</button>
        <input type="number" id="${prefix}Year" min="1000" max="9999" aria-label="年份">
        <select id="${prefix}Month" aria-label="月份"></select>
        <button type="button" id="${prefix}Next" aria-label="下个月">›</button>
      </div>
      <div class="order-calendar-week" aria-hidden="true"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
      <div class="order-calendar-days" id="${prefix}Days"></div>
      <footer><span class="order-calendar-legend"></span><button type="button" id="${prefix}Clear"${clear ? "" : " hidden"}>清除</button><button type="button" id="${prefix}Today">今天</button></footer>`;
    dialog.querySelector(".order-calendar-legend").textContent = markerLabel;
    const find = suffix => dialog.querySelector("#" + prefix + suffix);
    const days = find("Days"), monthInput = find("Month"), yearInput = find("Year");
    for (let i = 0; i < 12; i++) monthInput.add(new Option(`${i + 1}月`, String(i)));
    let month, selected, dates = new Set(), request = 0;
    const buttonFor = day => days.querySelector(`[data-date="${day}"]`);

    function updateMarkers() {
      for (const button of days.children) {
        const date = button.dataset.date, hasData = dates.has(date);
        button.classList.toggle("has-data-dot", hasData);
        button.setAttribute("aria-label", hasData ? `${date}，${markerLabel}` : date);
      }
    }
    function render() {
      const y = month.getUTCFullYear(), m = month.getUTCMonth();
      yearInput.value = y;
      monthInput.value = m;
      const first = shift(month, -((month.getUTCDay() + 6) % 7));
      const fragment = document.createDocumentFragment(), current = today();
      for (let i = 0; i < 42; i++) {
        const day = shift(first, i), date = iso(day);
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.date = date;
        button.textContent = day.getUTCDate();
        button.classList.toggle("is-other-month", day.getUTCMonth() !== m);
        button.setAttribute("aria-pressed", String(date === selected));
        if (date === current) button.setAttribute("aria-current", "date");
        fragment.append(button);
      }
      days.replaceChildren(fragment);
      const ticket = ++request;
      dates = marked?.() || new Set();
      updateMarkers();
      Promise.resolve(loadMarked?.(iso(first), iso(shift(first, 41)))).then(result => {
        if (!dialog.open || ticket !== request) return;
        dates = result || marked?.() || dates;
        updateMarkers();
      }).catch(() => {});
    }
    function moveMonth(offset) {
      const next = new Date(month);
      next.setUTCMonth(next.getUTCMonth() + offset);
      if (next.getUTCFullYear() >= 1000 && next.getUTCFullYear() <= 9999) month = next;
      render();
    }
    function choose(date) {
      dialog.close();
      select(date);
    }
    find("Previous").onclick = () => moveMonth(-1);
    find("Next").onclick = () => moveMonth(1);
    monthInput.onchange = () => moveMonth(Number(monthInput.value) - month.getUTCMonth());
    yearInput.onchange = () => {
      if (yearInput.value && yearInput.validity.valid) month.setUTCFullYear(Number(yearInput.value));
      render();
    };
    days.onclick = event => {
      const date = event.target.closest("[data-date]")?.dataset.date;
      if (date) choose(date);
    };
    days.onkeydown = event => {
      const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      if (!offset || !event.target.dataset.date) return;
      event.preventDefault();
      const next = shift(asDate(event.target.dataset.date), offset);
      let button = buttonFor(iso(next));
      if (!button && next.getUTCFullYear() >= 1000 && next.getUTCFullYear() <= 9999) {
        month = next;
        month.setUTCDate(1);
        render();
        button = buttonFor(iso(next));
      }
      button?.focus();
    };
    find("Close").onclick = () => dialog.close();
    find("Today").onclick = () => choose(today());
    find("Clear").onclick = () => { dialog.close(); clear?.(); };
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
    return {
      open(day, selection = day) {
        selected = selection;
        month = asDate(day);
        month.setUTCDate(1);
        dialog.showModal();
        render();
        buttonFor(day)?.focus();
      },
      refresh() {
        if (!dialog.open) return;
        dates = marked?.() || dates;
        updateMarkers();
      }
    };
  }
  window.AcademyCalendar = { mount, today };
})();
