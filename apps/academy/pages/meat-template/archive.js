(() => {
  "use strict";
  let host;
  try {
    if (window.parent.AcademyAuth?.secure) host = window.parent;
  } catch {}
  const auth = host?.AcademyAuth;
  const prefix = "academy-meat-archive-v2:";
  const legacyPrefix = "academy-meat-archive-v1:";
  let timer, running, failures = 0;
  const account = () => auth?.canShortcut(auth.session, "meat-template") ? auth.session : null;
  const keyFor = round => prefix + round;
  const notify = day => window.dispatchEvent(new CustomEvent("meat-archive-updated", { detail: { day } }));

  function pending() {
    for (const key of Object.keys(localStorage).filter(key => key.startsWith(legacyPrefix))) {
      const legacy = JSON.parse(localStorage.getItem(key));
      if (!legacy?.round_id) continue;
      const { actor_name, actor_id, ...report } = legacy;
      const next = keyFor(report.round_id);
      const current = JSON.parse(localStorage.getItem(next));
      if (!current || Date.parse(report.copied_at) > Date.parse(current.copied_at)) {
        localStorage.setItem(next, JSON.stringify(report));
      }
      localStorage.removeItem(key);
    }
    return Object.keys(localStorage).filter(key => key.startsWith(prefix))
      .map(key => [key, JSON.parse(localStorage.getItem(key))]).filter(([, report]) => report);
  }
  async function request(action, session, data, endpoint = "academy_meat_reports") {
    if (account()?.sessionToken !== session.sessionToken) throw Error("请重新登录");
    const send = host.APP_NETWORK?.request || host.fetch.bind(host);
    const response = await send(host.ACADEMY_CONFIG.url + "/rest/v1/rpc/" + endpoint, {
      method: "POST",
      cache: "no-store",
      appNetworkSelectedRoute: true,
      appNetworkReadOnly: action === "list" || action === "read" || action === "dates",
      signal: AbortSignal.timeout(12000),
      headers: host.AcademyStore.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ p_action: action, p_data: {
        userId: session.id, sessionToken: session.sessionToken, sessionVersion: session.sessionVersion,
        deviceId: session.deviceId, ...data
      } })
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      if (response.status === 404 && detail?.code === "PGRST202") {
        const error = Error(endpoint === "academy_meat_catalog" ? "品项管理的服务器接口尚未部署。" : "报货记录的服务器接口尚未部署。");
        error.code = "not_deployed";
        throw error;
      }
      throw Error("报货记录暂时无法同步");
    }
    const result = await response.json();
    if (!result || account()?.sessionToken !== session.sessionToken) throw Error("报货记录暂时无法同步");
    if (result.error) {
      const labels = { conflict: "另一位店长已修改配置，请重新打开后台核对后再保存", invalid_catalog: "品项名称、单位或清单数量有误", invalid_units: "单位名称或数量有误", denied: "当前账号无权进行此操作" };
      throw Error(labels[result.error] || "报货记录暂时无法同步");
    }
    return result;
  }
  function schedule(delay = 0) {
    clearTimeout(timer);
    if (account() && navigator.onLine !== false) timer = setTimeout(flush, delay);
  }
  function flush() {
    const session = account();
    if (running || !session || navigator.onLine === false) return running;
    const work = async () => {
      for (const [key, report] of pending()) {
        if (account()?.sessionToken !== session.sessionToken) break;
        const result = await request("save", session, { report });
        if (result.ok !== true) throw Error("服务器尚未确认报货记录");
        if (JSON.parse(localStorage.getItem(key))?.copied_at === report.copied_at) {
          localStorage.removeItem(key);
          notify(report.business_date);
        }
      }
    };
    running = Promise.resolve().then(() => navigator.locks
      ? navigator.locks.request(prefix, work) : work())
      .then(() => { failures = 0; }, () => { failures++; })
      .finally(() => {
        running = null;
        try {
          const current = account();
          if (current && pending().length) schedule(failures ? Math.min(30000, 1000 * 2 ** failures) : 0);
        } catch {}
      });
    return running;
  }
  function queue(report) {
    const session = account();
    if (!session) return false;
    const key = keyFor(report.round_id);
    const previous = JSON.parse(localStorage.getItem(key));
    const at = Math.max(Date.now(), Date.parse(report.copied_at) || 0, (Date.parse(previous?.copied_at) || 0) + 1);
    localStorage.setItem(key, JSON.stringify({ ...report, copied_at: new Date(at).toISOString() }));
    notify(report.business_date);
    schedule();
    return true;
  }
  async function list(day) {
    const session = account();
    if (!session) throw Error("请从 Auto Office 打开报货模版");
    const local = pending().map(([, report]) => ({ ...report, pending: true }))
      .filter(report => report.business_date === day).sort((a, b) => b.copied_at.localeCompare(a.copied_at));
    try {
      if (navigator.onLine === false) return { reports: local, reason: "offline" };
      const { reports } = await request("list", session, { business_date: day });
      if (!Array.isArray(reports)) throw Error("报货记录格式无效");
      const localRounds = new Set(local.map(item => item.round_id));
      return { reports: [...local, ...reports.filter(item => item.business_date === day && !localRounds.has(item.round_id))] };
    } catch (error) {
      if (account()?.sessionToken !== session.sessionToken) throw error;
      return { reports: local, reason: error.code || "unavailable" };
    }
  }
  async function markedDays(from, to) {
    const session = account();
    if (!session) return new Set();
    const local = new Set(pending().map(([, report]) => report.business_date)
      .filter(day => day >= from && day <= to));
    if (navigator.onLine === false) return local;
    try {
      const { dates } = await request("dates", session, { from_day: from, to_day: to });
      if (Array.isArray(dates)) for (const day of dates) local.add(day);
    } catch {}
    return local;
  }
  window.addEventListener("online", () => schedule());
  const recover = () => schedule();
  host?.addEventListener("app-network-recovered", recover);
  window.addEventListener("pagehide", event => {
    if (!event.persisted) host?.removeEventListener("app-network-recovered", recover);
  });
  window.addEventListener("storage", event => {
    const session = account();
    if (!session || (!event.key?.startsWith(prefix) && !event.key?.startsWith(legacyPrefix))) return;
    const report = JSON.parse(event.newValue || event.oldValue || "null");
    if (report) notify(report.business_date);
    if (event.newValue) schedule();
  });
  window.addEventListener("pageshow", () => schedule());
  schedule();
  function catalog(action, data) {
    const session = account();
    if (!session || (action !== "read" && session.role !== "manager")) throw Error("当前账号无权进行此操作");
    return request(action, session, data, "academy_meat_catalog");
  }
  window.MeatArchive = { accountId: () => account()?.id, isManager: () => account()?.role === "manager", queue, list, markedDays, catalog };
})();
