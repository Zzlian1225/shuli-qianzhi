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
  let app, server, base, now = Date.now();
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
    assert.equal(result.status,201);
    assert.match(result.code,/^[A-Z0-9-]{19,}$/);
    return result;
  };
  const register=(inviteCode,email='new@example.test',extra={})=>api('/api/auth/register',null,{email,password:'fixture-login',inviteCode,...extra});
  return {dataDir,admin,api,login,create,register,advance:ms=>{now+=ms;},restart:async()=>{await stop();await start();}};
}

test('one use only, ordinary role only, no plaintext code in lists or on disk, survives restart',async t=>{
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
  assert.equal(list.invitations[0].status,'used');
  for(const text of [JSON.stringify(list),...['users','registration-invites'].map(name=>readFileSync(path.join(dataDir,name+'.json'),'utf8'))]){
    assert.ok(!text.includes(code)&&!text.includes(code.replaceAll('-',''))&&!text.includes('fixture-login'));
  }
  await restart();
  assert.equal((await register(code,'other@example.test')).status,403);
  const fresh=await create();
  assert.equal((await register(fresh.code,'NEW@EXAMPLE.TEST')).status,409);
  assert.equal((await register(fresh.code,'other@example.test')).status,201);
});

test('a delegated issuer cannot see or revoke other codes, revocation cancels unused codes without deleting members',async t=>{
  const {api,admin,create,register}=await fixture(t);
  const address={email:'friend@example.test'};
  assert.equal((await api(delegates,admin,address)).status,404);
  const member=await register((await create()).code,address.email);
  assert.equal((await api(delegates,admin,address)).status,200);
  assert.equal((await api(invitations,member.token)).canIssue,true);
  const mine=await create(member.token), other=await create();
  assert.equal((await api(invitations,member.token)).invitations.length,1);
  assert.equal((await api(invitations+'/'+other.invitation.id,member.token,null,'DELETE')).status,404);
  assert.equal((await api('/api/admin/accounts/batch',member.token,{accounts:[]})).status,403);
  assert.equal((await api(delegates,member.token,address)).status,403);
  assert.equal((await api(invitations+'/'+mine.invitation.id,member.token,null,'DELETE')).status,200);
  assert.equal((await register(mine.code)).status,403);
  const pending=await create(member.token);
  const joined=await register((await create(member.token)).code);
  assert.equal(joined.status,201);
  assert.equal((await api(delegates,admin,address,'DELETE')).status,200);
  assert.equal((await api(invitations,member.token,{})).status,403);
  assert.equal((await api('/api/auth/me',joined.token)).status,200);
  assert.equal((await api(delegates,admin,address)).status,200);
  assert.equal((await register(pending.code,'after@example.test')).status,403);
  assert.equal((await register(other.code,'after@example.test')).status,201);
});

test('parallel submissions cannot redeem a code twice, overwrite other members, or consume a second code for an existing email',async t=>{
  const {create,register,login,api,admin}=await fixture(t);
  const {code}=await create();
  const results=await Promise.all(['a','b','c'].map(name=>register(code,name+'@example.test')));
  assert.deepEqual(results.map(x=>x.status).sort(),[201,403,403]);
  const pair=await Promise.all([create(),create()]);
  const same=await Promise.all(pair.map(x=>register(x.code,'same@example.test')));
  assert.deepEqual(same.map(x=>x.status).sort(),[201,409]);
  const good=pair[same.findIndex(x=>x.status===409)];
  const batch=api('/api/admin/accounts/batch',admin,{accounts:['x','y','z'].map(name=>({email:name+'@example.test',password:'fixture-login'}))});
  assert.equal((await register(good.code,'kept@example.test')).status,201);
  assert.equal((await batch).status,200);
  assert.equal((await login('kept@example.test')).status,200);
  assert.equal((await register(good.code,'late@example.test')).status,403);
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
  assert.deepEqual(result.invitations,[]);
});
