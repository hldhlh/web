window.sopRequest = async (action, params = {}) => {
  const session = AcademyAuth.session;
  if (!AcademyAuth.secure || !AcademyAuth.canShortcut(session, "sop"))
    throw Error("denied");
  const managerOnly = action === "export" ? "仅店长可导出产品 SOP" : "仅店长可编辑产品 SOP";
  if ((action === "save" || action === "export") && !AcademyAuth.isManager(session))
    throw Error(managerOnly);
  const request = window.APP_NETWORK?.request || window.fetch.bind(window);
  const response = await request(
    ACADEMY_CONFIG.url + "/rest/v1/rpc/academy_sop",
    {
      method: "POST",
      cache: "no-store",
      appNetworkSelectedRoute: true,
      appNetworkReadOnly: action !== "save",
      signal: AbortSignal.timeout(30000),
      headers: AcademyStore.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        p_action: action,
        p_data: {
          ...params,
          userId: session.id,
          sessionToken: session.sessionToken,
          sessionVersion: session.sessionVersion,
          deviceId: session.deviceId,
        },
      }),
    },
  );
  if (!response.ok) {
    if (action === "preview" && response.status === 400) {
      const error = await response.json().catch(() => null);
      // The previous RPC signals that it does not support preview with this error.
      if (error?.code === "P0001" && error.message === "unknown action" &&
          session.sessionToken === AcademyAuth.session?.sessionToken)
        return window.sopRequest("template");
    }
    throw Error("数据库请求失败，请检查网络后重试");
  }
  const result = await response.json();
  if (
    session.sessionToken !== AcademyAuth.session?.sessionToken ||
    result?.error === "denied"
  )
    throw Error("denied");
  if (result?.error === "read_only") throw Error(managerOnly);
  if (!result || result.error) throw Error(result?.error || "未找到模板或版本");
  if (action === "export" && result.ok !== true) throw Error(managerOnly);
  return result;
};
