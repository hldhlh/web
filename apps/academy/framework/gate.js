window.AcademyGate = (() => {
  function user() {
    return window.AcademyAuth.session;
  }

  function lessonLevel(lesson) {
    if (lesson.access) return lesson.access;
    if (lesson.track === "onboard" && lesson.type === "article") return "basic";
    return "full";
  }

  function examLevel() {
    return "full";
  }

  function canLesson(lesson) {
    const current = user();
    if (!window.AcademyAuth.canEnter(current)) return false;
    if (window.AcademyAuth.canFull(current)) return true;
    return lessonLevel(lesson) === "basic";
  }

  function canExam(exam) {
    const current = user();
    if (!window.AcademyAuth.canEnter(current)) return false;
    if (window.AcademyAuth.canFull(current)) return true;
    return examLevel(exam) === "basic";
  }

  function label(access) {
    return access === "full" ? "需店长授权" : "基本";
  }

  const Auth = window.AcademyAuth;
  const view = () => document.getElementById("view");
  const escapeHtml = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  let attach;
  const ready = new Promise(resolve => { attach = resolve; });
  const assets = JSON.parse(document.getElementById("app-assets")?.textContent || "{}");
  const assetLoads = new Map();

  function loadAsset(name) {
    if (assetLoads.has(name)) return assetLoads.get(name);
    const url = assets[name];
    const stylesheet = new URL(url, location.href).pathname.endsWith(".css");
    const node = document.createElement(stylesheet ? "link" : "script");
    if (stylesheet) {
      node.rel = "stylesheet";
      node.href = url;
    } else {
      node.src = url;
    }
    const loaded = new Promise((resolve, reject) => {
      node.onload = resolve;
      node.onerror = () => {
        node.remove();
        assetLoads.delete(name);
        reject(new Error("组件加载失败，请重试。"));
      };
    });
    assetLoads.set(name, loaded);
    if (name === "opsLayout") document.getElementById("academy-layout-styles").after(node);
    else if (name === "adminStyles") document.getElementById("academy-core-styles").before(node);
    else document.head.append(node);
    return loaded;
  }

  function loadSecurity() {
    return Promise.all([
      loadAsset("securityStyles"),
      loadAsset("securityInsights"),
      loadAsset("securityUI")
    ]);
  }


  let gateMode = "login";
  let gateBusy = false;

  function showGate() {
    const authNotice = Auth.consumeNotice?.() || "";
    document.querySelector(".app").classList.add("gated");
    view().innerHTML = `
      <div class="gate">
        <form class="gate-card" id="auth-form">
          <div class="gate-intro">
            <h2>${gateMode === "login" ? "欢迎使用 Auto Office" : "创建 Auto Office 账号"}</h2>
          </div>
          <div class="chips" style="padding-bottom:8px">
            <button type="button" class="chip ${gateMode === "login" ? "on" : ""}" data-act="gate-mode" data-mode="login">登录</button>
            <button type="button" class="chip ${gateMode === "register" ? "on" : ""}" data-act="gate-mode" data-mode="register">注册</button>
          </div>
          <label class="gate-label"><span>姓名</span><input name="name" maxlength="16" autocomplete="username" placeholder="请输入注册时的姓名" required><small data-field-error="name"></small></label>
          <label class="gate-label"><span>密码</span><span class="gate-password"><input name="password" type="password" minlength="${gateMode === "register" ? 6 : 1}" maxlength="128" autocomplete="${gateMode === "login" ? "current-password" : "new-password"}" placeholder="请输入密码" required><button type="button" data-password-toggle>显示</button></span><small data-field-error="password"></small></label>
          ${authNotice ? `<div class="auth-kicked" role="alert"><i>!</i><span>${escapeHtml(authNotice)}</span></div>` : ""}
          <p class="auth-message" id="auth-error" role="status" aria-live="polite">${gateMode === "login" ? "使用 Auto Office 账号登录" : "注册后即可使用 Auto Office，完整权限由店长开放"}</p>
          <button class="primary ao-primary gate-submit" id="auth-submit" type="submit"><span>${gateMode === "login" ? "登录" : "注册并进入"}</span><i aria-hidden="true"></i></button>
          ${gateMode === 'login' ? '<button class="gate-password-link" type="button" data-change-password>更改密码</button><button class="gate-password-link" type="button" data-reset-password>忘记密码</button>' : ''}
          <div class="gate-success" aria-hidden="true"><i>✓</i><strong>${gateMode === "login" ? "登录成功" : "注册成功"}</strong><span>正在进入 Auto Office</span></div>
        </form>
      </div>
    `;
    if (!performance.getEntriesByName("academy-first-view").length) performance.mark("academy-first-view");
    const form = document.getElementById("auth-form");
    form.querySelectorAll('[data-act="gate-mode"]').forEach(button => button.addEventListener("click", () => {
      if (gateBusy) return;
      gateMode = button.dataset.mode;
      showGate();
    }));
    form.querySelectorAll("[data-change-password], [data-reset-password]").forEach(control => control.addEventListener("click", async event => {
      if (gateBusy) return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await loadSecurity();
        if (form.isConnected && !gateBusy) window.AcademySecurity.openPasswordDialog(form.elements.name.value, button.hasAttribute("data-reset-password"));
      } catch (error) {
        if (form.isConnected) form.querySelector("#auth-error").textContent = error.message;
      } finally {
        button.disabled = false;
      }
    }));
    const passwordInput = form.elements.password;
    form.querySelector("[data-password-toggle]").addEventListener("click", (event) => {
      const visible = passwordInput.type === "text";
      passwordInput.type = visible ? "password" : "text";
      event.currentTarget.textContent = visible ? "显示" : "隐藏";
      passwordInput.focus();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (gateBusy) return;
      document.activeElement?.blur();
      gateBusy = true;
      const data = new FormData(event.target);
      const err = document.getElementById("auth-error");
      const submit = document.getElementById("auth-submit");
      form.classList.remove("is-error", "is-success");
      form.querySelectorAll("[data-field-error]").forEach((item) => { item.textContent = ""; });
      form.querySelectorAll("input").forEach((item) => item.removeAttribute("aria-invalid"));
      err.textContent = gateMode === "login" ? "正在核对账号信息..." : "正在创建账号...";
      submit.disabled = true;
      form.classList.add("is-loading");
      try {
        if (gateMode === "register") await Auth.register(data.get("name"), data.get("password"));
        else await Auth.login(data.get("name"), data.get("password"));
        form.classList.remove("is-loading");
        form.classList.add("is-success");
        await new Promise((resolve) => setTimeout(resolve, 120));
        const enterApp = await ready;
        if (Auth.session && form.isConnected) enterApp();
      } catch (error) {
        form.classList.remove("is-loading");
        form.classList.add("is-error");
        err.textContent = error.message;
        const field = error.field === "password" ? "password" : error.field === "name" ? "name" : "";
        if (field) {
          const input = form.elements[field];
          input.setAttribute("aria-invalid", "true");
          form.querySelector(`[data-field-error="${field}"]`).textContent = error.message;
          input.focus();
          if (field === "password") input.select();
        }
      } finally {
        submit.disabled = false;
        gateBusy = false;
      }
    });
  }

  // Start local reads while the workbench downloads. Only the verified session
  // may consume the results, and a cross-tab update invalidates both snapshots.
  const contentPath = "academy/content.json";
  const readCached = path => window.AcademyStore.reliable.read(path, { cached: true }).catch(() => null);
  function readStartup(session) {
    return {
      id: session.id, token: session.sessionToken,
      progress: readCached(`progress:${session.id}`),
      content: readCached(contentPath)
    };
  }
  let startup = Auth.secure && Auth.session?.id ? readStartup(Auth.session) : null;
  function invalidateStartup(event) {
    const paths = event.detail?.paths;
    if (!Array.isArray(paths) || !paths.length || paths.includes(contentPath) || paths.includes(`progress:${startup?.id}`)) {
      startup = null;
    }
  }
  if (startup) window.addEventListener("academy-data-updated", invalidateStartup);
  function takeStartup() {
    window.removeEventListener("academy-data-updated", invalidateStartup);
    const cached = startup;
    startup = null;
    const session = Auth.session;
    if (!session?.id || gateBusy) return null;
    return cached?.id === session.id && cached.token === session.sessionToken ? cached : readStartup(session);
  }

  // The form can accept input while the workbench bundle is still downloading.
  if (Auth.secure && !Auth.session) showGate();
  return {
    lessonLevel, examLevel, canLesson, canExam, label, loadAsset, loadSecurity,
    show: showGate, attach, takeStartup, readCached, get busy() { return gateBusy; }
  };
})();
