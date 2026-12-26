(() => {
  const DATA = window.ACADEMY_CONTENT;
  const catalogIndexes = new WeakMap();
  const Auth = window.AcademyAuth;
  const Gate = window.AcademyGate;

  const LETTERS = "ABCDEFGH";

  const TYPE_LABEL = { article: "图文", video: "视频", document: "文档" };
  const DROPPED_LESSON_IDS = new Set(["a-html-what", "g-tags", "v-html-page", "a-tags", "g-card", "g-fix", "v-css", "g-box"]);
  // Retired built-in exams must not return from cached or older cloud content.
  const DROPPED_EXAM_IDS = new Set(["e-html", "e-mix"]);
  const BUNDLED_LESSON_IDS = new Set(["a-day", "a-product", "v-order", "a-safety", "a-tools"]);
  const BUNDLED_EXAM_IDS = new Set(["e-onboard"]);

  const state = {
    route: { name: "home" },
    theme: localStorage.getItem("app-theme") || "light",
    progress: loadProgress(),
    exam: null,
    video: null,
    game: null,
    tick: 0
  };
  const OPS_STORAGE_KEY = "academy-ops-content-v1";
  const OPS_LESSON_DRAFT_KEY = "academy-ops-lesson-draft-v1";
  const HomeLayout = window.AcademyHomeLayout;
  const OPS_TABS = ["layout", "lessons", "exams", "notices", "tasks", "status", "staff", "security"];
  const NAVIGATION_STATE_KEY = "academyNavigation";
  let contentRevision = 0;

  const view = () => document.getElementById("view");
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
    if (name === "adminStyles") document.getElementById("academy-core-styles").before(node);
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


  // Fixed controls follow the visible viewport when browser zoom or UI shifts it.
  function syncVisibleViewport() {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    root.style.setProperty("--visible-top", `${viewport ? Math.max(0, viewport.offsetTop) : 0}px`);
    root.style.setProperty("--visible-bottom", `${viewport ? Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height) : 0}px`);
  }
  window.visualViewport?.addEventListener("scroll", syncVisibleViewport, { passive: true });
  window.visualViewport?.addEventListener("resize", syncVisibleViewport, { passive: true });
  window.addEventListener("resize", syncVisibleViewport, { passive: true });
  syncVisibleViewport();

  // Place the background glow around the app's actual content and progress UI.
  let glowFrame = 0;
  function updateBackgroundGlow() {
    glowFrame = 0;
    const app = document.querySelector(".app");
    if (!app) return;
    const bounds = app.getBoundingClientRect();
    const ring = app.classList.contains("home-scroll") ? app.querySelector(".home-status .ring-wrap") : null;
    const ringBounds = ring?.getBoundingClientRect();
    const root = document.documentElement.style;
    root.setProperty("--glow-left", `${bounds.left + bounds.width * .2}px`);
    root.setProperty("--glow-right", `${ringBounds ? ringBounds.left + ringBounds.width / 2 : bounds.left + bounds.width * .8}px`);
    root.setProperty("--glow-center", `${bounds.left + bounds.width * .5}px`);
    root.setProperty("--glow-small", `${Math.max(160, bounds.width * .32)}px`);
    root.setProperty("--glow-medium", `${Math.max(220, bounds.width * .48)}px`);
    root.setProperty("--glow-large", `${Math.max(280, bounds.width * .7)}px`);
    root.setProperty("--glow-top", `${(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--visible-top")) || 0) + 120}px`);
  }
  function scheduleBackgroundGlow() {
    if (!glowFrame) glowFrame = requestAnimationFrame(updateBackgroundGlow);
  }
  window.addEventListener("resize", scheduleBackgroundGlow, { passive: true });
  window.visualViewport?.addEventListener("resize", scheduleBackgroundGlow, { passive: true });
  window.visualViewport?.addEventListener("scroll", scheduleBackgroundGlow, { passive: true });
  const glowApp = document.querySelector(".app");
  if (glowApp && window.ResizeObserver) new ResizeObserver(scheduleBackgroundGlow).observe(glowApp);
  if (view()) {
    new MutationObserver(scheduleBackgroundGlow).observe(view(), { childList: true, subtree: true });
  }
  scheduleBackgroundGlow();

  let backgroundRenderTimer = 0;
  let lastScrollAt = 0;
  window.addEventListener("scroll", () => { lastScrollAt = Date.now(); }, { passive: true, capture: true });
  function refreshBackgroundView() {
    clearTimeout(backgroundRenderTimer);
    const route = JSON.stringify(state.route);
    const flush = () => {
      if (JSON.stringify(state.route) !== route || !Auth.session) return;
      // Never replace an active editor, player, exam or subprogram during sync.
      const ops = state.route.name === "ops" ? currentOpsRoute() : null;
      if (["lesson", "exam", "embedded-app"].includes(state.route.name) ||
          (ops && (["add", "edit"].includes(ops.mode) || ["tasks", "status", "layout"].includes(ops.section)))) {
        updateNotificationButton();
        return;
      }
      if (Date.now() - lastScrollAt < 200 || view()?.contains(document.activeElement) && document.activeElement.matches("input,textarea,select,[contenteditable=true]")) {
        backgroundRenderTimer = setTimeout(flush, 250);
        return;
      }
      if (ops?.section === "staff") {
        const content = view().querySelector(".ops-content");
        if (content) window.AcademyStableView.html(content, renderOpsStaff());
        return;
      }
      const query = document.getElementById("course-search-input")?.value;
      if (state.route.name === 'home') {
        preserveTaskPosition(view(), () => render());
        return;
      }
      window.AcademyStableView.preserveScroll(view(), () => {
        render();
        const input = document.getElementById("course-search-input");
        if (input && query) {
          input.value = query;
          input.dispatchEvent(new Event("input"));
        }
      });
    };
    // Coalesce progress events from the same realtime batch.
    backgroundRenderTimer = setTimeout(flush, 80);
  }

  function coerceId(prefix, value) {
    const raw = String(value || "").trim();
    if (raw) return raw;
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function coerceNumber(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, n) : fallback;
  }

  function coerceString(value, fallback) {
    const text = String(value || "").trim();
    return text || fallback;
  }

  function normalizeTrack(track) {
    return DATA.tracks.some((item) => item.id === track) ? track : "onboard";
  }

  function normalizeLessonType(type) {
    return ["article", "video", "document"].includes(type) ? type : "article";
  }

  function defaultCourseGroups() {
    return DATA.tracks.map((track, index) => ({
      id: coerceId("group", track.id),
      name: coerceString(track.title, `课程分类 ${index + 1}`)
    }));
  }

  function normalizeCourseGroups(items) {
    const source = Array.isArray(items) ? items : defaultCourseGroups();
    const seen = new Set();
    return source.map((item, index) => ({
      id: coerceId("group", item?.id),
      name: coerceString(item?.name || item?.title, `课程分类 ${index + 1}`)
    })).filter((item) => !seen.has(item.id) && seen.add(item.id));
  }

  function taskBoardEntryKey(kind, id) {
    return `${kind}:${id}`;
  }

  function taskBoardEntries(lessons = DATA.lessons, exams = DATA.exams) {
    return [
      ...lessons.map((item) => ({ kind: "lesson", id: item.id, title: item.title })),
      ...exams.map((item) => ({ kind: "exam", id: item.id, title: item.title })),
      ...(DATA.courseGroups || []).map(group => ({ kind: "lesson-group", id: group.id, title: group.name })),
      ...Array.from(new Set(exams.map(exam => exam.track).filter(Boolean))).map(id => ({ kind: "exam-group", id, title: DATA.tracks.find(track => track.id === id)?.title || id }))
    ];
  }

  function expandTaskItems(items, lessons = DATA.lessons, exams = DATA.exams) {
    return createTaskExpander(lessons, exams)(items);
  }

  function createTaskExpander(lessons = DATA.lessons, exams = DATA.exams) {
    let lessonGroups, examGroups;
    const add = (groups, id, entry) => {
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(entry);
    };
    return items => {
      const result = [], seen = new Set();
      for (const item of items || []) {
        let entries;
        if (item.kind === "lesson-group") {
          if (!lessonGroups) {
            lessonGroups = new Map();
            for (const lesson of lessons) {
              const entry = { kind: "lesson", id: lesson.id };
              for (const id of lesson.groupIds || []) add(lessonGroups, id, entry);
            }
          }
          entries = lessonGroups.get(item.id) || [];
        } else if (item.kind === "exam-group") {
          if (!examGroups) {
            examGroups = new Map();
            for (const exam of exams) add(examGroups, exam.track, { kind: "exam", id: exam.id });
          }
          entries = examGroups.get(item.id) || [];
        } else {
          entries = [item];
        }
        for (const entry of entries) {
          const key = taskBoardEntryKey(entry.kind, entry.id);
          if (seen.has(key)) continue;
          seen.add(key);
          result.push(entry);
        }
      }
      return result;
    };
  }

  function taskItemProgress(items, completed, expand = expandTaskItems) {
    const done = (items || []).filter(item => {
      const entries = expand([item]).filter(entry => entry.kind === "exam" ? examById(entry.id) : lessonById(entry.id));
      return entries.length > 0 && entries.every(completed);
    }).length;
    return { done, total: (items || []).length };
  }

  function taskEntryLabel(kind) { return ({ lesson: "课程", exam: "考试", "lesson-group": "课程分组", "exam-group": "考试分组" })[kind] || "课程"; }

  function defaultTaskBoard(lessons = DATA.lessons, exams = DATA.exams) {
    const trackIds = [];
    [...lessons, ...exams].forEach((item) => {
      if (item?.track && !trackIds.includes(item.track)) trackIds.push(item.track);
    });
    const trackNames = Object.fromEntries(DATA.tracks.map((track) => [track.id, track.title]));
    const stages = trackIds.map((track, index) => ({
      id: coerceId("task-stage", track),
      title: coerceString(trackNames[track], `任务 ${index + 1}`),
      items: [
        ...lessons.filter((item) => item.track === track).map((item) => ({ kind: "lesson", id: item.id })),
        ...exams.filter((item) => item.track === track).map((item) => ({ kind: "exam", id: item.id }))
      ]
    }));
    return {
      title: "任务面板",
      stages: stages.length ? stages : [{ id: "task-stage-1", title: "阶段 1", items: [] }]
    };
  }

  function normalizeTaskBoard(raw, lessons = DATA.lessons, exams = DATA.exams) {
    const fallback = defaultTaskBoard(lessons, exams);
    const source = raw && Array.isArray(raw.stages) && raw.stages.length ? raw : fallback;
    const validEntries = new Set(taskBoardEntries(lessons, exams).map((item) => taskBoardEntryKey(item.kind, item.id)));
    const stages = source.stages.map((stage, index) => {
      const used = new Set();
      const items = (Array.isArray(stage?.items) ? stage.items : []).map((item) => ({
        kind: ["exam", "lesson-group", "exam-group"].includes(item?.kind) ? item.kind : "lesson",
        id: coerceString(item?.id, "")
      })).filter((item) => {
        const key = taskBoardEntryKey(item.kind, item.id);
        if (!item.id || (!["lesson-group", "exam-group"].includes(item.kind) && !validEntries.has(key)) || used.has(key)) return false;
        used.add(key);
        return true;
      });
      return {
        id: coerceId("task-stage", stage?.id),
        audience: normalizeNoticeAudience(stage?.audience),
        label: coerceString(stage?.label, "").slice(0, 20),
        title: coerceString(stage?.title, `任务 ${index + 1}`),
        items
      };
    });
    return {
      staffGroups: normalizeStaffGroups(source.staffGroups),
      title: coerceString(source.title, "任务面板"),
      stages: stages.length ? stages : fallback.stages
    };
  }

  function normalizeLessonGroupIds(groupIds, fallbackTrack = "onboard") {
    const source = Array.isArray(groupIds) ? groupIds : [fallbackTrack];
    return Array.from(new Set(source.map((id) => coerceString(id, "")).filter(Boolean)));
  }

  function defaultBlocks(summary) {
    return [{ type: "lead", text: coerceString(summary, "本课内容正在准备中。"), }];
  }

  function defaultScenes(mediaUrl) {
    const mediaStage = mediaUrl ? {
      kind: "media",
      src: mediaUrl,
      caption: "课程视频",
      text: "看完视频，掌握本课重点"
    } : {
      kind: "callout",
      kicker: "准备中",
      text: "本课内容正在准备中"
    };
    return [{ duration: 120, title: "课程内容", caption: "本课内容正在准备中。", stage: mediaStage }];
  }

  function normalizeLesson(item) {
    const type = normalizeLessonType(item.type);
    const track = normalizeTrack(item.track);
    const blocks = (Array.isArray(item.blocks) && item.blocks.length)
      ? item.blocks
      : defaultBlocks(item.summary);
    const scenes = (Array.isArray(item.scenes) && item.scenes.length)
      ? item.scenes
      : (type === "video" ? defaultScenes(item.mediaUrl) : []);
    return {
      id: coerceId("lesson", item.id),
      type,
      track,
      groupIds: normalizeLessonGroupIds(item.groupIds, track),
      title: coerceString(item.title, "未命名课程"),
      minutes: Math.max(1, Math.round(coerceNumber(item.minutes, 3))),
      summary: coerceString(item.summary, "课程内容待完善。"),
      access: item.access === "basic" ? "basic" : "full",
      videoDurationSeconds: Math.max(0, Number(item.videoDurationSeconds) || 0),
      mediaUrl: coerceString(item.mediaUrl, ""),
      document: window.AcademyDocuments.normalize(item.document),
      publishedAt: coerceNumber(item.publishedAt, 0),
      notify: item.notify !== false,
      requiredExamId: coerceString(item.requiredExamId, ""),
      requireConfirmation: item.requireConfirmation !== false,
      blocks,
      scenes
    };
  }

  function parseJSONArray(raw) {
    try {
      const list = JSON.parse(coerceString(raw, "[]"));
      return Array.isArray(list) ? list : null;
    } catch {
      return null;
    }
  }

  function validateVideoFile(file) {
    if (!file) return;
    if (!file.type.startsWith("video/")) {
      throw new Error("只能上传视频文件（MP4、MOV、WebM 等）。");
    }
    if (file.size > 200 * 1024 * 1024) {
      throw new Error("视频超过 200MB，请先压缩后再上传。");
    }
  }

  function storagePublicUrl(path, version = Date.now()) {
    const cfg = window.ACADEMY_CONFIG;
    const encodedPath = String(path).split("/").map(encodeURIComponent).join("/");
    return `${cfg.url}/storage/v1/object/public/${encodeURIComponent(cfg.bucket)}/${encodedPath}?v=${version}`;
  }

  let uploadSdkPromise;
  function loadUploadSdk() {
    if (window.tus?.Upload) return Promise.resolve();
    if (!uploadSdkPromise) uploadSdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '../vendor/cloud/tus.min.js';
      script.onload = resolve;
      script.onerror = () => { uploadSdkPromise = null; script.remove(); reject(new Error('上传组件加载失败，请重试')); };
      document.head.appendChild(script);
    });
    return uploadSdkPromise;
  }

  function uploadLessonVideo(file, lessonId, onProgress) {
    validateVideoFile(file);
    const cfg = window.ACADEMY_CONFIG;
    if (!cfg?.url || !cfg?.key || !cfg?.bucket) throw new Error("视频服务暂不可用，请稍后重试。");
    if (!window.tus?.Upload) throw new Error("上传服务尚未就绪，请稍后重试。");

    const safeLessonId = String(lessonId || "lesson").replace(/[^a-zA-Z0-9_-]/g, "-");
    const objectPath = `academy/videos/${safeLessonId}`;
    const uploadOrigin = window.APP_NETWORK?.origin || cfg.url;
    return new Promise((resolve, reject) => {
      const upload = new window.tus.Upload(file, {
        endpoint: `${uploadOrigin}/storage/v1/upload/resumable`,
        retryDelays: [0, 1000, 3000, 5000, 10000],
        headers: {
          apikey: cfg.key,
          authorization: `Bearer ${cfg.key}`,
          "x-upsert": "true"
        },
        uploadDataDuringCreation: true,
        removeFingerprintOnSuccess: true,
        chunkSize: 6 * 1024 * 1024,
        metadata: {
          bucketName: cfg.bucket,
          objectName: objectPath,
          contentType: file.type || "video/mp4",
          cacheControl: 3600
        },
        onProgress(bytesUploaded, bytesTotal) {
          const percent = bytesTotal ? Math.min(100, Math.round((bytesUploaded / bytesTotal) * 100)) : 0;
          onProgress?.(percent, bytesUploaded, bytesTotal);
        },
        onError(error) {
          reject(new Error(error?.message || "视频上传失败，请检查网络后重试。"));
        },
        onSuccess() {
          resolve(storagePublicUrl(objectPath));
        }
      });
      upload.start();
    });
  }

  function normalizeQuestion(question, index) {
    const type = ["single", "judge", "multi"].includes(question.type) ? question.type : "single";
    const stem = coerceString(question.stem, `第 ${index + 1} 题请补充内容`);
    const explain = coerceString(question.explain, "暂无解析。");
    if (type === "judge") {
      return {
        id: coerceId("q", question.id),
        type,
        stem,
        answer: typeof question.answer === "boolean" ? question.answer : true,
        explain
      };
    }
    const options = Array.isArray(question.options) && question.options.length ? question.options.map((option) => coerceString(option, "选项")) : ["是", "否"];
    return {
      id: coerceId("q", question.id),
      type,
      stem,
      options,
      answer: type === "multi" ? (Array.isArray(question.answer) ? question.answer : [0]) : Math.min(options.length - 1, Math.max(0, Number(question.answer) || 0)),
      explain
    };
  }

  function normalizeExam(item) {
    const questions = Array.isArray(item.questions) ? item.questions.map(normalizeQuestion) : [];
    return {
      id: coerceId("exam", item.id),
      title: coerceString(item.title, "未命名考试"),
      track: normalizeTrack(item.track),
      minutes: Math.max(1, Math.round(coerceNumber(item.minutes, 8))),
      pass: Math.max(1, Math.min(100, Math.round(coerceNumber(item.pass, 80)))),
      summary: coerceString(item.summary, "考试内容正在准备中。"),
      publishedAt: coerceNumber(item.publishedAt, 0),
      notify: item.notify !== false,
      questions
    };
  }

  function normalizeStaffGroups(raw) {
    return Object.fromEntries(Object.entries(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}).map(([id, group]) => [id, {
      departments: Array.from(new Set((Array.isArray(group?.departments) ? group.departments : [group?.department]).filter(value => typeof value === "string" && value.trim()))),
      department: typeof group?.department === "string" ? group.department : "",
      employment: ["full", "part"].includes(group?.employment) ? group.employment : ""
    }]));
  }

  function normalizeStaffDirectory(raw, legacy = {}) {
    const source = raw && typeof raw === "object" ? raw : {};
    const roles = Array.isArray(source.roles) && source.roles.length ? source.roles : [
      { id: "front", name: "前厅" }, { id: "kitchen", name: "后厨" }, { id: "dishwashing", name: "洗碗间" }
    ];
    return {
      roles: roles.filter(role => role && typeof role.id === "string" && typeof role.name === "string").map(role => ({ id: role.id, name: role.name })),
      profiles: normalizeStaffGroups(source.profiles || legacy),
      defaults: source.defaults || { departments: ["front"], employment: "part" }
    };
  }

  function staffRoles() { return DATA.staffDirectory?.roles || normalizeStaffDirectory().roles; }
  function staffRoleName(id) { return staffRoles().find(role => role.id === id)?.name || id; }

  function taskDepartmentOptions(selected = "") {
    const groups = normalizeStaffGroups(DATA.staffDirectory?.profiles || DATA.taskBoard?.staffGroups);
    const ids = new Set(Object.values(groups).flatMap(group => group.departments));
    if (selected) ids.add(selected);
    const names = { front: "前厅", kitchen: "后厨", dishwashing: "洗碗间" };
    return `<option value="">全部岗位</option>` + Array.from(ids).map(id => `<option value="${escapeHtml(id)}" ${id === selected ? "selected" : ""}>${escapeHtml(names[id] || id)}</option>`).join("");
  }

  function staffGroupFor(userId) {
    return DATA.staffDirectory?.profiles?.[userId] || DATA.taskBoard?.staffGroups?.[userId] || DATA.staffDirectory?.defaults || { departments: ["front"], department: "front", employment: "part" };
  }

  function staffGroupLabel(userId) {
    const group = staffGroupFor(userId);
    return `${(group.departments || [group.department]).map(value => staffRoleName(value)).filter(Boolean).join("、") || "岗位未设置"} · ${({full: "全职", part: "兼职"})[group.employment] || "用工类型未设置"}`;
  }

  function staffIdentityLabel(user) {
    const group = staffGroupFor(user.id);
    const departments = (group.departments || [group.department]).map(value => staffRoleName(value)).filter(Boolean);
    const employment = ({ full: "全职", part: "兼职" })[group.employment];
    return [user.role === "manager" ? "店长" : "", departments.join("、"), employment].filter(Boolean).join(" · ");
  }

  function renderStaffGroupEditor(user) {
    const group = staffGroupFor(user.id);
    return `<button type="button" class="staff-group-entry" data-departments="${escapeHtml((group.departments || [group.department]).filter(Boolean).join(","))}" data-employment="${escapeHtml(group.employment || "")}" data-act="ops-staff-group-edit" data-id="${escapeHtml(user.id)}">员工信息</button>`;
  }

  function staffGroupForm(user) {
    const group = staffGroupFor(user.id);
    return `<div class="staff-group-editor" data-staff-group-id="${escapeHtml(user.id)}">
      <fieldset class="staff-department-options"><legend>岗位 <small>可多选</small></legend>${staffRoles().map(role => [role.id, role.name]).map(([value,label]) => `<label><span>${label}</span><input type="checkbox" data-staff-department value="${value}" ${(group.departments || [group.department]).includes(value) ? "checked" : ""}></label>`).join("")}</fieldset>
      <label>用工类型<select data-staff-employment>${[["", "未设置"],["full","全职"],["part","兼职"]].map(([value,label]) => `<option value="${value}" ${group.employment === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>

      <p role="status" aria-live="polite"></p>
    </div>`;
  }

  function openStaffGroupEditor(userId) {
    if (!Auth.isManager(Auth.session)) return;
    const user = Auth.list().find(item => item.id === userId);
    if (!user) return;
    document.getElementById("staff-group-dialog")?.remove();
    const trigger = document.activeElement;
    document.body.insertAdjacentHTML("beforeend", `<dialog id="staff-group-dialog" class="shortcut-permissions-dialog staff-group-dialog" aria-labelledby="staff-group-title">
      <form><header><button type="button" data-group-cancel>取消</button><h2 id="staff-group-title">员工信息</h2><button type="submit" data-act="ops-staff-group-save" data-id="${escapeHtml(user.id)}">保存</button></header>
      <div class="shortcut-permissions-content"><p class="staff-group-person">${escapeHtml(user.name)}</p>${staffGroupForm(user)}<p class="staff-group-note">可选择多个岗位，接收任一所选岗位的任务。用工类型单独设置。</p></div></form>
    </dialog>`);
    const dialog = document.getElementById("staff-group-dialog");
    // This dialog is a body child, outside appRoot's delegated click listener.
    dialog.addEventListener("click", onClick);
    dialog.querySelector("form").onsubmit = event => {
      event.preventDefault();
      const save = dialog.querySelector('[type="submit"]');
      if (!save.disabled) onClick({ target: save, preventDefault() {} });
    };
    dialog.querySelector("[data-group-cancel]").onclick = () => dialog.close();
    dialog.addEventListener("cancel", event => { if (dialog.querySelector('[type="submit"]').disabled) event.preventDefault(); });
    dialog.addEventListener("close", () => { dialog.remove(); if (trigger?.isConnected) trigger.focus(); });
    dialog.showModal();
  }

  function normalizeNoticeAudience(audience) {
    const mode = ["all", "staff", "manager", "selected", "group", "recipients"].includes(audience?.mode) ? audience.mode : "all";
    const userIds = Array.isArray(audience?.userIds)
      ? Array.from(new Set(audience.userIds.map((id) => coerceString(id, "")).filter(Boolean)))
      : [];
    if (mode === "recipients") return { mode, userIds, departments: Array.from(new Set((Array.isArray(audience.departments) ? audience.departments : []).map(id => coerceString(id, "")).filter(Boolean))) };
    if (mode === "group") return { mode, userIds,
      department: ["front", "kitchen", "dishwashing"].includes(audience.department) ? audience.department : "",
      employment: ["full", "part"].includes(audience.employment) ? audience.employment : ""
    };
    return { mode, userIds };
  }

  function noticeVisibleTo(notice, user = Auth.session) {
    if (!user || user.access === "blocked") return false;
    const audience = normalizeNoticeAudience(notice?.audience);
    if (audience.mode === "all") return true;
    if (audience.mode === "staff") return user.role !== "manager";
    if (audience.mode === "manager") return user.role === "manager";
    if (audience.mode === "group") {
      const group = staffGroupFor(user.id);
      return Boolean(audience.department || audience.employment) && (!audience.department || (group.departments || [group.department]).includes(audience.department)) && (!audience.employment || group.employment === audience.employment);
    }
    if (audience.mode === "recipients") return audience.userIds.includes(user.id) || audience.departments.some(id => (staffGroupFor(user.id).departments || [staffGroupFor(user.id).department]).includes(id));
    return audience.userIds.includes(user.id);
  }

  function noticeAudienceLabel(notice) {
    const audience = normalizeNoticeAudience(notice?.audience);
    if (audience.mode === "all") return "全体成员";
    if (audience.mode === "staff") return "普通员工";
    if (audience.mode === "manager") return "店长";
    const names = Auth.list()
      .filter((user) => audience.userIds.includes(user.id))
      .map((user) => user.name);
    return names.length ? names.join("、") : "指定成员";
  }

  function normalizeNotice(item) {
    return {
      id: coerceId("notice", item.id),
      tone: item.tone === "urgent" ? "urgent" : "info",
      kicker: coerceString(item.kicker, "运营通知"),
      title: coerceString(item.title, "新消息"),
      detail: coerceString(item.detail || item.content, "请尽快查看。"),
      createdAt: coerceNumber(item.createdAt, Date.now()),
      notify: item.notify !== false,
      audience: normalizeNoticeAudience(item.audience)
    };
  }

  function isDroppedLesson(item) {
    if (!item) return true;
    if (item.track === "html") return true;
    if (item.type === "game") return true;
    return DROPPED_LESSON_IDS.has(item.id);
  }

  function isDroppedExam(item) {
    if (!item) return true;
    if (item.track === "html") return true;
    if (String(item.title || "").trim() === "测试" && /开发者使用/.test(String(item.summary || ""))) return true;
    return DROPPED_EXAM_IDS.has(item.id);
  }

  function isOffTopicQuestion(question) {
    const text = `${question?.stem || ""} ${(question?.options || []).join(" ")} ${question?.explain || ""}`;
    return /\bHTML\b|\bCSS\b|盒模型|DOCTYPE|语义标签|标签的职责|<\/?(html|head|body|div|span|h[1-6]|p|a|img|button|ul|ol|li|input|label|header)\b/i.test(text);
  }

  function stripUnrelatedCurriculum(snapshot) {
    const lessons = snapshot.lessons.filter((item) => !isDroppedLesson(item));
    const exams = snapshot.exams
        .filter((item) => !isDroppedExam(item))
        .map((exam) => ({
          ...exam,
          questions: (exam.questions || []).filter((question) => !isOffTopicQuestion(question))
        }));
    return { ...snapshot, lessons, exams };
  }

  function loadOpsStore() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(OPS_STORAGE_KEY) || "null"); } catch (_) { }
    contentRevision = Number(raw?.rev) || 0;
    const courseGroups = normalizeCourseGroups(raw?.courseGroups || DATA.courseGroups);
    const fallbackLessons = DATA.lessons.filter((item) => !isDroppedLesson(item)).map(normalizeLesson);
    const fallbackExams = DATA.exams.filter((item) => !isDroppedExam(item)).map(normalizeExam);
    const lessons = Array.isArray(raw?.lessons)
      ? raw.lessons.filter((item) => !isDroppedLesson(item)).map(normalizeLesson)
      : fallbackLessons;
    const exams = Array.isArray(raw?.exams)
      ? raw.exams
        .filter((item) => !isDroppedExam(item))
        .map(normalizeExam)
        .map((exam) => ({
          ...exam,
          questions: (exam.questions || []).filter((question) => !isOffTopicQuestion(question))
        }))
      : fallbackExams;
    const notices = Array.isArray(raw?.notices) ? raw.notices.map(normalizeNotice) : [];
    const taskBoard = normalizeTaskBoard(raw?.taskBoard || DATA.taskBoard, lessons, exams);
    const staffDirectory = normalizeStaffDirectory(raw?.staffDirectory || DATA.staffDirectory, taskBoard.staffGroups);
    return {
      courseGroups,
      lessons,
      exams,
      notices,
      staffDirectory,
      taskBoard,
      homeLayout: HomeLayout.normalize(raw?.homeLayout || DATA.homeLayout)
    };
  }

  function hydrateContentStore() {
    const before = (() => {
      try { return localStorage.getItem(OPS_STORAGE_KEY) || ""; } catch (_) { return ""; }
    })();
    const snapshot = stripUnrelatedCurriculum(loadOpsStore());
    DATA.staffDirectory = snapshot.staffDirectory;
    DATA.courseGroups = snapshot.courseGroups;
    DATA.lessons = snapshot.lessons;
    DATA.exams = snapshot.exams;
    DATA.notices = snapshot.notices;
    DATA.taskBoard = normalizeTaskBoard(snapshot.taskBoard, DATA.lessons, DATA.exams);
    DATA.homeLayout = HomeLayout.normalize(snapshot.homeLayout);
    if (before) {
      const afterIds = JSON.stringify({
        lessons: DATA.lessons.map((item) => item.id),
        exams: DATA.exams.map((item) => item.id)
      });
      let beforeIds = "";
      try {
        const parsed = JSON.parse(before);
        beforeIds = JSON.stringify({
          lessons: (parsed.lessons || []).map((item) => item.id),
          exams: (parsed.exams || []).map((item) => item.id)
        });
      } catch (_) { }
      if (beforeIds !== afterIds) saveOpsStore();
    }
  }

  function saveOpsStore() {
    const payload = {
      rev: contentRevision,
      updatedAt: Date.now(),
      courseGroups: DATA.courseGroups,
      lessons: DATA.lessons,
      exams: DATA.exams,
      notices: DATA.notices,
      homeLayout: HomeLayout.normalize(DATA.homeLayout),
      staffDirectory: DATA.staffDirectory,
      taskBoard: { ...DATA.taskBoard, staffGroups: {} }
    };
    try { localStorage.setItem(OPS_STORAGE_KEY, JSON.stringify(payload)); } catch (_) {}
  }

  function canonicalOpsSection(section) {
    return OPS_TABS.includes(section) ? section : "lessons";
  }

  function canonicalOpsMode(mode) {
    return mode === "add" || mode === "edit" ? mode : "list";
  }

  function opsStore(section) {
    if (section === "lessons") return DATA.lessons;
    if (section === "exams") return DATA.exams;
    if (section === "notices") return DATA.notices;
    return [];
  }

  function currentOpsRoute() {
    return {
      section: canonicalOpsSection(state.route?.section),
      mode: canonicalOpsMode(state.route?.mode),
      id: coerceString(state.route?.id, "")
    };
  }

  function lessonDraftIdentity() {
    const route = currentOpsRoute();
    if (state.route?.name !== "ops" || route.section !== "lessons" || !["add", "edit"].includes(route.mode)) return "";
    return `${Auth.session?.id || "anonymous"}:${route.mode}:${route.id || "new"}`;
  }

  function loadLessonDraft() {
    const identity = lessonDraftIdentity();
    if (!identity) return null;
    try {
      const draft = JSON.parse(sessionStorage.getItem(OPS_LESSON_DRAFT_KEY) || "null");
      return draft?.identity === identity && draft.data && typeof draft.data === "object" ? draft.data : null;
    } catch (_) {
      return null;
    }
  }

  function saveLessonDraft() {
    const identity = lessonDraftIdentity();
    const form = document.getElementById("ops-editor");
    if (!identity || !form?.classList.contains("lesson-editor")) return;
    const blocks = collectLessonBlocksFromBuilder();
    const scenes = parseLessonScenes(document.getElementById("ops-lesson-scenes")?.value);
    if (blocks === null || scenes === null) return;
    const data = {
      optionDefaultsVersion: 2,
      title: document.getElementById("ops-lesson-title")?.value || "",
      summary: document.getElementById("ops-lesson-summary")?.value || "",
      type: document.getElementById("ops-lesson-type")?.value || "article",
      track: document.getElementById("ops-lesson-track")?.value || "onboard",
      videoDurationSeconds: Number(document.getElementById("ops-lesson-video-duration")?.value) || 0,
      groupIds: JSON.parse(document.getElementById("ops-lesson-group-ids")?.value || "[]"),
      minutes: document.getElementById("ops-lesson-minutes")?.value || "3",
      access: document.getElementById("ops-lesson-access")?.value || "full",
      mediaUrl: document.getElementById("ops-lesson-media-url")?.value || "",
      document: readDocumentEditor(),
      requiredExamId: document.getElementById("ops-lesson-required-exam")?.value || "",
      requireConfirmation: Boolean(document.getElementById("ops-lesson-require-confirmation")?.checked),
      notify: document.getElementById("ops-lesson-notify")?.checked !== false,
      blocks,
      scenes
    };
    try { sessionStorage.setItem(OPS_LESSON_DRAFT_KEY, JSON.stringify({ identity, data })); } catch (_) { }
  }

  function clearLessonDraft() {
    try { sessionStorage.removeItem(OPS_LESSON_DRAFT_KEY); } catch (_) { }
  }

  hydrateContentStore();

  function defaults() {
    return {
      completed: {},
      examHistory: {},
      wrong: [],
      minutes: 0,
      onlineSeconds: 0,
      lastSeenAt: 0,
      last: null,
      streakDate: "",
      streak: 0,
      readMessages: {}
    };
  }

  function progressTable() {
    return window.ACADEMY_CONFIG?.table || "academy_progress";
  }

  function loadProgress() {
    try {
      const id = Auth.session?.id;
      if (!id) return defaults();
      return normalizeProgress(JSON.parse(localStorage.getItem(`academy-progress-cache-${id}`) || "{}"));
    } catch (_) {
      return defaults();
    }
  }

  function normalizeProgress(raw) {
    const next = Object.assign(defaults(), raw && typeof raw === "object" ? raw : {});
    next.onlineSeconds = Math.max(Number(next.onlineSeconds) || 0, (Number(next.minutes) || 0) * 60);
    next.minutes = Math.floor(next.onlineSeconds / 60);
    next.lastSeenAt = Number(next.lastSeenAt) || 0;
    next.streak = Number(next.streak) || 0;
    if (!next.completed || typeof next.completed !== "object") next.completed = {};
    if (!next.examHistory || typeof next.examHistory !== "object") next.examHistory = {};
    if (!Array.isArray(next.wrong)) next.wrong = [];
    if (!next.readMessages || typeof next.readMessages !== "object" || Array.isArray(next.readMessages)) next.readMessages = {};
    return next;
  }

  const Live = {
    sb: null,
    channel: null,
    skipUntil: 0,
    timer: 0,
    poll: 0,
    rev: 0,
    socketLive: false,
    reconnectTimer: 0,
    reconnectAttempt: 0,
    connecting: false,
    hydrated: false,
    joining: false,
    pullPromise: null,
    pullAccount: null,
    progressGate: null,
    writeRevision: 0,
    statusTimer: 0,
    base: defaults(),
    pending: false,
    setStatus(name, label) {
      const el = document.getElementById("live-status");
      if (!el) return;
      el.dataset.state = name;
      el.textContent = label;
      if (name !== "connecting") {
        clearTimeout(this.statusTimer);
        this.statusTimer = 0;
        return;
      }
      if (this.statusTimer) return;
      this.statusTimer = setTimeout(() => {
        this.statusTimer = 0;
        const current = document.getElementById("live-status");
        if (current?.dataset.state === "connecting") {
          current.textContent = navigator.onLine ? "正在重连" : "离线可用";
          this.startPoll();
          this.scheduleReconnect();
        }
      }, 6000);
    },

    table() {
      return progressTable();
    },
    applyRow(row) {
      if (this.pending || !row || typeof row !== "object") return false;
      const ts = Number(row.ts) || 0;
      if (ts && ts < this.rev) return false;
      const next = row.payload && typeof row.payload === "object" ? row.payload : null;
      if (!next) return false;
      this.rev = ts || Date.now();
      const normalized = normalizeProgress(next);
      const changed = JSON.stringify({ ...normalized, lastSeenAt: 0 }) !== JSON.stringify({ ...state.progress, lastSeenAt: 0 });
      state.progress = normalized;
      this.base = JSON.parse(JSON.stringify(state.progress));
      try { localStorage.setItem(`academy-progress-cache-${Auth.session?.id}`, JSON.stringify(state.progress)); } catch (_) { }
      return changed;
    },
    ingestStaff(row) {
      if (!row?.user_id || row.user_id.startsWith("doc:")) return;
      const progress = normalizeProgress(row.payload);
      StaffProgress.rows.set(row.user_id, {
        progress,
        lastSeenAt: Number(progress.lastSeenAt) || Number(row.ts) || 0,
        available: true
      });
      if (state.route?.name === "ops" && currentOpsRoute().section === "staff") refreshBackgroundView();
    },
    refreshView() {
      const stay = state.route?.name;
      const editingOps = stay === "ops" && (["add", "edit"].includes(currentOpsRoute().mode) || ["tasks", "status", "layout"].includes(currentOpsRoute().section));
      if (editingOps) {
        updateNotificationButton();
        return;
      }
      if (stay === "home" || stay === "messages" || stay === "learn" || stay === "exams" || stay === "me" || stay === "result" || stay === "ops") {
        refreshBackgroundView();
      } else {
        updateNotificationButton();
      }
    },
    pull() {
      const id = Auth.session?.id;
      if (this.pullPromise && this.pullAccount === id) return this.pullPromise;
      this.pullAccount = id;
      const request = this.pullRemote().finally(() => {
        if (this.pullPromise === request) this.pullPromise = null;
      });
      this.pullPromise = request;
      return request;
    },
    async pullRemote() {
      const id = Auth.session?.id;
      if (!id) return false;
      const gate = this.progressGate?.account === id
        ? this.progressGate : (this.progressGate = { account: id, ready: false, event: null });
      gate.ready = false;
      const writeRevision = this.writeRevision;
      const pending = await window.AcademyStore.reliable.status();
      if (Auth.session?.id !== id || this.progressGate !== gate) return false;
      // A local edit made while IndexedDB was being read must retain priority.
      this.pending = this.writeRevision !== writeRevision || pending.entries.some(op => op.path === `progress:${id}`);
      gate.ready = true;
      const deferred = gate.event;
      gate.event = null;
      if (deferred) this.receiveProgress(deferred.eventType, deferred.record);
      if (this.pending) return true;
      const rows = await window.AcademyStore.restSelect(this.table(), {
        select: "user_id,payload,ts,updated_at",
        user_id: `eq.${id}`
      });
      if (Auth.session?.id !== id) return false;
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row) return true;
      if (this.applyRow(row)) this.refreshView();
      return true;
    },
    async persist(row) {
      return window.AcademyStore.restUpsert(this.table(), row, "user_id");
    },
    push() {
      const id = Auth.session?.id;
      if (!id) return;
      this.writeRevision += 1;
      const snapshot = JSON.parse(JSON.stringify(state.progress));
      const base = this.base;
      this.pending = true;
      window.AcademyStore.saveProgress(id, snapshot, base).then(() => {
        this.base = snapshot;
        try { localStorage.setItem(`academy-progress-cache-${id}`, JSON.stringify(snapshot)); } catch (_) {}
      }).catch(error => { this.setStatus('offline', error.message); });
    },
    flush() { return window.AcademyStore.reliable.flush(); },
    startPoll() {
      if (this.poll) return;
      const check = () => { if (document.hidden) return; return this.pull().then((ok) => {
        if (!this.socketLive) {
          this.setStatus(ok ? "online" : navigator.onLine ? "connecting" : "offline", ok ? "在线同步" : navigator.onLine ? "正在重连" : "离线可用");
          this.scheduleReconnect();
        }
      }).catch(() => {
        if (!this.socketLive) {
          this.setStatus(navigator.onLine ? "connecting" : "offline", navigator.onLine ? "正在重连" : "离线可用");
          this.scheduleReconnect();
        }
      }); };
      check();
      this.poll = window.AcademyStore.poll(check, { interval: () => this.socketLive ? 60000 : 5000 });
    },
    stopPoll() {
      if (!this.poll) return;
      this.poll.stop();
      this.poll = 0;
    },
    scheduleReconnect() {
      // The shared manager owns retry/backoff for an existing subscription.
      // This hook only registers progress when boot/auth has not done so yet.
      if (!this.channel && Auth.session && navigator.onLine) this.connect();
    },
    receiveProgress(eventType, record) {
      if (!Auth.session || record.user_id !== Auth.session.id) return;
      const gate = this.progressGate;
      if (!gate || gate.account !== Auth.session.id) return;
      if (!gate.ready) {
        // Rows are full snapshots: retain the latest delivery without growing a
        // queue while local persistence is slow or unavailable.
        gate.event = { eventType, record };
        return;
      }
      if (eventType === "DELETE") {
        if (this.pending) return;
        state.progress = defaults();
        this.rev = Date.now();
        this.refreshView();
        return;
      }
      if (Date.now() < this.skipUntil) return;
      if (this.applyRow(record)) {
        this.setStatus("live", "实时在线");
        this.refreshView();
      }
    },
    subscribe() {
      const channel = this.sb.channel("academy-progress-live");
      this.channel = channel;
      this.joining = true;
      this.channelAccount = Auth.session?.id;
      const account = this.channelAccount;
      channel.on("postgres_changes", { event: "*", schema: "public", table: this.table() }, ({ eventType, new: row, old: prev }) => {
        if (this.channel !== channel || Auth.session?.id !== account) return;
        const record = row && Object.keys(row).length ? row : prev;
        if (!record) return;
        this.ingestStaff(record);
        if (record.user_id !== Auth.session?.id) return;
        this.receiveProgress(eventType, record);
      });
      channel.subscribe((status) => {
        if (this.channel !== channel) return;
        if (status === "SUBSCRIBED") {
          this.joining = false;
          this.socketLive = true;
          this.reconnectAttempt = 0;
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = 0;
          this.setStatus("live", "实时在线");
          this.startPoll();
          // Rejoin is not replay: fetch anything missed during the socket gap.
          const pending = this.pullPromise;
          Promise.resolve(pending).catch(() => {}).then(() => {
            if (this.channel === channel && Auth.session?.id === account) return this.pull();
          }).catch(() => {});
        } else if (status === "CONNECTING" || status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          this.joining = false;
          this.socketLive = false;
          this.setStatus(navigator.onLine ? "connecting" : "offline", navigator.onLine ? "正在重连" : "离线可用");
          this.startPoll();
          this.scheduleReconnect();
        }
      });

    },
    async connect() {
      if (this.connecting || (this.joining && this.channelAccount === Auth.session?.id) || !Auth.session) return;
      this.connecting = true;
      const account = Auth.session.id;
      if (this.progressGate?.account !== account) {
        this.progressGate = { account, ready: false, event: null };
      }
      const gate = this.progressGate;
      this.hydrated = false;
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = 0;
      this.setStatus(navigator.onLine ? "connecting" : "offline", navigator.onLine ? "正在连接" : "离线可用");
      this.stopPoll();
      if (this.channel && this.sb) {
        const oldChannel = this.channel;
        this.channel = null;
        this.socketLive = false;
        this.sb.removeChannel(oldChannel);
      }
      // HTTP hydration and the socket handshake are independent. A slow REST
      // response must neither delay subscription nor overwrite a live status.
      this.sb = window.AcademyStore.realtimeClient();
      this.connecting = false;
      if (this.sb) { this.subscribe(); this.startPoll(); }
      else {
        this.startPoll();
        this.scheduleReconnect();
      }
      try {
        const ok = await this.pull();
        if (this.progressGate !== gate || Auth.session?.id !== account) return;
        if (!this.socketLive) this.setStatus(ok ? "online" : "offline", ok ? "在线同步" : "离线可用");
      } catch (_) {
        if (this.progressGate !== gate || Auth.session?.id !== account) return;
        if (!this.socketLive) this.setStatus(navigator.onLine ? "connecting" : "offline", navigator.onLine ? "正在重连" : "离线可用");
      } finally {
        if (this.progressGate === gate && Auth.session?.id === account) this.hydrated = true;
      }
    }
  };

  const ContentSync = {
    path: "academy/content.json",
    channel: null,
    pullPromise: null,
    poll: 0,
    base: null,
    snapshot() {
      return {
        rev: contentRevision,
        updatedAt: Date.now(),
        courseGroups: DATA.courseGroups,
        lessons: DATA.lessons,
        exams: DATA.exams,
        notices: DATA.notices || [],
        homeLayout: HomeLayout.normalize(DATA.homeLayout),
      staffDirectory: DATA.staffDirectory,
      taskBoard: { ...DATA.taskBoard, staffGroups: {} }
      };
    },
    apply(payload) {
      const editing = state.route?.name === "ops" && (["add", "edit"].includes(currentOpsRoute().mode) || ["tasks", "status", "layout"].includes(currentOpsRoute().section));
      if (editing && !(currentOpsRoute().section === "layout" && !this.base)) return false;
      if (!this.base && payload) this.base = JSON.parse(JSON.stringify(payload));
      const source = payload?.data && typeof payload.data === "object" ? payload.data : payload;
      if (!source || !Array.isArray(source.lessons) || !Array.isArray(source.exams)) return false;
      const rev = Number(payload?.rev || source.rev) || 0;
      if (rev && rev < contentRevision) return false;
      const courseGroups = normalizeCourseGroups(source.courseGroups);
      const normalized = stripUnrelatedCurriculum({
        courseGroups,
        lessons: source.lessons.map(normalizeLesson),
        exams: source.exams.map(normalizeExam),
        notices: Array.isArray(source.notices) ? source.notices.map(normalizeNotice) : [],
        staffDirectory: normalizeStaffDirectory(source.staffDirectory, source.taskBoard?.staffGroups),
        taskBoard: source.taskBoard
      });
      const before = JSON.stringify([DATA.homeLayout, DATA.courseGroups, DATA.lessons, DATA.exams, DATA.notices, DATA.taskBoard, DATA.staffDirectory]);
      DATA.staffDirectory = normalized.staffDirectory;
      DATA.homeLayout = HomeLayout.normalize(source.homeLayout);
      DATA.courseGroups = normalized.courseGroups;
      DATA.lessons = normalized.lessons;
      DATA.exams = normalized.exams;
      DATA.notices = normalized.notices;
      DATA.taskBoard = normalizeTaskBoard(normalized.taskBoard, DATA.lessons, DATA.exams);
      contentRevision = rev || Date.now();
      saveOpsStore();
      this.base = JSON.parse(JSON.stringify(payload));
      const changed = before !== JSON.stringify([DATA.homeLayout, DATA.courseGroups, DATA.lessons, DATA.exams, DATA.notices, DATA.taskBoard, DATA.staffDirectory]);
      if (!changed) return false;
      // Sync updates the data model, not an active lesson/player, exam or embedded app.
      // Rebuilding these views would discard playback, answers or subprogram state.
      const keepActiveView = ["lesson", "exam", "embedded-app"].includes(state.route?.name);
      if (Auth.session && (!editing || currentOpsRoute().section === "layout")) {
        if (keepActiveView) updateNotificationButton();
        else if (editing) render();
        else refreshBackgroundView();
      }
      return true;
    },
    async pull() {
      if (this.pullPromise) { this.pullAgain = true; return this.pullPromise; }
      this.pullPromise = (async () => {
        const payload = await window.AcademyStore.getJSON(this.path);
        if (!payload) {
          if (Auth.isManager(Auth.session)) await this.publish();
          return false;
        }
        return this.apply(payload);
      })();
      try {
        return await this.pullPromise;
      } finally {
        this.pullPromise = null;
        if (this.pullAgain) { this.pullAgain = false; this.pull().catch(() => {}); }
      }
    },
    async publish() {
      contentRevision = Date.now();
      saveOpsStore();
      const payload = { rev: contentRevision, data: this.snapshot() };
      await window.AcademyStore.putJSON(this.path, payload, { base: this.base });
      this.base = JSON.parse(JSON.stringify(payload));
      if (this.channel) {
        this.channel.send({
          type: "broadcast",
          event: "content-version",
          payload: { rev: contentRevision }
        });
      }
      return true;
    },
    connect() {
      if (!this.channel) {
        this.channel = window.AcademyStore.channel("academy-content-live", {
          connected: async () => {
            if (this.pullPromise) await this.pullPromise.catch(() => {});
            return this.pull();
          },
          "content-version": (payload) => {
            if (Number(payload?.rev) > contentRevision) this.pull().catch(() => { });
          }
        });
      }
      this.pull().catch(() => { });
      if (!this.poll) this.poll = window.AcademyStore.poll(() => this.pull(), { interval: () => this.channel?.connected ? 60000 : 5000 });
      return this.channel;
    }
  };

  const ScheduleStatus = {
    path: "academy/schedule.json",
    cacheKey: "academy-schedule-cache-v1",
    data: { rev: 0, updatedAt: 0, assignments: {} },
    channel: null,
    pullPromise: null,
    poll: 0,
    loadCache() {
      try {
        this.apply(JSON.parse(localStorage.getItem(this.cacheKey) || "null"), false);
      } catch (_) { }
    },
    normalize(raw) {
      const assignments = raw?.assignments && typeof raw.assignments === "object" ? raw.assignments : {};
      return {
        rev: Number(raw?.rev) || 0,
        updatedAt: Number(raw?.updatedAt) || 0,
        assignments
      };
    },
    apply(raw, refresh = true) {
      if (!raw || typeof raw !== "object") return false;
      const next = this.normalize(raw);
      if (next.rev && next.rev <= this.data.rev) return false;
      this.data = next;
      try { localStorage.setItem(this.cacheKey, JSON.stringify(next)); } catch (_) { }
      if (refresh && Auth.session && state.route?.name === "home") refreshBackgroundView();
      return true;
    },
    async pull() {
      if (this.pullPromise) { this.pullAgain = true; return this.pullPromise; }
      this.pullPromise = window.AcademyStore.getJSON(this.path)
        .then((raw) => raw ? this.apply(raw) : false)
        .finally(() => {
          this.pullPromise = null;
          if (this.pullAgain) { this.pullAgain = false; this.pull().catch(() => {}); }
        });
      return this.pullPromise;
    },
    nextRestLabel(userId, from = new Date()) {
      if (!userId) return "下次休息还在安排中。";
      const start = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, "0")}-${String(from.getDate()).padStart(2, "0")}`;
      const nextKey = Object.keys(this.data.assignments || {}).sort().find((key) => {
        if (key < start || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
        return (this.data.assignments[key] || []).some((item) => item?.userId === userId && item?.shift === "off");
      });
      if (!nextKey) return "下次休息还在安排中。";
      if (nextKey === start) return "今天是你的休息日，好好放松一下。";
      const [year, month, day] = nextKey.split("-").map(Number);
      const date = new Date(year, month - 1, day);
      const weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(date);
      return `下次休息在${month}月${day}日，${weekday}。`;
    },
    connect() {
      if (!this.channel) {
        this.channel = window.AcademyStore.channel("academy-schedule-live", {
          connected: async () => {
            if (this.pullPromise) await this.pullPromise.catch(() => {});
            return this.pull();
          },
          "schedule-version": (payload) => {
            if (Number(payload?.rev) > this.data.rev) this.pull().catch(() => { });
          }
        });
      }
      this.pull().catch(() => { });
      if (!this.poll) this.poll = window.AcademyStore.poll(() => this.pull(), { interval: () => this.channel?.connected ? 60000 : 5000 });
      return this.channel;
    }
  };
  ScheduleStatus.loadCache();

  const Presence = {
    timer: 0,
    userId: "",
    lastTick: 0,
    active: false,
    capture(sync) {
      if (!Auth.session || !this.userId || this.userId !== Auth.session.id) return;
      const now = Date.now();
      if (this.active && this.lastTick) {
        const elapsed = Math.max(0, Math.floor((now - this.lastTick) / 1000));
        state.progress.onlineSeconds = (Number(state.progress.onlineSeconds) || 0) + elapsed;
        state.progress.minutes = Math.floor(state.progress.onlineSeconds / 60);
      }
      this.lastTick = now;
      state.progress.lastSeenAt = now;
      if (sync) Live.push();
    },
    start() {
      const id = Auth.session?.id || "";
      if (!id) return;
      if (this.timer && this.userId === id) return;
      this.stop();
      this.userId = id;
      this.lastTick = Date.now();
      this.active = document.visibilityState !== "hidden";
      state.progress.onlineSeconds = Math.max(Number(state.progress.onlineSeconds) || 0, (Number(state.progress.minutes) || 0) * 60);
      state.progress.lastSeenAt = Date.now();
      Live.push();
      this.timer = setInterval(() => this.capture(true), 30000);
    },
    visibility() {
      if (!this.timer) return;
      this.capture(true);
      this.active = document.visibilityState !== "hidden";
      this.lastTick = Date.now();
    },
    stop() {
      if (this.timer) this.capture(true);
      clearInterval(this.timer);
      this.timer = 0;
      this.userId = "";
      this.lastTick = 0;
      this.active = false;
    }
  };

  const StaffProgress = {
    rows: new Map(),
    loading: false,
    loadedAt: 0,
    async load(force) {
      if (!Auth.isManager(Auth.session) || this.loading) return;
      if (!force && this.loadedAt && Date.now() - this.loadedAt < 30000) return;
      this.loading = true;
      if (force) this.rows.clear();
      const people = Auth.list();
      try {
        const rows = await window.AcademyStore.restSelect(progressTable(), {
          user_id: "not.like.doc:*",
          select: "user_id,payload,ts,updated_at"
        });
        const byId = new Map((Array.isArray(rows) ? rows : []).map((row) => [row.user_id, row]));
        people.forEach((user) => {
          if (user.id === Auth.session.id) return;
          const row = byId.get(user.id);
          if (!row) {
            this.rows.set(user.id, { progress: defaults(), lastSeenAt: 0, available: false });
            return;
          }
          const progress = normalizeProgress(row.payload);
          this.rows.set(user.id, {
            progress,
            lastSeenAt: Number(progress.lastSeenAt) || Number(row.ts) || 0,
            available: true
          });
        });
      } catch (_) {
        people.forEach((user) => {
          if (user.id === Auth.session.id) return;
          if (!this.rows.has(user.id)) this.rows.set(user.id, { progress: defaults(), lastSeenAt: 0, available: false });
        });
      }
      this.loading = false;
      this.loadedAt = Date.now();
      if (state.route?.name === "ops" && currentOpsRoute().section === "staff") refreshBackgroundView();
    }
  };

  function save() {
    Live.push();
  }

  function today() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function touchStreak() {
    const day = today();
    if (state.progress.streakDate === day) return;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const y = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;
    state.progress.streak = state.progress.streakDate === y ? state.progress.streak + 1 : 1;
    state.progress.streakDate = day;
    save();
  }

  // Content snapshots replace their arrays. The safety-course preset can
  // append to them in place, so length changes also invalidate the index.
  function itemById(items, id) {
    let cached = catalogIndexes.get(items);
    if (!cached || cached.length !== items.length) {
      const byId = new Map();
      for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);
      cached = { byId, length: items.length };
      catalogIndexes.set(items, cached);
    }
    return cached.byId.get(id);
  }

  function lessonById(id) {
    return itemById(DATA.lessons, id);
  }

  function examById(id) {
    return itemById(DATA.exams, id);
  }

  function lessonsIn(track) {
    return DATA.lessons.filter((item) => item.track === track);
  }

  function isDone(id) {
    const lesson = lessonById(id);
    return lesson ? lessonCompletedForProgress(lesson, state.progress) : Boolean(state.progress.completed[id]);
  }

  function progressBestScore(progress, examId) {
    const logs = progress?.examHistory?.[examId] || [];
    return logs.reduce((max, item) => Math.max(max, Number(item?.score ?? item) || 0), -1);
  }

  function lessonCompletedForProgress(lesson, progress) {
    if (!lesson) return false;
    if (progress?.completed?.[lesson.id]) return true;
    if (!lesson.requiredExamId) return false;
    const exam = examById(lesson.requiredExamId);
    return Boolean(exam && progressBestScore(progress, exam.id) >= exam.pass);
  }

  function completeLesson(id) {
    const lesson = lessonById(id);
    if (lesson?.requiredExamId && !lessonCompletedForProgress(lesson, state.progress)) return false;
    state.progress.completed[id] = Date.now();
    state.progress.last = { type: "lesson", id };
    touchStreak();
    save();
    updateNotificationButton();
    return true;
  }

  function completionRate() {
    const total = DATA.lessons.length + DATA.exams.length;
    const examDone = DATA.exams.filter((exam) => bestScore(exam.id) >= exam.pass).length;
    const done = DATA.lessons.filter((lesson) => isDone(lesson.id)).length + examDone;
    return total ? Math.round((done / total) * 100) : 0;
  }

  function bestScore(examId) {
    return progressBestScore(state.progress, examId);
  }

  function nextLesson() {
    if (state.progress.last?.type === "lesson") {
      const current = lessonById(state.progress.last.id);
      if (current && Gate.canLesson(current) && !isDone(current.id)) return current;
    }
    return DATA.lessons.find(item => Gate.canLesson(item) && !isDone(item.id)) || null;
  }

  function isUrgentTrack(trackId) {
    return Boolean(DATA.tracks.find((track) => track.id === trackId)?.urgent);
  }

  function examPassed(exam) {
    return bestScore(exam.id) >= exam.pass;
  }

  function contentMessageKey(kind, id, publishedAt) {
    const timestamp = Math.max(0, Number(publishedAt) || 0);
    return timestamp ? `${kind}:${id}:${timestamp}` : "";
  }

  function messageUnread(message) {
    return Boolean(message?.key && !state.progress.readMessages[message.key]);
  }

  function markMessageRead(key) {
    if (!key || state.progress.readMessages[key]) return false;
    state.progress.readMessages[key] = Date.now();
    save();
    updateNotificationButton();
    return true;
  }

  function markPublishedContentRead(kind, item) {
    if (item?.notify === false) return false;
    return markMessageRead(contentMessageKey(kind, item?.id, item?.publishedAt || item?.createdAt));
  }

  function forEachNotification(visit) {
    for (const lesson of DATA.lessons) {
      if (Gate.canLesson(lesson) && lesson.notify !== false && lesson.publishedAt > 0) {
        visit("lesson", lesson, contentMessageKey("lesson", lesson.id, lesson.publishedAt));
      }
    }
    for (const exam of DATA.exams) {
      if (Gate.canExam(exam) && exam.notify !== false && exam.publishedAt > 0) {
        visit("exam", exam, contentMessageKey("exam", exam.id, exam.publishedAt));
      }
    }
    for (const notice of DATA.notices || []) {
      if (notice.notify !== false && noticeVisibleTo(notice)) {
        visit("notice", notice, contentMessageKey("notice", notice.id, notice.createdAt));
      }
    }
  }

  function unreadNotificationCount() {
    const readMessages = state.progress.readMessages;
    let count = 0;
    forEachNotification((_kind, _item, key) => { if (key && !readMessages[key]) count++; });
    return count;
  }

  function inbox() {
    const pendingLessons = DATA.lessons.filter((item) => Gate.canLesson(item) && !isDone(item.id));
    const urgentLessons = pendingLessons.filter((item) => isUrgentTrack(item.track));
    const pendingExams = DATA.exams.filter((exam) => Gate.canExam(exam) && !examPassed(exam));
    const notices = [];
    forEachNotification((kind, item, key) => {
      if (kind === "lesson") {
        notices.push({
          key, tone: "info", kicker: "新课程", title: item.title,
          detail: `${item.summary} · ${minutesLabel(item.minutes)}`,
          act: "open-lesson", id: item.id, createdAt: item.publishedAt
        });
      } else if (kind === "exam") {
        notices.push({
          key, tone: "info", kicker: "新考试", title: item.title,
          detail: `${item.summary} · ${item.questions.length} 题`,
          act: "go", hash: `#/exam/${item.id}`, createdAt: item.publishedAt
        });
      } else {
        notices.push({
          key, tone: item.tone === "urgent" ? "urgent" : "info",
          kicker: coerceString(item.kicker, "运营通知"),
          title: coerceString(item.title, "新通知"),
          detail: coerceString(item.detail, "请尽快查看"),
          act: "go", id: item.id, createdAt: coerceNumber(item.createdAt, Date.now()),
          hash: `#/notice/${item.id}`
        });
      }
    });
    notices.sort((a, b) => b.createdAt - a.createdAt);
    const unreadNotices = notices.filter(messageUnread);
    return { pendingLessons, urgentLessons, pendingExams, notices, unreadNotices };
  }

  function parseHash() {
    const raw = (location.hash || "#/home").replace(/^#\/?/, "");
    const [path, query] = raw.split("?");
    const parts = path.split("/").filter(Boolean);
    const params = {};
    new URLSearchParams(query || "").forEach((value, key) => { params[key] = value; });
    if (!parts.length || parts[0] === "home") return { name: "home" };
    if (parts[0] === "messages") return { name: "messages" };
    if (parts[0] === "apps" && Auth.shortcuts.some(item => item.id === parts[1])) return { name: "embedded-app", app: parts[1] };
    if (parts[0] === "learn") return { name: "learn", type: params.type || "all", group: params.group || "all" };
    if (parts[0] === "exams") return { name: "exams" };
    if (parts[0] === "me") return { name: "me" };
    if (parts[0] === "ops") return {
      name: "ops",
      section: canonicalOpsSection(params.section),
      mode: canonicalOpsMode(params.mode),
      id: params.id
    };
    if (parts[0] === "lesson" && parts[1]) return { name: "lesson", id: parts[1] };
    if (parts[0] === "notice" && parts[1]) return { name: "notice", id: parts[1] };
    if (parts[0] === "exam" && parts[1] && parts[2] === "result") return { name: "result", id: parts[1], at: Number(params.at) || 0 };
    if (parts[0] === "exam" && parts[1]) return { name: "exam", id: parts[1] };
    return { name: "home" };
  }

  function currentHash() {
    return location.hash?.startsWith("#/") ? location.hash : "#/home";
  }

  function navigationState() {
    const current = history.state;
    return current && typeof current === "object" ? current : {};
  }

  function navigationTrail() {
    const current = navigationState();
    if (!current[NAVIGATION_STATE_KEY] || !Array.isArray(current.academyTrail)) return [];
    return current.academyTrail.filter(hash => typeof hash === "string" && hash.startsWith("#/"));
  }

  function replaceNavigationState(hash, trail) {
    const next = { ...navigationState(), [NAVIGATION_STATE_KEY]: true, academyTrail: trail };
    delete next.academyDepth;
    delete next.academyFrom;
    // Keep in-app navigation in this document's state so browser Back leaves the app.
    history.replaceState(next, "", hash);
  }

  function initializeNavigationState() {
    const current = navigationState();
    const trail = navigationTrail();
    if (!Array.isArray(current.academyTrail) && current[NAVIGATION_STATE_KEY]
      && Number(current.academyDepth) > 0 && typeof current.academyFrom === "string"
      && current.academyFrom.startsWith("#/") && current.academyFrom !== currentHash()) {
      trail.push(current.academyFrom);
    }
    replaceNavigationState(currentHash(), trail);
  }

  function go(hash, options = {}) {
    const target = hash?.startsWith("#/") ? hash : "#/home";
    const source = currentHash();
    if (source === target) {
      onRoute();
      return;
    }

    const trail = navigationTrail();
    if (!options.replace) {
      if (trail[trail.length - 1] === target) trail.pop();
      else trail.push(source);
    }
    replaceNavigationState(target, trail);
    onRoute();
  }

  function parentHashForRoute(route) {
    if (!route) return "#/home";
    if (route.name === "lesson") return "#/learn";
    if (route.name === "notice") return "#/messages";
    if (route.name === "embedded-app") return "#/home";
    if (route.name === "exam" || route.name === "result") return "#/exams";
    if (route.name === "ops") {
      if (route.mode === "add" || route.mode === "edit") return `#/ops?section=${route.section}`;
      return "#/home";
    }
    if (route.name === "learn" || route.name === "exams" || route.name === "me" || route.name === "messages") return "#/home";
    return "#/home";
  }

  function goToParentPage() {
    const trail = navigationTrail();
    if (trail.length) {
      replaceNavigationState(trail.pop(), trail);
      onRoute();
      return;
    }
    go(parentHashForRoute(state.route), { replace: true });
  }

  function setTheme(theme) {
    state.theme = theme;
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("app-theme", theme);
    const color = document.querySelector("meta[name='theme-color']");
    if (color) color.content = theme === "dark" ? "#111315" : "#f2f2f7";
  }

  function svgIcon(name) {
    const icons = {
      back: '<path d="M19 12H5m0 0 6-6m-6 6 6 6"/>',
      sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.2 4.2l1.4 1.4m12.8 12.8 1.4 1.4M2 12h2m16 0h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4"/>',
      moon: '<path d="M20 12.6A8 8 0 1 1 11.4 4 6.2 6.2 0 0 0 20 12.6Z"/>',
      bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/><path d="M10 21h4"/>',
      home: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
      learn: '<path d="M12 5v15M12 5C9 3 5 3 3 4v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-2-1-6-1-9 1Z"/>',
      exam: '<rect x="5" y="4" width="14" height="17" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/><path d="M9 11h6M9 15h6"/>',
      notes: '<path d="M18 10V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5M8 7h6M8 11h4"/><path d="m14 16 5-5 3 3-5 5-4 1Z" stroke="var(--accent)"/>',
      storeModel: '<path d="m12 2 9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5M12 12v10"/><path d="m7.5 4.5 9 5" stroke="var(--accent)"/>',
      stockReport: '<path d="M3.5 8 6 3.5h12L20.5 8v10.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2ZM3.5 8h17M12 3.5V8M7 12h4M7 15.5h2"/><path d="m13 15.5 2 2 4-4" stroke="var(--accent)"/>',
      schedule: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18"/><path d="M7 15h3M14 15h3M7 18h3" stroke="var(--accent)"/>',
      dimensions: '<path d="m4 16 12-12 4 4L8 20H4v-4Z"/><path d="m10 10 2 2m1-5 2 2m-8 4 2 2"/>',
      sop: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 9h16M10 9v12M4 15h16"/>',
      feedback: '<path d="M5 3h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7l-5 3v-3H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M7 8h10M7 12h7" stroke="var(--accent)"/>',
      me: '<circle cx="12" cy="8" r="3"/><path d="M5 19c1.4-3 3.8-4.5 7-4.5S17.6 16 19 19"/>',
      add: '<path d="M12 5v14M5 12h14"/>',
      group: '<rect x="4" y="5" width="16" height="5" rx="2"/><rect x="4" y="14" width="16" height="5" rx="2"/>'
    };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\"", "&quot;");
  }

  function truncateNoticeText(value, limit = 96) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    const chars = Array.from(text);
    if (chars.length <= limit) return text;
    return `${chars.slice(0, limit).join("").replace(/[，。；、,;\s]+$/u, "")}…`;
  }

  function numberedNoticeItems(value) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    const matches = Array.from(text.matchAll(/(?:^|\s)(\d{1,2})[.、]\s*([\s\S]*?)(?=(?:\s+\d{1,2}[.、]\s*)|$)/g));
    if (matches.length < 2 || (matches[0].index || 0) > 2) return [];
    return matches.map((match) => ({ number: match[1], text: match[2].trim() })).filter((item) => item.text);
  }

  function renderNoticePreview(detail) {
    const items = numberedNoticeItems(detail);
    if (items.length) {
      const visible = items.slice(0, 2);
      return `<div class="notice-preview-list">${visible.map((item) => `
        <span class="notice-preview-line"><b>${item.number}</b><span>${escapeHtml(truncateNoticeText(item.text, 76))}</span></span>
      `).join("")}</div>
      <div class="notice-preview-footer card-divider-top"><span>${items.length > visible.length ? `还有 ${items.length - visible.length} 项` : `${items.length} 项内容`}</span><b>查看全文 <i aria-hidden="true">›</i></b></div>`;
    }
    return `<p class="notice-preview-text">${escapeHtml(truncateNoticeText(detail, 120))}</p>
      <div class="notice-preview-footer card-divider-top"><span></span><b>查看详情 <i aria-hidden="true">›</i></b></div>`;
  }

  function renderNoticeDetail(detail) {
    const items = numberedNoticeItems(detail);
    if (!items.length) return `<p class="notice-detail-text">${escapeHtml(detail)}</p>`;
    return `<ol class="notice-detail-list">${items.map((item, index) => `
      <li${index ? ' class="card-divider-top"' : ""}><span>${item.number}</span><p>${escapeHtml(item.text)}</p></li>
    `).join("")}</ol>`;
  }

  function minutesLabel(n) {
    return `${n} 分钟`;
  }

  function progressRing(percent) {
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    return `<div class="ring-wrap ao-progress-disc" role="progressbar" aria-label="总学习进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}">
      <svg class="ao-progress-disc__ring" viewBox="0 0 64 64" aria-hidden="true">
        <circle class="ao-progress-disc__track" cx="32" cy="32" r="30.4" pathLength="100"/>
        <circle class="ao-progress-disc__value" cx="32" cy="32" r="30.4" pathLength="100" stroke-dasharray="${value} 100"/>
      </svg>
      <span>${value}%</span>
    </div>`;
  }

  function figure(kind) {
    if (kind === "day-flow") {
      return `<div class="figure">${["开炉", "高峰", "补货", "收档"].map((label, i) =>
        `<div style="display:flex;align-items:center;gap:10px;padding:8px 4px">
          <b style="width:22px;height:22px;border-radius:50%;background:var(--accent-soft);color:var(--accent);display:grid;place-items:center;font-size:12px">${i + 1}</b>
          <span>${label}</span>
          ${i < 3 ? "<span class='muted'>→</span>" : ""}
        </div>`).join("")}</div>`;
    }
    if (kind === "tools") {
      return `<div class="figure" style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        ${[["锅底备货", "每日补货"], ["翻台笔记", "交接短句"], ["翻台流水", "看高峰"], ["门店记账", "发生即记"]].map(([t, d]) =>
          `<div style="padding:10px;border-radius:12px;background:var(--surface-2)"><b>${t}</b><div class="muted">${d}</div></div>`).join("")}
      </div>`;
    }
    return "";
  }

  function renderBlocks(blocks) {
    return blocks.map((block) => {
      if (block.type === "lead") return `<p class="lead">${escapeHtml(block.text)}</p>`;
      if (block.type === "h") return `<h3>${escapeHtml(block.text)}</h3>`;
      if (block.type === "p") return `<p>${escapeHtml(block.text)}</p>`;
      if (block.type === "ul") return `<ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
      if (block.type === "ol") return `<ol>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ol>`;
      if (block.type === "callout") return `<div class="callout ${block.tone === "warn" ? "warn" : ""}"><b>${escapeHtml(block.title)}</b>${escapeHtml(block.text)}</div>`;
      if (block.type === "code") return `<pre class="pre">${escapeHtml(block.text)}</pre>`;
      if (block.type === "figure") return figure(block.kind);
      if (block.type === "table") {
        return `<table class="table"><thead><tr>${block.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${
          block.rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")
        }</tbody></table>`;
      }
      return "";
    }).join("");
  }

  function setTop(title, back) {
    document.getElementById("top-title").textContent = title;
    const backBtn = document.getElementById("back-btn");
    backBtn.hidden = false;
    document.querySelector(".app").classList.toggle("focus", Boolean(back));
  }

  function setTab(name) {
    document.querySelectorAll(".tab").forEach((tab) => {
      const active = tab.dataset.tab === name;
      tab.classList.toggle("active", active);
      if (active) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    });
  }

  function todayStatusForHour(hour) {
    if (hour < 5) return { greeting: "晚上好", restReminder: true };
    if (hour < 11) return { greeting: "早上好", restReminder: false };
    if (hour < 13) return { greeting: "中午好", restReminder: false };
    if (hour < 18) return { greeting: "下午好", restReminder: false };
    if (hour < 22) return { greeting: "晚上好", restReminder: false };
    return { greeting: "晚上好", restReminder: true };
  }

  function preserveTaskPosition(target, update) {
    const scroller = document.querySelector(".app.home-scroll") ? view() : null;
    const x = scroller ? scroller.scrollLeft : window.scrollX, y = scroller ? scroller.scrollTop : window.scrollY;
    const documentTop = target.getBoundingClientRect().top + y - (scroller ? scroller.getBoundingClientRect().top : 0);
    update();
    // A shorter stage near the page bottom must not clamp the document scroll
    // offset. Any necessary spare space belongs below the content, never above it.
    const height = scroller ? scroller.clientHeight : window.innerHeight;
    if ((scroller ? scroller.scrollHeight : document.documentElement.scrollHeight) < y + height) {
      target.style.minHeight = `${Math.ceil(y + height - documentTop)}px`;
    }
    (scroller || window).scrollTo({left:x, top:y, behavior:'instant'});
  }

  function renderHomeTaskRow(task) {

                  const item = task.data;
                  const isExam = task.kind === "exam";
                  const locked = isExam ? !Gate.canExam(item) : !Gate.canLesson(item);
                  const done = isExam ? bestScore(item.id) >= item.pass : isDone(item.id);
                  const score = isExam ? bestScore(item.id) : -1;
                  const action = locked ? "locked" : isExam ? "go" : "open-lesson";
                  const attrs = isExam ? `data-hash="#/exam/${item.id}"` : `data-id="${item.id}"`;
                  const meta = isExam ? `考试 · ${score >= 0 ? `${score} 分` : minutesLabel(item.minutes)}` : `${TYPE_LABEL[item.type]} · ${minutesLabel(item.minutes)}`;
                  const result = done ? "已完成" : locked ? "待授权" : isExam ? "去考试" : "去学习";
                  return `<button class="learning-task ${done ? "done" : ""} ${locked ? "locked" : ""}" data-act="${action}" ${attrs} aria-label="${escapeHtml(`${item.title}，${meta}，${result}`)}">
                    <span class="task-status" aria-hidden="true">${done ? "✓" : locked ? "锁" : ""}</span>
                    <span class="task-main">
                      <strong>${escapeHtml(item.title)}</strong>
                      <small>${meta}</small>
                    </span>
                    <span class="task-result">${done ? "" : locked ? "待授权" : `<i aria-hidden="true">›</i>`}</span>
                  </button>`;

  }

  function renderHomeTaskItems(items, stageId, openGroups, expand = expandTaskItems) {
    const seen = new Set();
    return items.map(entry => {
      const expanded = expand([entry]).map(item => ({ kind: item.kind, data: item.kind === "exam" ? examById(item.id) : lessonById(item.id) })).filter(task => task.data);
      const rows = expanded.filter(task => { const key = taskBoardEntryKey(task.kind, task.data.id); if (seen.has(key)) return false; seen.add(key); return true; });
      if (!["lesson-group", "exam-group"].includes(entry.kind)) return rows.map(renderHomeTaskRow).join("");
      const name = taskBoardEntry(entry.kind, entry.id)?.title || "分组已移除";
      const done = expanded.filter(task => task.kind === "exam" ? bestScore(task.data.id) >= task.data.pass : isDone(task.data.id)).length;
      const key = `${stageId}:${entry.kind}:${entry.id}`;
      return `<div class="learning-task-group-row ${expanded.length > 0 && done === expanded.length ? "done" : ""}"><span class="task-status" aria-hidden="true">${expanded.length > 0 && done === expanded.length ? "✓" : ""}</span><details class="learning-task-group" data-task-group-key="${escapeHtml(key)}" ${openGroups.has(key) ? "open" : ""}><summary aria-label="${escapeHtml(`${name}，${expanded.length > 0 && done === expanded.length ? "已完成" : "未完成"}，${done}/${expanded.length}`)}"><span class="task-group-title"><strong>${escapeHtml(name)}</strong><small>${taskEntryLabel(entry.kind)}</small></span><span>${done}/${expanded.length}<i aria-hidden="true">›</i></span></summary><div>${rows.length ? rows.map(renderHomeTaskRow).join("") : `<p class="task-group-empty">${expanded.length ? "内容已在此任务的其他位置列出" : "此分组暂无内容"}</p>`}</div></details></div>`;
    }).join("");
  }

  function renderHome(target = view(), preview = false) {
    const openTaskGroups = new Set(Array.from(target.querySelectorAll("[data-task-group-key][open]")).map(group => group.dataset.taskGroupKey));
    const previousStage = target.querySelector('.learning-stage:not([hidden])')?.dataset.stageKey;
    if (!preview) setTop("Auto Office", false);
    if (!preview) setTab("home");
    const box = inbox();
    const next = box.urgentLessons[0] || nextLesson();
    const now = new Date();
    const todayStatus = todayStatusForHour(now.getHours());
    const weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(now);
    const date = `${now.getMonth() + 1}月${now.getDate()}日，${weekday}`;
    const dateTime = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const memberName = escapeHtml(Auth.session?.name || "学员");
    // Render actionable items directly, avoiding post-render dashboard replacement.
    const pendingItems = [
      { count: box.pendingExams.length, icon: "exam", title: "项考试待完成", action: "去考试", hash: "#/exams" },
      { count: box.pendingLessons.length, icon: "learn", title: "门课程待学习", action: "继续学习", lessonId: next?.id, hash: "#/learn" },
      { count: box.unreadNotices.length, icon: "bell", title: "条未读消息", action: "查看消息", hash: "#/messages" }
    ].filter(item => item.count > 0);
    const importantExams = DATA.exams
      .filter((exam) => Gate.canExam(exam) && (isUrgentTrack(exam.track) || bestScore(exam.id) < exam.pass))
      .sort((a, b) => Number(isUrgentTrack(b.track)) - Number(isUrgentTrack(a.track)));
    const importantMessages = box.unreadNotices.slice(0, 5);
    const taskBoard = normalizeTaskBoard(DATA.taskBoard, DATA.lessons, DATA.exams);
    const expand = createTaskExpander();
    const stages = taskBoard.stages.filter(stage => noticeVisibleTo(stage)).map((stage) => {
      const tasks = expand(stage.items).map((item) => ({
        kind: item.kind,
        data: item.kind === "exam" ? examById(item.id) : lessonById(item.id)
      })).filter((item) => item.data);
      const progress = taskItemProgress(stage.items, entry => entry.kind === "lesson" ? isDone(entry.id) : bestScore(entry.id) >= examById(entry.id).pass, expand);
      const done = progress.done;
      const available = tasks.some((task) => task.kind === "lesson" ? Gate.canLesson(task.data) : Gate.canExam(task.data));
      return {
        id: stage.id,
        items: stage.items,
        total: progress.total,
        tasks,
        done,
        available,
        title: stage.title,
        label: stage.label,
        percent: progress.total ? Math.round((done / progress.total) * 100) : 0
      };
    });
    const retainedStage = stages.findIndex(stage => stage.id === previousStage);
    const activeStage = retainedStage >= 0 ? retainedStage : Math.max(0, stages.findIndex((stage) => stage.available && stage.done < stage.total));
    const taskBoardTotal = stages.reduce((sum, stage) => sum + stage.total, 0);
    const taskBoardDone = stages.reduce((sum, stage) => sum + stage.done, 0);

    target.innerHTML = `
      <header data-home-block="status" class="hello home-status" aria-label="今日状态">
        <div class="home-status-copy">
          <h2>${todayStatus.greeting}，${memberName}。</h2>
          <div class="home-status-meta">
            <p>今天是<time datetime="${dateTime}">${date}</time>。</p>
            <p>${escapeHtml(ScheduleStatus.nextRestLabel(Auth.session?.id, now))}</p>
          </div>
          ${todayStatus.restReminder ? `<p class="home-rest-reminder">夜深了，早点休息。</p>` : ""}
        </div>
        ${progressRing(completionRate())}
        <div id="home-daily-status" class="home-daily-status ao-notice" hidden></div>
      </header>
      <section data-home-block="shortcuts" class="home-shortcuts" aria-labelledby="home-shortcuts-title">
        <header class="home-shortcuts-head">
          <div><h3 id="home-shortcuts-title">快捷访问</h3></div>
        </header>
        <div class="home-shortcut-grid">
          ${Auth.shortcuts.filter(item => Auth.canShortcut(Auth.session, item.id) || Auth.session?.hideRestrictedShortcuts === false).map(item => {
            const allowed = Auth.canShortcut(Auth.session, item.id);
            return `<button type="button" class="home-app-shortcut" data-act="go" data-hash="#/apps/${item.id}" aria-label="${allowed ? "在 Auto Office 内打开" : "无访问权限："}${item.title}">
              <span class="shortcut-icon" aria-hidden="true">${svgIcon(item.icon)}</span>
              <span class="home-app-shortcut-copy"><strong>${item.title}</strong>${allowed ? "" : '<small class="shortcut-locked">🔒 无访问权限</small>'}</span>
            </button>`;
          }).join("")}
          ${Auth.shortcuts.some(item => Auth.canShortcut(Auth.session, item.id)) || Auth.session?.hideRestrictedShortcuts === false ? "" : '<p class="muted">暂无可用快捷功能，请联系店长开放权限。</p>'}
        </div>
      </section>
      <section data-home-block="workbench" class="home-pending" aria-labelledby="home-pending-title">
        <h3 id="home-pending-title">待办</h3>
        <div class="pending-list">
          ${pendingItems.length ? pendingItems.map((item, index) => `<button type="button" class="pending-row ${index === 0 ? "is-priority" : ""}" data-act="${item.lessonId ? "open-lesson" : "go"}" ${item.lessonId ? `data-id="${escapeHtml(item.lessonId)}"` : `data-hash="${item.hash}"`}>
            <span class="pending-icon" aria-hidden="true">${svgIcon(item.icon)}</span>
            <strong>${item.count} ${item.title}</strong>
            <span class="pending-action ao-primary">${item.action}</span>
          </button>`).join("") : `<div class="pending-empty">当前待办已完成 <span aria-hidden="true">✓</span></div>`}
        </div>
      </section><section data-home-block="tasks" class="learning-plan">
        <header class="learning-plan-head">
          <h3>我的任务</h3>
          <strong><small>已完成</small><b>${taskBoardDone}/${taskBoardTotal}</b></strong>
        </header>
        ${!stages.length ? `<p class="empty">暂无分配给你的任务。</p>` : ""}
        <div class="stage-tabs" role="tablist" aria-label="我的任务">
          ${stages.map((stage, index) => `
            <button type="button" class="stage-tab ${index === activeStage ? "on" : ""} ${!stage.available ? "locked" : ""}" id="academy-stage-tab-${index}" role="tab" aria-label="${escapeHtml(stage.label || `任务 ${index + 1}`)}，${escapeHtml(stage.title)}，已完成 ${stage.done}/${stage.total} 项" aria-selected="${index === activeStage}" aria-controls="academy-stage-${index}" tabindex="${index === activeStage ? "0" : "-1"}" data-stage-target="academy-stage-${index}">
              <span>${escapeHtml(stage.label || stage.title)}</span>
            </button>`).join("")}
        </div>
        <div class="learning-stages">
          ${stages.map((stage, stageIndex) => `
            <section class="learning-stage" data-stage-key="${escapeHtml(stage.id)}" id="academy-stage-${stageIndex}" role="tabpanel" aria-labelledby="academy-stage-tab-${stageIndex}" ${stageIndex === activeStage ? "" : "hidden"}>
              <div class="learning-stage-head">
                <div class="learning-stage-copy"><h4>${escapeHtml(stage.title)}</h4><small>已完成 ${stage.done}/${stage.total} 项</small></div>
              </div>
              <div class="stage-progress" style="--progress-segments:${Math.max(1, stage.total)}" role="progressbar" aria-label="阶段进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${stage.percent}"><i style="width:${stage.percent}%"></i></div>
              <div class="task-list">
                ${renderHomeTaskItems(stage.items, stage.id, openTaskGroups, expand)}
              </div>
            </section>`).join("")}
        </div>
      </section>
      <section data-home-block="messages"><div class="sec-title"><h3>重要消息</h3><span>${importantMessages.length}</span></div>
      ${importantMessages.length ? importantMessages.map((item) => `
        <button class="card notice unread-message ${item.tone === "urgent" ? "urgent" : ""}" data-act="${item.act}" data-message-key="${escapeHtml(item.key)}" ${item.id ? `data-id="${item.id}"` : ""} ${item.hash ? `data-hash="${item.hash}"` : ""}>
          <div class="kicker"><span class="message-alarm">${svgIcon("bell")}</span>${escapeHtml(item.kicker)}</div>
          <strong>${escapeHtml(item.title)}</strong>
          <p class="muted">${escapeHtml(item.detail)}</p>
        </button>`).join("") : `<div class="card notice clear"><strong>暂无待处理消息</strong></div>`}
      </section><section data-home-block="exams"><div class="sec-title"><h3>重要考试</h3><span>${importantExams.length}</span></div>
      ${importantExams.length ? importantExams.slice(0, 4).map((exam) => {
          const best = bestScore(exam.id);
          return `<button class="card lesson-card" data-act="go" data-hash="#/exam/${exam.id}">
            <div class="top"><span class="ops-tag">${isUrgentTrack(exam.track) ? "关键考核" : "待复查"}${best >= 0 ? ` · ${best}分` : ""}</span><span>${minutesLabel(exam.minutes)}</span></div>
            <strong>${escapeHtml(exam.title)}</strong>
            <p class="muted">${escapeHtml(exam.summary)}</p>
          </button>`;
        }).join("") : `<div class="card notice clear"><strong>暂无待完成的重要考试</strong></div>`}
    </section>`;
    HomeLayout.apply(target, DATA.homeLayout, preview);
    window.AcademyWorkbench?.render(target);
    if (preview) return;
    window.AcademyDailyStatus.connect();
    target.querySelectorAll("[data-stage-target]").forEach((button) => {
      button.addEventListener("click", () => {
        preserveTaskPosition(target, () => {
          target.querySelectorAll(".stage-tab").forEach((item) => {
            const selected = item === button;
            item.classList.toggle("on", selected);
            item.setAttribute("aria-selected", String(selected));
            item.tabIndex = selected ? 0 : -1;
          });
          target.querySelectorAll(".learning-stage").forEach((stage) => {
            stage.hidden = stage.id !== button.dataset.stageTarget;
          });
        });
      });
      button.addEventListener("keydown", (event) => {
        const tabs = [...target.querySelectorAll(".stage-tab")];
        const index = tabs.indexOf(button);
        const targetIndex = event.key === "ArrowRight" ? (index + 1) % tabs.length
          : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
            : event.key === "Home" ? 0
              : event.key === "End" ? tabs.length - 1
                : -1;
        if (targetIndex < 0) return;
        event.preventDefault();
        tabs[targetIndex].focus({ preventScroll: true });
        tabs[targetIndex].click();
      });
    });
  }

  const CourseSearch = {
    cache: new Map(),
    loading: null,
    normalize(value) {
      return String(value || "").normalize("NFKC").toLowerCase().replace(/[\s\-_·，。！？、：；（）()]/g, "");
    },
    ensure() {
      if (window.pinyinPro?.pinyin) return Promise.resolve(true);
      if (this.loading) return this.loading;
      this.loading = new Promise((resolve) => {
        const existing = document.querySelector("script[data-academy-pinyin]");
        if (existing) {
          existing.addEventListener("load", () => resolve(Boolean(window.pinyinPro?.pinyin)), { once: true });
          existing.addEventListener("error", () => resolve(false), { once: true });
          return;
        }
        const script = document.createElement("script");
        script.src = "../vendor/pinyin-pro.min.js";
        script.async = true;
        script.dataset.academyPinyin = "true";
        script.onload = () => resolve(Boolean(window.pinyinPro?.pinyin));
        script.onerror = () => resolve(false);
        document.head.appendChild(script);
      });
      return this.loading;
    },
    phonetic(text) {
      const source = String(text || "");
      if (this.cache.has(source)) return this.cache.get(source);
      let result = { full: "", initial: "" };
      if (window.pinyinPro?.pinyin && source) {
        try {
          result = {
            full: this.normalize(window.pinyinPro.pinyin(source, { toneType: "none", type: "array" }).join("")),
            initial: this.normalize(window.pinyinPro.pinyin(source, { pattern: "first", toneType: "none" }))
          };
        } catch (_) { }
      }
      this.cache.set(source, result);
      return result;
    },
    sequence(text, query) {
      if (query.length < 2 || query.length > text.length) return false;
      let cursor = 0;
      for (const char of text) {
        if (char === query[cursor]) cursor += 1;
        if (cursor === query.length) return true;
      }
      return false;
    },
    fieldScore({ text, normalized }, query, weight) {
      if (!normalized) return 0;
      if (normalized === query) return 180 * weight;
      if (normalized.startsWith(query)) return 150 * weight;
      if (normalized.includes(query)) return 125 * weight;
      const phonetic = this.phonetic(text);
      if (phonetic.initial === query) return 145 * weight;
      if (phonetic.initial.startsWith(query)) return 130 * weight;
      if (phonetic.initial.includes(query)) return 115 * weight;
      if (phonetic.full.startsWith(query)) return 120 * weight;
      if (phonetic.full.includes(query)) return 105 * weight;
      if (this.sequence(normalized, query)) return 60 * weight;
      if (this.sequence(phonetic.initial, query)) return 52 * weight;
      if (this.sequence(phonetic.full, query)) return 45 * weight;
      return 0;
    },
    fields(lesson) {
      const blockText = Array.isArray(lesson.blocks)
        ? lesson.blocks.map((block) => [block.text, block.title, ...(block.items || [])].filter(Boolean).join(" ")).join(" ")
        : "";
      return [lesson.title, lesson.summary, lesson.track, blockText].map(text => ({ text, normalized: this.normalize(text) }));
    },
    rank(fields, query) {
      if (!query) return 1;
      return Math.max(
        this.fieldScore(fields[0], query, 4),
        this.fieldScore(fields[1], query, 2),
        this.fieldScore(fields[2], query, 1.4),
        this.fieldScore(fields[3], query, 1)
      );
    }
  };

  function renderCourseCards(items) {
    if (!items.length) return `
      <div class="course-search-empty">
        <strong>没有找到相关课程</strong>
        <p>换个关键词试试，例如课程名称、内容关键词或拼音首字母。</p>
      </div>`;
    return items.map((lesson) => {
      const locked = !Gate.canLesson(lesson);
      const done = isDone(lesson.id);
      const groupBadges = lessonGroupNames(lesson).map((name) => `<span>${escapeHtml(name)}</span>`).join("");
      const accessibleState = done ? "已学习" : locked ? "需授权" : `${TYPE_LABEL[lesson.type]}，${minutesLabel(lesson.minutes)}`;
      return `<button class="card lesson-card course-result ${done ? "is-complete" : ""}" data-act="open-lesson" data-id="${lesson.id}" ${done ? 'data-course-learned="true"' : 'data-course-pending="true"'} aria-label="${escapeHtml(`${lesson.title}，${accessibleState}`)}">
        <div class="course-result-body">
          <div class="top"><span class="tag">${locked ? "需授权" : TYPE_LABEL[lesson.type]}</span>${done ? "" : `<span>${minutesLabel(lesson.minutes)}</span>`}</div>
          ${groupBadges ? `<div class="course-group-badges" aria-label="课程分类">${groupBadges}</div>` : ""}
          <strong>${escapeHtml(lesson.title)}</strong>
          <p class="muted">${locked ? "店长授权后可学" : escapeHtml(lesson.summary)}</p>
        </div>
      </button>`;
    }).join("");
  }

  const courseGroupExpansion = new Map();

  function renderGroupedCourses(items, renderer, scope, forceOpen = false) {
    if (!items.length) return renderer(items);
    const configuredGroups = DATA.courseGroups || [];
    const members = new Map(configuredGroups.map(group => [group.id, []]));
    const ungrouped = [];
    for (const item of items) {
      let grouped = false;
      for (const id of new Set(item.groupIds || [])) {
        const group = members.get(id);
        if (!group) continue;
        group.push(item);
        grouped = true;
      }
      if (!grouped) ungrouped.push(item);
    }
    const groups = configuredGroups.map(group => ({ ...group, items: members.get(group.id) })).filter(group => group.items.length);
    if (ungrouped.length) groups.push({ id: "ungrouped", name: "未分组", items: ungrouped });
    return groups.map(group => {
      const key = `${scope}:${group.id}`;
      return `<details class="course-list-group" data-course-list-group="${escapeHtml(key)}" ${forceOpen || courseGroupExpansion.get(key) ? "open" : ""}><summary><strong>${escapeHtml(group.name)}</strong><span>${group.items.length} 门课程</span><i aria-hidden="true">›</i></summary><div class="course-list-group-content">${renderer(group.items)}</div></details>`;
    }).join("");
  }

  document.addEventListener("toggle", event => {
    if (event.target.matches?.("[data-course-list-group]")) courseGroupExpansion.set(event.target.dataset.courseListGroup, event.target.open);
  }, true);

  function renderLearn(type, groupId) {
    setTop("课程", false);
    setTab("learn");
    if (type !== "article" && type !== "video") type = "all";
    if (groupId !== "all" && !DATA.courseGroups.some((group) => group.id === groupId)) groupId = "all";
    const chips = [["all", "全部"], ["article", "图文"], ["video", "视频"]];
    const items = DATA.lessons.filter((item) => (type === "all" || item.type === type) && (groupId === "all" || item.groupIds?.includes(groupId)));
    let renderedCourses = renderGroupedCourses(items, renderCourseCards, "learn", groupId !== "all");
    view().innerHTML = `
      <div class="course-search" role="search">
        <span class="course-search-icon" aria-hidden="true"></span>
        <input id="course-search-input" type="search" inputmode="search" autocomplete="off" placeholder="搜索课程、内容或拼音简写" aria-label="搜索课程">
        <button type="button" id="course-search-clear" hidden>清空</button>
      </div>
      <div class="course-search-meta"><span id="course-search-count">共 ${items.length} 门课程</span></div>
      <div class="chips">
        ${chips.map(([id, label]) => `<button class="chip ${type === id ? "on" : ""}" data-act="go" data-hash="#/learn?type=${id}&group=${encodeURIComponent(groupId)}">${label}</button>`).join("")}
      </div>
      <div class="chips course-group-filters" aria-label="课程分类筛选">
        <button class="chip ${groupId === "all" ? "on" : ""}" data-act="go" data-hash="#/learn?type=${type}&group=all">全部分组</button>
        ${DATA.courseGroups.map((group) => `<button class="chip ${groupId === group.id ? "on" : ""}" data-act="go" data-hash="#/learn?type=${type}&group=${encodeURIComponent(group.id)}">${escapeHtml(group.name)}</button>`).join("")}
      </div>
      ${!Auth.canFull(Auth.session) ? `<p class="muted" style="margin-bottom:12px">当前是基本权限。视频和进阶课需要店长授权。</p>` : ""}
      <div id="course-search-results">${renderedCourses}</div>
    `;
    const input = document.getElementById("course-search-input");
    const clear = document.getElementById("course-search-clear");
    const results = document.getElementById("course-search-results");
    const count = document.getElementById("course-search-count");
    let searchFields;
    const updateResults = () => {
      const keyword = input.value.trim();
      const query = CourseSearch.normalize(keyword);
      if (query && !searchFields) searchFields = items.map(lesson => CourseSearch.fields(lesson));
      const matches = query
        ? items.map((lesson, index) => ({ lesson, index, score: CourseSearch.rank(searchFields[index], query) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => b.score - a.score || a.index - b.index)
          .map((item) => item.lesson)
        : items;
      // A duplicate input/search event can return the same cards. Compare the
      // live disclosures as well, since the learner may have toggled a group.
      const next = renderGroupedCourses(matches, renderCourseCards, "learn", Boolean(keyword) || groupId !== "all");
      const unchanged = next === renderedCourses && [...results.querySelectorAll("[data-course-list-group]")].every(group =>
        group.open === Boolean(keyword || groupId !== "all" || courseGroupExpansion.get(group.dataset.courseListGroup)));
      if (!unchanged) {
        results.innerHTML = next;
        renderedCourses = next;
      }
      count.textContent = keyword ? `找到 ${matches.length} 门课程` : `共 ${items.length} 门课程`;
      clear.hidden = !keyword;
    };
    input.addEventListener("input", updateResults);
    input.addEventListener("search", updateResults);
    clear.addEventListener("click", () => {
      input.value = "";
      updateResults();
      input.focus();
    });
    CourseSearch.ensure().then(() => {
      CourseSearch.cache.clear();
      if (state.route?.name === "learn" && input.isConnected && input.value.trim()) updateResults();
    });
  }

  function renderExams() {
    setTop("考试", false);
    setTab("exams");
    view().innerHTML = DATA.exams.map((exam) => {
      const best = bestScore(exam.id);
      const passed = best >= exam.pass;
      const locked = !Gate.canExam(exam);
      const accessibleState = passed ? `已通过，成绩 ${best} 分` : locked ? "需授权" : `${exam.questions.length} 题`;
      return `<button class="card lesson-card" data-act="${locked ? "locked" : "go"}" data-hash="#/exam/${exam.id}" ${passed ? 'data-exam-passed="true"' : ""} aria-label="${escapeHtml(`${exam.title}，${accessibleState}，${minutesLabel(exam.minutes)}`)}">
        <div class="top"><span class="tag">${locked ? "需授权" : `${exam.questions.length} 题`}</span><span>${minutesLabel(exam.minutes)}</span></div>
        <strong>${escapeHtml(exam.title)}</strong>
        <p class="muted">${locked ? "店长授权后可考" : escapeHtml(exam.summary)}</p>
      </button>`;
    }).join("");
  }

  function renderMe() {
    setTop("我的", false);
    setTab("me");
    const buildVersion = document.querySelector('meta[name="app-build-version"]')?.content || "";
    const versionLabel = /^[0-9a-f]{7,40}$/i.test(buildVersion) ? buildVersion : "开发版本";
    const done = DATA.lessons.filter(lesson => isDone(lesson.id)).length;
    const passed = DATA.exams.filter((exam) => bestScore(exam.id) >= exam.pass).length;
    const remainingLessons = DATA.lessons.length - done;
    const remainingExams = DATA.exams.length - passed;
    view().innerHTML = `
      <header class="account-overview">
        <div>
          <h2>${escapeHtml(Auth.session?.name || "学员")}</h2>
          <p>${Auth.canFull(Auth.session) ? "全部学习权限" : "基础学习权限"}</p>
          <p class="account-staff-groups" aria-label="岗位与用工类型">${escapeHtml(staffGroupLabel(Auth.session?.id))}</p>
        </div>
        <div class="account-progress">${progressRing(completionRate())}<span>总体学习进度</span></div>
      </header>
      <section class="account-learning" aria-label="学习概览">
        <div class="account-metrics">
          <button class="account-metric" data-act="go" data-hash="#/learn" aria-label="课程已完成 ${done} 门，共 ${DATA.lessons.length} 门，查看课程">
            <span>课程完成</span><strong>${done}<small> / ${DATA.lessons.length} 门</small></strong>
            <span class="metric-note card-divider-top">${remainingLessons ? `还差 ${remainingLessons} 门` : DATA.lessons.length ? "全部完成" : "暂无课程"}<i aria-hidden="true">›</i></span>
          </button>
          <button class="account-metric" data-act="go" data-hash="#/exams" aria-label="考试已通过 ${passed} 场，共 ${DATA.exams.length} 场，查看考试">
            <span>考试通过</span><strong>${passed}<small> / ${DATA.exams.length} 场</small></strong>
            <span class="metric-note card-divider-top">${remainingExams ? `还差 ${remainingExams} 场` : DATA.exams.length ? "全部通过" : "暂无考试"}<i aria-hidden="true">›</i></span>
          </button>
        </div>
      </section>
      <div class="sec-title"><h3>错题本</h3><span>${state.progress.wrong.length}</span></div>
      ${state.progress.wrong.length ? state.progress.wrong.slice(0, 8).map((item, index) =>
        `<button class="card lesson-card wrong-item" data-act="practice-wrong" data-index="${index}">
          <strong>${escapeHtml(item.stem)}</strong>
          <p class="muted">${escapeHtml(item.explain)}</p>
        </button>`).join("") : `<p class="empty">暂无错题</p>`}
      <section class="account-settings" aria-label="设置与账号">
        <div class="account-setting-group">
          <button class="account-setting-row" data-act="theme-toggle" role="switch" aria-checked="${state.theme === "dark"}">
            <span class="account-setting-icon">${svgIcon(state.theme === "dark" ? "moon" : "sun")}</span>
            <span class="account-setting-copy"><strong>深色模式</strong></span>
            <span class="account-switch" aria-hidden="true"><i></i></span>
          </button>
          ${Auth.isManager(Auth.session) ? `<button class="account-setting-row" data-act="go" data-hash="#/ops">
            <span class="account-setting-icon">${svgIcon("group")}</span>
            <span class="account-setting-copy"><strong>运营事务管理</strong></span>
            <span class="account-setting-chevron" aria-hidden="true">›</span>
          </button>` : ""}
        </div>
        <div class="account-setting-group account-session-group">
          <button class="account-logout" data-act="logout">退出账号</button>
        </div>
      </section>
      <p class="account-version">Auto Office · 版本 ${escapeHtml(versionLabel)}</p>
    `;
  }

  function staffAccessLabel(user) {
    if (user.access === "full") return "全部权限";
    if (user.access === "blocked") return "已停用";
    return "仅基本";
  }

  function renderOpsTabs(section) {
    const sections = [
      { key: "layout", icon: "home", label: "首页布局", fullLabel: "首页布局", count: 6 },
      { key: "lessons", icon: "learn", label: "课程", fullLabel: "课程内容", count: DATA.lessons.length },
      { key: "exams", icon: "exam", label: "考试", fullLabel: "考试题库", count: DATA.exams.length },
      { key: "notices", icon: "bell", label: "通知", fullLabel: "事务通知", count: (DATA.notices || []).length },
      { key: "tasks", icon: "group", label: "任务", fullLabel: "任务管理", count: (DATA.taskBoard?.stages || []).length },
      { key: "status", icon: "bell", label: "今日状态", fullLabel: "今日状态", count: 7 },
      { key: "staff", icon: "me", label: "员工", fullLabel: "员工与权限", count: Auth.list().length },
      { key: "security", icon: "me", label: "登录记录", fullLabel: "登录记录", count: null }
    ];
    return `<nav class="ops-subtabs" aria-label="运营事务导航">${sections.map((item) => `
      <button class="${section === item.key ? "on" : ""}" data-act="ops-tab" data-section="${item.key}" aria-label="${item.fullLabel}${item.count == null ? '' : `，${item.count} 项`}" ${section === item.key ? 'aria-current="page"' : ""}>
        <span class="ops-nav-mark">${svgIcon(item.icon)}</span>
        <span class="ops-nav-label">${item.label}</span>
        ${item.count == null ? '' : `<small>${item.count}</small>`}
      </button>
    `).join("")}</nav>`;
  }

  function lessonForEditor(raw) {
    const blocks = Array.isArray(raw?.blocks) ? raw.blocks : [];
    const track = normalizeTrack(raw?.track);
    const availableGroupIds = new Set((DATA.courseGroups || []).map((group) => group.id));
    const groupIds = normalizeLessonGroupIds(raw?.groupIds, track).filter((id) => availableGroupIds.has(id));
    return {
      id: raw?.id || "",
      title: coerceString(raw?.title, ""),
      track,
      groupIds,
      type: normalizeLessonType(raw?.type),
      minutes: Math.max(1, Math.round(coerceNumber(raw?.minutes, 3))),
      summary: coerceString(raw?.summary, ""),
      access: raw?.access === "basic" ? "basic" : "full",
      videoDurationSeconds: Math.max(0, Number(raw?.videoDurationSeconds) || 0),
      mediaUrl: coerceString(raw?.mediaUrl, ""),
      document: window.AcademyDocuments.normalize(raw?.document),
      requiredExamId: coerceString(raw?.requiredExamId, ""),
      requireConfirmation: raw?.requireConfirmation !== false,
      notify: raw?.id ? raw?.notify !== false : raw?.notify === true,
      blocks: blocks.length ? blocks : defaultBlocks(coerceString(raw?.summary, "课程内容待完善。")),
      scenes: Array.isArray(raw?.scenes) && raw.scenes.length ? raw.scenes : []
    };
  }

  function lessonCompletionLabel(lesson) {
    if (lesson.requiredExamId) {
      const exam = examById(lesson.requiredExamId);
      return exam ? `通过「${exam.title}」` : "关联考试不可用";
    }
    return lesson.requireConfirmation ? "员工确认完成" : "阅读或观看结束自动完成";
  }

  function examForEditor(raw) {
    return {
      id: raw?.id || "",
      title: coerceString(raw?.title, ""),
      track: normalizeTrack(raw?.track),
      pass: Math.max(1, Math.min(100, Math.round(coerceNumber(raw?.pass, 80)))),
      minutes: Math.max(1, Math.round(coerceNumber(raw?.minutes, 8))),
      summary: coerceString(raw?.summary, ""),
      notify: raw?.notify !== false,
      questions: Array.isArray(raw?.questions) ? raw.questions : []
    };
  }

  function noticeForEditor(raw) {
    return {
      id: raw?.id || "",
      title: coerceString(raw?.title, ""),
      kicker: coerceString(raw?.kicker, "运营通知"),
      detail: coerceString(raw?.detail, ""),
      tone: raw?.tone === "urgent" ? "urgent" : "info",
      createdAt: coerceNumber(raw?.createdAt, Date.now()),
      notify: raw?.notify !== false,
      audience: normalizeNoticeAudience(raw?.audience)
    };
  }

  function renderDateTimeInput(ms) {
    const date = new Date(coerceNumber(ms, Date.now()));
    const pad = (num) => String(num).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function renderDateLabel(ms) {
    const date = new Date(coerceNumber(ms, Date.now()));
    const pad = (num) => String(num).padStart(2, "0");
    return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function renderPublishToggle(id, checked, title, hint) {
    return `<label class="publish-option" for="${id}">
      <input id="${id}" type="checkbox" ${checked ? "checked" : ""}>
      <span><b>${title}</b><small>${hint}</small></span>
      <i aria-hidden="true"></i>
    </label>`;
  }

  function courseGroupName(groupId) {
    return DATA.courseGroups?.find((group) => group.id === groupId)?.name || "未命名分组";
  }

  function lessonGroupNames(lesson) {
    return (lesson?.groupIds || []).filter(id => DATA.courseGroups.some(group => group.id === id)).map(courseGroupName);
  }

  function lessonBlockTemplates(kind) {
    if (kind === "lead") return { type: "lead", text: "请先说清本课目标，再进入实操。" };
    if (kind === "h") return { type: "h", text: "关键知识点" };
    if (kind === "p") return { type: "p", text: "补充说明一段完整的话。可写执行标准、注意事项等。" };
    if (kind === "ul") return { type: "ul", items: ["需要员工记住的要点"] };
    if (kind === "ol") return { type: "ol", items: ["第一步要执行的操作"] };
    if (kind === "callout") return { type: "callout", tone: "key", title: "重点提醒", text: "将重要结论用简短句先说清。再给动作步骤。" };
    if (kind === "figure") return { type: "figure", kind: "day-flow" };
    if (kind === "table") return { type: "table", headers: ["名称", "标准"], rows: [["", ""]] };
    return null;
  }

  const LESSON_BLOCK_META = {
    lead: { label: "课程引导", hint: "先告诉员工这节课要学会什么", placeholder: "例如：完成本课后，你将掌握开炉前的检查流程。" },
    h: { label: "小标题", hint: "为接下来的内容划分章节", placeholder: "例如：第一步，检查设备" },
    p: { label: "正文", hint: "填写操作方法、标准或说明", placeholder: "直接填写员工需要阅读的内容……" },
    ul: { label: "要点清单", hint: "并列展示需要记住的事项" },
    ol: { label: "操作步骤", hint: "按顺序展示员工需要执行的动作" },
    callout: { label: "重点提示", hint: "突出容易遗漏或必须记住的内容", placeholder: "填写重点提醒……" },
    figure: { label: "课程图示", hint: "用图形帮助员工快速理解" },
    table: { label: "数据表格", hint: "适合配方、标准和对照信息" }
  };

  function renderLessonListEditor(block) {
    const items = Array.isArray(block.items) && block.items.length ? block.items : [""];
    return `<div class="lesson-list-editor">${items.map((item, index) => `
      <div class="lesson-list-row"><span>${index + 1}</span><input data-block-field="item" value="${escapeHtml(item)}" placeholder="填写一项内容"><button type="button" data-act="ops-lesson-remove-list-item" title="删除此项">×</button></div>
    `).join("")}</div><button type="button" class="inline-add" data-act="ops-lesson-add-list-item">+ 新增一项</button>`;
  }

  function renderLessonTableEditor(block) {
    const headers = Array.isArray(block.headers) && block.headers.length ? block.headers : ["名称", "标准"];
    const rows = Array.isArray(block.rows) && block.rows.length ? block.rows : [["", ""]];
    const columns = headers.length;
    return `<div class="lesson-table-actions">
      <span>直接填写表格内容</span>
      <div><button type="button" data-act="ops-lesson-add-table-column">+ 增加一列</button><button type="button" data-act="ops-lesson-remove-table-column">减少一列</button></div>
    </div>
    <div class="lesson-table-editor" style="--table-columns:${columns}">
      <div class="lesson-table-head">${headers.map((header) => `<input data-block-field="header" value="${escapeHtml(header)}" placeholder="列标题">`).join("")}</div>
      <div class="lesson-table-rows">${rows.map((row) => `
        <div class="lesson-table-row">${headers.map((_, index) => `<input data-block-field="cell" value="${escapeHtml(row[index] || "")}" placeholder="填写内容">`).join("")}<button type="button" data-act="ops-lesson-remove-table-row" title="删除此行">×</button></div>
      `).join("")}</div>
    </div>
    <button type="button" class="inline-add" data-act="ops-lesson-add-table-row">+ 增加一行</button>`;
  }

  function renderLessonBlockItem(block, index) {
    const type = LESSON_BLOCK_META[block?.type] ? block.type : "p";
    const meta = LESSON_BLOCK_META[type];
    const content = type === "callout" ? `
      <div class="wysiwyg-callout ${block.tone === "warn" ? "warn" : ""}">
        <div class="ops-grid">
          <label class="editor-field wysiwyg-callout-title"><span>提示标题</span><input data-block-field="title" value="${escapeHtml(block.title || "")}" placeholder="例如：必须确认"></label>
          <label class="editor-field wysiwyg-tone"><span>提示类型</span>
          <select data-block-field="tone">
            <option value="key" ${block.tone !== "warn" ? "selected" : ""}>重点</option>
            <option value="warn" ${block.tone === "warn" ? "selected" : ""}>警告</option>
          </select>
          </label>
        </div>
        <label class="editor-field wysiwyg-callout-text"><span>提示内容</span><textarea data-block-field="text" placeholder="${meta.placeholder}">${escapeHtml(block.text || "")}</textarea></label>
      </div>
    ` : type === "ul" || type === "ol" ? renderLessonListEditor(block) : type === "figure" ? `
      <div class="wysiwyg-figure-preview">${figure(block.kind || "day-flow")}</div>
      <label class="editor-field"><span>选择图示样式</span>
        <select data-block-field="kind">
          <option value="day-flow" ${block.kind === "day-flow" ? "selected" : ""}>门店一天流程</option>
          <option value="tools" ${block.kind === "tools" ? "selected" : ""}>门店工具箱</option>
        </select>
      </label>
      <p class="field-help">保存后会在课程中显示对应图示。</p>
    ` : type === "table" ? renderLessonTableEditor(block) : `
      <label class="editor-field wysiwyg-text-field wysiwyg-${type}">
        <span class="wysiwyg-field-label">${meta.label}内容</span>
        <textarea data-block-field="text" placeholder="${meta.placeholder}">${escapeHtml(block.text || "")}</textarea>
      </label>
    `;
    return `
      <article class="lesson-block-card wysiwyg-block" data-block-type="${type}">
        <header class="lesson-block-head">
          <div><button type="button" class="block-drag-handle" draggable="true" aria-label="拖拽调整${meta.label}顺序" title="按住拖拽排序"><span aria-hidden="true">⋮⋮</span><em>拖拽</em></button><span class="block-number">${index + 1}</span><strong>${meta.label}</strong><small>${meta.hint}</small></div>
          <div class="block-tools" aria-label="调整内容模块">
            <button type="button" data-act="ops-lesson-move-block" data-direction="up" title="上移">↑</button>
            <button type="button" data-act="ops-lesson-move-block" data-direction="down" title="下移">↓</button>
            <button type="button" class="danger-text" data-act="ops-lesson-remove-block" title="删除">删除</button>
          </div>
        </header>
        <div class="lesson-block-body wysiwyg-block-body">${content}</div>
      </article>
    `;
  }

  function collectLessonBlocksFromBuilder() {
    const cards = Array.from(document.querySelectorAll("#ops-lesson-block-builder .lesson-block-card"));
    const blocks = [];
    for (const card of cards) {
      const type = card.dataset.blockType;
      if (type === "ul" || type === "ol") {
        const items = Array.from(card.querySelectorAll("[data-block-field='item']")).map((input) => input.value.trim()).filter(Boolean);
        blocks.push({ type, items });
        continue;
      }
      if (type === "figure") {
        blocks.push({ type, kind: card.querySelector("[data-block-field='kind']")?.value || "day-flow" });
        continue;
      }
      if (type === "table") {
        const headers = Array.from(card.querySelectorAll("[data-block-field='header']")).map((input) => input.value.trim());
        const rows = Array.from(card.querySelectorAll(".lesson-table-row")).map((row) =>
          Array.from(row.querySelectorAll("[data-block-field='cell']")).map((input) => input.value.trim())
        );
        blocks.push({ type, headers, rows });
        continue;
      }
      const text = String(card.querySelector("[data-block-field='text']")?.value || "").trim();
      if (type === "callout") {
        blocks.push({
          type,
          tone: card.querySelector("[data-block-field='tone']")?.value === "warn" ? "warn" : "key",
          title: String(card.querySelector("[data-block-field='title']")?.value || "").trim(),
          text
        });
      } else {
        blocks.push({ type, text });
      }
    }
    return blocks;
  }

  function estimateLessonDuration(lesson, exams = []) {
    const strings = [];
    for (const block of lesson.blocks || []) {
      for (const key of ["text", "title", "items", "headers", "rows"]) {
        const collect = value => { if (typeof value === "string") strings.push(value); else if (Array.isArray(value)) value.forEach(collect); };
        collect(block[key]);
      }
    }
    if (lesson.type === "document" && lesson.document?.text) strings.push(lesson.document.text);
    const text = strings.join(" ").replace(/<[^>]*>/g, " ");
    const characters = (text.match(/[\p{Script=Han}]/gu) || []).length;
    const words = (text.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length;
    // Conservative training assumptions, not individual measured reading speed.
    const reading = characters / 300 + words / 200;
    const review = (lesson.blocks || []).reduce((sum, block) => sum + (block.type === "figure" ? .5 : block.type === "table" ? .25 : 0), 0);
    const video = lesson.type === "video" ? Math.max(0, Number(lesson.videoDurationSeconds) || 0) / 60 : 0;
    const exam = exams.find(exam => exam.id === lesson.requiredExamId);
    const examination = exam ? Math.max(0, Number(exam.minutes) || 0) : 0;
    return { minutes: Math.max(1, Math.ceil(reading + review + video + examination)), reading, review, video, examination, characters, words,
      incomplete: lesson.type === "video" && !video };
  }

  function updateLessonDuration() {
    const input = document.getElementById("ops-lesson-minutes");
    if (!input) return;
    const confirmation = document.getElementById("ops-lesson-require-confirmation")?.closest("label");
    if (confirmation) confirmation.hidden = Boolean(document.getElementById("ops-lesson-required-exam")?.value);
    let blocks = [];
    try { blocks = JSON.parse(document.getElementById("ops-lesson-blocks")?.value || "[]"); } catch (_) {}
    const result = estimateLessonDuration({ blocks, document: readDocumentEditor(), type: document.getElementById("ops-lesson-type")?.value,
      videoDurationSeconds: document.getElementById("ops-lesson-video-duration")?.value,
      requiredExamId: document.getElementById("ops-lesson-required-exam")?.value }, DATA.exams);
    input.value = result.minutes;
    const output = document.getElementById("ops-lesson-duration-output");
    if (output) output.textContent = `${result.incomplete ? "至少" : "约"} ${result.minutes} 分钟`;
    const hint = document.getElementById("ops-lesson-duration-hint");
    if (hint) hint.textContent = `${result.characters} 字 / ${result.words} 词 · 阅读 ${Math.ceil(result.reading + result.review)} 分钟${result.video ? ` · 视频 ${result.video.toFixed(1)} 分钟` : ""}${result.examination ? ` · 考试按上限 ${result.examination} 分钟` : ""}${result.incomplete ? " · 视频时长待读取，当前为部分估算" : " · 自动估算"}`;
  }

  function syncLessonBlocksJson() {
    const blocks = collectLessonBlocksFromBuilder();
    const area = document.getElementById("ops-lesson-blocks");
    if (blocks !== null && area) area.value = JSON.stringify(blocks, null, 2);
    updateLessonDuration();
    if (blocks !== null) saveLessonDraft();
    return blocks;
  }

  function refreshLessonBlockNumbers() {
    document.querySelectorAll("#ops-lesson-block-builder .lesson-block-card").forEach((card, index) => {
      const number = card.querySelector(".block-number");
      if (number) number.textContent = index + 1;
    });
  }

  function resizeLessonEditorFields(root = document) {
    root.querySelectorAll?.("textarea").forEach((area) => {
      area.style.height = "auto";
      area.style.height = `${Math.max(44, area.scrollHeight)}px`;
    });
  }

  let draggedLessonBlock = null;
  let touchLessonBlockDrag = null;

  function placeDraggedLessonBlock(clientY) {
    const builder = document.getElementById("ops-lesson-block-builder");
    if (!builder || !draggedLessonBlock) return;
    const siblings = Array.from(builder.querySelectorAll(".lesson-block-card")).filter((card) => card !== draggedLessonBlock);
    const before = siblings.find((card) => {
      const rect = card.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    });
    if (before) builder.insertBefore(draggedLessonBlock, before);
    else builder.appendChild(draggedLessonBlock);
  }

  function finishLessonBlockDrag() {
    if (!draggedLessonBlock) return;
    draggedLessonBlock.classList.remove("is-dragging");
    document.getElementById("ops-lesson-block-builder")?.classList.remove("is-sorting");
    draggedLessonBlock = null;
    touchLessonBlockDrag = null;
    refreshLessonBlockNumbers();
    syncLessonBlocksJson();
  }

  function onLessonBlockDragStart(event) {
    const handle = event.target.closest(".block-drag-handle");
    const card = handle?.closest(".lesson-block-card");
    if (!handle || !card) return;
    draggedLessonBlock = card;
    card.classList.add("is-dragging");
    card.parentElement?.classList.add("is-sorting");
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", card.dataset.blockType || "content-block");
    }
  }

  function onLessonBlockDragOver(event) {
    if (!draggedLessonBlock || !event.target.closest("#ops-lesson-block-builder")) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    placeDraggedLessonBlock(event.clientY);
  }

  function onLessonBlockDrop(event) {
    if (!draggedLessonBlock) return;
    event.preventDefault();
    finishLessonBlockDrag();
  }

  function onLessonBlockPointerDown(event) {
    if (event.pointerType === "mouse") return;
    const handle = event.target.closest(".block-drag-handle");
    const card = handle?.closest(".lesson-block-card");
    if (!handle || !card) return;
    draggedLessonBlock = card;
    touchLessonBlockDrag = { pointerId: event.pointerId, handle };
    handle.setPointerCapture?.(event.pointerId);
    card.classList.add("is-dragging");
    card.parentElement?.classList.add("is-sorting");
    event.preventDefault();
  }

  function onLessonBlockPointerMove(event) {
    if (!touchLessonBlockDrag || event.pointerId !== touchLessonBlockDrag.pointerId) return;
    event.preventDefault();
    if (event.clientY < 90) window.scrollBy(0, -10);
    else if (event.clientY > window.innerHeight - 90) window.scrollBy(0, 10);
    placeDraggedLessonBlock(event.clientY);
  }

  function onLessonBlockPointerEnd(event) {
    if (!touchLessonBlockDrag || event.pointerId !== touchLessonBlockDrag.pointerId) return;
    touchLessonBlockDrag.handle.releasePointerCapture?.(event.pointerId);
    finishLessonBlockDrag();
  }

  function refreshLessonListNumbers(card) {
    card?.querySelectorAll(".lesson-list-row").forEach((row, index) => {
      const number = row.querySelector("span");
      if (number) number.textContent = index + 1;
    });
  }

  function refreshLessonTableGrid(table) {
    const columns = table?.querySelectorAll("[data-block-field='header']").length || 1;
    if (table) table.style.setProperty("--table-columns", columns);
  }

  function emptyExamQuestion(index) {
    return normalizeQuestion({
      id: `q-${index + 1}-${Date.now()}`,
      type: "single",
      stem: `第 ${index + 1} 题`,
      options: ["是", "否"],
      answer: 0,
      explain: "暂无解析。"
    }, index);
  }

  function renderExamQuestionItem(question, index) {
    const data = normalizeQuestion(question, index);
    const questionType = data.type;
    const options = questionType === "judge" ? [] : Array.isArray(data.options) && data.options.length ? data.options : ["是", "否"];
    const safeStem = escapeHtml(data.stem);
    const answerSingleOptions = options.map((option, optionIndex) =>
      `<option value="${optionIndex}" ${optionIndex === data.answer ? "selected" : ""}>${escapeHtml(option)} (${optionIndex + 1})</option>`).join("");
    const answerMultiOptions = options.map((option, optionIndex) =>
      `<label class="ops-answer-item"><input type="checkbox" data-q="multi-answer" value="${optionIndex}" ${Array.isArray(data.answer) && data.answer.includes(optionIndex) ? "checked" : ""}>${escapeHtml(option)}</label>`).join("");
    const optionItems = options.map((option) =>
      `<div class="ops-option-row">
        <input type="text" data-q="option" value="${escapeHtml(option)}" placeholder="选项内容">
      </div>`).join("");
    const answerArea = questionType === "judge" ? `
      <label>标准答案
        <select data-q="judge-answer">
          <option value="true" ${data.answer === true ? "selected" : ""}>正确</option>
          <option value="false" ${data.answer === false ? "selected" : ""}>错误</option>
        </select>
      </label>` : questionType === "single" ? `
      <label>标准答案（单选）
        <select data-q="single-answer">${answerSingleOptions}</select>
      </label>` : `
      <label>标准答案（多选）
        <div class="ops-answer-box">${answerMultiOptions}</div>
      </label>`;
    return `
      <div class="ops-question" data-question-index="${index}">
        <div class="ops-question-head">
          <strong>题目 ${index + 1}</strong>
          <button type="button" class="ghost" data-act="ops-exam-remove-question">删除题目</button>
        </div>
        <label>题干<textarea data-q="stem" placeholder="请输入题干">${safeStem}</textarea></label>
        <div class="ops-grid">
          <label>题型
            <select data-q="type">
              <option value="single" ${questionType === "single" ? "selected" : ""}>单选</option>
              <option value="multi" ${questionType === "multi" ? "selected" : ""}>多选</option>
              <option value="judge" ${questionType === "judge" ? "selected" : ""}>判断</option>
            </select>
          </label>
          ${answerArea}
        </div>
        <label>选项
          <div class="ops-options" data-q="options">
            ${optionItems}
          </div>
          ${questionType === "judge" ? "<div class='muted'>判断题不需要选项</div>" : "<div class='muted'>直接修改选项内容，再选择正确答案</div>"}
        </label>
        <label>解析<textarea data-q="explain" placeholder="题目解析">${escapeHtml(data.explain)}</textarea></label>
      </div>
    `;
  }

  function renderExamQuestionBuilder(questions) {
    const list = Array.isArray(questions) && questions.length ? questions : [emptyExamQuestion(0)];
    return `<div id="ops-exam-question-builder" class="ops-question-builder">${list.map(renderExamQuestionItem).join("")}</div>`;
  }

  function collectExamQuestionsFromBuilder() {
    const wrapper = document.getElementById("ops-exam-question-builder");
    if (!wrapper) return [];
    const nodes = Array.from(wrapper.querySelectorAll(".ops-question"));
    const result = [];
    nodes.forEach((node, index) => {
      const type = coerceString(node.querySelector('[data-q="type"]')?.value, "single");
      const stem = coerceString(node.querySelector('[data-q="stem"]')?.value, `第 ${index + 1} 题请补充内容`);
      const explain = coerceString(node.querySelector('[data-q="explain"]')?.value, "暂无解析。");
      if (type === "judge") {
        result.push({
          id: `q-${index + 1}`,
          type,
          stem,
          answer: node.querySelector('[data-q="judge-answer"]')?.value === "true",
          explain
        });
        return;
      }
      const options = Array.from(node.querySelectorAll('[data-q="option"]')).map((input) => coerceString(input.value, ""));
      const cleanOptions = options.filter(Boolean);
      const finalOptions = cleanOptions.length ? cleanOptions : ["是", "否"];
      if (type === "multi") {
        const answers = Array.from(node.querySelectorAll('[data-q="multi-answer"]')).filter((box) => box.checked).map((box) => Number(box.value));
        result.push({
          id: `q-${index + 1}`,
          type,
          stem,
          options: finalOptions,
          answer: answers.length ? answers : [0],
          explain
        });
        return;
      }
      const singleAnswer = Math.max(0, Math.min(finalOptions.length - 1, Number(node.querySelector('[data-q="single-answer"]')?.value || 0)));
      result.push({
        id: `q-${index + 1}`,
        type,
        stem,
        options: finalOptions,
        answer: singleAnswer,
        explain
      });
    });
    return result.map((question, index) => normalizeQuestion(question, index));
  }

  function parseQuestionSource(sectionItem) {
    const source = parseJSONArray(sectionItem);
    if (source === null) return null;
    return source.map((question, index) => normalizeQuestion(question, index));
  }

  function parseLessonBlocks(sectionItem) {
    const source = parseJSONArray(sectionItem);
    if (source === null) return null;
    return source.length ? source : [];
  }

  function parseLessonScenes(sectionItem) {
    const source = parseJSONArray(sectionItem);
    if (source === null) return null;
    return source;
  }

  function renderOpsNoticeEditor(item) {
    const data = noticeForEditor(item);
    const timeValue = renderDateTimeInput(data.createdAt);
    const members = Auth.list().filter((user) => user.access !== "blocked");
    const audienceOptions = [
      { value: "all", title: "全体成员", hint: "默认，所有店长和员工都能收到" },
      { value: "staff", title: "普通员工", hint: "发送给所有非店长成员" },
      { value: "manager", title: "店长", hint: "仅店长可见" },
      { value: "selected", title: "指定成员", hint: "只发送给下方勾选的人" }
    ];
    return `
      <form class="card ops-editor" id="ops-editor">
        <p class="kicker">${data.id ? "编辑通知" : "新增通知"}</p>
        <label>标题<input id="ops-notice-title" value="${escapeHtml(data.title)}"></label>
        <label>标签<input id="ops-notice-kicker" value="${escapeHtml(data.kicker)}"></label>
        <label>内容<textarea id="ops-notice-detail">${escapeHtml(data.detail)}</textarea></label>
        <fieldset class="notice-audience">
          <legend>发送给 <span>必选，默认全体成员</span></legend>
          <div class="audience-options">
            ${audienceOptions.map((option) => `<label class="audience-option">
              <input type="radio" name="ops-notice-audience" value="${option.value}" ${data.audience.mode === option.value ? "checked" : ""}>
              <span><b>${option.title}</b><small>${option.hint}</small></span>
            </label>`).join("")}
          </div>
          <div class="audience-members">
            <p>指定成员 <small>选择“指定成员”后生效</small></p>
            ${members.length ? members.map((user) => `<label class="audience-member">
              <input type="checkbox" name="ops-notice-recipient" value="${escapeHtml(user.id)}" ${data.audience.userIds.includes(user.id) ? "checked" : ""}>
              <span><b>${escapeHtml(user.name)}</b><small>${user.role === "manager" ? "店长" : "员工"}</small></span>
            </label>`).join("") : `<p class="muted">暂无可选择成员</p>`}
          </div>
        </fieldset>
        <label>发布时间<input id="ops-notice-createdAt" type="datetime-local" value="${timeValue}"></label>
        <label>重要程度
          <select id="ops-notice-tone">
            <option value="info" ${data.tone === "info" ? "selected" : ""}>一般</option>
            <option value="urgent" ${data.tone === "urgent" ? "selected" : ""}>重要</option>
          </select>
        </label>
        <fieldset class="publish-options">
          <legend>消息提醒</legend>
          ${renderPublishToggle("ops-notice-notify", data.notify, "发送铃铛消息", "发布后进入成员消息列表并显示未读铃铛")}
        </fieldset>
        <div class="actions">
          <button class="primary ao-primary" type="button" data-act="ops-save" data-section="notices" data-id="${data.id}">${data.id ? "保存通知" : "发布通知"}</button>
          <button class="ghost" type="button" data-act="ops-cancel" data-section="notices">取消</button>
        </div>
      </form>
    `;
  }

  function renderOpsNoticeList() {
    const items = (DATA.notices || []).slice().sort((a, b) => b.createdAt - a.createdAt);
    return `
      <section class="ops-list" aria-label="通知列表">
        <header class="ops-list-head"><div><h3>全部通知</h3><span>共 ${items.length} 条，按发布时间排序</span></div></header>
        ${items.length ? items.map((notice) => `
          <article class="card ops-item-card ${notice.tone === "urgent" ? "is-urgent" : ""}">
            <div class="ops-item-main">
              <div class="ops-item-eyebrow"><span class="ops-tag">${notice.tone === "urgent" ? "重要" : "一般"}</span><time>${renderDateLabel(notice.createdAt)}</time></div>
              <h3>${escapeHtml(notice.title)}</h3>
              <p>${escapeHtml(notice.kicker)} · ${escapeHtml(notice.detail)}</p>
              <div class="ops-meta-list"><span>发送给 ${escapeHtml(noticeAudienceLabel(notice))}</span><span>${notice.notify !== false ? "发送消息提醒" : "静默发布"}</span></div>
            </div>
            <div class="ops-item-actions">
              <button data-act="go" data-hash="#/ops?section=notices&mode=edit&id=${notice.id}">编辑</button>
              <button class="danger-text" data-act="ops-delete" data-section="notices" data-id="${notice.id}">删除</button>
            </div>
          </article>
        `).join("") : `<p class="empty ops-empty">暂无通知。使用右上角“新建通知”发布第一条消息。</p>`}
      </section>
    `;
  }

  function taskBoardEntry(kind, id) {
    if (kind === "exam-group") {
      if (!id || !DATA.exams.some(exam => exam.track === id)) return null;
      return { kind, id, title: DATA.tracks.find(track => track.id === id)?.title || id };
    }
    const item = kind === "lesson" ? lessonById(id)
      : kind === "exam" ? examById(id)
      : kind === "lesson-group" ? DATA.courseGroups?.find(group => group.id === id) : null;
    if (!item) return null;
    return { kind, id, title: kind === "lesson-group" ? item.name : item.title };
  }

  function renderTaskBoardItemEditor(item) {
    const entry = taskBoardEntry(item.kind, item.id);
    if (!entry) return "";
    return `
      <div class="task-board-editor-item" data-task-kind="${entry.kind}" data-task-id="${escapeHtml(entry.id)}">
        <span class="task-board-item-type">${taskEntryLabel(entry.kind)}</span>
        <strong>${escapeHtml(entry.title)}</strong>
        <details class="task-board-menu">
          <summary aria-label="任务操作：${escapeHtml(entry.title)}"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="4" cy="10" r="1.5" fill="currentColor"/><circle cx="10" cy="10" r="1.5" fill="currentColor"/><circle cx="16" cy="10" r="1.5" fill="currentColor"/></svg></summary>
          <div class="task-board-menu-items">
            <button type="button" data-act="ops-task-item-move" data-direction="up">上移任务</button>
            <button type="button" data-act="ops-task-item-move" data-direction="down">下移任务</button>
            <button type="button" class="danger-text" data-act="ops-task-item-remove">移除任务</button>
          </div>
        </details>
      </div>`;
  }

  function renderTaskBoardStageEditor(stage, index) {
    const entries = taskBoardEntries();
    const audience = normalizeNoticeAudience(stage.audience);
    return `
      <section class="card task-board-stage-editor" data-task-stage-id="${escapeHtml(stage.id)}" data-task-original-audience="${escapeHtml(JSON.stringify(audience))}">
        <header>
          <input class="task-board-stage-number" data-task-stage-label aria-label="任务标签" maxlength="20" value="${escapeHtml(stage.label || "")}" placeholder="任务 ${index + 1}" title="编辑任务标签">
          <input data-task-stage-title aria-label="任务名称" maxlength="40" value="${escapeHtml(stage.title)}" placeholder="例如：新员工入职培训">
          <details class="task-board-menu">
            <summary aria-label="任务操作"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="4" cy="10" r="1.5" fill="currentColor"/><circle cx="10" cy="10" r="1.5" fill="currentColor"/><circle cx="16" cy="10" r="1.5" fill="currentColor"/></svg></summary>
            <div class="task-board-menu-items">
              <button type="button" data-act="ops-task-stage-rename">重命名</button>
              <button type="button" data-act="ops-task-stage-move" data-direction="up">上移任务</button>
              <button type="button" data-act="ops-task-stage-move" data-direction="down">下移任务</button>
              <button type="button" class="danger-text" data-act="ops-task-stage-remove">删除任务</button>
            </div>
          </details>
        </header>
        <details class="task-assignment task-recipient-picker"><summary>接收人 <span data-recipient-count>${Auth.list().filter(user => noticeVisibleTo(stage, user)).length} 人</span></summary>
          <div class="task-recipient-shortcuts"><button type="button" data-act="ops-task-recipients" data-group="all">全选</button><button type="button" data-act="ops-task-recipients" data-group="none">清空</button></div>
          <div class="task-recipient-section-title">按岗位推送</div>
          <div class="task-recipient-roles">${Array.from(new Set([...staffRoles().map(role => role.id), ...(audience.departments || []), ...(audience.mode === "group" && audience.department ? [audience.department] : [])])).map(id => `<label><input type="checkbox" data-task-role value="${escapeHtml(id)}" ${audience.mode === "recipients" && audience.departments.includes(id) || audience.mode === "group" && !audience.employment && audience.department === id ? "checked" : ""}><span>${escapeHtml(staffRoleName(id))}</span></label>`).join("")}</div>
          <p>自动包含所选岗位成员。</p>
          <div class="task-recipient-section-title">指定员工</div>
          <div class="task-recipients">${Auth.list().filter(user => user.access !== "blocked").map(user => `<label><input type="checkbox" data-task-recipient value="${escapeHtml(user.id)}" ${(audience.mode === "recipients" ? audience.userIds.includes(user.id) : audience.mode === "group" && !audience.employment ? false : noticeVisibleTo(stage, user)) ? "checked" : ""}><span>${escapeHtml(user.name)}<small data-role-included hidden>岗位已包含</small></span></label>`).join("")}</div>
          <div class="task-recipient-preview" data-recipient-preview role="status" aria-live="polite"></div>
        </details>
        <div class="task-board-editor-items">
          ${stage.items.map(renderTaskBoardItemEditor).join("")}
          <p class="task-board-stage-empty" ${stage.items.length ? "hidden" : ""}>当前阶段还没有任务</p>
        </div>
        <div class="task-board-item-add">
          <select data-task-item-select aria-label="选择课程、考试或分组">
            <option value="">选择课程、考试或分组</option>
            ${entries.map((entry) => `<option value="${escapeHtml(taskBoardEntryKey(entry.kind, entry.id))}">${taskEntryLabel(entry.kind)} · ${escapeHtml(entry.title)}</option>`).join("")}
          </select>
          <button type="button" data-act="ops-task-item-add">添加任务</button>
        </div>
      </section>`;
  }

  function refreshTaskRecipientPreview(stage, changed = false) {
    if (changed) stage.dataset.taskRecipientsChanged = "true";
    const audience = stage.dataset.taskRecipientsChanged === "true" ? {
      mode: "recipients",
      departments: Array.from(stage.querySelectorAll("[data-task-role]:checked")).map(input => input.value),
      userIds: Array.from(stage.querySelectorAll("[data-task-recipient]:checked")).map(input => input.value)
    } : JSON.parse(stage.dataset.taskOriginalAudience || '{"mode":"selected","userIds":[]}');
    const recipients = Auth.list().filter(user => noticeVisibleTo({ audience }, user));
    const count = stage.querySelector("[data-recipient-count]");
    if (count) count.textContent = `${recipients.length} 人`;
    const preview = stage.querySelector("[data-recipient-preview]");
    if (preview) preview.innerHTML = `<strong>${recipients.length ? `将推送给 ${recipients.length} 人` : "尚未选择接收人"}</strong><p>${recipients.length ? recipients.map(user => escapeHtml(user.name)).join("、") : "选择岗位或员工后，这里会显示接收名单。"}</p>`;
    stage.querySelectorAll("[data-task-recipient]").forEach(input => {
      const user = Auth.list().find(user => user.id === input.value);
      const assigned = user && audience.mode === "recipients" && audience.departments.some(id => (staffGroupFor(user.id).departments || []).includes(id));
      const hint = input.closest("label").querySelector("[data-role-included]");
      if (hint) hint.hidden = !assigned;
    });
  }

  function renderOpsTaskBoard() {
    const board = normalizeTaskBoard(DATA.taskBoard, DATA.lessons, DATA.exams);
    return `
      <form class="ops-editor task-board-editor" id="ops-task-board-editor">
        <input type="hidden" id="ops-task-board-title" value="${escapeHtml(board.title)}">
        <div class="task-board-editor-head">
          <div><strong>任务与学习内容</strong><span>填写任务名称、添加内容、选择接收人</span></div>
          <button type="button" class="ghost" data-act="ops-task-stage-add">新建任务</button>
        </div>
        <div class="task-board-stage-list">
          ${board.stages.map(renderTaskBoardStageEditor).join("")}
        </div>
        <div class="lesson-editor-footer task-board-editor-footer">
          <span>分别绑定学习内容与接收人，发布后同步到成员首页</span>
          <button class="primary ao-primary" type="button" data-act="ops-save" data-section="tasks">发布任务</button>
        </div>
      </form>`;
  }

  function collectTaskBoardEditor() {
    const stages = Array.from(document.querySelectorAll(".task-board-stage-editor")).map((stage, index) => ({
      id: coerceId("task-stage", stage.dataset.taskStageId),
      audience: stage.dataset.taskRecipientsChanged === "true" ? { mode: "recipients", departments: Array.from(stage.querySelectorAll("[data-task-role]:checked")).map(input => input.value), userIds: Array.from(stage.querySelectorAll("[data-task-recipient]:checked")).map(input => input.value) } : JSON.parse(stage.dataset.taskOriginalAudience || '{"mode":"selected","userIds":[]}'),
      label: coerceString(stage.querySelector("[data-task-stage-label]")?.value, ""),
      title: coerceString(stage.querySelector("[data-task-stage-title]")?.value, `任务 ${index + 1}`),
      items: Array.from(stage.querySelectorAll(".task-board-editor-item")).map((item) => ({
        kind: ["exam", "lesson-group", "exam-group"].includes(item.dataset.taskKind) ? item.dataset.taskKind : "lesson",
        id: coerceString(item.dataset.taskId, "")
      }))
    }));
    return normalizeTaskBoard({
      staffGroups: {},
      title: coerceString(document.getElementById("ops-task-board-title")?.value, "任务面板"),
      stages
    }, DATA.lessons, DATA.exams);
  }

  function refreshTaskBoardEditor() {
    const stages = Array.from(document.querySelectorAll(".task-board-stage-editor"));
    stages.forEach((stage, index) => {
      refreshTaskRecipientPreview(stage);
      const used = new Set(Array.from(stage.querySelectorAll(".task-board-editor-item")).map(item => taskBoardEntryKey(item.dataset.taskKind, item.dataset.taskId)));
      const number = stage.querySelector(".task-board-stage-number");
      if (number) number.placeholder = `任务 ${index + 1}`;
      const empty = stage.querySelector(".task-board-stage-empty");
      if (empty) empty.hidden = Boolean(stage.querySelector(".task-board-editor-item"));
      stage.querySelectorAll("[data-task-item-select] option").forEach((option) => {
        option.disabled = Boolean(option.value && used.has(option.value));
      });
    });
  }

  function readDocumentEditor() {
    try { return JSON.parse(document.getElementById("ops-lesson-document")?.value || "null"); }
    catch { return null; }
  }

  async function createFrontSafetyCourse(btn) {
    if (!Auth.isManager(Auth.session)) return;
    btn.disabled = true;
    try { await loadAsset("frontSafety"); }
    catch (error) { alert(error.message); return; }
    finally { btn.disabled = false; }
    if (!btn.isConnected || !Auth.isManager(Auth.session)) return;
    const preset = structuredClone(window.AcademyFrontSafety);
    const existing = lessonById(preset.lesson.id);
    if (existing) return go(`#/ops?section=lessons&mode=edit&id=${existing.id}`);
    setPublishState(btn, "uploading", "正在上传安全手册");
    try {
      const response = await fetch(window.AcademyDocuments.safeUrl(preset.lesson.document.url));
      if (!response.ok) throw new Error(`安全手册读取失败（HTTP ${response.status}）`);
      const file = new File([await response.arrayBuffer()], preset.lesson.document.name, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
      preset.lesson.document = { ...await window.AcademyDocuments.upload(file, preset.lesson.id), text: preset.lesson.document.text };
    } catch (error) { setPublishFailed(btn); alert(`安全手册未上传：${error.message || "请重试"}`); return; }
    const oldLessons = DATA.lessons.slice(), oldExams = DATA.exams.slice();
    const group = DATA.courseGroups.find(item => /前厅/.test(item.name)) || DATA.courseGroups.find(item => item.id === "onboard") || DATA.courseGroups[0];
    preset.lesson.groupIds = group ? [group.id] : [];
    preset.lesson.publishedAt = preset.exam.publishedAt = Date.now();
    DATA.lessons.push(normalizeLesson(preset.lesson));
    if (!examById(preset.exam.id)) DATA.exams.push(normalizeExam(preset.exam));
    saveOpsStore();
    try {
      await publishWithState(btn, "课程与考试");
      go(`#/ops?section=lessons&mode=edit&id=${preset.lesson.id}`);
    } catch (error) {
      DATA.lessons = oldLessons; DATA.exams = oldExams; saveOpsStore();
      alert(`课程与考试未发布，请重试：${error.message || "网络错误"}`);
    }
  }

  function renderOpsLessonEditor(item) {
    const savedDraft = loadLessonDraft();
    if (!item?.id && savedDraft && savedDraft.optionDefaultsVersion !== 2) {
      savedDraft.requireConfirmation = true;
      savedDraft.notify = false;
    }
    const data = lessonForEditor(savedDraft ? { ...item, ...savedDraft, id: item?.id || "" } : item);
    const hasMedia = Boolean(data.mediaUrl);
    const hasDocument = Boolean(data.document);
    return `
      <form class="ops-editor lesson-editor" id="ops-editor">
        <input type="hidden" id="ops-lesson-group-ids" value="${escapeHtml(JSON.stringify(data.groupIds))}">
        <input type="hidden" id="ops-lesson-track" value="${escapeHtml(data.track)}">
        <input type="hidden" id="ops-lesson-access" value="${escapeHtml(data.access)}">
        <header class="lesson-editor-title">
          <div><p class="kicker">课程编辑</p><h2>${data.id ? "编辑课程" : "新建课程"}</h2></div>
          <span class="editor-status">自动保存草稿</span>
        </header>

        <section class="card editor-section course-basics">
          <div class="editor-section-head"><div><h3>课程信息</h3></div></div>
          <label class="editor-field editor-field-main"><span>课程标题</span><input id="ops-lesson-title" value="${escapeHtml(data.title)}" placeholder="例如：门店开市标准流程" autocomplete="off"></label>
          <label class="editor-field"><span>课程简介</span><textarea id="ops-lesson-summary" placeholder="简要说明课程内容和学习目标">${escapeHtml(data.summary)}</textarea></label>
          <div class="course-metadata">
            <label class="editor-field course-format"><span>课程形式</span>
              <select id="ops-lesson-type">
                <option value="article" ${data.type === "article" ? "selected" : ""}>图文课程</option>
                <option value="video" ${data.type === "video" ? "selected" : ""}>视频课程</option>
                <option value="document" ${data.type === "document" ? "selected" : ""}>文档课程</option>
              </select>
            </label>

            <div class="course-group-setting"><span>课程分组</span><button type="button" data-act="editor-course-groups" id="ops-course-group-label">${escapeHtml(data.groupIds.map(courseGroupName).join("、") || "选择或新建")} ›</button></div>
            <div class="course-duration"><div><span>预计学习</span><output id="ops-lesson-duration-output">约 ${data.minutes} 分钟</output></div><input id="ops-lesson-minutes" type="hidden" value="${data.minutes}"><input id="ops-lesson-video-duration" type="hidden" value="${data.videoDurationSeconds || 0}"><details class="course-duration-details"><summary aria-label="查看学习时长估算依据">详情</summary><p id="ops-lesson-duration-hint">根据正文、视频及关联考试估算</p></details></div>

          </div>
        </section>

        <section class="card editor-section">
          <div class="editor-section-head"><span>02</span><div><h3>课程正文</h3><p>编辑内容即为最终效果，按住拖拽手柄可调整顺序</p></div></div>
          <div class="lesson-block-builder" id="ops-lesson-block-builder">
            ${data.blocks.map((block, index) => renderLessonBlockItem(block, index)).join("")}
          </div>
          <div class="block-add">
            <p>添加内容</p>
            <div>
              <button type="button" data-act="ops-lesson-insert-block" data-block="p"><b>+</b> 正文</button>
              <button type="button" data-act="ops-lesson-insert-block" data-block="h"><b>+</b> 小标题</button>
              <button type="button" data-act="ops-lesson-insert-block" data-block="callout"><b>+</b> 重点提示</button>
              <button type="button" data-act="ops-lesson-insert-block" data-block="lead"><b>+</b> 课程引导</button>
              <button type="button" data-act="ops-lesson-insert-block" data-block="ul"><b>+</b> 要点清单</button>
              <button type="button" data-act="ops-lesson-insert-block" data-block="ol"><b>+</b> 操作步骤</button>
              <button type="button" data-act="ops-lesson-insert-block" data-block="figure"><b>+</b> 课程图示</button>
              <button type="button" data-act="ops-lesson-insert-block" data-block="table"><b>+</b> 数据表格</button>
            </div>
          </div>
        </section>

        <section class="card editor-section video-editor-section" data-video-panel ${data.type === "video" ? "" : "hidden"}>
          <div class="editor-section-head"><span>03</span><div><h3>课程视频</h3><p>支持 MP4、MOV、WebM，建议单个文件不超过 200MB</p></div></div>
          <label class="video-dropzone" for="ops-lesson-media">
            <span class="video-drop-icon">↑</span>
            <strong>${hasMedia ? "更换视频" : "选择本地视频"}</strong>
            <small class="lesson-media-status">${hasMedia ? "当前课程已有视频，可预览或重新上传" : "点击此处选择文件"}</small>
            <input id="ops-lesson-media" type="file" accept="video/*">
          </label>
          <div class="media-preview" ${hasMedia ? "" : "hidden"}>${hasMedia ? `<video src="${escapeHtml(data.mediaUrl)}" controls></video>` : ""}</div>
          <input type="hidden" id="ops-lesson-media-url" value="${escapeHtml(data.mediaUrl)}">
          <button type="button" class="remove-media" data-act="ops-lesson-clear-media" ${hasMedia ? "" : "hidden"}>移除当前视频</button>
        </section>

        <section class="card editor-section document-editor-section" data-document-panel ${data.type === "document" ? "" : "hidden"}>
          <div class="editor-section-head"><span>03</span><div><h3>课程文档</h3><p>支持 Excel、DOCX、PDF、TXT，单个文件不超过20MB。Excel可切换工作表阅读，PDF保留页面布局。</p></div></div>
          <label class="document-dropzone" for="ops-lesson-document-file"><strong>${hasDocument ? "更换课程文档" : "上传课程文档"}</strong><input id="ops-lesson-document-file" type="file" accept=".xlsx,.xls,.docx,.pdf,.txt"><span class="document-editor-status">${hasDocument ? escapeHtml(data.document.name) : "选择文件后可立即预览；发布时上传"}</span></label>
          <input id="ops-lesson-document" type="hidden" value="${escapeHtml(JSON.stringify(data.document))}">
          <div class="document-course-preview" data-document-preview ${hasDocument ? "" : "hidden"}></div>
          <button type="button" data-act="ops-lesson-clear-document" ${hasDocument ? "" : "hidden"}>移除文档</button>
        </section>

        <details class="card editor-section lesson-completion-editor" ${data.requiredExamId ? "open" : ""}>
          <summary class="lesson-options-summary">完成与通知<span>可选设置</span></summary>
          <label class="editor-field"><span>衔接考试</span>
            <select id="ops-lesson-required-exam">
              <option value="">不关联考试</option>
              ${DATA.exams.map((exam) => `<option value="${escapeHtml(exam.id)}" ${exam.id === data.requiredExamId ? "selected" : ""}>${escapeHtml(exam.title)} · ${exam.pass} 分通过</option>`).join("")}
            </select>
            <small>选择后，员工必须通过这场考试，本教程才会显示为已完成。</small>
          </label>
          <div class="publish-options">
            ${renderPublishToggle("ops-lesson-require-confirmation", data.requireConfirmation, "阅读后需要确认", "不关联考试时，正文末尾显示“确认完成本课”按钮；关闭后阅读即完成")}
            ${renderPublishToggle("ops-lesson-notify", data.notify, "发送铃铛消息", "发布后进入成员消息列表并显示未读铃铛")}
          </div>
        </details>

        <textarea id="ops-lesson-blocks" hidden>${escapeHtml(JSON.stringify(data.blocks))}</textarea>
        <textarea id="ops-lesson-scenes" hidden>${escapeHtml(JSON.stringify(data.scenes))}</textarea>

        <div class="editor-actions">
          <button class="ghost" type="button" data-act="ops-cancel" data-section="lessons">取消</button>
          <button class="primary ao-primary" type="button" data-act="ops-save" data-section="lessons" data-id="${data.id}">${data.id ? "保存修改" : "发布课程"}</button>
        </div>
      </form>
    `;
  }

  function courseTaskTitles() {
    const titlesByCourse = new Map();
    const expand = createTaskExpander();
    for (const stage of normalizeTaskBoard(DATA.taskBoard).stages) {
      for (const entry of expand(stage.items)) {
        if (entry.kind !== "lesson") continue;
        if (!titlesByCourse.has(entry.id)) titlesByCourse.set(entry.id, []);
        titlesByCourse.get(entry.id).push(stage.title);
      }
    }
    return titlesByCourse;
  }

  function renderOpsCourseCards(items, taskTitles) {
    if (!items.length) return `<p class="empty ops-empty">暂无课程。使用右上角“新建课程”开始创建。</p>`;
    return items.map(lesson => `
          <article class="card ops-item-card">
            <div class="ops-item-main">
              <div class="ops-item-eyebrow"><span class="ops-tag">${TYPE_LABEL[lesson.type] || lesson.type}</span><span>${minutesLabel(lesson.minutes)}</span></div>
              <h3>${escapeHtml(lesson.title)}</h3>
              <div class="ops-meta-list"><span>绑定任务：${escapeHtml(taskTitles.get(lesson.id)?.join("、") || "未绑定")}</span></div>
              <p>${escapeHtml(lesson.summary)}</p>
              <div class="ops-meta-list"><span>${escapeHtml(lessonGroupNames(lesson).join("、") || "未分组")}</span><span>${escapeHtml(lessonCompletionLabel(lesson))}</span><span>${lesson.notify !== false ? "发布后提醒" : "静默发布"}</span></div>
            </div>
            <div class="ops-item-actions">
              <button data-act="go" data-hash="#/ops?section=lessons&mode=edit&id=${lesson.id}">编辑</button>
              <button class="danger-text" data-act="ops-delete" data-section="lessons" data-id="${lesson.id}">删除</button>
            </div>
          </article>
`).join("");
  }

  function renderOpsLessonList() {
    const taskTitles = courseTaskTitles();
    return `
      <section class="ops-list" aria-label="课程列表">
        <header class="ops-list-head"><div><h3>全部课程</h3><span>共 ${DATA.lessons.length} 门课程</span></div></header>
        <section class="card front-safety-starter"><div><strong>前厅安全入门</strong><p>火锅前厅安全手册与20题考试，全部答对通过。</p></div><button type="button" class="primary ao-primary" data-act="ops-front-safety">${lessonById("front-safety-onboarding") ? "查看课程" : "创建课程与考试"}</button></section>
        ${renderGroupedCourses(DATA.lessons, items => renderOpsCourseCards(items, taskTitles), "ops")}
      </section>
    `;
  }

  function renderOpsExamEditor(item) {
    const data = examForEditor(item);
    const questionDrafts = data.questions.length ? data.questions : [emptyExamQuestion(0)];
    return `
      <form class="card ops-editor" id="ops-editor">
        <p class="kicker">${data.id ? "编辑考试" : "新增考试"}</p>
        <label>标题<input id="ops-exam-title" value="${escapeHtml(data.title)}" placeholder="考试标题"></label>
        <div class="ops-grid">
          <label>课程分组
            <select id="ops-exam-track">
              ${DATA.tracks.map((track) => `<option value="${track.id}" ${track.id === data.track ? "selected" : ""}>${escapeHtml(track.title)}</option>`).join("")}
            </select>
          </label>
          <label>及格分
            <input id="ops-exam-pass" type="number" min="1" max="100" value="${data.pass}">
          </label>
          <label>时长（分钟）
            <input id="ops-exam-minutes" type="number" min="1" value="${data.minutes}">
          </label>
        </div>
        <label>简介<textarea id="ops-exam-summary">${escapeHtml(data.summary)}</textarea></label>
        <fieldset class="publish-options">
          <legend>消息提醒</legend>
          ${renderPublishToggle("ops-exam-notify", data.notify, "发送铃铛消息", "发布后进入成员消息列表并显示未读铃铛")}
        </fieldset>
        <label>题目
          <div class="actions">
            <button type="button" class="ghost" data-act="ops-exam-add-question">新增题目</button>
          </div>
          ${renderExamQuestionBuilder(questionDrafts)}
        </label>
        <textarea id="ops-exam-questions" hidden>${escapeHtml(JSON.stringify(questionDrafts))}</textarea>
        <div class="actions">
          <button class="primary ao-primary" type="button" data-act="ops-save" data-section="exams" data-id="${data.id}">${data.id ? "保存考试" : "发布考试"}</button>
          <button class="ghost" type="button" data-act="ops-cancel" data-section="exams">取消</button>
        </div>
      </form>
    `;
  }

  function renderOpsExamList() {
    return `
      <section class="ops-list" aria-label="考试列表">
        <header class="ops-list-head"><div><h3>全部考试</h3><span>共 ${DATA.exams.length} 场考试</span></div></header>
        ${DATA.exams.length ? DATA.exams.map((exam) => `
          <article class="card ops-item-card">
            <div class="ops-item-main">
              <div class="ops-item-eyebrow"><span class="ops-tag">${exam.pass} 分及格</span><span>${minutesLabel(exam.minutes)}</span></div>
              <h3>${escapeHtml(exam.title)}</h3>
              <p>${escapeHtml(exam.summary)}</p>
              <div class="ops-meta-list"><span>${exam.questions?.length || 0} 道题</span><span>${exam.notify !== false ? "发布后提醒" : "静默发布"}</span></div>
            </div>
            <div class="ops-item-actions">
              <button data-act="go" data-hash="#/ops?section=exams&mode=edit&id=${exam.id}">编辑</button>
              <button class="danger-text" data-act="ops-delete" data-section="exams" data-id="${exam.id}">删除</button>
            </div>
          </article>
        `).join("") : `<p class="empty ops-empty">暂无考试。使用右上角“新建考试”开始创建。</p>`}
      </section>
    `;
  }

  function openOpsShortcutPermissions(userId) {
    if (!Auth.isManager(Auth.session)) return;
    const user = Auth.list().find(item => item.id === userId);
    if (!user || user.role === "manager") return;
    document.getElementById("shortcut-permissions-dialog")?.remove();
    document.body.insertAdjacentHTML("beforeend", `<dialog class="shortcut-permissions-dialog" id="shortcut-permissions-dialog" aria-labelledby="shortcut-permissions-title">
    <form id="shortcut-permissions-form">
      <header><button type="button" id="cancel-shortcut-permissions">取消</button><h2 id="shortcut-permissions-title" tabindex="-1" autofocus>快捷权限</h2><button type="submit" id="save-shortcut-permissions">保存</button></header>
      <div class="shortcut-permissions-content">
        <div id="shortcut-permissions-options"></div>
        <label class="shortcut-visibility-label" for="restricted-visibility">无权限时如何显示</label>
        <select id="restricted-visibility"><option value="hidden">隐藏入口</option><option value="locked">显示入口，标记无权限</option></select>
        <p id="shortcut-permissions-status" role="status" aria-live="polite"></p>
      </div>
    </form>
  </dialog>`);
    const dialog = document.getElementById("shortcut-permissions-dialog");
    const form = dialog.querySelector("form");
    const cancel = dialog.querySelector("#cancel-shortcut-permissions");
    const save = dialog.querySelector("#save-shortcut-permissions");
    const status = dialog.querySelector("#shortcut-permissions-status");
    dialog.querySelector("h2").textContent = `${user.name} · 快捷权限`;
    dialog.querySelector("#shortcut-permissions-options").innerHTML = Auth.shortcuts.map(item => `<label class="shortcut-permission-row"><span>${item.title}</span><input type="checkbox" role="switch" name="${item.id}" ${(item.id === "sop" ? user.shortcutAccess?.sop === true : user.shortcutAccess?.[item.id] !== false) ? "checked" : ""} aria-label="允许访问${item.title}"></label>`).join("");
    const visibility = dialog.querySelector("#restricted-visibility");
    visibility.value = user.hideRestrictedShortcuts === false ? "locked" : "hidden";
    status.textContent = user.access === "blocked" ? "该账号已停用，恢复账号后这些设置才会生效。" : "勾选后允许访问；未勾选则禁止进入。";
    let saving = false;
    cancel.onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove());
    dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving) return;
      saving = true;
      save.disabled = cancel.disabled = true;
      save.textContent = "保存中…";
      try {
        const permissions = Object.fromEntries(Auth.shortcuts.map(({ id }) => [id, form.elements.namedItem(id).checked]));
        await Auth.setShortcutAccess(userId, permissions, visibility.value === "hidden");
        dialog.close();
      } catch (error) { status.textContent = error.message || "保存失败，请重试"; }
      finally { saving = false; save.disabled = cancel.disabled = false; save.textContent = "保存"; }
    };
    dialog.showModal();
  }

  function prepareStaffTasks() {
    const entries = new Map(), groups = new Map();
    const expand = createTaskExpander();
    return normalizeTaskBoard(DATA.taskBoard).stages.map(task => ({
      task,
      groups: task.items.map(item => {
        const key = taskBoardEntryKey(item.kind, item.id);
        if (!groups.has(key)) {
          const group = [];
          for (const entry of expand([item])) {
            const entryKey = taskBoardEntryKey(entry.kind, entry.id);
            if (!entries.has(entryKey)) {
              const exam = entry.kind === "exam";
              const content = exam ? examById(entry.id) : lessonById(entry.id);
              entries.set(entryKey, content && { exam, content });
            }
            const resolved = entries.get(entryKey);
            if (resolved) group.push(resolved);
          }
          groups.set(key, group);
        }
        return groups.get(key);
      })
    }));
  }

  function staffTaskProgress(user, progress, tasks) {
    const completed = new Map();
    const isComplete = entry => {
      if (!completed.has(entry)) {
        const { exam, content } = entry;
        const done = exam
          ? (progress.examHistory?.[content.id] || []).some(attempt => (Number(attempt?.score ?? attempt) || 0) >= content.pass)
          : lessonCompletedForProgress(content, progress);
        completed.set(entry, done);
      }
      return completed.get(entry);
    };
    return tasks.filter(({ task }) => noticeVisibleTo(task, user)).map(({ task, groups }) => {
      const done = groups.filter(group => group.length && group.every(isComplete)).length;
      const total = groups.length;
      return { id: task.id, title: task.title, done, total, complete: total > 0 && done === total };
    });
  }

  function renderStaffTaskProgress(tasks, available) {
    if (!available) return `<section class="staff-task-details"><strong>任务完成情况</strong><p>暂未读取到学习记录，无法判断完成情况。</p></section>`;
    return `<section class="staff-task-details"><strong>任务完成情况</strong>${tasks.length ? tasks.map(task => `<div class="staff-task-row"><span>${escapeHtml(task.title)}</span><span>${task.total ? `${task.complete ? "已完成" : "进行中"} · ${task.done}/${task.total}` : "暂无学习内容"}</span></div>`).join("") : `<p>暂无分配任务。</p>`}</section>`;
  }

  function renderOpsStaff() {
    const people = Auth.list().sort((a, b) => Number(a.access !== "basic") - Number(b.access !== "basic") || a.name.localeCompare(b.name, "zh"));
    const pending = people.filter((user) => user.access === "basic" && user.role !== "manager").length;
    const tasksByStage = prepareStaffTasks();
    const total = DATA.lessons.length + DATA.exams.length;
    const memberData = people.map((user) => {
      const cached = user.id === Auth.session.id
        ? { progress: state.progress, lastSeenAt: Number(state.progress.lastSeenAt) || Date.now(), available: true }
        : StaffProgress.rows.get(user.id);
      if (!cached) return { user, loading: true };
      const progress = cached.progress;
      const pendingLessons = DATA.lessons.filter(lesson => !lessonCompletedForProgress(lesson, progress));
      const lessonDone = DATA.lessons.length - pendingLessons.length;
      const examDone = DATA.exams.filter((exam) => {
        const attempts = Array.isArray(progress.examHistory?.[exam.id]) ? progress.examHistory[exam.id] : [];
        const best = attempts.reduce((score, attempt) => Math.max(score, Number(attempt?.score ?? attempt) || 0), 0);
        return best >= exam.pass;
      });
      const percent = total ? Math.round(((lessonDone + examDone.length) / total) * 100) : 0;
      const lastSeenAt = Number(progress.lastSeenAt) || cached.lastSeenAt || 0;
      return { user, progress, lessonDone, pendingLessons, examDone, percent, lastSeenAt, available: cached.available };
    });
    const completeValues = memberData.filter((item) => !item.loading).map((item) => item.percent);
    const average = completeValues.length ? Math.round(completeValues.reduce((sum, value) => sum + value, 0) / completeValues.length) : 0;
    const onlineNow = memberData.filter((item) => item.lastSeenAt && Date.now() - item.lastSeenAt < 90000).length;
    const formatDuration = (seconds) => {
      const value = Math.max(0, Number(seconds) || 0);
      if (value < 60) return value ? "不足 1 分钟" : "0 分钟";
      const hours = Math.floor(value / 3600);
      const minutes = Math.floor((value % 3600) / 60);
      return hours ? `${hours} 小时${minutes ? ` ${minutes} 分钟` : ""}` : `${minutes} 分钟`;
    };
    const seenDate = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
    const formatSeen = (value) => {
      if (!value) return "尚未产生记录";
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? date.toLocaleString("zh-CN") : seenDate.format(date);
    };
    return `
      <div class="staff-toolbar">
        <label>岗位<select data-staff-filter="department" aria-label="按岗位筛选员工"><option value="">全部岗位</option>${staffRoles().map(role => `<option value="${escapeHtml(role.id)}">${escapeHtml(role.name)}</option>`).join("")}<option value="unset">未设置</option></select></label>
        <label>用工类型<select data-staff-filter="employment" aria-label="按用工类型筛选员工"><option value="">全部类型</option><option value="full">全职</option><option value="part">兼职</option><option value="unset">未设置</option></select></label>
        <button type="button" class="ghost" data-act="ops-role-add">新增岗位</button>
        <button type="button" class="ghost" data-staff-refresh>刷新</button>
      </div>
      <div class="counts staff-counts" aria-label="成员数据摘要">
        <div class="count"><span>注册成员</span><b>${people.length}</b></div>
        <div class="count ${pending ? "hot" : ""}"><span>待授权</span><b>${pending}</b></div>
        <div class="count"><span>当前在线</span><b>${onlineNow}</b></div>
        <div class="count"><span>平均完成度</span><b>${average}%</b></div>
      </div>
      <div class="staff-list-title">
        <div><strong>成员</strong><span>${people.length} 人</span></div>
      </div>
      <div class="staff-list">
        ${memberData.map((item) => {
          const user = item.user;
          const shortcutButton = user.role === "manager" ? '<p class="muted">快捷功能全部可用</p>' : `<button data-act="ops-shortcut-permissions" data-id="${escapeHtml(user.id)}">快捷权限</button>`;
          if (item.loading) return `
            <article class="staff-member is-loading" data-sync-key="${escapeHtml(user.id)}">
              <div class="staff-member-head"><span class="staff-avatar">${escapeHtml(user.name.slice(0, 1))}</span><div><strong>${escapeHtml(user.name)}</strong><small>正在读取学习数据...</small></div></div>
              <div class="staff-loading-line"></div>
              <details class="staff-detail"><summary>查看明细</summary><div class="staff-detail-body"><div class="tools staff-actions">${renderStaffGroupEditor(user)}</div></div></details>
            </article>`;
          const tasks = staffTaskProgress(user, item.progress, tasksByStage);
          const completedTasks = tasks.filter(task => task.complete).length;
          const isOnline = item.lastSeenAt && Date.now() - item.lastSeenAt < 90000;
          const { pendingLessons } = item;
          const passedExamIds = new Set(item.examDone.map((exam) => exam.id));
          const pendingExams = DATA.exams.filter((exam) => !passedExamIds.has(exam.id));
          return `
            <article class="staff-member ${user.access === "blocked" ? "is-blocked" : ""}" data-sync-key="${escapeHtml(user.id)}">
              <div class="staff-member-head">
                <span class="staff-avatar">${escapeHtml(user.name.slice(0, 1))}</span>
                <div class="staff-identity">
                  <div><strong>${escapeHtml(user.name)}</strong><span class="staff-role" data-staff-role>${escapeHtml(staffIdentityLabel(user))}</span></div>
                  <small><i class="staff-presence ${isOnline ? "on" : ""}"></i>${isOnline ? "当前在线" : `最后在线 ${formatSeen(item.lastSeenAt)}`}</small>
                </div>
                <div class="staff-percent" style="--percent:${item.percent * 3.6}deg"><b>${item.percent}%</b><span>完成度</span></div>
              </div>
              <div class="staff-progress-track"><i style="width:${item.percent}%"></i></div>
              <div class="staff-metrics staff-metrics-with-tasks">
                <div><b>${item.available === false ? "—" : tasks.length ? `${completedTasks}<small> / ${tasks.length}</small>` : "—"}</b><span>${item.available === false ? "任务记录暂不可用" : tasks.length ? "已完成任务" : "暂无分配任务"}</span></div>
                <div><b>${item.lessonDone}<small> / ${DATA.lessons.length}</small></b><span>完成课程</span></div>
                <div><b>${item.examDone.length}<small> / ${DATA.exams.length}</small></b><span>通过考试</span></div>
                <div><b>${formatDuration(item.progress.onlineSeconds)}</b><span>累计在线学习</span></div>
              </div>
              <details class="staff-detail">
                <summary>查看明细 <span>${pendingLessons.length + pendingExams.length ? `${pendingLessons.length + pendingExams.length} 项待完成` : "已全部完成"}</span></summary>
                <div class="staff-detail-body">
                  ${renderStaffTaskProgress(tasks, item.available !== false)}
                  <section><strong>待学习课程</strong><p>${pendingLessons.length ? pendingLessons.map((lesson) => escapeHtml(lesson.title)).join("、") : "课程已全部完成"}</p></section>
                  <section><strong>待通过考试</strong><p>${pendingExams.length ? pendingExams.map((exam) => escapeHtml(exam.title)).join("、") : "考试已全部通过"}</p></section>
                  <section><strong>账号权限</strong><p>${staffAccessLabel(user)}${user.approvedBy ? ` · 由 ${escapeHtml(user.approvedBy)} 授权` : ""}</p></section>
                  <div class="tools staff-actions">
                    ${shortcutButton}
                    ${renderStaffGroupEditor(user)}
                    ${user.access !== "full" && user.access !== "blocked" ? `<button data-act="ops-staff-auth" data-id="${user.id}" data-access="full">开放全部学习内容</button>` : ""}
                    ${user.access === "full" && user.id !== Auth.session.id ? `<button data-act="ops-staff-auth" data-id="${user.id}" data-access="basic">改为基础权限</button>` : ""}
                    ${user.access !== "blocked" && user.id !== Auth.session.id ? `<button data-act="ops-staff-auth" data-id="${user.id}" data-access="blocked">停用账号</button>` : ""}
                    ${user.access === "blocked" ? `<button data-act="ops-staff-auth" data-id="${user.id}" data-access="basic">恢复账号</button>` : ""}
                  </div>
                </div>
              </details>
            </article>`;
        }).join("")}
      </div>
      <p data-staff-filter-empty class="empty" hidden>没有符合此分组的员工。</p>
    `;
  }

  let adminStylesReady = false;
  function renderOps() {
    if (!Auth.isManager(Auth.session)) {
      setTop("权限不足", true);
      setTab("me");
      view().innerHTML = `
        <div class="card notice clear">
          <strong>只有店长可以进入运营事务。</strong>
          <p class="muted">请先用店长账号登录后重试。</p>
          <button class="ghost" data-act="back">返回上一页</button>
        </div>
      `;
      return;
    }
    if (!adminStylesReady) {
      setTop("运营事务", true);
      setTab("me");
      view().innerHTML = '<div class="card"><p role="status">正在加载运营事务…</p></div>';
      const pending = view().firstElementChild;
      loadAsset("adminStyles").then(() => {
        adminStylesReady = true;
        if (pending.isConnected && state.route.name === "ops") renderOps();
      }).catch(() => {
        if (!pending.isConnected) return;
        pending.innerHTML = '<p>暂时无法加载运营事务。</p><button type="button">重新加载</button>';
        pending.querySelector("button").onclick = renderOps;
      });
      return;
    }
    const route = currentOpsRoute();
    const people = initialPeople === Auth.peoplePending ? initialPeople : null;
    if (people && ["staff", "notices", "tasks"].includes(route.section)) {
      setTop("运营事务", true);
      setTab("me");
      view().innerHTML = '<div class="card"><p role="status">正在读取员工信息…</p></div>';
      const pending = view().firstElementChild;
      people.then(() => {
        if (pending.isConnected) renderOps();
      }, () => {
        if (!pending.isConnected) return;
        pending.innerHTML = '<p>暂时无法读取员工信息。</p><button type="button">重新加载</button>';
        pending.querySelector("button").onclick = () => {
          refreshInitialPeople(Auth.pull());
          renderOps();
        };
      });
      return;
    }
    if (route.section === "layout" && !ContentSync.base) {
      setTop("首页布局", true);
      view().innerHTML = '<div class="card"><p role="status">正在读取已保存的首页配置…</p></div>';
      ContentSync.pull().then(() => {
        if (state.route?.name === "ops" && currentOpsRoute().section === "layout" && !view().querySelector(".home-layout-editor")) renderOps();
      }).catch(() => {
        if (state.route?.name !== "ops" || currentOpsRoute().section !== "layout") return;
        view().innerHTML = '<div class="card"><p>暂时无法读取首页配置，请联网后重试。</p><button type="button" id="retry-home-layout">重新加载</button></div>';
        view().querySelector("#retry-home-layout").onclick = renderOps;
      });
      return;
    }
    const titleMap = {
      layout: "首页布局",
      lessons: "课程管理",
      exams: "考试管理",
      notices: "通知",
      tasks: "任务管理",
      status: "今日状态",
      staff: "员工与权限",
      security: "登录记录"
    };
    const actionMap = {
      lessons: { label: "新建课程", hash: "#/ops?section=lessons&mode=add" },
      exams: { label: "新建考试", hash: "#/ops?section=exams&mode=add" },
      notices: { label: "新建通知", hash: "#/ops?section=notices&mode=add" }
    };
    setTop("运营事务", true);
    setTab("me");
    const editId = route.mode === "edit" ? route.id : "";
    const active = route.section;
    const editLesson = editId && active === "lessons" ? DATA.lessons.find((item) => item.id === editId) : null;
    const editExam = editId && active === "exams" ? DATA.exams.find((item) => item.id === editId) : null;
    const editNotice = editId && active === "notices" ? DATA.notices.find((item) => item.id === editId) : null;
    const listMap = {
      layout: active === "layout" ? HomeLayout.editorHTML() : "",
      lessons: active === "lessons" ? (route.mode === "edit" ? renderOpsLessonEditor(editLesson) : renderOpsLessonList()) : "",
      exams: active === "exams" ? (route.mode === "edit" ? renderOpsExamEditor(editExam) : renderOpsExamList()) : "",
      notices: active === "notices" ? (route.mode === "edit" ? renderOpsNoticeEditor(editNotice) : renderOpsNoticeList()) : "",
      tasks: active === "tasks" ? renderOpsTaskBoard() : "",
      status: active === "status" ? window.AcademyDailyStatus.editorHTML() : "",
      staff: active === "staff" ? renderOpsStaff() : "",
      security: active === "security" ? '<div id="security-events-root"></div>' : ""
    };
    const content = route.mode === "add"
      ? (active === "lessons" ? renderOpsLessonEditor(null)
        : active === "exams" ? renderOpsExamEditor(null)
        : active === "notices" ? renderOpsNoticeEditor(null)
        : listMap[active])
      : listMap[active];

    const isEditing = route.mode === "add" || route.mode === "edit";
    view().innerHTML = `
      <div class="ops-shell">
        <aside class="ops-sidebar">
          <div class="ops-brand">
            <span>AO</span>
            <div><strong>运营工作台</strong></div>
          </div>
          ${renderOpsTabs(active)}
          <div class="ops-account"><span>${escapeHtml((Auth.session.name || "店长").slice(0, 1))}</span><div><strong>${escapeHtml(Auth.session.name || "店长")}</strong><small>店长账号</small></div></div>
        </aside>
        <main class="ops-workspace ${isEditing ? "is-editing" : ""} ${active === "staff" ? "is-staff" : ""}">
          ${isEditing ? `<div class="ops-breadcrumb"><button data-act="ops-cancel" data-section="${active}">← 返回${titleMap[active]}</button><span>${route.mode === "add" ? "新建" : "编辑"}</span></div>` : `
            <header class="ops-workspace-head">
              <div><h2>${titleMap[active]}</h2></div>
              ${actionMap[active] ? `<button class="primary ao-primary ops-header-action" data-act="go" data-hash="${actionMap[active].hash}" aria-label="${actionMap[active].label}">${svgIcon("add")}<span>${actionMap[active].label}</span></button>` : ""}
            </header>
          `}
          <div class="ops-content">${content}</div>
        </main>
      </div>
    `;
    if (isEditing && active === "lessons") {
      loadAsset("documentStyles").catch(() => {});
      resizeLessonEditorFields(view());
      const doc = readDocumentEditor();
      if (doc) window.AcademyDocuments.mount(view().querySelector('[data-document-preview]'), doc);
    }
    if (active === "layout") HomeLayout.mount(view(), DATA.homeLayout, renderHome, async (layout) => {
      const previous = DATA.homeLayout;
      DATA.homeLayout = layout;
      try { await ContentSync.publish(); }
      catch (error) { DATA.homeLayout = previous; saveOpsStore(); throw error; }
    });
    if (active === "status") window.AcademyDailyStatus.mountEditor();
    if (active === "tasks") refreshTaskBoardEditor();
    if (active === "security") {
      const root = view().querySelector("#security-events-root");
      const mount = () => {
        root.innerHTML = '<p role="status">正在加载登录记录…</p>';
        loadSecurity().then(() => {
          if (root.isConnected && Auth.isManager(Auth.session)) window.AcademySecurity.mountEvents(root, Auth);
        }).catch(() => {
          if (!root.isConnected) return;
          root.innerHTML = '<p>暂时无法加载登录记录。</p><button type="button">重新加载</button>';
          root.querySelector("button").onclick = mount;
        });
      };
      mount();
      view().querySelector('.ops-subtabs [aria-current="page"]')?.scrollIntoView({block:'nearest',inline:'center'});
    }
    if (active === "staff") {
      StaffProgress.load();
      view().querySelector("[data-staff-refresh]")?.addEventListener("click", (event) => {
        event.currentTarget.disabled = true;
        event.currentTarget.textContent = "刷新中...";
        StaffProgress.load(true);
      });
    }
  }

  function openLesson(id) {
    const lesson = lessonById(id);
    if (!lesson) return go("#/home");
    if (!Gate.canLesson(lesson)) return renderLocked(lesson.title);
    markPublishedContentRead("lesson", lesson);
    state.progress.last = { type: "lesson", id };
    save();
    touchStreak();
    if (["article", "document"].includes(lesson.type)) return renderArticle(lesson);
    if (lesson.type === "video") return startVideo(lesson);
    return go("#/learn");
  }

  function renderLocked(title) {
    setTop(title || "需要授权", true);
    view().innerHTML = `
      <div class="card lock-card">
        <p class="kicker">权限不足</p>
        <strong>这份内容需要店长授权</strong>
        <p class="muted">当前账号暂未开通这项内容。如需学习，请联系店长。</p>
        <button class="primary ao-primary" data-act="back">返回上一页</button>
      </div>
    `;
  }

  function lessonCompletionPanel(lesson, unlocked = true) {
    if (isDone(lesson.id)) {
      return `<footer class="lesson-completion-panel is-done"><div><strong>本课已完成</strong></div><button class="primary ao-primary" data-act="complete" data-id="${lesson.id}">继续学习</button></footer>`;
    }
    const linkedExam = lesson.requiredExamId ? examById(lesson.requiredExamId) : null;
    if (lesson.requiredExamId) {
      if (!linkedExam || !Gate.canExam(linkedExam)) {
        return `<footer class="lesson-completion-panel is-locked"><div><strong>关联考试暂不可用</strong><span>请联系店长检查考试配置或权限</span></div></footer>`;
      }
      return `<footer class="lesson-completion-panel"><div><strong>通过考试后完成本课</strong><span>${escapeHtml(linkedExam.title)} · ${linkedExam.pass} 分通过</span></div><button class="primary ao-primary" data-act="lesson-exam" data-exam-id="${linkedExam.id}" ${unlocked ? "" : "disabled"}>${unlocked ? "参加考试" : "看完视频后参加考试"}</button></footer>`;
    }
    if (lesson.requireConfirmation) {
      return `<footer class="lesson-completion-panel"><div><strong>确认学习结果</strong><span>${unlocked ? "确认后，本课将计入已完成" : "视频播放结束后即可确认"}</span></div><button class="primary ao-primary" data-act="complete" data-id="${lesson.id}" ${unlocked ? "" : "disabled"}>${unlocked ? "确认完成本课" : "看完视频后可确认"}</button></footer>`;
    }
    return `<footer class="lesson-completion-panel is-auto" data-auto-complete role="status" aria-live="polite"><div><strong>${unlocked ? "阅读到末尾后自动完成" : "看完视频后自动完成"}</strong></div><i aria-hidden="true"></i></footer>`;
  }

  function bindArticleAutoCompletion(lesson) {
    const panel = view().querySelector("[data-auto-complete]");
    if (!panel || isDone(lesson.id)) return;
    const finish = () => {
      if (!panel.isConnected || state.route.name !== "lesson" || state.route.id !== lesson.id) {
        window.removeEventListener("scroll", check);
        return;
      }
      if (panel.getBoundingClientRect().bottom > window.innerHeight + 24) return;
      window.removeEventListener("scroll", check);
      completeLesson(lesson.id);
      panel.classList.add("is-done");
      panel.innerHTML = `<div><strong>本课已完成</strong></div><span class="lesson-complete-check" aria-hidden="true">✓</span>`;
    };
    const check = () => requestAnimationFrame(finish);
    window.addEventListener("scroll", check, { passive: true });
    requestAnimationFrame(finish);
  }

  function lessonGroupDetails(lesson) {
    return `<div class="lesson-group-details" data-course-group-summary="${escapeHtml(lesson.id)}"><span>${escapeHtml(lessonGroupNames(lesson).join("、") || "未分组")}</span>${Auth.isManager(Auth.session) ? `<button type="button" data-act="lesson-groups-edit" data-id="${escapeHtml(lesson.id)}">编辑分组</button>` : ""}</div>`;
  }

  function courseGroupEditRow(group, checked) {
    return `<div class="course-group-edit-row" data-group-edit-id="${escapeHtml(group.id)}"><input type="checkbox" name="group" value="${escapeHtml(group.id)}" ${checked ? "checked" : ""} aria-label="选择${escapeHtml(group.name)}"><input data-group-edit-name value="${escapeHtml(group.name)}" maxlength="30" aria-label="分组名称"><button type="button" data-remove-course-group aria-label="删除${escapeHtml(group.name)}">删除</button></div>`;
  }

  function openLessonGroups(lessonId, editorMode = false) {
    if (!Auth.isManager(Auth.session)) return;
    const lesson = editorMode ? { groupIds: JSON.parse(document.getElementById("ops-lesson-group-ids")?.value || "[]") } : lessonById(lessonId);
    if (!lesson) return;
    document.getElementById("course-groups-dialog")?.remove();
    const trigger = document.activeElement;
    document.body.insertAdjacentHTML("beforeend", `<dialog id="course-groups-dialog" class="shortcut-permissions-dialog" aria-labelledby="course-groups-title"><form><header><button type="button" data-cancel>取消</button><h2 id="course-groups-title">课程分组</h2><button type="submit">保存</button></header><div class="shortcut-permissions-content"><div data-group-options>${DATA.courseGroups.map(group => courseGroupEditRow(group, (lesson.groupIds || []).includes(group.id))).join("")}</div><div class="course-group-create"><input data-new-group placeholder="新分组名称" maxlength="30" aria-label="新分组名称"><button type="button" data-add-group>新增</button></div><p role="status" aria-live="polite"></p></div></form></dialog>`);
    const dialog = document.getElementById("course-groups-dialog");
    const pendingGroups = [];
    dialog.querySelector("[data-group-options]").addEventListener("click", event => {
      const button = event.target.closest("[data-remove-course-group]");
      if (!button || save.disabled) return;
      const row = button.closest("[data-group-edit-id]");
      const name = row.querySelector("[data-group-edit-name]").value.trim() || "未命名分组";
      if (!confirm(`确定删除「${name}」分组吗？保存后生效，课程内容和学习记录会保留。`)) return;
      row.remove();
      dialog.querySelector('[role="status"]').textContent = "保存后删除分组，课程内容和学习记录保留。";
    });
    const save = dialog.querySelector('[type="submit"]');
    const cancel = dialog.querySelector('[data-cancel]');
    cancel.onclick = () => dialog.close();
    dialog.addEventListener("cancel", event => { if (save.disabled) event.preventDefault(); });
    dialog.addEventListener("close", () => { dialog.remove(); if (trigger?.isConnected) trigger.focus(); });
    dialog.querySelector('[data-add-group]').onclick = () => {
      const input = dialog.querySelector('[data-new-group]');
      const name = input.value.trim();
      if (!name) return;
      if (Array.from(dialog.querySelectorAll("[data-group-edit-name]")).some(input => input.value.trim() === name)) { dialog.querySelector('[role="status"]').textContent = "此分组已存在"; return; }
      const group = { id: coerceId("group", ""), name };
      pendingGroups.push(group);
      dialog.querySelector('[data-group-options]').insertAdjacentHTML("beforeend", courseGroupEditRow(group, true));
      input.value = "";
    };
    dialog.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      const groups = Array.from(dialog.querySelectorAll("[data-group-edit-id]")).map(row => ({ id: row.dataset.groupEditId, name: row.querySelector("[data-group-edit-name]").value.trim() }));
      if (groups.some(group => !group.name) || new Set(groups.map(group => group.name.toLocaleLowerCase())).size !== groups.length) { dialog.querySelector('[role="status"]').textContent = "请填写不重复的分组名称。"; return; }
      save.disabled = cancel.disabled = true;
      save.textContent = "保存中";
      DATA.courseGroups = groups;
      const validIds = new Set(groups.map(group => group.id));
      DATA.lessons.forEach(course => { course.groupIds = (course.groupIds || []).filter(id => validIds.has(id)); });
      lesson.groupIds = Array.from(dialog.querySelectorAll('input[name="group"]:checked')).map(input => input.value);
      if (editorMode) {
        document.getElementById("ops-lesson-group-ids").value = JSON.stringify(lesson.groupIds);
        document.getElementById("ops-course-group-label").textContent = (lessonGroupNames(lesson).join("、") || "选择或新建") + " ›";
        saveLessonDraft();
      }
      saveOpsStore();
      try {
        await ContentSync.publish();
        const summary = Array.from(document.querySelectorAll('[data-course-group-summary]')).find(node => node.dataset.courseGroupSummary === lessonId);
        if (summary) summary.querySelector('span').textContent = lessonGroupNames(lesson).join("、") || "未分组";
        dialog.close();
      } catch (error) { dialog.querySelector('[role="status"]').textContent = `已暂存，同步失败：${error.message || "请重试"}`; }
      finally { if (dialog.isConnected) { save.disabled = cancel.disabled = false; save.textContent = "保存"; } }
    };
    dialog.showModal();
  }

  function renderArticle(lesson) {
    setTop(lesson.title, true);
    view().innerHTML = `
      <article class="article">
        <p class="muted">${TYPE_LABEL[lesson.type]} · ${minutesLabel(lesson.minutes)}</p>
        ${lessonGroupDetails(lesson)}
        ${lesson.type === "document" ? `<section class="document-course-panel"><h2>${escapeHtml(lesson.title)}</h2><p>${escapeHtml(lesson.summary)}</p><div class="document-course-preview" data-document-preview></div>${lesson.document ? `<a class="document-download" href="${escapeHtml(window.AcademyDocuments.safeUrl(lesson.document.url))}" target="_blank" rel="noopener noreferrer">打开原文档</a>` : ""}</section>` : ""}
        ${renderBlocks(lesson.blocks)}
        ${lessonCompletionPanel(lesson)}
      </article>
    `;
    if (lesson.type === "document") {
      loadAsset("documentStyles").catch(() => {});
      window.AcademyDocuments.mount(view().querySelector('[data-document-preview]'), lesson.document).then(record => {
        if (record && state.route.id === lesson.id && !lesson.requiredExamId && !lesson.requireConfirmation) bindArticleAutoCompletion(lesson);
      });
    } else if (!lesson.requiredExamId && !lesson.requireConfirmation) bindArticleAutoCompletion(lesson);
  }

  function lessonVideoSource(lesson) {
    if (lesson.mediaUrl) return lesson.mediaUrl;
    const mediaScene = lesson.scenes.find((scene) => scene.stage?.kind === "media" && scene.stage.src);
    return mediaScene?.stage?.src || "";
  }

  function videoTimeLabel(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
    const value = Math.floor(seconds);
    const hours = Math.floor(value / 3600);
    const minutes = Math.floor((value % 3600) / 60);
    const secs = String(value % 60).padStart(2, "0");
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
  }

  function startVideo(lesson) {
    state.video = { id: lesson.id, t: 0, duration: 0, playing: false, speed: 1, watchedToEnd: isDone(lesson.id) };
    renderVideo();
  }

  function updateLessonVideoUi(video) {
    if (!state.video || !video) return;
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const current = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const progress = duration ? Math.min(100, (current / duration) * 100) : 0;
    state.video.t = current;
    state.video.duration = duration;
    state.video.playing = !video.paused && !video.ended;

    const player = video.closest(".video-course");
    const fill = player?.querySelector(".video-timeline > i");
    const time = player?.querySelector(".video-time");
    const durationMeta = player?.querySelector("[data-video-duration]");
    const status = player?.querySelector("[data-video-status]");
    const toggle = player?.querySelector('[data-act="video-toggle"]');
    const complete = player?.querySelector('[data-act="complete"], [data-act="lesson-exam"]');
    if (fill) fill.style.width = `${progress}%`;
    if (time) time.textContent = `${videoTimeLabel(current)} / ${videoTimeLabel(duration)}`;
    if (durationMeta) durationMeta.textContent = duration ? `实际时长 ${videoTimeLabel(duration)}` : "正在读取视频";
    if (status) status.textContent = state.video.watchedToEnd ? "已看完" : current > 0 ? `已观看 ${Math.floor(progress)}%` : "尚未开始";
    if (toggle) toggle.textContent = state.video.playing ? "暂停" : current > 0 && !video.ended ? "继续" : "播放";
    if (complete) {
      const unlocked = state.video.watchedToEnd || isDone(state.video.id);
      complete.disabled = !unlocked;
      if (!isDone(state.video.id)) {
        if (lessonById(state.video.id)?.requiredExamId) complete.textContent = unlocked ? "参加考试" : "看完视频后参加考试";
        else complete.textContent = unlocked ? "确认完成本课" : "看完视频后可确认";
      }
    }
  }

  function fitLessonVideoToSquare(video) {
    const width = Number(video?.videoWidth || 0);
    const height = Number(video?.videoHeight || 0);
    if (!video || !width || !height) return;
    const ratio = width / height;
    video.style.aspectRatio = `${width} / ${height}`;
    if (ratio >= 1) {
      video.style.width = "100%";
      video.style.height = `${100 / ratio}%`;
    } else {
      video.style.width = `${ratio * 100}%`;
      video.style.height = "100%";
    }
  }

  function bindLessonVideo() {
    const video = document.getElementById("lesson-video");
    if (!video || !state.video) return;
    video.playbackRate = state.video.speed;
    const update = () => updateLessonVideoUi(video);
    const fitAndUpdate = () => {
      fitLessonVideoToSquare(video);
      update();
    };
    video.addEventListener("loadedmetadata", fitAndUpdate);
    video.addEventListener("loadeddata", fitAndUpdate);
    video.addEventListener("resize", fitAndUpdate);
    video.addEventListener("durationchange", update);
    video.addEventListener("timeupdate", update);
    video.addEventListener("play", update);
    video.addEventListener("pause", update);
    video.addEventListener("ratechange", update);
    video.addEventListener("ended", () => {
      state.video.watchedToEnd = true;
      state.video.playing = false;
      const lesson = lessonById(state.video.id);
      if (lesson && !lesson.requiredExamId && !lesson.requireConfirmation && !isDone(lesson.id)) {
        completeLesson(lesson.id);
        renderVideo();
        return;
      }
      update();
    });
    video.addEventListener("error", () => {
      const status = video.closest(".video-course")?.querySelector("[data-video-status]");
      if (status) status.textContent = "视频加载失败，请检查网络";
    });
    fitAndUpdate();
  }

  function renderVideo() {
    const lesson = lessonById(state.video.id);
    const source = lessonVideoSource(lesson);
    const done = isDone(lesson.id);
    const unlocked = state.video.watchedToEnd || done;
    setTop(lesson.title, true);
    view().innerHTML = `
      <article class="video-course">
        ${lessonGroupDetails(lesson)}
        <header class="video-course-head">
          <div><span class="video-course-kicker">视频课程</span><h2>${escapeHtml(lesson.title)}</h2></div>
          <p>${escapeHtml(lesson.summary)}</p>
          <div class="video-course-meta"><span data-video-status>${done ? "已完成" : "尚未开始"}</span><span data-video-duration>${source ? "正在读取视频" : "暂无视频"}</span></div>
        </header>

        <section class="video-player-card">
          <div class="video-frame">
            ${source ? `<video id="lesson-video" src="${escapeHtml(source)}" controls playsinline preload="metadata"></video>` : `<div class="video-empty"><strong>暂时无法播放</strong><span>请稍后再试。</span></div>`}
          </div>
          ${source ? `
          <div class="video-playback">
            <button class="video-timeline" data-act="scrub" aria-label="调整视频播放进度"><i></i></button>
            <div class="video-player-actions">
              <div>
                <button class="video-control" data-act="video-skip" data-delta="-10" aria-label="后退 10 秒">−10</button>
                <button class="video-control video-control-main" data-act="video-toggle">播放</button>
                <button class="video-control" data-act="video-speed">${state.video.speed}×</button>
              </div>
              <span class="video-time">0:00 / --:--</span>
            </div>
          </div>` : ""}
        </section>

        <section class="video-key-card">
          <header><div><h3>课程重点</h3></div><small>${lesson.blocks.length} 项内容</small></header>
          <div class="video-key-content">${renderBlocks(lesson.blocks)}</div>
        </section>

        ${lesson.scenes.length > 1 ? `<section class="video-chapter-card">
          <header><span>内容提要</span><strong>${lesson.scenes.length} 个章节</strong></header>
          <div class="video-chapter-list">${lesson.scenes.map((scene, index) => `<div><b>${String(index + 1).padStart(2, "0")}</b><span><strong>${escapeHtml(scene.title)}</strong><small>${escapeHtml(scene.caption)}</small></span></div>`).join("")}</div>
        </section>` : ""}

        ${lessonCompletionPanel(lesson, unlocked)}
      </article>
    `;
    bindLessonVideo();
  }

  function renderExamHistory(exam, activeAt = 0) {
    const records = state.progress.examHistory[exam.id];
    const history = (Array.isArray(records) ? records : []).map((record) => ({
      score: Number(record?.score ?? record) || 0,
      correct: record?.correct == null ? null : Number(record.correct),
      total: Number(record?.total) || exam.questions.length,
      at: Number(record?.at) || 0
    })).sort((a, b) => b.at - a.at);
    if (!history.length) return "";
    return `<section class="exam-attempt-history" aria-label="考试记录">
      <div class="sec-title"><h3>考试记录</h3><span>最近 ${history.length} 次</span></div>
      <div class="exam-records">${history.map((record) => {
        const passed = record.score >= exam.pass;
        const active = activeAt && record.at === activeAt;
        const tag = record.at ? "button" : "div";
        const action = record.at ? `type="button" data-act="go" data-hash="#/exam/${exam.id}/result?at=${record.at}"` : "";
        return `<${tag} class="exam-record ${passed ? "passed" : "failed"} ${active ? "current" : ""}" ${action}>
          <span class="exam-record-state">${passed ? "已通过" : "未通过"}</span>
          <span class="exam-record-main"><strong>${record.at ? renderDateLabel(record.at) : "历史记录"}</strong><small>${record.correct == null ? "已完成考试" : `答对 ${record.correct}/${record.total}`}</small></span>
          <span class="exam-record-score"><b>${record.score}</b><small>分</small></span>
          ${record.at ? '<span class="exam-record-arrow" aria-hidden="true">›</span>' : ""}
        </${tag}>`;
      }).join("")}</div>
    </section>`;
  }

  function renderExamIntro(exam) {
    const retake = Boolean(state.progress.examHistory[exam.id]?.length);
    state.exam = null;
    setTop(exam.title, true);
    setTab("exams");
    view().innerHTML = `
      <section class="card lesson-card exam-intro" aria-labelledby="exam-intro-title">
        <h2 id="exam-intro-title">${retake ? "是否再考一次？" : "准备开始考试"}</h2>
        <p class="exam-intro-name">${escapeHtml(exam.title)}</p>
        <p class="muted">${exam.questions.length} 题 · ${minutesLabel(exam.minutes)} · ${exam.pass} 分及格</p>
        <p class="muted">确认后开始计时，时间结束自动交卷。${retake ? "已有成绩会保留在考试记录中。" : ""}</p>
        <div class="actions">
          <button type="button" class="primary ao-primary" data-act="exam-start">${retake ? "再考一次" : "开始考试"}</button>
          <button type="button" class="ghost" data-act="go" data-hash="#/exams">暂不考试</button>
        </div>
      </section>
      ${retake ? renderExamHistory(exam) : ""}
    `;
  }

  function startExam(id, confirmed = false) {
    const exam = examById(id);
    if (!exam) return go("#/exams");
    if (!Gate.canExam(exam)) return renderLocked(exam.title);
    markPublishedContentRead("exam", exam);
    if (!exam.questions.length) {
      alert("这项考试正在准备中，请稍后再试。");
      return go("#/exams");
    }
    if (!confirmed) return renderExamIntro(exam);
    state.exam = {
      id,
      index: 0,
      answers: {},
      remaining: exam.minutes * 60,
      submitted: false,
      last: performance.now()
    };
    renderExam();
  }

  function currentQuestion() {
    const exam = examById(state.exam.id);
    return exam.questions[state.exam.index];
  }

  function selectedSet(question) {
    const value = state.exam.answers[question.id];
    if (question.type === "multi") return new Set(value || []);
    if (value === undefined) return new Set();
    return new Set([value]);
  }

  function renderExam() {
    const exam = examById(state.exam.id);
    const q = currentQuestion();
    const selected = selectedSet(q);
    const mm = String(Math.floor(state.exam.remaining / 60)).padStart(2, "0");
    const ss = String(state.exam.remaining % 60).padStart(2, "0");
    setTop(exam.title, true);
    const options = q.type === "judge" ? ["正确", "错误"] : q.options;
    const picked = (i) => {
      if (q.type === "multi") return selected.has(i);
      if (q.type === "judge") return (state.exam.answers[q.id] === true && i === 0) || (state.exam.answers[q.id] === false && i === 1);
      return selected.has(i);
    };
    view().innerHTML = `
      <div class="exam-top">
        <span>${state.exam.index + 1} / ${exam.questions.length}${q.type === "multi" ? " · 多选" : ""}</span>
        <span>${mm}:${ss}</span>
      </div>
      <div class="bar"><i style="width:${((state.exam.index) / exam.questions.length) * 100}%"></i></div>
      <h2 class="stem">${escapeHtml(q.stem)}</h2>
      <div>
        ${options.map((opt, i) => `
          <button class="opt ${picked(i) ? "on" : ""}" data-act="pick" data-index="${i}">
            <i>${LETTERS[i]}</i><span>${escapeHtml(opt)}</span>
          </button>`).join("")}
      </div>
      <div class="actions">
        <button class="primary ao-primary" data-act="exam-next">${state.exam.index === exam.questions.length - 1 ? "交卷" : "下一题"}</button>
        ${state.exam.index ? `<button class="ghost" data-act="exam-prev">上一题</button>` : ""}
      </div>
    `;
  }

  function judgeAnswer(question, value) {
    if (question.type === "multi") {
      const a = (value || []).slice().sort().join(",");
      const b = question.answer.slice().sort().join(",");
      return a === b;
    }
    if (question.type === "judge") return value === question.answer;
    return value === question.answer;
  }

  function gradeExam() {
    const exam = examById(state.exam.id);
    let correct = 0;
    const wrong = [];
    exam.questions.forEach((question) => {
      const ok = judgeAnswer(question, state.exam.answers[question.id]);
      if (ok) correct += 1;
      else wrong.push({ examId: exam.id, id: question.id, stem: question.stem, explain: question.explain });
    });
    const score = Math.round((correct / exam.questions.length) * 100);
    const record = { score, at: Date.now(), correct, total: exam.questions.length };
    const logs = state.progress.examHistory[exam.id] || [];
    logs.unshift(record);
    state.progress.examHistory[exam.id] = logs.slice(0, 8);
    const map = new Map(state.progress.wrong.map((item) => [item.id, item]));
    wrong.forEach((item) => map.set(item.id, item));
    if (score >= exam.pass) {
      wrong.forEach((item) => map.delete(item.id));
      DATA.lessons
        .filter((lesson) => lesson.requiredExamId === exam.id)
        .forEach((lesson) => {
          if (!state.progress.completed[lesson.id]) state.progress.completed[lesson.id] = record.at;
        });
    }
    state.progress.wrong = Array.from(map.values());
    state.exam.result = { score, correct, total: exam.questions.length, pass: score >= exam.pass, wrong, at: record.at };
    touchStreak();
    save();
    updateNotificationButton();
    go(`#/exam/${exam.id}/result`);
  }

  function renderResult() {
    const exam = examById(state.route.id);
    const currentResult = state.exam?.id === exam.id ? state.exam.result : null;
    const selectedRecord = state.route.at
      ? (state.progress.examHistory[exam.id] || []).find((item) => Number(item?.at) === state.route.at)
      : null;
    const result = selectedRecord
      ? { ...selectedRecord, wrong: currentResult?.at === selectedRecord.at ? currentResult.wrong : [] }
      : currentResult;
    const best = bestScore(exam.id);
    const score = result?.score ?? best;
    const pass = score >= exam.pass;
    const celebrationToken = result?.at ? `${exam.id}:${result.at}` : "";
    let playCelebrationIntro = false;
    if (pass && currentResult && !state.route.at && celebrationToken) {
      const celebrationKey = "academy-pass-celebration";
      try {
        playCelebrationIntro = sessionStorage.getItem(celebrationKey) !== celebrationToken;
        if (playCelebrationIntro) sessionStorage.setItem(celebrationKey, celebrationToken);
      } catch (_) {
        playCelebrationIntro = true;
      }
    }
    setTop(exam.title, true);
    view().innerHTML = `
      ${pass ? `
        <section class="pass-celebration ${playCelebrationIntro ? "is-intro" : "is-idle"}" aria-label="恭喜通过考试">
          <svg viewBox="0 0 440 330" role="img" aria-labelledby="pass-celebration-title pass-celebration-desc">
            <title id="pass-celebration-title">恭喜你通过考试</title>
            <desc id="pass-celebration-desc">现代环形成绩卡庆祝动画</desc>
            <defs>
              <linearGradient id="pass-bg" x1="24" y1="18" x2="376" y2="386" gradientUnits="userSpaceOnUse">
                <stop stop-color="#07162d"/><stop offset=".52" stop-color="#0a2f68"/><stop offset="1" stop-color="#1255da"/>
              </linearGradient>
              <radialGradient id="pass-glow" cx="0" cy="0" r="1" gradientTransform="translate(286 92) rotate(126) scale(250)">
                <stop stop-color="#3c83ff" stop-opacity=".8"/><stop offset="1" stop-color="#3c83ff" stop-opacity="0"/>
              </radialGradient>
              <linearGradient id="pass-ring" x1="102" y1="101" x2="300" y2="311" gradientUnits="userSpaceOnUse">
                <stop stop-color="#82f7c6"/><stop offset=".5" stop-color="#46dca7"/><stop offset="1" stop-color="#b5ff74"/>
              </linearGradient>
              <linearGradient id="pass-sheen" x1="0" y1="0" x2="1" y2="0">
                <stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
              </linearGradient>
              <filter id="pass-shadow" x="-20%" y="-20%" width="140%" height="150%">
                <feDropShadow dx="0" dy="20" stdDeviation="20" flood-color="#00112f" flood-opacity=".3"/>
              </filter>
              <filter id="pass-ring-glow" x="-40%" y="-40%" width="180%" height="180%">
                <feGaussianBlur stdDeviation="5" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
              </filter>
              <filter id="light-burst-glow" x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="2.8" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
              </filter>
              <radialGradient id="message-core" cx="50%" cy="48%" r="52%">
                <stop offset="0" stop-color="#0b2650" stop-opacity=".98"/><stop offset=".72" stop-color="#071a35" stop-opacity=".94"/><stop offset="1" stop-color="#071a35" stop-opacity=".25"/>
              </radialGradient>
              <linearGradient id="party-banner" x1="0" y1="0" x2="1" y2="1">
                <stop stop-color="#ffc91a"/><stop offset="1" stop-color="#ff9800"/>
              </linearGradient>
              <linearGradient id="party-card-fill" x1="0" y1="0" x2="0" y2="1">
                <stop stop-color="#fffef4"/><stop offset="1" stop-color="#fff2c7"/>
              </linearGradient>
              <linearGradient id="party-star" x1="0" y1="0" x2="1" y2="1">
                <stop stop-color="#fff46a"/><stop offset=".55" stop-color="#ffc51d"/><stop offset="1" stop-color="#ff8a00"/>
              </linearGradient>
              <radialGradient id="party-medal" cx="38%" cy="28%" r="75%">
                <stop stop-color="#ffffff"/><stop offset=".58" stop-color="#fff9df"/><stop offset="1" stop-color="#ffe39a"/>
              </radialGradient>
              <linearGradient id="party-ribbon-side" x1="0" y1="0" x2="0" y2="1">
                <stop stop-color="#ffb719"/><stop offset="1" stop-color="#e36b00"/>
              </linearGradient>
              <filter id="party-shadow" x="-30%" y="-30%" width="160%" height="180%">
                <feDropShadow dx="0" dy="14" stdDeviation="12" flood-color="#111827" flood-opacity=".28"/>
              </filter>
              <filter id="party-text-shadow" x="-20%" y="-30%" width="140%" height="170%">
                <feDropShadow dx="0" dy="5" stdDeviation="2" flood-color="#b65e00" flood-opacity=".48"/>
              </filter>
            </defs>
            <g class="classic-party-card">
              <g class="party-rays" fill="#ffc928" opacity=".2">
                <path d="M220 70 201 4h38Z"/><path d="m179 73-47-57 35-13Z"/><path d="m261 73 48-57-36-13Z"/><path d="m146 91-80-31 20-29Z"/><path d="m294 91 80-31-20-29Z"/>
              </g>
              <g class="party-side-stars" fill="url(#party-star)" stroke="#d97706" stroke-width="1.2">
                <path d="m57 120 5 10 11 1.5-8 7.8 1.9 11-9.9-5.2-9.9 5.2 1.9-11-8-7.8 11-1.5Z"/>
                <path d="m383 120 5 10 11 1.5-8 7.8 1.9 11-9.9-5.2-9.9 5.2 1.9-11-8-7.8 11-1.5Z"/>
              </g>
              <g class="party-streamers" fill="none" stroke-linecap="round">
                <path d="M64 158c40-38 34 50 75 7s40 34 66 5" stroke="#ff5267" stroke-width="9"/>
                <path d="M376 158c-40-38-34 50-75 7s-40 34-66 5" stroke="#ff5267" stroke-width="9"/>
                <path d="M91 204c-33 28-12 62 13 42s37 8 17 32" stroke="#f7b91c" stroke-width="7"/>
                <path d="M349 204c33 28 12 62-13 42s-37 8-17 32" stroke="#f7b91c" stroke-width="7"/>
                <path d="M105 108c-14 23-14 49 2 73s-1 47-16 58" stroke="#7bc3a4" stroke-width="7"/>
                <path d="M335 108c14 23 14 49-2 73s1 47 16 58" stroke="#7bc3a4" stroke-width="7"/>
                <path d="M48 126c27-21 46-8 40 17s13 35 31 23" stroke="#7d6cf2" stroke-width="5"/>
                <path d="M392 126c-27-21-46-8-40 17s-13 35-31 23" stroke="#7d6cf2" stroke-width="5"/>
                <path d="M53 222c19-12 36-5 34 12s13 26 29 20" stroke="#20b9c2" stroke-width="5"/>
                <path d="M387 222c-19-12-36-5-34 12s-13 26-29 20" stroke="#20b9c2" stroke-width="5"/>
                <path d="M137 287c10-21 28-23 36-7s24 12 31-3" stroke="#ff6f91" stroke-width="5"/>
                <path d="M303 287c-10-21-28-23-36-7s-24 12-31-3" stroke="#ff6f91" stroke-width="5"/>
                <path d="M155 67c-9-18 1-32 17-25s25-3 24-17" stroke="#38cfa2" stroke-width="4"/>
                <path d="M285 67c9-18-1-32-17-25s-25-3-24-17" stroke="#38cfa2" stroke-width="4"/>
              </g>
              <g class="party-card-body" filter="url(#party-shadow)">
                <path d="M80 101c0-15 12-27 27-27h226c15 0 27 12 27 27v174c0 15-12 27-27 27H107c-15 0-27-12-27-27Z" fill="url(#party-card-fill)" stroke="#9b5b11" stroke-width="7"/>
                <path d="M80 101c0-15 12-27 27-27h226c15 0 27 12 27 27v174c0 15-12 27-27 27H107c-15 0-27-12-27-27Z" fill="none" stroke="#ffd34a" stroke-width="3"/>
                <path d="M97 153v116c0 9 7 16 16 16h214" fill="none" stroke="#e7b43e" stroke-opacity=".42" stroke-width="2" stroke-linecap="round"/>
                <path d="M93 105c15-18 29-20 44-1s30 18 45-1 30-18 45 1 30 18 45-1 30-18 45 1 29 17 40 2v30H93Z" fill="#fffaf0"/>
                <g class="party-flags">
                  <path d="M97 115h246" stroke="#efb83f" stroke-width="2"/>
                  <path d="M99 115l12 25 12-25 12 25 12-25 12 25 12-25 12 25 12-25 12 25 12-25 12 25 12-25 12 25 12-25 12 25 12-25 12 25 12-25 12 25 12-25" fill="#18b7b4"/>
                  <path d="m111 115 12 25 12-25m48 0 12 25 12-25m48 0 12 25 12-25" fill="#ff5775"/>
                  <path d="m147 115 12 25 12-25m48 0 12 25 12-25m48 0 12 25 12-25" fill="#ff8a18"/>
                </g>
                <g class="party-score-medal">
                  <circle class="medal-glow" cx="220" cy="194" r="54" fill="#ffc928" fill-opacity=".18"/>
                  <circle cx="220" cy="194" r="47" fill="url(#party-medal)" stroke="#e9a512" stroke-width="4"/>
                  <circle cx="220" cy="194" r="40" fill="none" stroke="#ffd65c" stroke-width="2" stroke-dasharray="2 5"/>
                  <path d="M190 171c12-17 34-24 53-13" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".85"/>
                  <text x="220" y="205" text-anchor="middle" fill="#e85c08" font-size="45" font-weight="900" letter-spacing="-2" font-family="system-ui, sans-serif">${score}</text>
                  <text x="220" y="224" text-anchor="middle" fill="#b45c16" font-size="10" font-weight="800" letter-spacing="1.7" font-family="system-ui, sans-serif">挑战成功</text>
                </g>
                <g class="party-stars" fill="url(#party-star)" stroke="#d97706" stroke-width="1.5">
                  <path d="m185 244 5 10 11 1.6-8 7.8 1.9 11-9.9-5.2-9.9 5.2 1.9-11-8-7.8 11-1.6Z"/>
                  <path d="m220 238 6.2 12.6 13.8 2-10 9.7 2.4 13.7-12.4-6.5-12.4 6.5 2.4-13.7-10-9.7 13.8-2Z"/>
                  <path d="m255 244 5 10 11 1.6-8 7.8 1.9 11-9.9-5.2-9.9 5.2 1.9-11-8-7.8 11-1.6Z"/>
                </g>
              </g>
              <g class="party-poppers">
                <g transform="translate(97 246) rotate(22)">
                  <path d="M0 0 44 12 19 44Z" fill="#ff9d24"/><path d="m8 5 11 32m4-28 10 22" stroke="#ff5a45" stroke-width="5"/>
                  <ellipse cx="6" cy="3" rx="16" ry="9" fill="#ff4f5f"/><ellipse cx="6" cy="3" rx="10" ry="5" fill="#28445b"/>
                </g>
                <g transform="translate(343 246) scale(-1 1) rotate(22)">
                  <path d="M0 0 44 12 19 44Z" fill="#ff9d24"/><path d="m8 5 11 32m4-28 10 22" stroke="#ff5a45" stroke-width="5"/>
                  <ellipse cx="6" cy="3" rx="16" ry="9" fill="#ff4f5f"/><ellipse cx="6" cy="3" rx="10" ry="5" fill="#28445b"/>
                </g>
              </g>
              <g class="party-confetti">
                <rect x="57" y="102" width="7" height="12" rx="2" fill="#16b7b2" transform="rotate(-18 60 108)"/><rect x="378" y="112" width="7" height="12" rx="2" fill="#f7b91c" transform="rotate(18 381 118)"/>
                <rect x="54" y="241" width="7" height="12" rx="2" fill="#ff7950" transform="rotate(30 57 247)"/><rect x="379" y="238" width="7" height="12" rx="2" fill="#ff7950" transform="rotate(-30 382 244)"/>
                <circle cx="70" cy="184" r="5" fill="#ffbf19"/><circle cx="370" cy="184" r="5" fill="#ffbf19"/><circle cx="124" cy="283" r="4" fill="#16b7b2"/><circle cx="316" cy="283" r="4" fill="#16b7b2"/>
                <rect x="39" y="168" width="6" height="10" rx="2" fill="#8a72f4" transform="rotate(44 42 173)"/><rect x="395" y="168" width="6" height="10" rx="2" fill="#8a72f4" transform="rotate(-44 398 173)"/>
                <rect x="82" y="76" width="6" height="11" rx="2" fill="#ff5f7c" transform="rotate(-31 85 81)"/><rect x="352" y="76" width="6" height="11" rx="2" fill="#ff5f7c" transform="rotate(31 355 81)"/>
                <circle cx="45" cy="207" r="3.5" fill="#46d7aa"/><circle cx="395" cy="207" r="3.5" fill="#46d7aa"/><circle cx="150" cy="303" r="3" fill="#ffc928"/><circle cx="290" cy="303" r="3" fill="#ffc928"/>
              </g>
              <g class="party-banner" filter="url(#party-shadow)">
                <path d="m114 63-31 7 13 19-13 22 39 5Z" fill="url(#party-ribbon-side)" stroke="#a85a00" stroke-width="3" stroke-linejoin="round"/>
                <path d="m326 63 31 7-13 19 13 22-39 5Z" fill="url(#party-ribbon-side)" stroke="#a85a00" stroke-width="3" stroke-linejoin="round"/>
                <rect x="112" y="42" width="216" height="83" rx="18" fill="url(#party-banner)" stroke="#a85a00" stroke-width="4"/>
                <rect x="117" y="47" width="206" height="73" rx="14" fill="none" stroke="#ffe67a" stroke-opacity=".65" stroke-width="2"/>
                <path class="party-banner-shine" d="M133 58h91" stroke="#fff" stroke-opacity=".56" stroke-width="4" stroke-linecap="round"/>
                <text x="220" y="94" text-anchor="middle" fill="#fff" font-size="28" font-weight="900" letter-spacing="1" font-family="system-ui, sans-serif" filter="url(#party-text-shadow)">${score === 100 ? "恭喜满分通过" : "恭喜通过考试"}</text>
              </g>
              <g class="party-card-studs" fill="#ffd657" stroke="#b76b09" stroke-width="1.5">
                <circle cx="101" cy="163" r="4"/><circle cx="339" cy="163" r="4"/><circle cx="112" cy="280" r="4"/><circle cx="328" cy="280" r="4"/>
              </g>
            </g>
            <g class="modern-result-card" filter="url(#pass-shadow)">
              <rect x="20" y="20" width="360" height="360" rx="52" fill="url(#pass-bg)"/>
              <rect x="20.75" y="20.75" width="358.5" height="358.5" rx="51.25" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="1.5"/>
              <rect x="20" y="20" width="360" height="360" rx="52" fill="url(#pass-glow)"/>
              <g class="light-burst" fill="none" stroke-linecap="round" filter="url(#light-burst-glow)">
                <path class="light-branch" pathLength="1" d="M200 200C179 170 147 147 86 118c-18-9-31-22-42-39" stroke="#58e8ff" stroke-width="2.4"/>
                <path class="light-branch" pathLength="1" d="M200 200c-8-38-24-78-52-123-9-15-13-28-13-42" stroke="#8d7cff" stroke-width="1.8"/>
                <path class="light-branch" pathLength="1" d="M200 200c18-41 29-82 27-139 0-18 5-30 15-42" stroke="#67a4ff" stroke-width="2.2"/>
                <path class="light-branch" pathLength="1" d="M200 200c39-25 75-41 126-48 17-2 31-9 43-21" stroke="#75f2ca" stroke-width="2.5"/>
                <path class="light-branch" pathLength="1" d="M200 200c43 4 85 17 132 48 14 9 27 12 39 10" stroke="#4cc8ff" stroke-width="1.9"/>
                <path class="light-branch" pathLength="1" d="M200 200c30 30 57 65 76 116 6 17 17 29 31 38" stroke="#a4ff77" stroke-width="2.3"/>
                <path class="light-branch" pathLength="1" d="M200 200c3 43-4 88-25 139-7 17-7 30-2 43" stroke="#5be6b8" stroke-width="1.8"/>
                <path class="light-branch" pathLength="1" d="M200 200c-31 28-64 57-116 78-17 7-29 18-37 33" stroke="#8a7cff" stroke-width="2.2"/>
                <path class="light-branch" pathLength="1" d="M200 200c-42-2-84-10-132-35-17-9-30-10-43-5" stroke="#42c7ff" stroke-width="1.9"/>
                <path class="light-branch branch-fine" pathLength="1" d="M157 154c-22-3-43-1-65 8m56-85c-12 13-21 30-25 49m104-65c17 16 29 34 35 55m64 36c-19 12-35 27-47 45m53 51c-19-1-39 3-58 13m2 55c-17-9-36-13-57-13m-44 36c-11-17-26-30-44-39M84 278c9-18 21-33 37-46" stroke="#d8f6ff" stroke-width="1" opacity=".72"/>
              </g>
              <g class="modern-result-head">
                <rect x="48" y="47" width="170" height="32" rx="16" fill="#fff" fill-opacity=".09" stroke="#fff" stroke-opacity=".12"/>
                <circle cx="65" cy="63" r="4" fill="#86f6c6"/>
                <text x="78" y="68" fill="#fff" fill-opacity=".78" font-size="10" font-weight="700" letter-spacing="1.7" font-family="system-ui, sans-serif">AUTO OFFICE · RESULT</text>
                <g class="modern-check"><circle cx="338" cy="63" r="16" fill="#8af5c6"/><path d="m330 63 5 5 10-11" fill="none" stroke="#083a36" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></g>
              </g>
              <g class="pass-center-message">
                <circle cx="200" cy="204" r="104" fill="url(#message-core)" stroke="#a8f7d7" stroke-opacity=".18"/>
                <circle class="message-orbit" cx="200" cy="204" r="91" fill="none" stroke="#8af5c6" stroke-opacity=".28" stroke-width="1.5" stroke-dasharray="2 8"/>
                <text x="200" y="193" text-anchor="middle" fill="#fff" font-size="28" font-weight="780" letter-spacing="1" font-family="system-ui, sans-serif">恭喜您！</text>
                <text x="200" y="232" text-anchor="middle" fill="#a7f8d3" font-size="25" font-weight="760" letter-spacing="2" font-family="system-ui, sans-serif">考试通过</text>
              </g>
              <g class="modern-pass-pill">
                <rect x="127" y="315" width="146" height="38" rx="19" fill="#8af5c6" fill-opacity=".14" stroke="#8af5c6" stroke-opacity=".42"/>
                <circle cx="148" cy="334" r="4" fill="#8af5c6"/>
                <text x="162" y="339" fill="#a7f8d3" font-size="14" font-weight="720" letter-spacing="1" font-family="system-ui, sans-serif">本次 ${score} 分</text>
              </g>
              <g class="modern-particles" fill="#fff">
                <circle cx="64" cy="119" r="2" opacity=".55"/><circle cx="340" cy="126" r="3" opacity=".28"/><circle cx="68" cy="293" r="3" opacity=".24"/><circle cx="331" cy="287" r="2" opacity=".55"/>
                <path d="M83 247h10M88 242v10M314 226h12M320 220v12" stroke="#8af5c6" stroke-width="2" stroke-linecap="round"/>
              </g>
              <rect class="modern-sheen" x="-100" y="20" width="90" height="360" fill="url(#pass-sheen)" transform="skewX(-16)"/>
            </g>
          </svg>
          <div class="pass-celebration-copy">
            <strong>做得漂亮，继续保持</strong>
            <span>${result ? `答对 ${result.correct} / ${result.total}` : "这是你的历史最好成绩"} · 合格线 ${exam.pass} 分</span>
          </div>
        </section>` : `
        <div class="result">
          <div class="kicker">未通过</div>
          <div class="score">${score < 0 ? "--" : score}</div>
          <div class="pass" style="color:var(--bad)">还需 ${exam.pass} 分</div>
          <p class="muted">${result ? `对 ${result.correct} / ${result.total}` : "这是历史最好成绩。"}</p>
        </div>`}
      ${result?.wrong?.length ? `<div class="sec-title"><h3>错题解析</h3></div>${result.wrong.map((item) =>
        `<div class="card lesson-card"><strong>${escapeHtml(item.stem)}</strong><p class="muted">${escapeHtml(item.explain)}</p></div>`).join("")}` : ""}
      ${renderExamHistory(exam, result?.at)}
      <button class="primary ao-primary" data-act="go" data-hash="#/exam/${exam.id}">再考一次</button>
      <button class="ghost" data-act="go" data-hash="#/exams">返回考试列表</button>
    `;
  }

  function pickOption(index) {
    const q = currentQuestion();
    const i = Number(index);
    if (q.type === "multi") {
      const cur = new Set(state.exam.answers[q.id] || []);
      if (cur.has(i)) cur.delete(i);
      else cur.add(i);
      state.exam.answers[q.id] = Array.from(cur);
    } else if (q.type === "judge") {
      state.exam.answers[q.id] = i === 0;
    } else {
      state.exam.answers[q.id] = i;
    }
    renderExam();
  }

  function renderNotice(id) {
    const notice = (DATA.notices || []).find((item) => item.id === id);
    setTop("通知详情", true);
    setTab("home");
    if (!notice || !noticeVisibleTo(notice)) {
      view().innerHTML = `
        <div class="card notice clear">
          <strong>这条通知不可查看</strong>
          <p class="muted">通知可能已删除，或没有发送给当前账号。</p>
          <button class="ghost" data-act="back">返回上一页</button>
        </div>`;
      return;
    }
    markPublishedContentRead("notice", notice);
    view().innerHTML = `
      <article class="card post-detail ${notice.tone === "urgent" ? "urgent" : ""}">
        <header>
          <span class="post-detail-category">${escapeHtml(notice.kicker)}</span>
          <time>${renderDateLabel(notice.createdAt)}</time>
        </header>
        <h2>${escapeHtml(notice.title)}</h2>
        <div class="post-detail-body card-divider-top">${renderNoticeDetail(notice.detail)}</div>
        <footer class="card-divider-top"><span>发送给</span><b>${escapeHtml(noticeAudienceLabel(notice))}</b></footer>
      </article>`;
  }

  function renderMessages() {
    setTop("消息通知", true);
    setTab("home");
    const box = inbox();
    const messages = box.notices;
    view().innerHTML = `
      <div class="sec-title"><h3>发布消息</h3><span>${box.unreadNotices.length} 条未读</span></div>
      ${messages.length ? messages.map((item) => `
        <button class="card notice ${messageUnread(item) ? "unread-message" : "read-message"} ${item.tone === "urgent" ? "urgent" : ""}" data-act="${item.act}" data-message-key="${escapeHtml(item.key)}" ${item.id ? `data-id="${item.id}"` : ""} ${item.hash ? `data-hash="${item.hash}"` : ""}>
          <div class="kicker">${messageUnread(item) ? `<span class="message-alarm">${svgIcon("bell")}</span>` : ""}${escapeHtml(item.kicker)}<time>${renderDateLabel(item.createdAt)}</time></div>
          <strong>${escapeHtml(item.title)}</strong>
          ${renderNoticePreview(item.detail)}
        </button>`).join("") : `<div class="card notice clear"><strong>暂无消息</strong></div>`}
    `;
  }

  function renderEmbeddedApp(appName) {
    const app = Auth.shortcuts.find(item => item.id === appName);
    if (!app) return go("#/home", { replace: true });
    setTop(app.title, true);
    setTab("home");
    if (!Auth.canShortcut(Auth.session, appName)) {
      // Ship this small empty-state layout with its markup so a cached global
      // stylesheet cannot leave the SVG unbounded or the content uncentered.
      view().innerHTML = `<style>.shortcut-access-state {
  width: 100%;
  min-width: 0;
  overflow-y: auto;
  display: flex;
  padding: 32px max(24px, env(safe-area-inset-right)) max(32px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left));
}
.shortcut-access-content { width: 100%; max-width: 340px; margin: auto; text-align: center; }
.shortcut-access-symbol { display: grid; place-items: center; width: 72px; height: 72px; margin: 0 auto 24px; border-radius: 22px; background: var(--surface-2); color: var(--muted); }
.shortcut-access-symbol svg { width: 44px; height: 44px; }
.shortcut-access-content h2 { margin: 0 0 12px; font-size: 1.375rem; font-weight: 600; line-height: 1.35; letter-spacing: -.025em; }
.shortcut-access-content p { margin: 0; font-size: .9375rem; line-height: 1.65; color: var(--muted); overflow-wrap: anywhere; }
.shortcut-access-content .primary { display: block; width: auto; min-width: 160px; min-height: 48px; max-width: 100%; margin: 28px auto 16px; padding: 12px 28px; border-radius: 14px; font-size: 1.0625rem; font-weight: 600; }
.shortcut-access-content small { display: block; color: var(--muted); font-size: .8125rem; line-height: 1.5; }

</style><section class="shortcut-access-state" aria-labelledby="shortcut-access-title">
        <div class="shortcut-access-content">
          <div class="shortcut-access-symbol" aria-hidden="true"><svg width="44" height="44" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="11" y="21" width="26" height="21" rx="6"/><path d="M16 21v-7a8 8 0 0 1 16 0v7M24 30v4"/></svg></div>
          <div role="status"><h2 id="shortcut-access-title">此功能尚未开放</h2><p>您暂时无法使用「${escapeHtml(app.title)}」。<br>如需访问，请联系店长开通权限。</p></div>
          <button class="primary ao-primary" data-act="go" data-hash="#/home">返回首页</button>
          <small>权限开通后，此页面会自动更新</small>
        </div>
      </section>`;
      return;
    }
    // Preserve every active subprogram after permission checks; repeated shell renders
    // must not restart downloads or discard drafts.
    const currentFrame = view().querySelector(".embedded-app-frame");
    if (currentFrame?.getAttribute("src") === app.src) return;
    view().innerHTML = `
      <iframe
        class="embedded-app-frame"
        src="${app.src}"
        title="${app.title}"
        ${app.id === "store-model" ? 'allow="xr-spatial-tracking; fullscreen" allowfullscreen' : ""}
        referrerpolicy="strict-origin-when-cross-origin"
      ></iframe>`;
  }

  function updateNotificationButton() {
    const btn = document.getElementById("notification-btn");
    if (!btn || !Auth.session) return;
    const count = unreadNotificationCount();
    const title = count ? `消息通知，${count} 条未读` : "消息通知";
    if (btn.title === title && btn.firstElementChild) return;
    btn.innerHTML = `${svgIcon("bell")}${count ? `<span class="notification-count" aria-hidden="true">${count > 99 ? "99+" : count}</span>` : ""}`;
    btn.title = title;
    btn.setAttribute("aria-label", title);
  }

  function render() {
    if (state.video && state.route.name !== "lesson") state.video.playing = false;
    const route = state.route;
    if (route.name !== 'home') view().style.removeProperty('min-height');
    const app = document.querySelector(".app");
    const usesContentScroll = ["home", "learn", "exams", "me"].includes(route.name);
    if (usesContentScroll && app && !app.classList.contains("home-scroll")) window.scrollTo(0, 0);
    app?.classList.toggle("home-scroll", usesContentScroll);
    document.querySelector(".app")?.classList.toggle("ops-mode", route.name === "ops");
    document.querySelector(".app")?.classList.toggle("embedded-mode", route.name === "embedded-app");
    document.querySelector(".app")?.classList.toggle("dimensions-mode", route.name === "embedded-app" && route.app === "dimensions");
    document.querySelector(".app")?.classList.toggle("schedule-mode", route.name === "embedded-app" && route.app === "schedule");
    document.querySelector(".app")?.classList.toggle("sop-mode", route.name === "embedded-app" && route.app === "sop");
    updateNotificationButton();
    if (route.name === "home") return renderHome();
    if (route.name === "messages") return renderMessages();
    if (route.name === "embedded-app") return renderEmbeddedApp(route.app);
    if (route.name === "notice") return renderNotice(route.id);
    if (route.name === "ops") return renderOps();
    if (route.name === "learn") return renderLearn(route.type, route.group);
    if (route.name === "exams") return renderExams();
    if (route.name === "me") return renderMe();
    if (route.name === "lesson") return openLesson(route.id);
    if (route.name === "exam") return startExam(route.id);
    if (route.name === "result") return renderResult();
    renderHome();
  }

  function onRoute() {
    if (!Auth.session) return showGate();
    const prev = state.route;
    state.route = parseHash();
    if (prev.name === "exam" && state.route.name === "exam" && prev.id === state.route.id && state.exam) {
      renderExam();
      return;
    }
    if (state.route.name !== "exam") state.exam = state.route.name === "result" ? state.exam : null;
    render();
  }

  function ensurePublishStateStyles() {
    if (document.getElementById("academy-publish-state-styles")) return;
    const style = document.createElement("style");
    style.id = "academy-publish-state-styles";
    style.textContent = `
      [data-publish-state] {
        position: relative;
        min-width: 128px;
        overflow: hidden;
        transition: background .2s ease, color .2s ease, transform .2s ease, opacity .2s ease;
      }
      [data-publish-state]:disabled { opacity: 1; }
      [data-publish-state="preparing"],
      [data-publish-state="uploading"],
      [data-publish-state="publishing"] { cursor: wait; animation: ops-publish-press .26s ease both; }
      [data-publish-state="success"] { background: #16a05d !important; color: #fff !important; }
      [data-publish-state="failed"] { background: #fff1f0 !important; color: #c9342e !important; box-shadow: inset 0 0 0 1px #efb3af !important; }
      .ops-publish-state {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 9px;
        white-space: nowrap;
      }
      .ops-publish-spinner {
        width: 15px;
        height: 15px;
        border: 2px solid currentColor;
        border-right-color: transparent;
        border-radius: 50%;
        animation: ops-publish-spin .72s linear infinite;
      }
      .ops-upload-progress {
        position: absolute;
        inset: auto 0 0;
        height: 3px;
        background: rgba(255,255,255,.3);
      }
      .ops-upload-progress::after {
        content: "";
        display: block;
        width: var(--upload-progress, 0%);
        height: 100%;
        background: currentColor;
        transition: width .18s ease;
      }
      .ops-publish-check {
        width: 17px;
        height: 17px;
        fill: none;
        stroke: currentColor;
        stroke-width: 2.4;
        stroke-linecap: round;
        stroke-linejoin: round;
        animation: ops-publish-pop .34s cubic-bezier(.2,.9,.25,1.3) both;
      }
      [data-publish-state="failed"] .ops-publish-state { animation: ops-publish-shake .32s ease both; }
      @keyframes ops-publish-press { 0% { transform: scale(.96); } 100% { transform: scale(1); } }
      @keyframes ops-publish-spin { to { transform: rotate(360deg); } }
      @keyframes ops-publish-pop { from { opacity: 0; transform: scale(.35); } to { opacity: 1; transform: scale(1); } }
      @keyframes ops-publish-shake { 0%,100% { transform: translateX(0); } 30% { transform: translateX(-4px); } 65% { transform: translateX(4px); } }
      @media (prefers-reduced-motion: reduce) {
        [data-publish-state], .ops-publish-spinner, .ops-publish-check, [data-publish-state="failed"] .ops-publish-state { animation: none !important; }
      }
    `;
    document.head.appendChild(style);
  }

  function setPublishState(button, state, html, busy = true) {
    ensurePublishStateStyles();
    if (!button.dataset.publishOriginal) button.dataset.publishOriginal = button.innerHTML;
    button.disabled = busy;
    button.dataset.publishState = state;
    button.setAttribute("aria-busy", busy ? "true" : "false");
    button.innerHTML = html;
  }

  function setVideoUploadProgress(button, percent) {
    setPublishState(
      button,
      "uploading",
      `<span class="ops-publish-state"><i class="ops-publish-spinner" aria-hidden="true"></i>上传视频 ${percent}%</span><i class="ops-upload-progress" style="--upload-progress:${percent}%" aria-hidden="true"></i>`
    );
  }

  function setPublishFailed(button, label = "发布失败 · 重试") {
    setPublishState(button, "failed", `<span class="ops-publish-state">${label}</span>`, false);
  }

  async function publishWithState(button, contentLabel) {
    setPublishState(button, "publishing", `<span class="ops-publish-state"><i class="ops-publish-spinner" aria-hidden="true"></i>${contentLabel}发布中</span>`);
    try {
      await ContentSync.publish();
      setPublishState(button, "success", `<span class="ops-publish-state"><svg class="ops-publish-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>已存本机，正在同步</span>`);
      await new Promise((resolve) => setTimeout(resolve, 120));
      return true;
    } catch (error) {
      setPublishFailed(button);
      throw error;
    }
  }

  function onClick(event) {
    document.querySelectorAll(".task-board-menu[open]").forEach((menu) => {
      if (menu.contains(event.target) && event.target.closest("[data-act]")) menu.querySelector("summary")?.focus();
      if (!menu.contains(event.target) || event.target.closest("[data-act]")) menu.open = false;
    });
    const btn = event.target.closest("[data-act]");
    if (!btn || btn.disabled) return;
    if (btn.dataset.messageKey) markMessageRead(btn.dataset.messageKey);
    const act = btn.dataset.act;
    if (act === "ops-front-safety") { createFrontSafetyCourse(btn); return; }
    if (act === "ops-lesson-clear-document") {
      const field = document.getElementById("ops-lesson-document");
      field.value = "null"; delete field.dataset.previewState;
      document.getElementById("ops-lesson-document-file").value = "";
      const preview = view().querySelector('[data-document-preview]');
      preview.replaceChildren(); preview.hidden = true;
      view().querySelector('.document-editor-status').textContent = "选择文件后可立即预览；发布时上传";
      btn.hidden = true; updateLessonDuration(); saveLessonDraft(); return;
    }
    if (act === "ops-tab") return go(`#/ops?section=${btn.dataset.section}`, { replace: true });
    if (act === "back") return goToParentPage();
    if (act === "theme-toggle") {
      setTheme(state.theme === "dark" ? "light" : "dark");
      return renderMe();
    }
    if (act === "ops-cancel") {
      if (currentOpsRoute().section === "lessons") clearLessonDraft();
      return go(`#/ops?section=${currentOpsRoute().section}`);
    }
    if (act === "ops-message") return go("#/ops?section=notices");
    if (act === "ops-task-recipients") {
      const stage = btn.closest(".task-board-stage-editor");
      stage.querySelectorAll("[data-task-recipient]").forEach(input => {
        if (btn.dataset.group === "all") input.checked = true;
        else if (btn.dataset.group === "none") input.checked = false;
        else if ((staffGroupFor(input.value).departments || []).includes(btn.dataset.group)) input.checked = true;
      });
      if (btn.dataset.group === "none") stage.querySelectorAll("[data-task-role]").forEach(input => { input.checked = false; });
      const first = stage.querySelector("[data-task-recipient], [data-task-role]");
      first?.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    if (act === "ops-task-stage-add") {
      const list = document.querySelector(".task-board-stage-list");
      if (!list) return;
      const index = list.querySelectorAll(".task-board-stage-editor").length;
      const stage = { id: coerceId("task-stage", ""), title: `任务 ${index + 1}`, audience: { mode: "selected", userIds: [] }, items: [] };
      list.insertAdjacentHTML("beforeend", renderTaskBoardStageEditor(stage, index));
      refreshTaskBoardEditor();
      list.lastElementChild?.querySelector("[data-task-stage-title]")?.focus();
      return;
    }
    if (act === "ops-task-stage-move") {
      const stage = btn.closest(".task-board-stage-editor");
      const list = stage?.parentElement;
      if (!stage || !list) return;
      if (btn.dataset.direction === "up" && stage.previousElementSibling) list.insertBefore(stage, stage.previousElementSibling);
      if (btn.dataset.direction === "down" && stage.nextElementSibling) list.insertBefore(stage.nextElementSibling, stage);
      refreshTaskBoardEditor();
      return;
    }
    if (act === "ops-task-stage-rename") {
      const input = btn.closest(".task-board-stage-editor")?.querySelector("[data-task-stage-title]");
      input?.focus();
      input?.select();
      return;
    }
    if (act === "ops-task-stage-remove") {
      const stage = btn.closest(".task-board-stage-editor");
      const stages = document.querySelectorAll(".task-board-stage-editor");
      if (!stage) return;
      if (stages.length <= 1) return alert("任务面板至少需要保留一个阶段。");
      if (stage.querySelector(".task-board-editor-item") && !confirm("删除任务会将其中的任务移出面板，课程、考试和员工学习记录仍会保留。发布后生效，确定继续吗？")) return;
      stage.remove();
      refreshTaskBoardEditor();
      return;
    }
    if (act === "ops-task-item-add") {
      const stage = btn.closest(".task-board-stage-editor");
      const select = stage?.querySelector("[data-task-item-select]");
      const key = select?.value || "";
      const separator = key.indexOf(":");
      if (!stage || !select || separator < 1) return;
      const kind = key.slice(0, separator);
      const id = key.slice(separator + 1);
      const entry = taskBoardEntry(kind, id);
      const duplicate = Array.from(stage.querySelectorAll(".task-board-editor-item")).some((item) =>
        item.dataset.taskKind === kind && item.dataset.taskId === id
      );
      if (!entry || duplicate) return;
      stage.querySelector(".task-board-editor-items")?.insertAdjacentHTML("beforeend", renderTaskBoardItemEditor({ kind, id }));
      select.value = "";
      refreshTaskBoardEditor();
      return;
    }
    if (act === "ops-task-item-move") {
      const item = btn.closest(".task-board-editor-item");
      const list = item?.parentElement;
      if (!item || !list) return;
      let sibling = btn.dataset.direction === "up" ? item.previousElementSibling : item.nextElementSibling;
      while (sibling && !sibling.classList.contains("task-board-editor-item")) {
        sibling = btn.dataset.direction === "up" ? sibling.previousElementSibling : sibling.nextElementSibling;
      }
      if (!sibling) return;
      if (btn.dataset.direction === "up") list.insertBefore(item, sibling);
      else list.insertBefore(sibling, item);
      return;
    }
    if (act === "ops-task-item-remove") {
      btn.closest(".task-board-editor-item")?.remove();
      refreshTaskBoardEditor();
      return;
    }
    if (act === "ops-group-add") {
      const input = document.getElementById("ops-group-new-name");
      const name = coerceString(input?.value, "");
      if (!name) return alert("请输入分组名称。");
      if (DATA.courseGroups.some((group) => group.name.toLowerCase() === name.toLowerCase())) return alert("已经有同名分组。");
      DATA.courseGroups = DATA.courseGroups.concat({ id: coerceId("group", ""), name });
      saveOpsStore();
      ContentSync.publish().catch(() => alert("分组已暂存，请检查网络后重新发布。"));
      return renderOps();
    }
    if (act === "ops-group-rename") {
      const row = btn.closest("[data-group-id]");
      const name = coerceString(row?.querySelector("[data-group-name]")?.value, "");
      if (!name) return alert("分组名称不能为空。");
      if (DATA.courseGroups.some((group) => group.id !== btn.dataset.id && group.name.toLowerCase() === name.toLowerCase())) return alert("已经有同名分组。");
      DATA.courseGroups = DATA.courseGroups.map((group) => group.id === btn.dataset.id ? { ...group, name } : group);
      saveOpsStore();
      ContentSync.publish().catch(() => alert("名称已暂存，请检查网络后重新发布。"));
      return renderOps();
    }
    if (act === "ops-group-delete") {
      if (DATA.courseGroups.length <= 1) return alert("至少保留一个课程分类。");
      const group = DATA.courseGroups.find((item) => item.id === btn.dataset.id);
      if (!group || !confirm(`确认删除分组“${group.name}”吗？分组内课程会移到其他分组。`)) return;
      const remaining = DATA.courseGroups.filter((item) => item.id !== group.id);
      DATA.courseGroups = remaining;
      DATA.lessons = DATA.lessons.map((lesson) => {
        const groupIds = normalizeLessonGroupIds(lesson.groupIds, lesson.track).filter((id) => id !== group.id);
        return { ...lesson, groupIds: groupIds.length ? groupIds : [remaining[0].id] };
      });
      saveOpsStore();
      ContentSync.publish().catch(() => alert("分组变更已暂存，请检查网络后重新发布。"));
      return renderOps();
    }
    if (act === "ops-delete") {
      const section = btn.dataset.section;
      const id = btn.dataset.id;
      const source = section;
      const list = opsStore(source);
      if (!list.length) return;
      if (!confirm("确认删除吗？")) return;
      if (source === "lessons") DATA.lessons = list.filter((item) => item.id !== id);
      else if (source === "exams") DATA.exams = list.filter((item) => item.id !== id);
      else if (source === "notices") DATA.notices = list.filter((item) => item.id !== id);
      if (source === "lessons" || source === "exams") {
        DATA.taskBoard = normalizeTaskBoard(DATA.taskBoard, DATA.lessons, DATA.exams);
      }
      saveOpsStore();
      ContentSync.publish().catch(() => alert("内容已暂存，请检查网络后重新发布。"));
      return go(`#/ops?section=${source}`);
    }
    if (act === "ops-exam-add-question") {
      const builder = document.getElementById("ops-exam-question-builder");
      if (!builder) return;
      const index = builder.querySelectorAll(".ops-question").length;
      builder.insertAdjacentHTML("beforeend", renderExamQuestionItem(emptyExamQuestion(index), index));
      const rawQuestions = collectExamQuestionsFromBuilder();
      const area = document.getElementById("ops-exam-questions");
      if (area) area.value = JSON.stringify(rawQuestions, null, 2);
      return;
    }
    if (act === "ops-exam-remove-question") {
      const questionNode = btn.closest(".ops-question");
      const builder = document.getElementById("ops-exam-question-builder");
      if (!questionNode || !builder) return;
      const total = builder.querySelectorAll(".ops-question").length;
      if (total <= 1) {
        alert("至少保留 1 道题。");
        return;
      }
      questionNode.remove();
      const rawQuestions = collectExamQuestionsFromBuilder();
      const area = document.getElementById("ops-exam-questions");
      if (area) area.value = JSON.stringify(rawQuestions, null, 2);
      return;
    }
    if (act === "ops-exam-sync-json") {
      const rawQuestions = collectExamQuestionsFromBuilder();
      const area = document.getElementById("ops-exam-questions");
      if (!area) return;
      area.value = JSON.stringify(rawQuestions, null, 2);
      return;
    }
    if (act === "ops-lesson-clear-media") {
      const durationInput = document.getElementById("ops-lesson-video-duration");
      if (durationInput) durationInput.value = "0";
      updateLessonDuration();
      const mediaUrlInput = document.getElementById("ops-lesson-media-url");
      const mediaInput = document.getElementById("ops-lesson-media");
      const node = document.querySelector(".media-preview");
      const msg = document.querySelector(".lesson-media-status");
      const remove = document.querySelector(".remove-media");
      if (mediaUrlInput) mediaUrlInput.value = "";
      if (mediaInput) mediaInput.value = "";
      if (node) {
        node.innerHTML = "";
        node.hidden = true;
      }
      if (remove) remove.hidden = true;
      if (msg) msg.textContent = "点击此处选择文件";
      saveLessonDraft();
      return;
    }
    if (act === "ops-lesson-insert-block") {
      const kind = btn.dataset.block;
      const insert = lessonBlockTemplates(kind);
      if (!insert) return;
      const builder = document.getElementById("ops-lesson-block-builder");
      if (!builder) return;
      const index = builder.querySelectorAll(".lesson-block-card").length;
      builder.insertAdjacentHTML("beforeend", renderLessonBlockItem(insert, index));
      syncLessonBlocksJson();
      resizeLessonEditorFields(builder.lastElementChild);
      builder.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (act === "ops-lesson-add-list-item") {
      const card = btn.closest(".lesson-block-card");
      const list = card?.querySelector(".lesson-list-editor");
      if (!list) return;
      const index = list.querySelectorAll(".lesson-list-row").length;
      list.insertAdjacentHTML("beforeend", `<div class="lesson-list-row"><span>${index + 1}</span><input data-block-field="item" placeholder="填写一项内容"><button type="button" data-act="ops-lesson-remove-list-item" title="删除此项">×</button></div>`);
      list.lastElementChild?.querySelector("input")?.focus();
      syncLessonBlocksJson();
      return;
    }
    if (act === "ops-lesson-remove-list-item") {
      const card = btn.closest(".lesson-block-card");
      const rows = card?.querySelectorAll(".lesson-list-row");
      if (!rows?.length) return;
      if (rows.length === 1) rows[0].querySelector("input").value = "";
      else btn.closest(".lesson-list-row")?.remove();
      refreshLessonListNumbers(card);
      syncLessonBlocksJson();
      return;
    }
    if (act === "ops-lesson-add-table-row") {
      const table = btn.closest(".lesson-block-body")?.querySelector(".lesson-table-editor");
      const rows = table?.querySelector(".lesson-table-rows");
      const columns = table?.querySelectorAll("[data-block-field='header']").length || 1;
      if (!rows) return;
      rows.insertAdjacentHTML("beforeend", `<div class="lesson-table-row">${Array.from({ length: columns }, () => '<input data-block-field="cell" placeholder="填写内容">').join("")}<button type="button" data-act="ops-lesson-remove-table-row" title="删除此行">×</button></div>`);
      rows.lastElementChild?.querySelector("input")?.focus();
      syncLessonBlocksJson();
      return;
    }
    if (act === "ops-lesson-remove-table-row") {
      const rows = btn.closest(".lesson-table-rows");
      if (!rows) return;
      if (rows.children.length === 1) rows.querySelectorAll("input").forEach((input) => { input.value = ""; });
      else btn.closest(".lesson-table-row")?.remove();
      syncLessonBlocksJson();
      return;
    }
    if (act === "ops-lesson-add-table-column") {
      const table = btn.closest(".lesson-block-body")?.querySelector(".lesson-table-editor");
      const head = table?.querySelector(".lesson-table-head");
      if (!table || !head) return;
      head.insertAdjacentHTML("beforeend", '<input data-block-field="header" placeholder="列标题">');
      table.querySelectorAll(".lesson-table-row").forEach((row) => row.querySelector("button")?.insertAdjacentHTML("beforebegin", '<input data-block-field="cell" placeholder="填写内容">'));
      refreshLessonTableGrid(table);
      syncLessonBlocksJson();
      return;
    }
    if (act === "ops-lesson-remove-table-column") {
      const table = btn.closest(".lesson-block-body")?.querySelector(".lesson-table-editor");
      const headers = table?.querySelectorAll("[data-block-field='header']");
      if (!table || !headers || headers.length <= 1) return;
      headers[headers.length - 1].remove();
      table.querySelectorAll(".lesson-table-row").forEach((row) => {
        const cells = row.querySelectorAll("[data-block-field='cell']");
        cells[cells.length - 1]?.remove();
      });
      refreshLessonTableGrid(table);
      syncLessonBlocksJson();
      return;
    }
    if (act === "ops-lesson-remove-block") {
      btn.closest(".lesson-block-card")?.remove();
      refreshLessonBlockNumbers();
      syncLessonBlocksJson();
      return;
    }
    if (act === "ops-lesson-move-block") {
      const card = btn.closest(".lesson-block-card");
      const builder = card?.parentElement;
      if (!card || !builder) return;
      if (btn.dataset.direction === "up" && card.previousElementSibling) builder.insertBefore(card, card.previousElementSibling);
      if (btn.dataset.direction === "down" && card.nextElementSibling) builder.insertBefore(card.nextElementSibling, card);
      refreshLessonBlockNumbers();
      syncLessonBlocksJson();
      return;
    }
    if (act === "ops-shortcut-permissions") { openOpsShortcutPermissions(btn.dataset.id); return; }
    if (act === "editor-course-groups") { openLessonGroups("", true); return; }
    if (act === "lesson-groups-edit") { openLessonGroups(btn.dataset.id); return; }
    if (act === "ops-role-add") {
      if (!Auth.isManager(Auth.session)) return;
      const name = prompt("岗位名称");
      if (!name?.trim()) return;
      DATA.staffDirectory = normalizeStaffDirectory(DATA.staffDirectory, DATA.taskBoard?.staffGroups);
      if (DATA.staffDirectory.roles.some(role => role.name === name.trim())) return alert("此岗位已存在。");
      DATA.staffDirectory.roles.push({ id: coerceId("role", ""), name: name.trim().slice(0, 30) });
      saveOpsStore();
      (async () => { try { await ContentSync.publish(); renderOps(); } catch (error) { alert(`岗位已暂存，同步失败：${error.message || "请重试"}`); } })();
      return;
    }
    if (act === "ops-staff-group-edit") { openStaffGroupEditor(btn.dataset.id); return; }
    if (act === "ops-staff-group-save") {
      event.preventDefault();
      if (!Auth.isManager(Auth.session)) return;
      const dialog = btn.closest("dialog");
      const editor = dialog.querySelector("[data-staff-group-id]");
      const status = editor.querySelector('[role="status"]');
      const departments = Array.from(editor.querySelectorAll("[data-staff-department]:checked")).map(input => input.value);
      const group = { departments, department: departments[0] || "", employment: editor.querySelector("[data-staff-employment]").value };
      DATA.staffDirectory = normalizeStaffDirectory(DATA.staffDirectory, DATA.taskBoard?.staffGroups);
      DATA.staffDirectory.profiles[btn.dataset.id] = group;
      saveOpsStore();
      (async () => {
        try {
          dialog.querySelector("[data-group-cancel]").disabled = true;
          btn.disabled = true;
          btn.textContent = "保存中";
          await ContentSync.publish();
          const card = Array.from(document.querySelectorAll(".staff-member[data-sync-key]")).find(card => card.dataset.syncKey === btn.dataset.id);
          const row = card?.querySelector(".staff-group-entry");
          if (row) { row.dataset.departments = group.departments.join(","); row.dataset.employment = group.employment; }
          const identity = card?.querySelector("[data-staff-role]");
          const user = Auth.list().find(user => user.id === btn.dataset.id);
          if (identity && user) identity.textContent = staffIdentityLabel(user);
          dialog.close();
          document.querySelector("[data-staff-filter]")?.dispatchEvent(new Event("change", { bubbles: true }));
        }
        catch (error) { status.textContent = `已暂存，同步失败：${error.message || "请重试"}`; }
        finally { if (dialog.isConnected) { dialog.querySelector("[data-group-cancel]").disabled = false; btn.disabled = false; btn.textContent = "保存"; } }
      })();
      return;
    }
    if (act === "ops-staff-auth") {
      (async () => {
        try {
          await Auth.setAccess(btn.dataset.id, btn.dataset.access, Auth.session);
          go("#/ops?section=staff");
        } catch (error) {
          alert(error.message);
        }
      })();
      return;
    }
    if (act === "ops-save") {
      (async () => {
        const section = btn.dataset.section;
        const id = coerceString(btn.dataset.id, "");
        if (section === "tasks") {
          const title = coerceString(document.getElementById("ops-task-board-title")?.value, "");
          const stageNodes = document.querySelectorAll(".task-board-stage-editor");
          if (!title) return alert("任务面板名称不能为空。");
          if (!stageNodes.length) return alert("任务面板至少需要一个阶段。");
          const draft = collectTaskBoardEditor();
          if (draft.stages.some(stage => stage.audience.mode === "selected" && !stage.audience.userIds.length)) return alert("请为指定成员任务选择至少一位接收人。");
          if (draft.stages.some(stage => stage.audience.mode === "group" && !stage.audience.department && !stage.audience.employment)) return alert("请至少选择一个岗位或用工类型。");
          if (draft.stages.some(stage => stage.audience.mode === "recipients" && !stage.audience.userIds.length && !stage.audience.departments.length)) return alert("请选择接收岗位或员工。");
          DATA.taskBoard = draft;
          saveOpsStore();
          try {
            await publishWithState(btn, "任务面板");
          } catch (error) {
            alert(`任务面板已暂存，暂时无法发布：${error?.message || "请检查网络后重试"}。`);
            return;
          }
          return go("#/ops?section=tasks");
        }
        if (section === "lessons") {
          const list = DATA.lessons.slice();
          setPublishState(btn, "preparing", `<span class="ops-publish-state"><i class="ops-publish-spinner" aria-hidden="true"></i>准备发布</span>`);
          const blocks = collectLessonBlocksFromBuilder();
          if (blocks === null) {
            setPublishFailed(btn);
            alert("课程内容暂时无法保存，请刷新页面后重试。");
            return;
          }
          const rawType = coerceString(document.getElementById("ops-lesson-type")?.value, "article");
          const sceneRaw = parseLessonScenes(document.getElementById("ops-lesson-scenes")?.value);
          if (sceneRaw === null) {
            setPublishFailed(btn);
            alert("视频信息无法读取，请重新选择视频后保存。");
            return;
          }
          const raw = {
            id: id || coerceId("lesson", ""),
            title: coerceString(document.getElementById("ops-lesson-title")?.value, ""),
            track: coerceString(document.getElementById("ops-lesson-track")?.value, ""),
            videoDurationSeconds: Number(document.getElementById("ops-lesson-video-duration")?.value) || 0,
      groupIds: JSON.parse(document.getElementById("ops-lesson-group-ids")?.value || "[]"),
            type: rawType,
            minutes: document.getElementById("ops-lesson-minutes")?.value || "1",
            videoDurationSeconds: Number(document.getElementById("ops-lesson-video-duration")?.value) || 0,
            access: document.getElementById("ops-lesson-access")?.value || "full",
            mediaUrl: coerceString(document.getElementById("ops-lesson-media-url")?.value, ""),
            document: rawType === "document" ? readDocumentEditor() : null,
            publishedAt: Date.now(),
            notify: document.getElementById("ops-lesson-notify")?.checked !== false,
            requiredExamId: coerceString(document.getElementById("ops-lesson-required-exam")?.value, ""),
            requireConfirmation: Boolean(document.getElementById("ops-lesson-require-confirmation")?.checked),
            summary: coerceString(document.getElementById("ops-lesson-summary")?.value, ""),
            blocks,
            scenes: sceneRaw
          };
          if (!raw.title) {
            setPublishFailed(btn);
            alert("课程标题不能为空。");
            return;
          }
          const estimate = estimateLessonDuration(raw, DATA.exams);
          if (estimate.incomplete) { setPublishFailed(btn); alert("请等待视频时长读取完成；如无法读取，请重新选择视频。"); return; }
          raw.minutes = estimate.minutes;
          const documentFile = rawType === "document" ? document.getElementById("ops-lesson-document-file")?.files?.[0] : null;
          if (rawType === "document" && (!raw.document?.url && !documentFile)) { setPublishFailed(btn); alert("请上传课程文档，再发布课程。"); return; }
          if (documentFile && document.getElementById("ops-lesson-document").dataset.previewState !== "ready") { setPublishFailed(btn); alert("请等待文档成功预览后发布；预览失败请重新选择文件。"); return; }
          const pickedFile = rawType === "video" ? document.getElementById("ops-lesson-media")?.files?.[0] : null;
          try {
            if (documentFile) {
              setPublishState(btn, "uploading", "正在上传文档");
              raw.document = { ...await window.AcademyDocuments.upload(documentFile, raw.id), text: raw.document?.text || "" };
              document.getElementById("ops-lesson-document").value = JSON.stringify(raw.document);
              document.getElementById("ops-lesson-document-file").value = "";
              saveLessonDraft();
            }
            if (pickedFile) {
              await loadUploadSdk();
              raw.mediaUrl = await uploadLessonVideo(pickedFile, raw.id, (percent) => setVideoUploadProgress(btn, percent));
              raw.scenes = raw.scenes.map((scene) => scene?.stage?.kind === "media"
                ? { ...scene, stage: { ...scene.stage, src: raw.mediaUrl } }
                : scene);
            }
          } catch (error) {
            setPublishFailed(btn, "上传失败 · 重试");
            alert(error.message || "文件上传失败，请重新选择。");
            return;
          }
          const normalized = normalizeLesson(raw);
          const found = list.findIndex((item) => item.id === id);
          if (found >= 0) list[found] = normalized;
          else list.push(normalized);
          DATA.lessons = list;
          saveOpsStore();
          try {
            await publishWithState(btn, "课程");
          } catch (error) {
            alert(`课程已暂存，暂时无法发布：${error?.message || "请检查网络后重试"}。`);
            return;
          }
          clearLessonDraft();
          return go("#/ops?section=lessons");
        }
        if (section === "exams") {
          const visualQuestions = collectExamQuestionsFromBuilder();
          const parsed = parseQuestionSource(document.getElementById("ops-exam-questions")?.value);
          const finalQuestions = visualQuestions && visualQuestions.length ? visualQuestions : parsed;
          if (finalQuestions === null) {
            alert("题目暂时无法保存，请检查题目内容后重试。");
            return;
          }
          if (!finalQuestions.length) {
            alert("考试至少要有 1 道题。");
            return;
          }
          const list = DATA.exams.slice();
          const raw = {
            id,
            title: coerceString(document.getElementById("ops-exam-title")?.value, ""),
            track: coerceString(document.getElementById("ops-exam-track")?.value, ""),
            pass: document.getElementById("ops-exam-pass")?.value || "80",
            minutes: document.getElementById("ops-exam-minutes")?.value || "8",
            publishedAt: Date.now(),
            notify: document.getElementById("ops-exam-notify")?.checked !== false,
            summary: coerceString(document.getElementById("ops-exam-summary")?.value, ""),
            questions: finalQuestions
          };
          if (!raw.title) {
            alert("考试标题不能为空。");
            return;
          }
          const normalized = normalizeExam(raw);
          const found = list.findIndex((item) => item.id === id);
          if (found >= 0) list[found] = normalized;
          else list.push(normalized);
          DATA.exams = list;
          saveOpsStore();
          try {
            await publishWithState(btn, "考试");
          } catch (error) {
            alert(`考试已暂存，暂时无法发布：${error?.message || "请检查网络后重试"}。`);
            return;
          }
          return go("#/ops?section=exams");
        }
        if (section === "notices") {
          const list = DATA.notices.slice();
          const timeValue = document.getElementById("ops-notice-createdAt")?.value;
          const createdAt = Date.parse(timeValue || "") || Date.now();
          const audienceMode = document.querySelector('input[name="ops-notice-audience"]:checked')?.value || "all";
          const recipientIds = Array.from(document.querySelectorAll('input[name="ops-notice-recipient"]:checked'))
            .map((input) => input.value)
            .filter(Boolean);
          if (audienceMode === "selected" && !recipientIds.length) {
            alert("请选择至少一位接收成员。 ");
            return;
          }
          const raw = {
            id,
            title: coerceString(document.getElementById("ops-notice-title")?.value, ""),
            kicker: coerceString(document.getElementById("ops-notice-kicker")?.value, ""),
            detail: coerceString(document.getElementById("ops-notice-detail")?.value, ""),
            tone: coerceString(document.getElementById("ops-notice-tone")?.value, "info"),
            createdAt,
            notify: document.getElementById("ops-notice-notify")?.checked !== false,
            audience: { mode: audienceMode, userIds: recipientIds }
          };
          if (!raw.title) {
            alert("通知标题不能为空。");
            return;
          }
          const normalized = normalizeNotice(raw);
          const found = list.findIndex((item) => item.id === id);
          if (found >= 0) list[found] = normalized;
          else list.push(normalized);
          DATA.notices = list;
          saveOpsStore();
          try {
            await publishWithState(btn, "通知");
          } catch (error) {
            alert(`通知已暂存，暂时无法发布：${error?.message || "请检查网络后重试"}。`);
            return;
          }
          return go("#/ops?section=notices");
        }
      })();
      return;
    }
    if (act === "gate-mode") {
      if (gateBusy) return;
      gateMode = btn.dataset.mode;
      return showGate();
    }
    if (act === "exam-start" && state.route.name === "exam" && !state.exam) {
      return startExam(state.route.id, true);
    }
    if (act === "go") return go(btn.dataset.hash);
    if (act === "open-lesson") return go(`#/lesson/${btn.dataset.id}`);
    if (act === "lesson-exam") {
      const exam = examById(btn.dataset.examId);
      if (!exam || !Gate.canExam(exam)) return alert("关联考试暂不可用，请联系店长。");
      return go(`#/exam/${exam.id}`);
    }
    if (act === "complete") {
      const lesson = lessonById(btn.dataset.id);
      if (lesson?.type === "video") {
        if (!state.video?.watchedToEnd && !isDone(lesson.id)) return;
      }
      if (!completeLesson(btn.dataset.id)) {
        const linkedExam = examById(lesson?.requiredExamId);
        if (linkedExam && Gate.canExam(linkedExam)) return go(`#/exam/${linkedExam.id}`);
        return;
      }
      const items = lessonsIn(lesson.track);
      const following = items.slice(items.findIndex((item) => item.id === lesson.id) + 1).find((item) => Gate.canLesson(item));
      if (following) return go(`#/lesson/${following.id}`);
      const exam = DATA.exams.find((item) => item.track === lesson.track);
      if (exam && Gate.canExam(exam) && bestScore(exam.id) < exam.pass) return go(`#/exam/${exam.id}`);
      return go("#/home");
    }
    if (act === "video-toggle" && state.video) {
      const video = document.getElementById("lesson-video");
      if (!video) return;
      if (video.paused || video.ended) video.play().catch(() => { });
      else video.pause();
      return;
    }
    if (act === "video-speed" && state.video) {
      const speeds = [1, 1.5, 2, 0.75];
      state.video.speed = speeds[(speeds.indexOf(state.video.speed) + 1) % speeds.length];
      const video = document.getElementById("lesson-video");
      if (video) video.playbackRate = state.video.speed;
      btn.textContent = `${state.video.speed}×`;
      return;
    }
    if (act === "video-skip" && state.video) {
      const video = document.getElementById("lesson-video");
      if (!video || !Number.isFinite(video.duration)) return;
      video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + Number(btn.dataset.delta)));
      return;
    }
    if (act === "scrub" && state.video) {
      const video = document.getElementById("lesson-video");
      if (!video || !Number.isFinite(video.duration)) return;
      const rect = btn.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      video.currentTime = ratio * video.duration;
      return;
    }
    if (act === "pick") return pickOption(btn.dataset.index);
    if (act === "exam-next") {
      const exam = examById(state.exam.id);
      if (state.exam.index >= exam.questions.length - 1) return gradeExam();
      state.exam.index += 1;
      return renderExam();
    }
    if (act === "exam-prev") {
      state.exam.index = Math.max(0, state.exam.index - 1);
      return renderExam();
    }
    if (act === "practice-wrong") {
      const item = state.progress.wrong[Number(btn.dataset.index)];
      if (item?.examId) return go(`#/exam/${item.examId}`);
      return;
    }
    if (act === "locked") return renderLocked("需要授权");
    if (act === "logout") {
      Auth.logout();
      return showGate();
    }
  }

  function onInput(event) {
    if (event.target.closest("#ops-lesson-block-builder")) {
      if (event.target.matches("textarea")) resizeLessonEditorFields(event.target.parentElement || document);
      if (event.target.matches('[data-block-field="kind"]')) {
        const preview = event.target.closest(".lesson-block-body")?.querySelector(".wysiwyg-figure-preview");
        if (preview) preview.innerHTML = figure(event.target.value);
      }
      if (event.target.matches('[data-block-field="tone"]')) {
        event.target.closest(".wysiwyg-callout")?.classList.toggle("warn", event.target.value === "warn");
      }
      syncLessonBlocksJson();
      return;
    }
    if (event.target.id === "ops-lesson-type") {
      const panel = document.querySelector("[data-video-panel]");
      if (panel) panel.hidden = event.target.value !== "video";
      const documentPanel = document.querySelector("[data-document-panel]");
      if (documentPanel) documentPanel.hidden = event.target.value !== "document";
      const hasVideoStep = event.target.value === "video";
      const groupStep = document.querySelector('[data-lesson-step="group"]');
      const completionStep = document.querySelector('[data-lesson-step="completion"]');
      if (groupStep) groupStep.textContent = hasVideoStep ? "04" : "03";
      if (completionStep) completionStep.textContent = hasVideoStep ? "04" : "03";
      saveLessonDraft();
      return;
    }
    if (event.target.id === "ops-lesson-media") {
      const file = event.target.files?.[0];
      if (!file) return;
      const preview = document.querySelector(".video-editor-section .media-preview");
      const status = document.querySelector(".lesson-media-status");
      const remove = document.querySelector(".remove-media");
      if (preview) {
        preview.innerHTML = `<video src="${URL.createObjectURL(file)}" controls></video>`;
        preview.hidden = false;
      }
      if (status) status.textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`;
      if (remove) remove.hidden = false;
      saveLessonDraft();
      return;
    }
    if (event.target.closest(".lesson-editor")) saveLessonDraft();
  }

  function onKey(event) {
    if (event.key === "Escape") {
      const menu = event.target.closest(".task-board-menu[open]");
      if (menu) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
        return;
      }
    }
    if (!Auth.session) return;
    if (state.route.name !== "exam" || !state.exam) return;
    const q = currentQuestion();
    const max = (q.type === "judge" ? 2 : q.options.length) - 1;
    if (event.key >= "1" && event.key <= "4") {
      const i = Number(event.key) - 1;
      if (i <= max) pickOption(i);
    }
    if (event.key === "Enter") {
      const exam = examById(state.exam.id);
      if (state.exam.index >= exam.questions.length - 1) gradeExam();
      else {
        state.exam.index += 1;
        renderExam();
      }
    }
  }

  function loop(now) {
    if (state.exam && state.route.name === "exam") {
      const dt = (now - state.exam.last) / 1000;
      if (dt >= 1) {
        state.exam.remaining = Math.max(0, state.exam.remaining - Math.floor(dt));
        state.exam.last = now;
        if (state.exam.remaining === 0) gradeExam();
        else {
          const clock = view().querySelector(".exam-top span:last-child");
          if (clock) {
            const mm = String(Math.floor(state.exam.remaining / 60)).padStart(2, "0");
            const ss = String(state.exam.remaining % 60).padStart(2, "0");
            clock.textContent = `${mm}:${ss}`;
          }
        }
      }
    }
    requestAnimationFrame(loop);
  }

  let gateMode = "login";
  let gateBusy = false;

  function showGate() {
    Presence.stop();
    const authNotice = Auth.consumeNotice?.() || "";
    document.querySelector(".app").classList.add("gated");
    setTop("Auto Office", false);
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
          <label class="gate-label"><span>密码</span><span class="gate-password"><input name="password" type="password" minlength="${gateMode === "register" ? 10 : 1}" maxlength="128" autocomplete="${gateMode === "login" ? "current-password" : "new-password"}" placeholder="请输入密码" required><button type="button" data-password-toggle>显示</button></span><small data-field-error="password"></small></label>
          ${authNotice ? `<div class="auth-kicked" role="alert"><i>!</i><span>${escapeHtml(authNotice)}</span></div>` : ""}
          <p class="auth-message" id="auth-error" role="status" aria-live="polite">${gateMode === "login" ? "使用 Auto Office 账号登录" : "注册后即可使用 Auto Office，完整权限由店长开放"}</p>
          <button class="primary ao-primary gate-submit" id="auth-submit" type="submit"><span>${gateMode === "login" ? "登录" : "注册并进入"}</span><i aria-hidden="true"></i></button>
          ${gateMode === 'login' ? '<button class="gate-password-link" type="button" data-change-password>更改密码</button>' : ''}
          <div class="gate-success" aria-hidden="true"><i>✓</i><strong>${gateMode === "login" ? "登录成功" : "注册成功"}</strong><span>正在进入 Auto Office</span></div>
        </form>
      </div>
    `;
    const form = document.getElementById("auth-form");
    form.querySelector("[data-change-password]")?.addEventListener("click", async event => {
      if (gateBusy) return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await loadSecurity();
        if (form.isConnected && !gateBusy) window.AcademySecurity.openPasswordDialog(form.elements.name.value);
      } catch (error) {
        if (form.isConnected) form.querySelector("#auth-error").textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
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
        enterApp();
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

  function prefetchSubprograms(user) {
    const connection = navigator.connection;
    if (connection?.saveData || /2g$/.test(connection?.effectiveType || "")) return;
    const template = document.getElementById("subprogram-prefetch");
    if (!template) return;
    const prefetch = () => {
      if (Auth.session?.id !== user.id) return;
      for (const link of template.content.querySelectorAll("link")) {
        const shortcuts = link.dataset.shortcuts.split(" ");
        if (!shortcuts.some(id => Auth.canShortcut(Auth.session, id))) continue;
        document.head.append(link);
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (window.requestIdleCallback) window.requestIdleCallback(prefetch);
      else setTimeout(prefetch, 0);
    }));
  }

  async function enterApp() {
    document.querySelector(".app").classList.remove("gated");
    const userId = Auth.session?.id;
    if (!userId) return;
    const cachedProgress = loadProgress();
    const pendingProgress = await window.AcademyStore.reliable.read(`progress:${userId}`, { cached: true }).catch(() => null);
    if (Auth.session?.id !== userId) return;
    state.progress = pendingProgress ? normalizeProgress(pendingProgress) : cachedProgress;
    Live.base = JSON.parse(JSON.stringify(state.progress));
    Live.rev = 0;
    Live.hydrated = false;
    onRoute();
    if (!performance.getEntriesByName("academy-first-view").length) performance.mark("academy-first-view");
    loadRealtimeAfterPaint();
    prefetchSubprograms(Auth.session);
    window.AcademyStore.reliable.read(ContentSync.path, { cached: true }).then(payload => { ContentSync.apply(payload); return ContentSync.pull(); }).catch(() => {});
    ScheduleStatus.pull().catch(() => { });
    Live.connect().finally(() => Presence.start());
  }

  let realtimeStartup;
  function loadRealtimeSdk() {
    if (realtimeStartup || navigator.onLine === false) return;
    const sdk = window.supabase?.createClient ? Promise.resolve() : loadAsset("realtimeSdk");
    realtimeStartup = sdk.then(() => {
      window.APP_NETWORK?.patchSupabase();
      Auth.connectRealtime?.();
      ContentSync.connect();
      ScheduleStatus.connect();
      Live.scheduleReconnect(true);
    }).catch(() => { realtimeStartup = null; });
  }

  function loadRealtimeAfterPaint() {
    requestAnimationFrame(() => requestAnimationFrame(loadRealtimeSdk));
  }

  let initialPeople;
  function refreshInitialPeople(pending) {
    if (!pending) return;
    initialPeople = pending;
    const clear = () => { if (initialPeople === pending) initialPeople = null; };
    pending.then(clear, clear);
  }

  async function init() {
    initializeNavigationState();
    setTheme(state.theme);
    document.getElementById("back-btn").innerHTML = svgIcon("back");
    document.getElementById("notification-btn").innerHTML = svgIcon("bell");
    document.getElementById("tab-home").innerHTML = `${svgIcon("home")}<span>运营</span>`;
    document.getElementById("tab-learn").innerHTML = `${svgIcon("learn")}<span>课程</span>`;
    document.getElementById("tab-exams").innerHTML = `${svgIcon("exam")}<span>考试</span>`;
    document.getElementById("tab-me").innerHTML = `${svgIcon("me")}<span>我的</span>`;

    document.getElementById("back-btn").addEventListener("click", goToParentPage);
    const appRoot = document.getElementById("app");
    appRoot.addEventListener("click", onClick);
    appRoot.addEventListener("input", onInput);
    appRoot.addEventListener("dragstart", onLessonBlockDragStart);
    appRoot.addEventListener("dragover", onLessonBlockDragOver);
    appRoot.addEventListener("drop", onLessonBlockDrop);
    appRoot.addEventListener("dragend", finishLessonBlockDrag);
    appRoot.addEventListener("pointerdown", onLessonBlockPointerDown);
    appRoot.addEventListener("pointermove", onLessonBlockPointerMove);
    appRoot.addEventListener("pointerup", onLessonBlockPointerEnd);
    appRoot.addEventListener("pointercancel", onLessonBlockPointerEnd);
    window.addEventListener("academy-realtime-reset", () => {
      if (Live.sb?.managed && Live.channel) return;
      // A socket from the previous network can still look healthy or be joining.
      // Its state must not veto recovery on the replacement shared client.
      Live.channel = null;
      Live.socketLive = false;
      Live.joining = false;
      Live.reconnectAttempt = 0;
      clearTimeout(Live.reconnectTimer); Live.reconnectTimer = 0;
      Live.connect();
    });
    window.addEventListener("app-network-change", () => {
      Live.scheduleReconnect(true);
      ContentSync.pull().catch(() => { });
      ScheduleStatus.pull().catch(() => { });
    }, { passive: true });
    window.addEventListener("online", () => {
      loadRealtimeSdk();
      Live.scheduleReconnect(true);
      ContentSync.pull().catch(() => { });
      ScheduleStatus.pull().catch(() => { });
    }, { passive: true });
    window.addEventListener("offline", () => Live.setStatus("offline", "离线可用"), { passive: true });
    window.addEventListener("hashchange", onRoute);
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", () => {
      Presence.visibility();
      if (document.visibilityState === "visible") {
        loadRealtimeSdk();
        ContentSync.pull().catch(() => { });
        ScheduleStatus.pull().catch(() => { });
      }
    });
    window.addEventListener("pagehide", () => {
      saveLessonDraft();
      Presence.capture(true);
    });
    let activeAccountId = Auth.session?.id;
    let authReady = false;
    Auth.onChange((user) => {
      if (!authReady) return;
      const sameAccount = user && user.id === activeAccountId;
      activeAccountId = user?.id;
      if (!user) return showGate();
      if (gateBusy) return;
      if (!sameAccount) { enterApp(); return; }
      // Permission changes must not wait for progress storage or reconnect sync.
      if (state.route?.name === "embedded-app") {
        const appId = state.route.app;
        const frame = view().querySelector(".embedded-app-frame");
        if (!Auth.canShortcut(user, appId) || !frame) renderEmbeddedApp(appId);
      } else if (["home", "me", "ops"].includes(state.route?.name)) {
        onRoute();
      }
    });
    window.addEventListener("academy-data-updated", (event) => {
      const paths = event.detail?.paths;
      const includes = path => !Array.isArray(paths) || !paths.length || paths.includes(path);
      if (includes(`progress:${Auth.session?.id}`)) Live.pull().catch(() => {});
      if (includes(ContentSync.path)) ContentSync.pull().catch(() => {});
      if (includes(ScheduleStatus.path)) ScheduleStatus.pull().catch(() => {});
    });
    await Auth.start({ waitForPeople: false });
    activeAccountId = Auth.session?.id;
    refreshInitialPeople(Auth.peoplePending);
    authReady = true;
    if (!Auth.session) {
      showGate();
      performance.mark("academy-first-view");
      loadRealtimeAfterPaint();
    } else enterApp();
    requestAnimationFrame(loop);
  }

  document.addEventListener("change", event => {
    if (!event.target.matches("[data-task-recipient], [data-task-role]")) return;
    refreshTaskRecipientPreview(event.target.closest(".task-board-stage-editor"), true);
  });

  document.addEventListener("change", async event => {
    if (event.target.id !== "ops-lesson-document-file") return;
    const file = event.target.files?.[0];
    if (!file) return;
    const field = document.getElementById("ops-lesson-document");
    const preview = view().querySelector('[data-document-preview]');
    const status = view().querySelector('.document-editor-status');
    field.dataset.previewState = "loading";
    status.textContent = "正在读取文档…";
    try {
      window.AcademyDocuments.validate(file);
      const record = await window.AcademyDocuments.mount(preview, null, file);
      if (!field.isConnected || event.target.files?.[0] !== file) return;
      if (!record) throw new Error('文档未能成功预览，请检查文件后重新选择。');
      field.value = JSON.stringify(record); field.dataset.previewState = "ready";
      status.textContent = `${record.name} · ${(record.size / 1024 / 1024).toFixed(1)} MB · 已预览，发布时上传`;
      view().querySelector('[data-act="ops-lesson-clear-document"]').hidden = false;
      updateLessonDuration(); saveLessonDraft();
    } catch (error) {
      if (!field.isConnected || event.target.files?.[0] !== file) return;
      field.dataset.previewState = "error";
      status.textContent = error.message || "文档读取失败，请重试。";
    }
  });

  document.addEventListener("loadedmetadata", event => {
    if (!event.target.matches(".video-editor-section video")) return;
    const input = document.getElementById("ops-lesson-video-duration");
    if (input && Number.isFinite(event.target.duration)) { input.value = event.target.duration; updateLessonDuration(); saveLessonDraft(); }
  }, true);
  document.addEventListener("change", event => {
    if (event.target.matches("#ops-lesson-media, #ops-lesson-type, #ops-lesson-required-exam")) {
      if (event.target.id === "ops-lesson-media") document.getElementById("ops-lesson-video-duration").value = "0";
      updateLessonDuration();
    }
  });
  new MutationObserver(() => { if (document.getElementById("ops-lesson-minutes") && !document.getElementById("ops-lesson-minutes").dataset.estimated) { document.getElementById("ops-lesson-minutes").dataset.estimated = "true"; updateLessonDuration(); } }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener("DOMContentLoaded", init);
})();

document.addEventListener("change", event => {
  if (!event.target.matches("[data-staff-filter]")) return;
  const department = document.querySelector('[data-staff-filter="department"]').value;
  const employment = document.querySelector('[data-staff-filter="employment"]').value;
  let visible = 0;
  document.querySelectorAll(".staff-member[data-sync-key]").forEach(card => {
    const row = card.querySelector(".staff-group-entry");
    const values = { departments: (row?.dataset.departments || "").split(",").filter(Boolean), employment: row?.dataset.employment || "" };
    card.hidden = !((!department || (department === "unset" ? !values.departments.length : values.departments.includes(department))) && (!employment || values.employment === (employment === "unset" ? "" : employment)));
    if (!card.hidden) visible++;
  });
  const empty = document.querySelector("[data-staff-filter-empty]");
  if (empty) empty.hidden = visible > 0;
});
