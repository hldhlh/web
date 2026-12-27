import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';

test('same report round is updated idempotently and visible to authorized colleagues', async t => {
  const db = new PGlite({extensions:{pgcrypto}});
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated;');
  for (const name of ['academy_auth', 'academy_meat_reports', 'academy_meat_catalog'])
    await db.exec(readFileSync(`apps/academy/sql/${name}.sql`, 'utf8'));
  await db.exec(`
    update academy_private.settings set enabled=true;
    insert into academy_private.accounts(id,name_key,profile,password_hash) values
      ('first','first','{"id":"first","name":"盘点员","role":"staff","access":"full"}','-'),
      ('second','second','{"id":"second","name":"接班店长","role":"manager","access":"full"}','-'),
      ('restricted','restricted','{"id":"restricted","name":"受限","role":"staff","access":"full","shortcutAccess":{"meat-template":false}}','-');
    insert into academy_private.sessions(user_id,token,device_hash) values
      ('first','first-token','-'),('second','second-token','-'),('restricted','restricted-token','-');
    set role anon;
  `);
  const rpc = async (action, id, report, token=`${id}-token`, fields={}) => (
    await db.query('select public.academy_meat_reports($1,$2) as result',
      [action, JSON.stringify({userId:id,sessionToken:token,report,...fields})])
  ).rows[0].result;
  const original = {
    round_id:'95ba0bc5-a427-4b3f-ad3c-37588afc50a3', business_date:'2026-09-09', kind:'count',
    quantities:{stock:[{name:'吊龙',value:'2',unit:'kg'}],orders:[]},
    report_text:'吊龙：2kg', copied_at:'2026-09-09T00:00:00Z', actor_name:'伪造'
  };
  assert.equal((await rpc('save','first',original)).ok,true);
  const updated = {...original,report_text:'吊龙：3kg',copied_at:'2026-09-09T00:00:01Z'};
  assert.equal((await rpc('save','first',updated)).ok,true);
  assert.equal((await rpc('save','first',original)).ok,true);
  const {reports} = await rpc('list','second');
  assert.equal(reports.length,1);
  assert.equal(reports[0].report_text,'吊龙：3kg');
  assert.equal(reports[0].actor_name,'盘点员');
  assert.equal(reports[0].store,'缦云店');
  const previous = {...original, round_id:'c8f8bc38-3664-4e3c-b483-ab3ee01f7b3d', business_date:'2026-09-08'};
  assert.equal((await rpc('save','first',previous)).ok,true);
  const listDay = business_date => rpc('list','second',undefined,undefined,{business_date});
  assert.deepEqual((await listDay('2026-09-09')).reports.map(row=>row.report_text),['吊龙：3kg']);
  assert.deepEqual((await listDay('2026-09-08')).reports.map(row=>row.report_text),['吊龙：2kg']);
  assert.deepEqual(await listDay('2026-09-07'),{reports:[]});
  assert.deepEqual(await listDay('2026-02-31'),{error:'invalid_date'});
  assert.deepEqual(await rpc('list','restricted'),{error:'denied'});
  assert.deepEqual(await rpc('save','first',updated,'bad'),{error:'denied'});
  await assert.rejects(db.exec('select * from academy_private.meat_reports'),{code:'42501'});
  const catalogRpc = async (action, id, fields={}) => (
    await db.query('select public.academy_meat_catalog($1,$2) as result',
      [action, JSON.stringify({userId:id,sessionToken:`${id}-token`,...fields})])
  ).rows[0].result;
  const config = {kind:'count',revision:0,catalog:{stock:[{id:'count-stock-0',name:'吊龙',unit:'斤'}],orders:[]}};
  assert.deepEqual(await catalogRpc('save','first',{...config,role:'manager'}),{error:'denied'});
  assert.equal((await catalogRpc('save','second',config)).revision,1);
  assert.deepEqual((await catalogRpc('read','first')).configs.count.catalog, config.catalog);
  assert.deepEqual(await catalogRpc('save','second',config),{error:'conflict'});
  const next = {...config,revision:1,catalog:{stock:[{id:'count-stock-new',name:'牛舌',unit:'包'}],orders:[]}};
  assert.equal((await catalogRpc('save','second',next)).revision,2);
  assert.deepEqual((await catalogRpc('read','first')).configs.count.catalog,next.catalog);
  assert.deepEqual(await catalogRpc('read','restricted'),{error:'denied'});

});
