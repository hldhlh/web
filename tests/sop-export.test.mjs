import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

test("SOP export checks the current server role independently of shortcut access", async (t) => {
  const db = new PGlite({ extensions: { pgcrypto } });
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated;");
  for (const file of [
    "academy_auth",
    "academy_sop",
    "academy_sop_manager_export",
  ]) {
    await db.exec(readFileSync("apps/academy/sql/" + file + ".sql", "utf8"));
  }
  await db.exec(`
    update academy_private.settings set enabled=true;
    insert into academy_private.accounts(id,name_key,profile,password_hash)
      values ('test','test','{"name":"Test","role":"staff","access":"full"}','-');
    insert into academy_private.sessions(user_id,token,device_hash) values('test','valid','-');
    insert into academy_private.sop_template(workbook,preview) values('xlsx','view');
    create schema realtime;
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as 'select null::void';
    set role anon;
  `);
  const rpc = async (action, extra = {}) =>
    (
      await db.query("select public.academy_sop($1,$2) as result", [
        action,
        JSON.stringify({
          userId: "test",
          sessionToken: "valid",
          role: "manager",
          ...extra,
        }),
      ])
    ).rows[0].result;
  const change = async (profile) => {
    await db.exec("reset role");
    await db.query(
      "update academy_private.accounts set profile=profile || $1::jsonb",
      [JSON.stringify(profile)],
    );
    await db.exec("set role anon");
  };
  await assert.rejects(
    db.query("select academy_private.academy_sop('template','{}')"),
    /permission denied/,
  );
  await assert.rejects(
    db.query("select workbook from academy_private.sop_template"),
    /permission denied/,
  );
  assert.equal((await rpc("preview")).error, "denied");
  await change({ shortcutAccess: { sop: true } });
  assert.deepEqual(await rpc("preview"), { preview: "dmlldw==" });
  assert.equal((await rpc("template")).error, "denied");
  assert.equal((await rpc("save", { base: 0, data: {} })).error, "read_only");
  assert.equal((await rpc("export")).error, "read_only");
  assert.equal((await rpc("read")).rev, 0);
  await change({ role: "manager" });
  assert.deepEqual(await rpc("template"), { file: "eGxzeA==" });
  assert.deepEqual(await rpc("export"), { ok: true });
  assert.equal((await rpc("save", { base: 0, data: {} })).rev, 1);
  assert.equal(
    (await rpc("template", { sessionToken: "invalid" })).error,
    "denied",
  );
  await change({ role: "staff" });
  assert.equal((await rpc("template")).error, "denied");
  await change({ role: "manager", access: "blocked" });
  assert.equal((await rpc("template")).error, "denied");
});

test("SOP preview restores row fitting and keeps the saved layout reusable", () => {
  const window = {};
  runInNewContext(readFileSync("apps/academy/pages/sop/workbook.js", "utf8"), { window });
  const snapshot = JSON.parse(JSON.stringify({
    cells: [{ ref: "A1", x: 0, y: 0, u: 0, v: 0, top: 0, height: 20 }],
    borders: [["A1", { left: { color: "rgb(0,0,0)" } }]],
    widths: [100],
    heights: [20],
    ranges: [[0, 1]],
    inset: [0, 0, 0, 0],
    index: 0,
  }));
  const layout = window.SopBook.layoutFromPreview(snapshot);
  layout.fitRows(new Map([["A1", 35]]));
  assert.equal(layout.height, 35);
  assert.equal(layout.cells[0].height, 35);
  assert.equal(layout.pages[0].height, 35);
  assert.equal(layout.lines[0].d, "M0 0V35");
  assert.equal(window.SopBook.layoutFromPreview(snapshot).height, 20);
});
