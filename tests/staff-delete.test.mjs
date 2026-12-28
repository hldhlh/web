import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

test('permanent staff deletion requires manager credentials and removes only the confirmed employee data', async t => {
  const db = new PGlite({ extensions: {pgcrypto} });
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated; create publication supabase_realtime;');
  for (const name of ['academy_auth', 'academy_progress', 'academy_feedback_edit', 'academy_meat_reports', 'academy_staff_delete']) {
    await db.exec(readFileSync(`apps/academy/sql/${name}.sql`, 'utf8'));
  }
  await db.exec('update academy_private.settings set enabled=true');
  const auth = async (action, data) => (await db.query(
    'select public.academy_auth($1,$2) as result', [action, data]
  )).rows[0].result;
  const password = 'test-password';
  const register = (name, deviceId) => auth('register', {name, password, deviceId});
  const manager = await register('测试店长', 'test-manager');
  const target = await register('待删除员工', 'test-employee');
  const other = await register('保留员工', 'test-other');
  const protectedManager = await register('另一位店长', 'test-other-manager');
  const targetId = target.user.id;
  const otherId = other.user.id;
  await db.query("update academy_private.accounts set profile=jsonb_set(profile,'{role}','\"manager\"') where id in ($1,$2)", [manager.user.id, protectedManager.user.id]);
  const profiles = {[targetId]: {employment:'part'}, [otherId]: {employment:'full'}};
  const progress = [
    [targetId, {done:['lesson-a']}], [otherId, {done:['lesson-b']}],
    ['doc:academy/content.json:value', {value:{data:{staffDirectory:{profiles},taskBoard:{staffGroups:profiles},lessons:['shared']}}}],
    ['doc:academy/daily-feedback.json:remove', {value:{createdBy:{id:targetId},detail:'target feedback'}}],
    ['doc:academy/daily-feedback.json:keep', {value:{createdBy:{id:otherId},updatedBy:targetId,detail:'other feedback'}}],
    ['doc:academy/schedule.json:keep', {value:{assigned:targetId}}],
    ['doc:dimensions:keep', {meta:{createdBy:{id:targetId}}}]
  ];
  for (const [id,payload] of progress) {
    await db.query('insert into public.academy_progress(user_id,payload,ts) values ($1,$2,1)', [id,payload]);
  }
  await db.exec(`insert into academy_private.meat_reports(round_id,business_date,kind,quantities,report_text,copied_at)
    values(gen_random_uuid(),current_date,'count','{}','门店报货',clock_timestamp())`);
  const reportsBefore = (await db.query('select * from academy_private.meat_reports')).rows;

  const credentials = actor => ({userId:actor.user.id,sessionToken:actor.sessionToken,deviceId:'test-delete'});
  const remove = async (actor, overrides={}) => (await db.query('select public.academy_delete_staff($1) as result', [{
    ...credentials(actor),targetId,confirmedName:target.user.name,managerPassword:password,...overrides
  }])).rows[0].result;
  await db.exec('set role anon');
  assert.equal((await remove(other)).code,'FORBIDDEN');
  assert.equal((await remove(manager,{sessionToken:'wrong'})).code,'SESSION_REPLACED');
  assert.equal((await remove(manager,{managerPassword:'wrong'})).code,'INVALID_MANAGER_PASSWORD');
  assert.equal((await remove(manager,{confirmedName:'保留员工'})).code,'CONFIRMATION_MISMATCH');
  assert.equal((await remove(manager,{targetId:protectedManager.user.id})).code,'MANAGER_PROTECTED');
  assert.equal((await auth('verify',credentials(target))).ok,true);
  await assert.rejects(db.exec("delete from public.academy_progress where user_id='doc:academy/daily-feedback.json:remove'"),/反馈删除标记/);
  await db.exec(`reset role;
    create function academy_private.fail_feedback_delete() returns trigger language plpgsql as $$
    begin
      if old.user_id='doc:academy/daily-feedback.json:remove' then raise exception 'test rollback'; end if;
      return old;
    end $$;
    create trigger test_rollback before delete on public.academy_progress
      for each row execute function academy_private.fail_feedback_delete();
    set role anon;`);
  await assert.rejects(remove(manager),/test rollback/);
  assert.equal((await auth('verify',credentials(target))).ok,true);
  assert.equal((await db.query('select count(*)::int as records from public.academy_progress where user_id=$1',[targetId])).rows[0].records,1);
  await db.exec('reset role; drop trigger test_rollback on public.academy_progress; set role anon;');
  assert.equal((await remove(manager)).ok,true);
  assert.equal((await remove(manager)).code,'ACCOUNT_NOT_FOUND');
  assert.equal((await auth('verify',credentials(target))).code,'SESSION_INVALID');
  assert.equal((await auth('verify',credentials(other))).ok,true);
  await assert.rejects(db.query("insert into public.academy_progress(user_id,payload) values ($1,'{}')",[targetId]),/账号已删除/);
  await assert.rejects(db.query("insert into public.academy_progress(user_id,payload) values ('doc:academy/daily-feedback.json:retry',$1)",[
    {value:{createdBy:{id:targetId}}}
  ]),/账号已删除/);

  await db.exec('reset role');
  await db.query("update public.academy_progress set payload=$1 where user_id='doc:academy/content.json:value'", [progress[2][1]]);
  const rows = (await db.query('select user_id,payload from public.academy_progress')).rows;
  const expected = new Map(progress.filter(([id]) => id!==targetId && id!=='doc:academy/daily-feedback.json:remove'));
  expected.set('doc:academy/content.json:value', {value:{data:{
    staffDirectory:{profiles:{[otherId]:profiles[otherId]}},
    taskBoard:{staffGroups:{[otherId]:profiles[otherId]}},lessons:['shared']
  }}});
  assert.deepEqual(new Map(rows.map(row => [row.user_id,row.payload])),expected);
  const remaining = await db.query(`select
    exists(select 1 from academy_private.accounts where id=$1) as account,
    exists(select 1 from academy_private.sessions where user_id=$1) as session,
    exists(select 1 from academy_private.login_events where user_id=$1) as logs`,[targetId]);
  assert.deepEqual(remaining.rows[0],{account:false,session:false,logs:false});
  assert.deepEqual((await db.query('select * from academy_private.meat_reports')).rows,reportsBefore);
});
