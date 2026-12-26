(() => {
  let scheduled = false;

  const style = document.createElement("style");
  style.textContent = `
    .ao-passed-item {
      position: relative !important;
      overflow: hidden !important;
    }
    .course-result.ao-passed-item .course-result-body { padding-right: 116px; }
    .ao-pass-badge {
      position: absolute;
      top: 50%;
      right: 26px;
      z-index: 1;
      width: 94px;
      height: 94px;
      color: var(--ok);
      opacity: .82;
      transform: translateY(-50%) rotate(-9deg);
      pointer-events: none;
      filter: drop-shadow(0 5px 9px color-mix(in srgb, var(--ok) 12%, transparent));
    }
    .ao-pass-badge.is-pending {
      color: var(--muted);
      opacity: .65;
      filter: none;
    }
    .ao-pass-badge svg {
      width: 100%;
      height: 100%;
      overflow: visible;
    }
    .ao-pass-ring,
    .ao-pass-inner,
    .ao-pass-rule,
    .ao-pass-check {
      fill: none;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .ao-pass-ring { stroke-width: 5; }
    .ao-pass-inner { stroke-width: 2.5; stroke-dasharray: 88 12; opacity: .72; }
    .ao-pass-rule { stroke-width: 2; opacity: .62; }
    .ao-pass-check { stroke-width: 4; }
    .ao-pass-cn {
      fill: currentColor;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro SC", "PingFang SC", sans-serif;
      font-size: 21px;
      font-weight: 800;
      letter-spacing: 1px;
      text-anchor: middle;
    }
    .ao-pass-en {
      fill: currentColor;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 1.8px;
      text-anchor: middle;
      opacity: .78;
    }
    .ao-pass-badge.is-learned .ao-pass-en {
      font-size: 8.5px;
      letter-spacing: 1.2px;
    }
    .ao-passed-item:hover .ao-pass-badge {
      transform: translateY(-50%) rotate(-6deg) scale(1.025);
    }
    @media (max-width: 560px) {
      .course-result.ao-passed-item .course-result-body { padding-right: 86px; }
      .ao-pass-badge { right: 15px; width: 76px; height: 76px; }
    }
    @media (prefers-contrast: more) {
      .ao-pass-ring { stroke-width: 6; }
      .ao-pass-inner, .ao-pass-rule { opacity: 1; }
    }
  `;
  document.head.appendChild(style);

  const markers = "[data-course-pending=true],[data-course-learned=true],[data-exam-passed=true]";
  const selector = `span,strong,p,div,${markers}`;
  const changed = new Set();

  const findItem = (status) => {
    let node = status.parentElement;
    while (node && node !== document.body) {
      const text = node.innerText || "";
      const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
      const hasScore = /(?:历史最高分|最高分|得分|成绩|\d+\s*分)/.test(text);
      if (hasScore && lines.length >= 2 && lines.length <= 12) return node;
      node = node.parentElement;
    }
    return null;
  };

  const templates = new Map();
  const badge = (state = "passed") => {
    const template = templates.get(state);
    if (template) return template.cloneNode(true);
    const learned = state === "learned";
    const pending = state === "pending";
    const wrapper = document.createElement("span");
    wrapper.className = `ao-pass-badge${learned ? " is-learned" : pending ? " is-pending" : ""}`;
    wrapper.setAttribute("aria-hidden", "true");
    wrapper.innerHTML = `
      <svg viewBox="0 0 120 120">
        <circle class="ao-pass-ring" cx="60" cy="60" r="52"/>
        <circle class="ao-pass-inner" cx="60" cy="60" r="43"/>
        <path class="ao-pass-rule" d="M29 42h62M29 88h62"/>
        ${pending ? '<circle class="ao-pass-rule" cx="60" cy="28" r="10"/><path class="ao-pass-rule" d="M60 22v6l5 3"/>' : '<path class="ao-pass-check" d="m47 31 8 8 18-18"/>'}
        <text class="ao-pass-en" x="61" y="56">${learned ? "LEARNED" : pending ? "TODO" : "PASS"}</text>
        <text class="ao-pass-cn" x="60" y="80">${learned ? "已学习" : pending ? "待学习" : "已通过"}</text>
      </svg>`;
    templates.set(state, wrapper);
    return wrapper.cloneNode(true);
  };

  const decorate = (item, state = "passed") => {
    if (!item || item.closest(".learning-plan") || item.dataset.aoPassBadge === "true") return;
    item.dataset.aoPassBadge = "true";
    item.classList.add("ao-passed-item");
    item.appendChild(badge(state));
  };

  const render = () => {
    const nodes = Array.from(changed).filter(node => node.isConnected);
    changed.clear();
    for (const node of nodes) {
      if (node.dataset.coursePending === "true") decorate(node, "pending");
      else if (node.dataset.courseLearned === "true") decorate(node, "learned");
      else if (node.dataset.examPassed === "true") decorate(node);
    }
    for (const node of nodes) {
      if (!node.matches("span,strong,p,div") || node.children.length ||
          !/^(已通过|通过)$/.test(node.textContent.trim()) ||
          node.closest(".course-complete-badge,.learning-plan")) continue;
      decorate(findItem(node));
    }
  };

  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      render();
    });
  };

  const collectCandidate = node => {
    if (node.matches(markers) || (!node.children.length && /^(已通过|通过)$/.test(node.textContent.trim()))) {
      changed.add(node);
    }
  };
  const collect = root => {
    if (root.matches(selector)) collectCandidate(root);
    root.querySelectorAll(selector).forEach(collectCandidate);
  };
  collect(document.body);
  schedule();
  new MutationObserver(records => {
    for (const record of records) {
      if (record.target.closest(".ao-pass-badge")) continue;
      if (record.target.matches(selector)) collectCandidate(record.target);
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && !node.matches(".ao-pass-badge")) collect(node);
      }
    }
    if (changed.size) schedule();
  }).observe(document.body, { childList: true, subtree: true });
})();
