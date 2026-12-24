const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { createApp } = require('../lib/app');

const invitations = '/api/account/invitations';
const delegates = '/api/admin/invitation-issuers';
async function fixture(t) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'shuli-invite-'));
  let app, server, base, now = Date.parse('2026-12-31T15:55:00Z');
  const start = async () => {
    app = createApp({dataDir,contentDir:process.cwd(),adminEmail:'owner@example.test',adminPassword:'fixture-login',sessionSecret:'temporary-registration-tests-only', now:()=>now});
    server = http.createServer(app);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    base='http://127.0.0.1:'+server.address().port;
  };
  const stop=async()=>{await new Promise(resolve=>server.close(resolve));await app.close();};
  await start();
  t.after(async()=>{await stop();rmSync(dataDir,{recursive:true,force:true});});
  async function api(route,token,body,method=body?'POST':'GET') {
    const res=await fetch(base+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
    return {status:res.status,...await res.json()};
  }
  const login = email=>api('/api/auth/login',null,{email,password:'fixture-login'});
  const admin=(await login('owner@example.test')).token;
  const create=async(token=admin)=>{
    const result=await api(invitations,token,{});
    assert.ok([200,201].includes(result.status), JSON.stringify(result.error));
    assert.match(result.code,/^[A-Z0-9-]{19,}$/);
    return result;
  };
  const register=(inviteCode,email='new@example.test',extra={})=>api('/api/auth/register',null,{email,password:'fixture-login',inviteCode,...extra});
  return {dataDir,admin,api,login,create,register,advance:ms=>{now+=ms;},restart:async()=>{await stop();await start();}};
}

test('same invitation for different emails, ordinary role only, no plaintext code in lists or on disk, survives restart',async t=>{
  const {dataDir,api,admin,create,register,login,restart}=await fixture(t);
  assert.equal((await register()).status,403);
  assert.equal((await register('INVALID')).status,403);
  const {code}=await create();
  assert.equal((await register(code,'owner@example.test')).status,409);
  assert.equal((await register(code,'bad@.invalid')).status,400);
  assert.equal((await register(code,'a@example.test',{password:'123'})).status,400);
  await restart();
  const response=await register(code.toLowerCase().replaceAll('-',''),'  New@Example.Test ',{role:'admin',canInvite:true});
  assert.equal(response.status,201);
  assert.equal(response.user.email,'new@example.test');
  assert.equal(response.user.role,'user');
  assert.equal((await api('/api/auth/me',response.token)).status,200);
  assert.equal((await login('new@example.test')).status,200);
  assert.equal((await api(invitations,response.token,{})).status,403);
  assert.equal((await api(delegates,response.token,{email:'new@example.test'})).status,403);
  assert.equal((await api(invitations,null,{})).status,401);
  assert.equal((await api(invitations,null)).status,401);
  const list=await api(invitations,admin);
  assert.equal(list.invitations[0].status,'active');
  assert.equal(list.invitations[0].registrations,1);
  assert.equal(list.invitations.length,1);
  for (const row of [list.invitations[0],(await create()).invitation]) {
    assert.equal(row.nonce,undefined);
    assert.equal(row.digest,undefined);
  }
  for(const text of [JSON.stringify(list),...['users','registration-invites'].map(name=>readFileSync(path.join(dataDir,name+'.json'),'utf8'))]){
    assert.ok(!text.includes(code)&&!text.includes(code.replaceAll('-',''))&&!text.includes('fixture-login'));
  }
  await restart();
  assert.equal((await register(code,'other@example.test')).status,201);
  const fresh=await create();
  assert.equal((await register(fresh.code,'NEW@EXAMPLE.TEST')).status,409);
  assert.equal(fresh.code,code);
  assert.equal(fresh.status,200);
  assert.equal(fresh.invitation.registrations,2);
});

test('owner and delegates retrieve one site-wide code, only an owner can revoke and manage access',async t=>{
  const {api,admin,create,register}=await fixture(t);
  const address={email:'friend@example.test'};
  assert.equal((await api(delegates,admin,address)).status,404);
  const first=await create();
  const member=await register(first.code,address.email);
  assert.equal((await api(delegates,admin,address)).status,200);
  const shared=await create(member.token);
  assert.equal(shared.code,first.code);
  assert.equal(shared.invitation.issuer,undefined);
  const list=await api(invitations,member.token);
  assert.equal(list.canIssue,true);
  assert.equal(list.invitations.length,1);
  assert.equal(list.invitations[0].id,first.invitation.id);
  assert.equal(list.invitations[0].registrations,undefined);
  assert.ok(!JSON.stringify(list).includes('owner@example.test'));
  assert.equal((await api(invitations+'/'+first.invitation.id,member.token,null,'DELETE')).status,403);
  assert.equal((await api('/api/admin/accounts/batch',member.token,{accounts:[]})).status,403);
  assert.equal((await api(delegates,member.token,address)).status,403);
  assert.equal((await api(invitations+'/'+first.invitation.id,admin,null,'DELETE')).status,200);
  assert.equal((await register(first.code)).status,403);
  const next=await create(member.token);
  assert.notEqual(next.code,first.code);
  assert.equal((await create()).code,next.code);
  const joined=await register(next.code);
  assert.equal(joined.status,201);
  assert.equal((await api(delegates,admin,address,'DELETE')).status,200);
  assert.equal((await api(invitations,member.token,{})).status,403);
  assert.equal((await api('/api/auth/me',joined.token)).status,200);
  assert.equal((await api(delegates,admin,address)).status,200);
  assert.equal((await register(next.code,'after@example.test')).status,403);
  const replaced=await create();
  await create(member.token);
  assert.equal((await api(delegates,admin,address,'DELETE')).status,200);
  assert.equal((await register(replaced.code,'other@example.test')).status,403);
  assert.equal((await register((await create()).code,'after@example.test')).status,201);
});

test('parallel issuers share one code, registrations preserve distinct accounts and reject duplicate email',async t=>{
  const {create,register,login,api,admin}=await fixture(t);
  const issued=await Promise.all([create(),create(),create()]);
  assert.deepEqual(issued.map(x=>x.status).sort(),[200,200,201]);
  assert.equal(new Set(issued.map(x=>x.code)).size,1);
  const {code}=issued[0];
  const results=await Promise.all(['a','b','c'].map(name=>register(code,name+'@example.test')));
  assert.deepEqual(results.map(x=>x.status),[201,201,201]);
  const same=await Promise.all(['same','SAME'].map(name=>register(code,name+'@example.test')));
  assert.deepEqual(same.map(x=>x.status).sort(),[201,409]);
  const batch=api('/api/admin/accounts/batch',admin,{accounts:['x','y','z'].map(name=>({email:name+'@example.test',password:'fixture-login'}))});
  assert.equal((await register(code,'kept@example.test')).status,201);
  assert.equal((await batch).status,200);
  assert.equal((await login('kept@example.test')).status,200);
  assert.equal((await register(code,'late@example.test')).status,201);
  assert.equal((await create()).invitation.registrations,6);
});

test('Beijing midnight invalidates yesterday even before anyone requests the next code',async t=>{
  const {create,register,advance,api,admin,restart}=await fixture(t);
  const midnight=Date.parse('2026-12-31T16:00:00Z');
  const first=await create();
  assert.equal(first.invitation.expiresAt,midnight);
  advance(5*60000-1);
  assert.equal((await register(first.code)).status,201);
  assert.equal((await create()).code,first.code);
  advance(1);
  assert.equal((await register(first.code,'later@example.test')).status,403);
  assert.equal((await api(invitations,admin)).invitations[0].status,'expired');
  const fresh=await create();
  assert.notEqual(first.code,fresh.code);
  assert.equal(fresh.invitation.expiresAt,midnight+86400000);
  assert.equal((await register(fresh.code,'later@example.test')).status,201);
  await restart();
  assert.equal((await create()).code,fresh.code);
  assert.equal((await register(first.code,'tomorrow@example.test')).status,403);
});

test('old one-time codes never become reusable, existing accounts and grants remain',async t=>{
  const {create,register,api,admin,dataDir}=await fixture(t);
  const email='existing@example.test';
  const member=await register((await create()).code,email);
  const file=path.join(dataDir,'registration-invites.json');
  const previous=JSON.parse(readFileSync(file,'utf8')).codes[0];
  const legacyCode='ABCDEF23456789ABCDEF';
  const old={id:'unused',issuer:'owner@example.test',digest:require('node:crypto').createHash('sha256').update(legacyCode).digest('hex'),
    suffix:legacyCode.slice(-4),createdAt:previous.createdAt,expiresAt:previous.createdAt+7*86400000};
  writeFileSync(file,JSON.stringify({issuers:[email],codes:[old,{...old,id:previous.id}]}));
  assert.equal((await register(legacyCode)).status,403);
  assert.deepEqual((await api(invitations,admin)).invitations.map(r=>r.status),['expired','used']);
  assert.equal((await create(member.token)).status,201);
});

test('expired or unreadable registration records fail closed and never replace a damaged user file',async t=>{
  const {create,register,advance,dataDir,api,admin}=await fixture(t);
  const old=await create();
  advance(7*24*3600*1000);
  assert.equal((await register(old.code)).status,403);
  assert.equal((await api(invitations,admin)).invitations[0].status,'expired');
  const fresh=await create();
  const users=path.join(dataDir,'users.json');
  writeFileSync(users,'{bad file');
  assert.equal((await register(fresh.code)).status,503);
  assert.equal(readFileSync(users,'utf8'),'{bad file');
});

test('restoring the first issuer cannot reactivate a superseded daily code',async t=>{
  const {api,admin,login,create,register}=await fixture(t);
  const email='helper@example.test';
  const update=role=>api('/api/admin/accounts/batch',admin,{accounts:[{email,password:'fixture-login',role}]});
  await update('admin');
  const old=await create((await login(email)).token);
  await update('user');
  const replacement=await create();
  assert.notEqual(old.code,replacement.code);
  await update('admin');
  assert.equal((await register(old.code)).status,403);
  assert.equal((await register(replacement.code)).status,201);
  assert.equal((await api(invitations,admin)).invitations.filter(row=>row.status==='active').length,1);
});

test('a former admin session cannot grant permissions or list other people’s invitations',async t=>{
  const {api,admin,login,create,register}=await fixture(t);
  const email='former@example.test';
  const update=role=>api('/api/admin/accounts/batch',admin,{accounts:[{email,password:'fixture-login',role}]});
  assert.equal((await update('admin')).status,200);
  const former=(await login(email)).token;
  assert.equal((await register((await create()).code)).status,201);
  assert.equal((await update('user')).status,200);
  assert.equal((await api(delegates,former,{email:'new@example.test'})).status,403);
  assert.equal((await api(delegates,admin,{email})).status,200);
  const result=await api(invitations,former);
  assert.equal(result.canIssue,true);
  assert.equal(result.issuers,undefined);
  assert.equal(result.invitations.length,1);
  assert.equal(result.invitations[0].issuer,undefined);
});
