"use strict";

window.createAcademyOpsViews = ({
    DATA, Auth, TYPE_LABEL, svgIcon, coerceNumber, coerceString, normalizeTrack, normalizeLessonGroupIds,
    normalizeLessonType, defaultBlocks, normalizeNoticeAudience, lessonById, examById, escapeHtml, renderDateLabel,
    emptyExamQuestion, renderExamQuestionItem, loadLessonDraft, renderLessonBlockItem, noticeAudienceLabel,
    createTaskExpander, normalizeTaskBoard, minutesLabel, lessonGroupNames, renderGroupedCourses
}) => {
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

  function renderPublishToggle(id, checked, title, hint) {
    return `<label class="publish-option" for="${id}">
      <input id="${id}" type="checkbox" ${checked ? "checked" : ""}>
      <span><b>${title}</b><small>${hint}</small></span>
      <i aria-hidden="true"></i>
    </label>`;
  }

  function courseGroupName(groupId) {
    return DATA.courseGroups?.find(group => group.id === groupId)?.name || "未命名分组";
  }

  function renderExamQuestionBuilder(questions) {
    const list = Array.isArray(questions) && questions.length ? questions : [emptyExamQuestion(0)];
    return `<div id="ops-exam-question-builder" class="ops-question-builder">${list.map(renderExamQuestionItem).join("")}</div>`;
  }

  function renderOpsNoticeEditor(item) {
    const data = noticeForEditor(item);
    const timeValue = renderDateTimeInput(data.createdAt);
    const members = Auth.list().filter((user) => user.access !== "blocked");
    const selected = new Set(data.audience.userIds);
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
              <input type="checkbox" name="ops-notice-recipient" value="${escapeHtml(user.id)}" ${selected.has(user.id) ? "checked" : ""}>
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
    const members = items.some(item => item.audience?.userIds?.length) ? Auth.list() : undefined;
    return `
      <section class="ops-list" aria-label="通知列表">
        <header class="ops-list-head"><div><h3>全部通知</h3><span>共 ${items.length} 条，按发布时间排序</span></div></header>
        ${items.length ? items.map((notice) => `
          <article class="card ops-item-card ${notice.tone === "urgent" ? "is-urgent" : ""}">
            <div class="ops-item-main">
              <div class="ops-item-eyebrow"><span class="ops-tag">${notice.tone === "urgent" ? "重要" : "一般"}</span><time>${renderDateLabel(notice.createdAt)}</time></div>
              <h3>${escapeHtml(notice.title)}</h3>
              <p>${escapeHtml(notice.kicker)} · ${escapeHtml(notice.detail)}</p>
              <div class="ops-meta-list"><span>发送给 ${escapeHtml(noticeAudienceLabel(notice, members))}</span><span>${notice.notify !== false ? "发送消息提醒" : "静默发布"}</span></div>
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

  function renderOpsCourseCards(items, taskTitles, groupNames) {
    if (!items.length) return `<p class="empty ops-empty">暂无课程。使用右上角“新建课程”开始创建。</p>`;
    return items.map(lesson => `
          <article class="card ops-item-card">
            <div class="ops-item-main">
              <div class="ops-item-eyebrow"><span class="ops-tag">${TYPE_LABEL[lesson.type] || lesson.type}</span><span>${minutesLabel(lesson.minutes)}</span></div>
              <h3>${escapeHtml(lesson.title)}</h3>
              <div class="ops-meta-list"><span>绑定任务：${escapeHtml(taskTitles.get(lesson.id)?.join("、") || "未绑定")}</span></div>
              <p>${escapeHtml(lesson.summary)}</p>
              <div class="ops-meta-list"><span>${escapeHtml(lessonGroupNames(lesson, groupNames).join("、") || "未分组")}</span><span>${escapeHtml(lessonCompletionLabel(lesson))}</span><span>${lesson.notify !== false ? "发布后提醒" : "静默发布"}</span></div>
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
        ${renderGroupedCourses(DATA.lessons, (items, names) => renderOpsCourseCards(items, taskTitles, names), "ops")}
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

  return {
    renderOpsTabs, renderOpsLessonEditor, renderOpsLessonList,
    renderOpsExamEditor, renderOpsExamList, renderOpsNoticeEditor, renderOpsNoticeList
  };
};
