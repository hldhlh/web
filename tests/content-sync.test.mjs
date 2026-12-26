import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../apps/academy/app.js', import.meta.url), 'utf8');
const start = source.indexOf('    apply(payload,');
const apply = source.slice(start, source.indexOf('    async pull()', start));
const save = source.slice(source.indexOf('  function saveOpsStore()'), source.indexOf('  function canonicalOpsSection('));
function fixture(route = 'home') {
  const DATA = {homeLayout:{},courseGroups:[],lessons:[],exams:[],notices:[],taskBoard:{},staffDirectory:{roles:[],profiles:{},defaults:{}}};
  let renders = 0, notifications = 0, writes = 0;
  const factory = new Function('DATA','state','Auth','HomeLayout','normalizeCourseGroups',
    'stripUnrelatedCurriculum','normalizeLesson','normalizeExam','normalizeNotice','normalizeTaskBoard','normalizeStaffDirectory',
    'localStorage','currentOpsRoute','updateNotificationButton','render','refreshBackgroundView',
    `let contentRevision = 10, appliedContentJSON = null, homeTasks;
    const OPS_STORAGE_KEY = 'test';
    ${save}
    return { base: null, saveOpsStore, ${apply} };`);
  const identity = value => value;
  const sync = factory(DATA,{route:{name:route}},{session:{id:'test'}},{normalize:identity},
    identity,identity,identity,identity,identity,identity,identity,{setItem: () => writes++},() => ({}),
    () => notifications++,() => renders++,() => renders++);
  return {sync, DATA, writes:() => writes, counts:() => ({renders,notifications}), payload:() => ({rev:10,data:structuredClone(DATA)})};
}

test('duplicate deliveries skip cache writes, but same-revision edits and local writes invalidate the shortcut', () => {
  const f = fixture();
  const payload = f.payload();
  f.sync.apply(payload);
  f.sync.apply(structuredClone(payload));
  assert.equal(f.writes(), 1);
  payload.data.lessons.push({id:'offline'});
  assert.equal(f.sync.apply(payload), true);
  assert.equal(f.writes(), 2);
  f.DATA.lessons.push({id:'local'});
  f.sync.saveOpsStore();
  assert.equal(f.sync.apply(payload), true);
  assert.deepEqual(f.DATA.lessons, [{id:'offline'}]);
});

test('equal curriculum payload and revision-only changes do not redraw', () => {
  const f = fixture();
  assert.equal(f.sync.apply(f.payload()), false);
  assert.equal(f.sync.apply({...f.payload(),rev:11}), false);
  assert.deepEqual(f.counts(), {renders:0,notifications:0});
});
test('changed content refreshes once, repeated/stale deliveries do not', () => {
  const f = fixture();
  const changed = f.payload(); changed.rev = 11; changed.data.lessons.push({id:'new'});
  assert.equal(f.sync.apply(changed), true);
  assert.equal(f.sync.apply(changed), false);
  assert.equal(f.sync.apply({rev:9,data:{...changed.data,lessons:[]}}), false);
  assert.equal(f.DATA.lessons.length, 1);
  assert.equal(f.counts().renders, 1);
});
test('active lessons, exams and subprograms update notifications without rebuilding', () => {
  for (const route of ['lesson','exam','embedded-app']) {
    const f = fixture(route);
    const changed = f.payload(); changed.data.lessons.push({id:'new'});
    assert.equal(f.sync.apply(changed), true);
    assert.deepEqual(f.counts(), {renders:0,notifications:1});
  }
});

test('course and exam lookups follow content replacements and appended presets', () => {
  const f = fixture();
  const first = {id: 'lesson', title: 'First'};
  f.DATA.lessons.push(first, {id: 'lesson', title: 'Duplicate'});
  const code = source.slice(source.indexOf('  function itemById('), source.indexOf('  function lessonsIn('));
  const {lessonById, examById} = new Function('DATA',
    'const catalogIndexes = new WeakMap();' + code + 'return {lessonById, examById};')(f.DATA);
  assert.equal(lessonById('lesson'), first);
  assert.equal(examById('exam'), undefined);
  const presetExam = {id: 'exam', pass: 80};
  f.DATA.exams.push(presetExam);
  assert.equal(examById('exam'), presetExam);
  const changed = f.payload();
  changed.rev = 11;
  changed.data.lessons = [{id: 'lesson', title: 'Replaced'}];
  changed.data.exams = [];
  assert.equal(f.sync.apply(changed), true);
  assert.equal(lessonById('lesson').title, 'Replaced');
  assert.equal(examById('exam'), undefined);
});

test('realtime startup does not duplicate initial reads and reconnect catches up after an in-flight read', async () => {
  for (const name of ['ContentSync','ScheduleStatus']) {
    const start = source.indexOf(`  const ${name} = {`);
    const code = source.slice(start, source.indexOf('\n  };', start) + 5);
    let handlers, reads = 0, finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const get = async () => { reads++; return reads === 1 ? pending : null; };
    const window = {AcademyStore:{
      channel: (_, callbacks) => { handlers = callbacks; return {}; },
      poll: () => ({}),
      getJSON: get, getSnapshot: get
    }};
    const sync = new Function('window','Auth',code + `return ${name};`)(window,{isManager:()=>false});
    const initial = sync.pull();
    sync.connect();
    assert.equal(reads,1);
    const catchUp = handlers.connected();
    assert.equal(reads,1);
    finish(null);
    await Promise.all([initial,catchUp]);
    assert.equal(reads,2);
  }
});
