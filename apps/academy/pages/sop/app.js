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
    busy = false,
    refreshing = false,
    queued = false,
    layout,
    overflow = [];
  const names = () =>
    book.names.concat((state.data.copies || []).map((c) => c.name));
  const source = () => state.data.copies?.[idx - book.names.length]?.src ?? idx;
  const allowed = () => auth.secure && auth.canShortcut(auth.session, "sop");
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
  $("#cancel").onclick = () => dialog.close();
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
  function go(i, ref) {
    idx = i;
    ui.classList.remove("show");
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
    paper.style.zoom =
      parseInt($("select").value) / 100 ||
      Math.min(1.35, (viewport.clientWidth - 36) / layout.width);
  }
  function render() {
    if (idx >= names().length) idx = 1;
    directory();
    $("#bar strong").textContent = names()[idx];
    $("#copy").disabled = idx === 1;
    layout = book.layout(source());
    paper.replaceChildren();
    paper.style.width = layout.width + "px";
    paper.style.height = layout.height + "px";
    for (const c of layout.cells) {
      const value = state.data.cells?.[idx]?.[c.ref] || { text: c.text };
      const el = create("button");
      el.append(create("span", value.text));
      el.dataset.ref = c.ref;
      el.setAttribute(
        "aria-label",
        c.ref + " " + (value.text || (value.image ? "出品图" : "空白")),
      );
      el.title = c.ref + " · " + (value.text || "编辑");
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
      el.onclick = () => {
        if (c.link) {
          const match = c.link
            .replaceAll("$", "")
            .match(/^'?(.+?)'?!([A-Z]\d+)$/);
          const target = match ? names().indexOf(match[1]) : -1;
          if (target >= 0) return go(target, match[2]);
        }
        edit(c, value);
      };
      paper.append(el);
    }
    scale();
  }
  function checkOverflow() {
    requestAnimationFrame(() => {
      overflow = [...paper.children].filter(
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
  function edit(c, value) {
    const input = create("textarea");
    input.className = "ao-field";
    input.rows = 7;
    input.maxLength = 32767;
    input.value = value.text || "";
    input.setAttribute("aria-label", "单元格内容");
    const upload = create("input");
    upload.type = "file";
    upload.accept = "image/jpeg,image/png,image/webp";
    let image = value.image;
    modal(names()[idx] + " · " + c.ref, "保存修改", async () => {
      const data = structuredClone(state.data);
      if (upload.files.length) image = await jpeg(upload.files[0], c);
      if (image && input.value) throw Error("请先清空文字或移除图片");
      const cells = ((data.cells ??= {})[idx] ??= {});
      if (!image && input.value === c.text) delete cells[c.ref];
      else cells[c.ref] = image ? { image, text: "" } : { text: input.value };
      await save(data);
    });
    fields.append(input);
    if (source() === 2 && c.x === 4 && c.y > 1) {
      fields.append(create("p", "出品图"), upload);
      if (image) {
        const remove = create("button", "移除图片");
        remove.type = "button";
        remove.onclick = () => {
          image = null;
          remove.remove();
        };
        fields.append(remove);
      }
    }
    input.focus();
  }
  $("#copy").onclick = () => {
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
    input.focus();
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
          const b = create(
            "button",
            "版本 " +
              h.rev +
              "　" +
              h.author +
              "　" +
              new Date(h.saved_at).toLocaleString(),
          );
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
    const [t, r, b, l] = layout.inset;
    const width = 1122.52,
      height = 793.7;
    for (const [i, page] of layout.pages.entries()) {
      const sheet = create("div");
      sheet.className = "sheet";
      const ratio = Math.min(
        (width - l - r) / layout.width,
        (height - t - b) / (page.height + page.repeat),
      );
      const left = l + (width - l - r - layout.width * ratio) / 2,
        top = t + (height - t - b - (page.height + page.repeat) * ratio) / 2;
      function crop(start, size, offset) {
        const clip = create("div"),
          copy = paper.cloneNode(true);
        copy.removeAttribute("id");
        copy.className = "paper-copy";
        copy.inert = true;
        Object.assign(copy.style, {
          zoom: 1,
          position: "absolute",
          top: -start + "px",
        });
        Object.assign(clip.style, {
          position: "absolute",
          overflow: "hidden",
          left: left + "px",
          top: top + offset * ratio + "px",
          width: layout.width + "px",
          height: size + "px",
          transformOrigin: "top left",
          transform: "scale(" + ratio + ")",
        });
        clip.append(copy);
        sheet.append(clip);
      }
      if (page.repeat) crop(0, page.repeat, 0);
      crop(page.top, page.height, page.repeat);
      fields.append(
        create(
          "small",
          "第 " + (i + 1) + " 页 / 共 " + layout.pages.length + " 页",
        ),
        sheet,
      );
      sheet.style.zoom = (fields.clientWidth - 8) / width;
    }
  };
  $("#download").onclick = () => {
    const select = create("select");
    select.append(
      new Option("全部工作表", "all"),
      new Option("仅当前工作表", "one"),
    );
    modal("导出 Excel", "下载", () => {
      const one = select.value === "one";
      const blob = new Blob([book.output(state.data, one ? idx : null)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const a = create("a");
      a.href = URL.createObjectURL(blob);
      a.download =
        (one ? names()[idx] : "今岭SOP新") + "-v" + state.rev + ".xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    });
    fields.append(
      select,
      create("p", "单表导出会移除跨表跳转。请在 WPS 打印预览中核对分页。"),
    );
  };
  $("input").oninput = directory;
  $("select").onchange = scale;
  $("#menu").onclick = () => ui.classList.toggle("show");
  new ResizeObserver(scale).observe(viewport);
  try {
    await auth.start();
    if (!allowed()) return stop();
    auth.onChange(() => {
      if (!allowed()) stop();
    });
    const [template, current] = await Promise.all([
      sopRequest("template"),
      sopRequest("read"),
    ]);
    if (!active) return;
    book = SopBook.open(template.file);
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
