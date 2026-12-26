(async () => {
  const $ = (s) => document.querySelector(s),
    create = (tag, text = "") => {
      const e = document.createElement(tag);
      e.textContent = text;
      return e;
    };
  const ui = $("main"),
    notice = $("#sync-status"),
    paper = $("#paper"),
    dialog = $("dialog"),
    fields = $("#fields"),
    status = $("#status"),
    nav = $("nav"),
    viewport = $("#viewport"),
    auth = AcademyAuth;
  let book,
    state,
    idx = 1,
    channel,
    poll,
    active = true,
    editable = false,
    busy = false,
    refreshing = false,
    queued = false,
    layout,
    overflow = [];
  const names = () =>
    book.names.concat((state.data.copies || []).map((c) => c.name));
  const source = (index = idx) => state.data.copies?.[index - book.names.length]?.src ?? index;
  const allowed = () => auth.secure && auth.canShortcut(auth.session, "sop");
  const canEdit = () => auth.isManager(auth.session);
  const canExport = () => active && allowed() && auth.isManager(auth.session);
  function stop() {
    active = false;
    channel?.unsubscribe();
    poll?.stop();
    dialog.close();
    fields.replaceChildren();
    paper.replaceChildren();
    nav.replaceChildren();
    ui.hidden = true;
    notice.hidden = false;
    notice.textContent = "请从 Auto Office 登录，并联系店长开通产品 SOP 权限。";
    book = state = layout = null;
  }
  function error(e) {
    if (e.message === "denied") return stop();
    const message =
      e.message === "conflict"
        ? "其他人已更新，请取消后核对新版再编辑。"
        : e.message || "操作失败，请重试";
    if (dialog.open) $("#warning").textContent = message;
    else status.textContent = message;
  }
  function syncStatus() {
    status.textContent =
      (canEdit() ? "" : "只读 · ") +
      (channel?.connected ? "实时同步" : "定时同步") + " · 版本 " + state.rev;
  }
  async function refresh() {
    if (!active) return;
    if (refreshing || busy || dialog.open) {
      queued = true;
      return;
    }
    refreshing = true;
    queued = false;
    try {
      const next = await sopRequest("read", { base: state.rev });
      if (!active) return;
      if (busy || dialog.open) {
        queued = true;
        return;
      }
      if (next.data && next.rev > state.rev) {
        state = next;
        render();
      }
      syncStatus();
    } catch (e) {
      error(e);
    } finally {
      refreshing = false;
      if (queued && !busy && !dialog.open) refresh();
    }
  }
  async function save(data) {
    if (new Blob([JSON.stringify(data)]).size > 8000000)
      throw Error("图片总量过大，请减少图片");
    const { rev } = await sopRequest("save", { base: state.rev, data });
    if (!active) return;
    state = { rev, data };
    render();
    syncStatus();
  }
  function modal(title, label, submit) {
    fields.replaceChildren();
    $("h2").textContent = title;
    const warning = create("p");
    warning.id = "warning";
    warning.role = "alert";
    fields.append(warning);
    $("#ok").textContent = label;
    $("#ok").hidden = !label;
    $("form").onsubmit = async (e) => {
      e.preventDefault();
      if (busy || !label) return;
      busy = true;
      $("#ok").disabled = $("#cancel").disabled = true;
      try {
        await submit();
        dialog.close();
      } catch (e) {
        error(e);
        queued = true;
      } finally {
        busy = false;
        $("#ok").disabled = $("#cancel").disabled = false;
      }
    };
    if (!dialog.open) dialog.showModal();
  }
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  $("#cancel").onclick = () => {
    if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
  };
  dialog.onclose = () => {
    if (queued) refresh();
  };
  function directory() {
    nav.replaceChildren();
    const query = $("input").value.trim().toLowerCase();
    names().forEach((name, i) => {
      if (!name.toLowerCase().includes(query)) return;
      const b = create("button", name);
      b.setAttribute("aria-current", String(idx === i));
      b.onclick = () => go(i);
      nav.append(b);
    });
    if (!nav.childElementCount) nav.append(create("p", "未找到工作表"));
  }
  function showDirectory(open) {
    ui.classList.toggle("show", open);
    $("#menu").setAttribute("aria-expanded", String(open));
  }
  function go(i, ref) {
    idx = i;
    showDirectory(false);
    render();
    viewport.scrollTo(0, 0);
    if (ref)
      paper
        .querySelector('[data-ref="' + ref + '"]')
        ?.scrollIntoView({ block: "start" });
  }
  function scale() {
    if (!layout) return;
    checkOverflow();
    const style = getComputedStyle(viewport);
    const width = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const ratio = parseInt($("select").value) / 100 ||
      (width > 0 ? width / layout.width : 1);
    // Scale the finished layout without reflowing text at fractional font sizes.
    $("#paper-size").style.width = layout.width * ratio + "px";
    $("#paper-size").style.height = layout.height * ratio + "px";
    paper.style.transform = "scale(" + ratio + ")";
  }
  function render() {
    if (idx >= names().length) idx = 1;
    directory();
    $("#bar strong").textContent = names()[idx];
    editable = canEdit();
    $("#copy").hidden = !editable;
    $(".export").hidden = !canExport();
    if ($(".export").hidden) showFormats(false);
    layout = book.layout(source());
    drawSheet(paper, layout, idx);
    scale();
  }
  function drawSheet(target, grid, index) {
    target.replaceChildren();
    target.style.transform = "";
    const buttons = [];
    target.style.width = grid.width + "px";
    target.style.height = grid.height + "px";
    for (const c of grid.cells) {
      const value = state.data.cells?.[index]?.[c.ref] || { text: c.text };
      const el = create("button");
      el.append(create("span", value.text));
      el.dataset.ref = c.ref;
      el.setAttribute(
        "aria-label",
        c.ref + " " + (value.text || (value.image ? "出品图" : "空白")),
      );
      el.disabled = !editable && !c.link;
      el.title = c.ref + " · " + (value.text || (editable ? "编辑" : "只读"));
      if (value.image?.startsWith("data:image/jpeg;base64,")) {
        const img = create("img");
        img.src = value.image;
        el.replaceChildren(img);
      }
      Object.assign(el.style, c.css, {
        lineHeight: c.height < 40 ? "1" : "1.12",
        left: c.left + "px",
        top: c.top + "px",
        width: c.width + "px",
        height: c.height + "px",
      });
      buttons.push(el);
      target.append(el);
      if (target !== paper) continue;
      el.onclick = () => {
        if (c.link) {
          const match = c.link
            .replaceAll("$", "")
            .match(/^'?(.+?)'?!([A-Z]\d+)$/);
          const target = match ? names().indexOf(match[1]) : -1;
          if (target >= 0) return go(target, match[2]);
        }
        if (canEdit()) edit(c);
      };
    }
    // Export sheets must be measured in the same CSS context as the live sheet.
    const detached = !target.isConnected;
    if (detached) {
      target.style.visibility = "hidden";
      target.style.position = "fixed";
      document.body.append(target);
    }
    try {
      const required = new Map();
      for (const el of buttons) {
        const text = el.firstElementChild;
        if (text.tagName === "SPAN" && text.textContent)
          required.set(el.dataset.ref, Math.ceil(text.getBoundingClientRect().height) + 4);
      }
      grid.fitRows(required);
      target.style.height = grid.height + "px";
      grid.cells.forEach((cell, i) => {
        buttons[i].style.top = cell.top + "px";
        buttons[i].style.height = cell.height + "px";
      });
    } finally {
      if (detached) {
        target.remove();
        target.style.visibility = "";
        target.style.position = "";
      }
    }
    drawGrid(target, grid);
  }
  function drawGrid(target, grid) {
    if (!grid.lines?.length) return;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "sheet-grid");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("width", grid.width);
    svg.setAttribute("height", grid.height);
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke-linecap", "square");
    const ink = ["#828c97", "#566372", "#394654"];
    const layers = ink.map(() => new Map());
    for (const { weight, color, d } of grid.lines) {
      const layer = layers[weight], stroke = color || ink[weight];
      layer.set(stroke, (layer.get(stroke) || "") + d);
    }
    // The SVG viewport clips the outer stroke in half.
    const widths = [1, 1.25, 3];
    layers.forEach((layer, i) => {
      for (const [stroke, d] of layer) {
        const path = document.createElementNS(ns, "path");
        path.setAttribute("stroke", stroke);
        path.setAttribute("stroke-width", widths[i]);
        path.setAttribute("d", d);
        svg.append(path);
      }
    });
    target.append(svg);
  }
  function checkOverflow() {
    requestAnimationFrame(() => {
      overflow = [...paper.querySelectorAll("button")].filter(
        (el) =>
          el.firstElementChild.offsetHeight > el.clientHeight + 2 ||
          el.scrollWidth > el.clientWidth + 2,
      );
      $("#overflow").textContent = overflow.length
        ? overflow.length + " 处可能溢出"
        : "";
    });
  }
  $("#overflow").onclick = () => {
    const el = overflow.shift();
    if (el) {
      overflow.push(el);
      el.focus();
      el.scrollIntoView({ block: "center" });
    }
  };
  async function jpeg(file, c) {
    const bitmap = await createImageBitmap(file),
      canvas = create("canvas");
    canvas.width = 640;
    canvas.height = Math.min(1600, Math.round((640 * c.height) / c.width));
    const ctx = canvas.getContext("2d"),
      ratio = Math.min(
        canvas.width / bitmap.width,
        canvas.height / bitmap.height,
      );
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(ratio, ratio);
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.84);
  }
  const touchEditor = matchMedia("(any-pointer: coarse), (max-width: 640px)");
  function edit(c) {
    const list = layout.cells.filter((cell) => !cell.link || cell === c);
    const drafts = new Map();
    const original = () => state.data.cells?.[idx]?.[c.ref] || { text: c.text };
    const input = create("textarea");
    input.className = "ao-field";
    input.rows = 4;
    input.placeholder = "点击输入内容";
    input.maxLength = 32767;
    const upload = create("input");
    upload.type = "file";
    upload.accept = "image/jpeg,image/png,image/webp";
    upload.hidden = true;
    const photo = create("img");
    photo.alt = "出品图预览";
    const tools = create("div"), media = create("div"), address = create("strong");
    tools.className = "cell-tools";
    media.className = "cell-media";
    address.setAttribute("aria-live", "polite");
    function action(label, run) {
      const button = create("button", label);
      button.type = "button";
      button.onclick = run;
      return button;
    }
    let image, loading = false;
    const prev = action("上一格", () => move(-1));
    const next = action("下一格", () => move(1));
    const reset = action("还原本格", () => {
      drafts.delete(c.ref);
      showCell();
    });
    const choose = action("添加图片", () => upload.click());
    const remove = action("移除图片", () => {
      image = undefined;
      update();
      if (!touchEditor.matches) input.focus();
    });
    const hint = create("small", "Tab 切换单元格　Ctrl / ⌘ + Enter 保存");
    function icon(button, path) {
      button.title = button.textContent;
      button.setAttribute("aria-label", button.title);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      const stroke = document.createElementNS(svg.namespaceURI, "path");
      stroke.setAttribute("d", path);
      svg.append(stroke);
      button.replaceChildren(svg);
    }
    icon(prev, "M15 5l-7 7 7 7");
    icon(next, "M9 5l7 7-7 7");
    icon(reset, "M9 4L3 10l6 6M4 10h10a7 7 0 0 1 7 7v2");
    tools.append(prev, address, next, reset);
    const spot = create("div");
    spot.className = "cell-spot";
    spot.setAttribute("aria-hidden", "true");
    document.body.append(spot);
    const initialScroll = [viewport.scrollLeft, viewport.scrollTop];
    media.append(upload, choose, remove);
    function update() {
      const old = original();
      if (input.value === (old.text || "") && image === old.image)
        drafts.delete(c.ref);
      else drafts.set(c.ref, image ? { image, text: "" } : { text: input.value });
      reset.disabled = !drafts.has(c.ref) || loading;
      prev.disabled = loading || c === list[0];
      next.disabled = loading || c === list.at(-1);
      choose.disabled = loading || !!input.value;
      choose.title = input.value ? "清空文字后可添加图片" : "";
      choose.textContent = loading ? "处理中…" : image ? "更换图片" : "添加图片";
      remove.hidden = !image;
      remove.disabled = loading;
      photo.hidden = !image;
      if (image && photo.getAttribute("src") !== image) photo.src = image;
      input.hidden = !!image;
      input.readOnly = loading;
      $("#ok").disabled = loading || !drafts.size;
      $("#ok").textContent = drafts.size > 1 ? "保存 " + drafts.size + " 处" : "保存";
    }
    function showCell() {
      const value = drafts.get(c.ref) || original();
      address.textContent = c.ref;
      input.setAttribute("aria-label", c.ref + " 单元格内容");
      input.value = value.text || "";
      image = value.image;
      media.hidden = !(source() === 2 && c.x === 4 && c.y > 1) && !image;
      update();
      fields.scrollTop = 0;
      input.scrollTop = 0;
      const cell = paper.querySelector('[data-ref="' + c.ref + '"]');
      cell.scrollIntoView({ block: "nearest", inline: "nearest" });
      fit();
      if (touchEditor.matches) input.blur();
      else if (image) choose.focus();
      else {
        input.focus({ preventScroll: true });
        input.select();
      }
    }
    function move(step) {
      const target = list[list.indexOf(c) + step];
      if (!target || loading || busy) return;
      c = target;
      showCell();
    }
    upload.onchange = async () => {
      const file = upload.files[0];
      if (!file) return;
      upload.value = "";
      loading = true;
      update();
      try {
        image = await jpeg(file, c);
      } catch {
        if (dialog.open && input.isConnected) error(Error("图片读取失败，请重新选择"));
      } finally {
        loading = false;
        if (dialog.open && input.isConnected) update();
      }
    };
    input.oninput = update;
    dialog.classList.add("editor");
    dialog.setAttribute("aria-labelledby", "sheet-title");
    $("h2").id = "sheet-title";
    modal(names()[idx], "保存", async () => {
      if (!canEdit() || loading || !drafts.size) throw Error("暂时无法保存");
      const data = structuredClone(state.data);
      const cells = ((data.cells ??= {})[idx] ??= {});
      for (const cell of list) {
        const draft = drafts.get(cell.ref);
        if (!draft) continue;
        if (!draft.image && draft.text === cell.text) delete cells[cell.ref];
        else cells[cell.ref] = draft;
      }
      fields.inert = tools.inert = true;
      $("#ok").textContent = "保存中…";
      try {
        await save(data);
      } finally {
        fields.inert = tools.inert = false;
        update();
      }
    });
    $("#cancel").after(tools);
    fields.append(input, photo, media, hint);
    dialog.onkeydown = (event) => {
      if (event.isComposing || busy) return;
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        $("#ok").click();
      } else if (event.target === input && event.key === "Tab" &&
                 !(event.shiftKey ? prev : next).disabled) {
        event.preventDefault();
        move(event.shiftKey ? -1 : 1);
      }
    };
    const discard = (event) => {
      if (busy || (drafts.size && !confirm("放弃 " + drafts.size + " 处未保存的修改？")))
        event.preventDefault();
    };
    dialog.addEventListener("cancel", discard);
    // The on-screen keyboard shrinks the host viewport, not the iframe's.
    const frame = window.frameElement;
    const host = frame ? window.parent : window;
    const screen = host.visualViewport;
    function fit() {
      const offset = (screen?.offsetTop ?? 0) - (frame?.getBoundingClientRect().top ?? 0);
      const top = Math.max(0, offset);
      const bottom = Math.min(innerHeight, offset + (screen?.height ?? host.innerHeight));
      const height = Math.max(0, bottom - top);
      dialog.style.setProperty("--editor-height", height + "px");
      dialog.style.setProperty("--editor-top", top + "px");
      const cell = paper.querySelector('[data-ref="' + c.ref + '"]');
      if (!cell) return;
      const edge = viewport.getBoundingClientRect().top;
      const gap = touchEditor.matches ? Math.max(0, dialog.offsetTop + dialog.offsetHeight + 10 - edge) : 0;
      viewport.style.paddingTop = gap ? gap + "px" : "";
      if (gap) {
        const delta = cell.getBoundingClientRect().top - edge - gap;
        if (delta < -1) viewport.scrollTop += Math.floor(delta);
      }
      const rect = cell.getBoundingClientRect();
      Object.assign(spot.style, {
        left: rect.left + "px", top: rect.top + "px",
        width: rect.width + "px", height: rect.height + "px",
      });
      const x = rect.left + rect.width / 2;
      const left = Math.max(8, Math.min(innerWidth - dialog.offsetWidth - 8, x - dialog.offsetWidth / 2));
      const below = rect.bottom + 10;
      const above = rect.top - dialog.offsetHeight - 10;
      const y = below + dialog.offsetHeight <= bottom - 8 ? below : above;
      dialog.style.setProperty("--cell-left", left + "px");
      dialog.style.setProperty("--cell-top", Math.max(top + 8, y) + "px");
      dialog.style.setProperty("--origin", (x - left) + "px " + (y === below ? "0%" : "100%"));
    }
    const observer = new ResizeObserver(fit);
    observer.observe(dialog);
    observer.observe(paper);
    viewport.addEventListener("scroll", fit);
    window.addEventListener("resize", fit);
    screen?.addEventListener("resize", fit);
    screen?.addEventListener("scroll", fit);
    dialog.addEventListener("close", () => {
      observer.disconnect();
      viewport.removeEventListener("scroll", fit);
      viewport.style.paddingTop = "";
      if (touchEditor.matches) viewport.scrollTo(...initialScroll);
      spot.remove();
      tools.remove();
      window.removeEventListener("resize", fit);
      screen?.removeEventListener("resize", fit);
      screen?.removeEventListener("scroll", fit);
      dialog.removeEventListener("cancel", discard);
      dialog.onkeydown = null;
      dialog.classList.remove("editor");
      dialog.removeAttribute("aria-labelledby");
      $("h2").removeAttribute("id");
      $("#ok").disabled = false;
      if (active && canEdit())
        paper.querySelector('[data-ref="' + c.ref + '"]')?.focus({ preventScroll: touchEditor.matches });
    }, { once: true });
    showCell();
  }
  $("#copy").onclick = () => {
    if (!canEdit()) return;
    const input = create("input");
    input.className = "ao-field";
    input.placeholder = "新工作表名称";
    input.maxLength = 31;
    input.required = true;
    modal("复制当前工作表", "新建", async () => {
      const name = input.value.trim();
      if (
        !name ||
        /[\\/:?*\[\]'\x00-\x1f]/.test(name) ||
        names().some((n) => n.toLowerCase() === name.toLowerCase())
      )
        throw Error("请输入有效且不重复的工作表名称");
      const data = structuredClone(state.data),
        i = names().length;
      (data.copies ??= []).push({ src: source(), name });
      (data.cells ??= {})[i] = structuredClone(data.cells[idx] || {});
      await save(data);
      go(i);
    });
    fields.append(
      input,
      create("p", "保留原表内容与打印设置。新表将列在目录末尾。"),
    );
    if (!touchEditor.matches) input.focus();
  };
  $("#history").onclick = async () => {
    modal("历史版本", "", null);
    const more = create("button", "加载更多");
    more.type = "button";
    async function page(before) {
      more.disabled = true;
      try {
        const { items } = await sopRequest("history", { before });
        if (!dialog.open || !more.isConnected) return;
        for (const h of items) {
          const description = `版本 ${h.rev}　${h.author}　${new Date(h.saved_at).toLocaleString()}`;
          if (!canEdit()) {
            more.before(create("p", description));
            continue;
          }
          const b = create("button", description);
          b.type = "button";
          b.disabled = h.rev === state.rev;
          b.onclick = () => {
            modal("恢复至版本 " + h.rev + "？", "恢复", async () =>
              save((await sopRequest("read", { version: h.rev })).data),
            );
            fields.append(
              create(
                "p",
                "整本工作簿将恢复到该版本。当前内容仍保留在历史记录中。",
              ),
            );
          };
          more.before(b);
        }
        if (items.length < 50) more.remove();
        else more.onclick = () => page(items.at(-1).rev);
      } catch (e) {
        error(e);
      } finally {
        more.disabled = false;
      }
    }
    fields.append(more);
    await page();
  };
  $("#preview").onclick = () => {
    modal("打印预览 · " + names()[idx], "", null);
    dialog.classList.add("preview");
    dialog.addEventListener("close", () => dialog.classList.remove("preview"), {
      once: true,
    });
    const resize = new ResizeObserver((entries) => {
      for (const { target, contentRect } of entries) {
        const sheet = target.firstElementChild;
        sheet.style.transform = "scale(" + contentRect.width / parseFloat(getComputedStyle(sheet).width) + ")";
      }
    });
    dialog.addEventListener("close", () => resize.disconnect(), { once: true });
    for (const [i, page] of layout.pages.entries()) {
      const sheet = SopExport.printPage(paper, layout, page);
      const frame = create("div");
      frame.className = "preview-page";
      frame.append(sheet);
      fields.append(
        create(
          "small",
          "第 " + (i + 1) + " 页 / 共 " + layout.pages.length + " 页",
        ),
        frame,
      );
      resize.observe(frame);
    }
  };
  const download = $("#download"), formats = $("#formats");
  function showFormats(open) {
    open = open && canExport();
    formats.hidden = !open;
    download.setAttribute("aria-expanded", String(open));
  }
  download.onclick = () => showFormats(formats.hidden);
  document.addEventListener("pointerdown", (e) => {
    if (!formats.hidden && !e.target.closest(".export")) showFormats(false);
  });
  document.addEventListener("focusin", (e) => {
    if (!formats.hidden && !e.target.closest(".export")) showFormats(false);
  });
  $(".export").onkeydown = (e) => {
    if (e.key === "Escape") {
      showFormats(false);
      download.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      showFormats(true);
      const items = Array.from(formats.children);
      const current = items.indexOf(e.target);
      const next = e.key === "ArrowDown" ? current + 1 : current <= 0 ? items.length - 1 : current - 1;
      items[next % items.length].focus();
    }
  };
  formats.onclick = (e) => {
    const option = e.target.closest("[data-format]");
    if (!option || !canExport()) return;
    const token = auth.session.sessionToken;
    showFormats(false);
    download.focus();
    const format = option.dataset.format;
    const select = create("select");
    select.className = "ao-field export-range";
    select.setAttribute("aria-label", "导出范围");
    select.append(
      new Option("全部工作表", "all"),
      new Option("仅当前工作表", "one"),
    );
    select.value = format === "xlsx" ? "all" : "one";
    const hint = create("p");
    hint.role = "status";
    select.onchange = () => {
      const one = select.value === "one";
      hint.textContent = {
        png: one ? "将当前工作表导出为一张 PNG 图片。" : "每张工作表生成一张 PNG 图片，打包为 ZIP 下载。",
        xlsx: one ? "单表导出会移除跨表跳转。" : "保留工作表之间的跳转和打印设置。",
        pdf: "按照打印预览的分页生成一个横向 A4 文件。",
      }[format];
    };
    select.onchange();
    modal("导出" + (format === "png" ? "图片" : " " + option.textContent), "下载", async () => {
      function checkExport() {
        if (!active || !allowed()) throw Error("denied");
        if (!canExport()) throw Error("仅店长可导出产品 SOP");
        if (token !== auth.session.sessionToken || !dialog.open || !select.isConnected)
          throw Error("导出已取消");
      }
      checkExport();
      const one = select.value === "one";
      const sheets = names();
      const indices = one ? [idx] : sheets.map((_, i) => i);
      const progress = (n, total, page, pages) => {
        checkExport();
        hint.textContent = `正在导出工作表 ${n}/${total}` + (page ? ` · 第 ${page}/${pages} 页` : "");
      };
      select.disabled = true;
      hint.textContent = "正在准备导出…";
      $("#warning").textContent = "";
      try {
        await sopRequest("export");
        checkExport();
        let blob;
        if (format === "xlsx") {
          const { file } = await sopRequest("template");
          checkExport();
          blob = new Blob([SopBook.open(file).output(state.data, one ? idx : null)], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          });
        } else {
          blob = await SopExport.generate(format, indices, sheets, (index) => {
            const grid = book.layout(source(index));
            const copy = create("div");
            copy.className = "paper-copy";
            drawSheet(copy, grid, index);
            return { paper: copy, layout: grid };
          }, progress);
          checkExport();
          // Rendering multiple sheets can outlast a session or permission change.
          await sopRequest("export");
        }
        checkExport();
        const ext = blob.type === "application/zip" ? "zip" : format;
        const a = create("a");
        a.href = URL.createObjectURL(blob);
        a.download = (one ? sheets[idx] : "今岭SOP新") + "-v" + state.rev + "." + ext;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      } finally {
        select.disabled = false;
        select.onchange();
      }
    });
    fields.append(select, hint);
  };
  $("input").oninput = directory;
  $("select").onchange = scale;
  $("#menu").onclick = () => showDirectory(!ui.classList.contains("show"));
  new ResizeObserver(scale).observe(viewport);
  try {
    await auth.start();
    if (!allowed()) return stop();
    auth.onChange(() => {
      if (!allowed()) return stop();
      if (book && editable !== canEdit()) {
        dialog.close();
        render();
        syncStatus();
      }
    });
    const [template, current] = await Promise.all([
      sopRequest("preview"),
      sopRequest("read"),
    ]);
    if (!active) return;
    if (template.preview) {
      const bytes = Uint8Array.from(atob(template.preview), (char) =>
        char.charCodeAt(0),
      );
      const view = JSON.parse(fflate.strFromU8(fflate.gunzipSync(bytes)));
      book = {
        names: view.names,
        layout: (index) => SopBook.layoutFromPreview(view.sheets[index]),
      };
    } else {
      book = SopBook.open(template.file);
    }
    state = current;
    notice.hidden = true;
    ui.hidden = false;
    render();
    channel = AcademyStore.channel("academy-sop", {
      changed: refresh,
      connected: refresh,
      connection: () => {
        if (active) syncStatus();
      },
    });
    poll = AcademyStore.poll(refresh, {
      interval: () => (channel.connected ? 60000 : 15000),
    });
    syncStatus();
    window.addEventListener("pagehide", (e) => {
      if (!e.persisted) stop();
    });
  } catch (e) {
    if (e.message === "denied") stop();
    else {
      notice.hidden = false;
      notice.textContent = "加载失败 · " + e.message;
    }
  }
})();
