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
  assert.equal((await rpc('save','second',updated)).ok,true);
  assert.equal((await rpc('save','first',original)).ok,true);
  const {reports} = await rpc('list','second');
  assert.equal(reports.length,1);
  assert.equal(reports[0].report_text,'吊龙：3kg');
  assert.equal('actor_name' in reports[0],false);
  assert.equal('actor_id' in reports[0],false);
  assert.equal(reports[0].store,'缦云店');
  const previous = {...original, round_id:'c8f8bc38-3664-4e3c-b483-ab3ee01f7b3d', business_date:'2026-09-08'};
  assert.equal((await rpc('save','first',previous)).ok,true);
  const listDay = business_date => rpc('list','second',undefined,undefined,{business_date});
  assert.deepEqual((await listDay('2026-09-09')).reports.map(row=>row.report_text),['吊龙：3kg']);
  assert.deepEqual((await listDay('2026-09-08')).reports.map(row=>row.report_text),['吊龙：2kg']);
  assert.deepEqual(await listDay('2026-09-07'),{reports:[]});
  assert.deepEqual(await listDay('2026-02-31'),{error:'invalid_date'});
  const dates = (from_day,to_day) => rpc('dates','second',undefined,undefined,{from_day,to_day});
  assert.deepEqual(await dates('2026-09-01','2026-09-30'),{dates:['2026-09-08','2026-09-09']});
  assert.deepEqual(await dates('2026-09-09','2026-09-09'),{dates:['2026-09-09']});
  assert.deepEqual(await dates('2026-09-10','2026-09-30'),{dates:[]});
  assert.deepEqual(await dates('2026-09-01','2026-10-30'),{error:'invalid_date'});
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
  const initialUnits = (await catalogRpc('read','first')).unitConfig;
  const changedUnits = initialUnits.units.filter(unit=>unit.name!=='袋').map(unit=>
    unit.name==='kg' ? {...unit,name:'千克'} : unit);
  changedUnits.push({id:'unit-new',name:'盒'});
  const unitEdit = {revision:initialUnits.revision,units:changedUnits};
  assert.deepEqual(await catalogRpc('save_units','first',unitEdit),{error:'denied'});
  assert.equal((await catalogRpc('save_units','second',unitEdit)).revision,initialUnits.revision+1);
  assert.deepEqual(await catalogRpc('save_units','second',unitEdit),{error:'conflict'});
  assert.deepEqual((await catalogRpc('read','first')).unitConfig.units,changedUnits);
  const custom = {kind:'count',revision:2,catalog:{stock:[{id:'count-stock-new',name:'牛舌',unit:'盒',unitId:'unit-new'}],orders:[]}};
  assert.equal((await catalogRpc('save','second',custom)).revision,3);
  const noUnit = {...custom, revision:3, catalog:{stock:[{id:'count-stock-new',name:'牛舌',unit:'无单位'}],orders:[]}};
  assert.equal((await catalogRpc('save','second',noUnit)).catalog.stock[0].unit,'无单位');

});

test('legacy store report rows survive migration without personal fields', async t => {
  const db = new PGlite({extensions:{pgcrypto}});
  t.after(() => db.close());
  await db.exec('create role anon; create role authenticated;');
  await db.exec(readFileSync('apps/academy/sql/academy_auth.sql','utf8'));
  await db.exec(`
    create table academy_private.meat_reports (
      round_id uuid not null, actor_id text not null, actor_name text not null,
      business_date date not null, kind text not null, quantities jsonb not null,
      report_text text not null, copied_at timestamptz not null, store text not null,
      primary key (actor_id, round_id)
    );
    insert into academy_private.meat_reports values
      ('95ba0bc5-a427-4b3f-ad3c-37588afc50a3','former-employee','已离职员工','2026-09-09','count',
        '{"stock":[]}','门店报货','2026-09-09T00:00:00Z','缦云店');`);
  const reportQuery = "select to_jsonb(r)-'actor_id'-'actor_name' as report from academy_private.meat_reports r";
  const original = (await db.query(reportQuery)).rows;
  const migration = readFileSync('apps/academy/sql/academy_meat_reports.sql','utf8');
  await db.exec(migration);
  await db.exec(migration);
  assert.deepEqual((await db.query('select to_jsonb(r) as report from academy_private.meat_reports r')).rows,original);
});
