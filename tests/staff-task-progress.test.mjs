import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../apps/academy/app.js', import.meta.url), 'utf8');
const code = source.slice(source.indexOf('  function prepareStaffTasks('), source.indexOf('  function renderStaffTaskProgress('));
const tasks = [
  { id: 'course', items: [{ kind:'lesson', id:'l' }] },
  { id: 'mixed', items: [{kind:'lesson',id:'l'}, {kind:'exam',id:'e'}] },
  { id: 'empty', items: [] },
  { id: 'other', items: [{kind:'lesson',id:'l'}] }
];
const calculate = new Function('DATA','normalizeTaskBoard','noticeVisibleTo','examById','lessonById','lessonCompletedForProgress','createTaskExpander','taskBoardEntryKey',code+'; const tasks = prepareStaffTasks(); return (user, progress) => staffTaskProgress(user, progress, tasks);')(
  {taskBoard:{stages:tasks}}, value=>value, task=>task.id !== 'other', id=>id === 'e' ? {id,pass:80}:null, id=>id === 'l' ? {id}:null, (lesson, progress)=>progress.done.includes(lesson.id), ()=>items=>items, (kind,id)=>kind+':'+id
);
test('task completion counts assigned content and does not require an exam',()=>{
  const result = calculate({id:'a'}, {done:['l'],examHistory:{e:[{score:60}]}});
  assert.equal(result.length,3);
  assert.equal(result[0].complete,true);
  assert.equal(result[1].complete,false);
  assert.equal(result[1].done,1);
  assert.equal(result[2].complete,false);
  assert.equal(calculate({}, {done:['l'],examHistory:{e:[80]}})[1].complete,true);
});

test('staff refresh requests changed payloads only and retains newer live updates', async () => {
  const body = source.slice(source.indexOf('  const StaffProgress = {'), source.indexOf('  function save()', source.indexOf('  const StaffProgress = {')));
  const people = ['manager','a','b','c'].map(id=>({id}));
  const rows = people.slice(1).map(user=>({user_id:user.id,ts:1,payload:{minutes:1}}));
  const requests = [];
  let live;
  const window = {AcademyStore:{restSelect:async (table,params)=>{
    requests.push(params);
    if (params.select==='user_id,ts') {
      live.apply({user_id:'b',ts:3,payload:{minutes:3}});
      return rows.map(({user_id,ts})=>({user_id,ts}));
    }
    return params.user_id.startsWith('in.') ? rows.filter(row=>params.user_id.includes('"'+row.user_id+'"')) : rows;
  }}};
  live = new Function('Auth','window','state','progressTable','normalizeProgress','defaults',body+'return StaffProgress;')(
    {session:people[0],list:()=>people,isManager:()=>true},window,{},()=> 'progress',x=>x,()=>({}));
  await live.load();
  rows[1].ts=2;
  rows[1].payload={minutes:2};
  rows.pop();
  await live.load(true);
  assert.equal(requests[1].select,'user_id,ts');
  assert.equal(requests[2].user_id,'in.("b")');
  assert.equal(live.rows.get('b').progress.minutes,3);
  assert.equal(live.rows.get('a').progress.minutes,1);
  assert.equal(live.rows.get('c').available,false);
});

test('staff refresh reads all pages and bounds parallel changed-record requests', async () => {
  const start = source.indexOf('  const StaffProgress = {');
  const body = source.slice(start, source.indexOf('  function save()', start));
  const people = Array.from({length:1201}, (_,i)=>({id:String(i)}));
  const rows = people.slice(1).map(user=>({user_id:user.id,ts:1,payload:{minutes:1}}));
  let active = 0, max = 0;
  const window = {AcademyStore:{restSelect:async (_,params)=>{
    if (params.user_id.startsWith('in.')) {
      max = Math.max(max, ++active);
      await new Promise(resolve=>setImmediate(resolve));
      active--;
      const ids = new Set(JSON.parse('['+params.user_id.slice(4,-1)+']'));
      return rows.filter(row=>ids.has(row.user_id));
    }
    const page = rows.slice(params.offset,params.offset+params.limit);
    return params.select==='user_id,ts' ? page.map(({user_id,ts})=>({user_id,ts})) : page;
  }}};
  const staff = new Function('Auth','window','state','progressTable','normalizeProgress','defaults',body+'return StaffProgress;')(
    {session:people[0],list:()=>people,isManager:()=>true},window,{},()=> 'progress',x=>x,()=>({}));
  await staff.load();
  assert.equal(staff.rows.get('1200').available,true);
  for (const row of rows) row.ts++;
  await staff.load(true);
  assert.equal(max,4);
  assert.equal([...staff.rows.values()].filter(row=>row.version===2).length,1200);
});
