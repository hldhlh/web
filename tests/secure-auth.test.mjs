import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
const source=readFileSync('apps/academy/network/secure-auth.js','utf8');
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
function fixture(verifyOnLoad = false){
  const storage=()=>{const map=new Map();return {getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};};
  const sessionStorage=storage(),localStorage=storage();
  const user={id:'u1',name:'测试员工',role:'staff',access:'full'};
  sessionStorage.setItem('academy-session-v2',JSON.stringify({...user,sessionToken:'old-token',deviceId:'device-id'}));
  sessionStorage.setItem('academy-session-v1',JSON.stringify({...user,sessionToken:'exposed-legacy-token'}));
  localStorage.setItem('academy-device-id-v1','device-id');
  let handlers;
  const state={calls:[],broadcasts:[],events:{},reply:async(action)=>action==='people'?{ok:true,users:[user]}:{ok:true,user}};
  const window={ACADEMY_CONFIG:{url:'https://example.invalid',key:'public-key'},navigator:{onLine:true},
    addEventListener:(k,fn)=>{state.events[k]=fn;},
    AcademyStore:{poll:()=>({stop(){}}),channel:(_,callbacks)=>{handlers=callbacks;return {send:x=>state.broadcasts.push(x)};}},
    fetch:async(url,options)=>{const {p_action,p_data}=JSON.parse(options.body);state.calls.push({url,action:p_action,data:p_data,options});return {ok:true,json:()=>state.reply(p_action,p_data)};}};
  const document={hidden:false,addEventListener:(k,fn)=>{state.events[k]=fn;}};
  vm.runInNewContext(source,{window,document,sessionStorage,localStorage,crypto:webcrypto,AbortController,setTimeout,clearTimeout,setInterval:()=>1});
  return {window,auth:window.AcademySecureAuth.create({}, {verifyOnLoad}),state,user,document,sessionStorage,handlers:()=>handlers};
}
test('embedded roster reads reuse a successful refresh but explicit refresh still fetches', async () => {
  const f = fixture();
  const pending = deferred();
  f.state.reply = () => pending.promise;
  const first = f.auth.ensurePeople();
  assert.equal(f.auth.ensurePeople(), first);
  pending.resolve({ok:true, users:[f.user]});
  await first;
  await f.auth.ensurePeople();
  assert.equal(f.state.calls.length, 1);
  await f.auth.pull();
  assert.equal(f.state.calls.length, 2);
});
test('startup consumes early verification once, including when it has already finished',async()=>{
  const f=fixture(true);
  assert.deepEqual(f.state.calls.map(call=>call.action),['verify']);
  await f.auth.verifySession();
  await f.auth.start({waitForPeople:false});
  assert.deepEqual(f.state.calls.map(call=>call.action),['verify','people']);
});
test('startup waits for early verification and never loads people after expiry',async()=>{
  const f=fixture(true), pending=deferred();
  f.state.reply=()=>pending.promise;
  const starting=f.auth.start({waitForPeople:false});
  assert.deepEqual(f.state.calls.map(call=>call.action),['verify']);
  pending.resolve({ok:false,code:'SESSION_EXPIRED'});
  assert.equal(await starting,null);
  assert.deepEqual(f.state.calls.map(call=>call.action),['verify']);
});
test('login during bundle loading supplies the initial session without a second verification',async()=>{
  const f=fixture(true);
  await f.auth.verifySession();
  f.state.reply=async action=>action==='people'?{ok:true,users:[f.user]}:{ok:true,user:f.user,sessionToken:'fresh'};
  await f.auth.login('测试员工','correct-password');
  await f.auth.peoplePending;
  await f.auth.start({waitForPeople:false});
  assert.equal(f.auth.session.sessionToken,'fresh');
  assert.equal(f.state.calls.filter(call=>call.action==='verify').length,1);
  assert.equal(f.state.calls.filter(call=>call.action==='people').length,1);
  await f.auth.pull();
  assert.equal(f.state.calls.filter(call=>call.action==='people').length,2);
  await f.auth.verifySession();
  assert.equal(f.state.calls.filter(call=>call.action==='verify').length,2);
});
test('startup retries an unsuccessful directory request made during early login',async()=>{
  const f=fixture(true);
  await f.auth.verifySession();
  let reads=0;
  f.state.reply=async action=>{
    if(action!=='people')return {ok:true,user:f.user,sessionToken:'fresh'};
    if(++reads===1)throw new Error('offline');
    return {ok:true,users:[f.user]};
  };
  await f.auth.login('测试员工','correct-password');
  await new Promise(setImmediate);
  await f.auth.start({waitForPeople:true});
  assert.equal(reads,2);
  assert.equal(f.auth.list()[0].id,f.user.id);
});
test('startup shares a pending directory request from early login',async()=>{
  const f=fixture(true), directory=deferred();
  await f.auth.verifySession();
  f.state.reply=async action=>action==='people'?directory.promise:{ok:true,user:f.user,sessionToken:'fresh'};
  await f.auth.login('测试员工','correct-password');
  const pending=f.auth.peoplePending;
  await f.auth.start({waitForPeople:false});
  assert.equal(f.auth.peoplePending,pending);
  assert.equal(f.state.calls.filter(call=>call.action==='people').length,1);
  directory.resolve({ok:true,users:[f.user]});
  await pending;
  assert.equal(f.auth.list()[0].id,f.user.id);
});
test('server mode never promotes publicly exposed legacy session tokens',()=>{
  const f=fixture();assert.equal(f.sessionStorage.getItem('academy-session-v1'),null);assert.equal(f.auth.session.sessionToken,'old-token');
});
test('foreground and concurrent verification share one server request',async()=>{
  const f=fixture(),pending=deferred();f.state.reply=()=>pending.promise;
  const checks=Array.from({length:6},()=>f.auth.verifySession());
  pending.resolve({ok:true,user:f.user});
  assert.ok((await Promise.all(checks)).every(Boolean));assert.equal(f.state.calls.length,1);
});
test('old verification cannot clear a new login to the same account',async()=>{
  const f=fixture(),pending=deferred();
  f.state.reply=async action=>action==='verify'?pending.promise:action==='people'?{ok:true,users:[f.user]}:{ok:true,user:f.user,sessionToken:'new-token'};
  const old=f.auth.verifySession();await f.auth.login('测试员工','correct-password');
  pending.resolve({ok:false,code:'SESSION_REPLACED'});await old;
  assert.equal(f.auth.session.sessionToken,'new-token');
});
test('untrusted broadcast verifies the server and cannot directly kick the user',async()=>{
  const f=fixture();f.auth.connectRealtime();
  await f.handlers().session({userId:'u1',token:'forged-token'});
  assert.equal(f.auth.session.sessionToken,'old-token');assert.equal(f.state.calls[0].action,'verify');
});
test('network failure preserves the session while confirmed server revocation clears it',async()=>{
  const f=fixture();f.state.reply=async()=>{throw new Error('offline');};
  await f.auth.verifySession();assert.ok(f.auth.session);
  f.state.reply=async()=>({ok:false,code:'PASSWORD_CHANGED'});
  await f.auth.verifySession();assert.equal(f.auth.session,null);assert.match(f.auth.consumeNotice(),/密码已修改/);
});
test('explicit logout wins over a pending login',async()=>{
  const f=fixture(),pending=deferred(),started=deferred();
  f.state.reply=async action=>{if(action==='login'){started.resolve();return pending.promise;}return {ok:true};};
  const login=f.auth.login('测试员工','correct-password');await started.promise;
  f.auth.logout();pending.resolve({ok:true,user:f.user,sessionToken:'new-token'});
  await assert.rejects(login,/登录状态已变化/);assert.equal(f.auth.session,null);
});
test('password change uses the server and never broadcasts a password or token',async()=>{
  const f=fixture();f.auth.connectRealtime();
  await assert.rejects(f.auth.changePassword('测试员工','old','short'),/6 至 128/);
  assert.equal(f.state.calls.length,0);
  await f.auth.changePassword('测试员工','old','!a字🙂 7');
  assert.equal(f.state.calls[0].action,'change_password');assert.equal(f.auth.session,null);
  assert.ok(!JSON.stringify(f.state.broadcasts).includes('!a字🙂 7'));
  assert.ok(!JSON.stringify(f.state.broadcasts).includes('old-token'));
  assert.equal(f.state.calls[0].options.cache,'no-store');
});
test('password recovery sends the manager session for issuance and no old password for redemption',async()=>{
  const f=fixture();
  const code='0123456789abcdef0123456789abcdef';
  f.auth.connectRealtime();
  f.state.reply=async action=>action==='issue_password_reset' ? {ok:true,resetCode:code} : {ok:true};
  assert.equal(await f.auth.issuePasswordReset('employee-id'),code);
  const issued=f.state.calls[0];
  assert.equal(issued.action,'issue_password_reset');
  assert.equal(issued.data.targetId,'employee-id');
  assert.equal(issued.data.sessionToken,'old-token');
  await f.auth.changePassword('测试员工',code,'自设新密码7',true);
  const redeemed=f.state.calls[1];
  assert.equal(redeemed.action,'reset_password');
  assert.deepEqual(redeemed.data,{name:'测试员工',password:code,newPassword:'自设新密码7',deviceId:'device-id'});
  assert.ok(!JSON.stringify(f.state.broadcasts).includes(code));
  assert.equal(f.auth.session,null);
});
test('staff deletion sends the confirmation and manager password only to the authenticated deletion request',async()=>{
  const f=fixture();
  f.auth.connectRealtime();
  await f.auth.deleteStaff(f.user.id,f.user.name,'manager-password');
  const call=f.state.calls[0];
  assert.match(call.url,/\/rpc\/academy_delete_staff$/);
  assert.equal(call.data.sessionToken,'old-token');
  assert.equal(call.data.targetId,f.user.id);
  assert.equal(call.data.confirmedName,f.user.name);
  assert.equal(call.data.managerPassword,'manager-password');
  assert.equal(call.options.cache,'no-store');
  assert.ok(!JSON.stringify(f.state.broadcasts).includes('manager-password'));
});
test('login failures do not create a session or claim that the password was changed',async()=>{
  const f=fixture();f.state.reply=async()=>({ok:false,code:'INVALID_CREDENTIALS'});
  await assert.rejects(f.auth.login('测试员工','incorrect'),/姓名或当前密码不正确/);
  assert.equal(f.auth.session.sessionToken,'old-token');
  await assert.rejects(f.auth.changePassword('测试员工','incorrect','new-password-strong'),/姓名或当前密码不正确/);
});

test('auth uses network recovery transport and marks only verification and people replayable', async () => {
  const f = fixture();
  f.window.APP_NETWORK = { request: f.window.fetch };
  await f.auth.verifySession();
  await f.auth.pull();
  f.state.reply = async action => action === 'people' ? {ok:true,users:[f.user]} : {ok:true,user:f.user,sessionToken:'new-token'};
  await f.auth.login('测试员工','correct-password');
  for (const call of f.state.calls) {
    assert.equal(call.options.appNetworkSelectedRoute, true);
    assert.equal(call.options.appNetworkReadOnly, ['verify','people'].includes(call.action));
  }
});
test('startup verifies the session and loads people concurrently while preserving readiness', async () => {
  const f=fixture(), people=deferred(), verify=deferred();
  f.state.reply=async action=>action==='people'?people.promise:verify.promise;
  let ready=false;const started=f.auth.start().then(session=>{ready=true;return session;});
  assert.deepEqual(f.state.calls.map(call=>call.action),['verify','people']);
  assert.equal(ready,false);
  verify.resolve({ok:true,user:f.user});people.resolve({ok:true,users:[f.user]});
  const session=await started;assert.equal(session.id,f.user.id);assert.equal(f.auth.list().length,1);
});

test('a lost login response gives network guidance and preserves the existing session', async () => {
  const f = fixture();
  f.window.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(f.auth.login('测试员工','password'), /检查网络连接后重试/);
  assert.equal(f.auth.session.sessionToken, 'old-token');
});

test('workbench startup can finish after verification while people refresh in the background', async () => {
  const f = fixture();
  const verify = deferred();
  const people = deferred();
  f.state.reply = action => action === 'verify' ? verify.promise : people.promise;

  const startup = f.auth.start({ waitForPeople: false });
  assert.deepEqual(f.state.calls.map(call => call.action), ['verify']);
  verify.resolve({ ok: true, user: f.user });

  assert.equal((await startup).id, f.user.id);
  assert.deepEqual(f.state.calls.map(call => call.action), ['verify', 'people']);
  const refresh = f.auth.peoplePending;
  assert.ok(refresh);

  people.resolve({ ok: true, users: [f.user] });
  await refresh;
  assert.equal(f.auth.peoplePending, null);
  assert.equal(f.auth.list()[0].id, f.user.id);
});
test('only visible user interaction reports activity once per day, never session checks',async()=>{
  const f=fixture();
  f.state.reply=async action=>({ok:true,user:f.user,deviceTrusted:action==='device_activity'});
  await f.auth.verifySession();
  f.state.events.pointerdown({isTrusted:false});
  f.document.hidden=true;
  f.state.events.keydown({isTrusted:true});
  assert.deepEqual(f.state.calls.map(c=>c.action),['verify']);
  f.document.hidden=false;
  f.state.events.pointerdown({isTrusted:true});
  f.state.events.wheel({isTrusted:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.auth.deviceTrusted,true);
  assert.deepEqual(f.state.calls.map(c=>c.action),['verify','device_activity']);
  assert.equal(f.state.calls[1].data.deviceId,'device-id');
});
