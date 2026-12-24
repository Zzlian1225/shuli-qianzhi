import test from 'node:test';
import assert from 'node:assert/strict';
import { createReaderDiscussions } from '../src/reader/discussions.mjs';

const anchor = {schemaVersion:1,materialId:'example',revision:'a'.repeat(64),blockId:'b'.repeat(64),fingerprint:'c'.repeat(64),occurrences:1,offset:0,quote:'示例段落'};
const storage=()=>{const values=new Map();return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};};
const response=(value,status=200)=>({ok:status<400,status,json:async()=>value});
function setup(options={}){let session={email:'alice@example.test',token:'token'};const client=createReaderDiscussions({storage:storage(),getSession:()=>session,useApi:true,idFactory:()=>`comment-1`,...options});return {client,switchOwner:()=>{session={email:'bob@example.test',token:'other'};}};}
test('private and shared drafts belong to exact selection, version and account',()=>{
 const {client,switchOwner}=setup();assert(client.saveDraft(anchor,{body:'私稿'},'private').saved);assert.equal(client.getDraft(anchor,'public'),null);
 const selected={...anchor,selection:{start:0,end:2,text:'示例',prefix:'',suffix:'段落'}};assert(client.saveDraft(selected,{body:'选词'},'private').saved);assert.equal(client.getDraft(anchor,'private').body,'私稿');assert.equal(client.getDraft(selected,'private').body,'选词');assert.equal(client.getDraft({...anchor,revision:'d'.repeat(64)},'private'),null);
 switchOwner();assert.equal(client.getDraft(anchor,'private'),null);assert.equal(client.saveDraft(anchor,{body:'不能归给另一人'},'private').saved,false);
});
test('failed publish retains retry identity across reload without automatic send',async()=>{
 const store=storage(),sent=[];let fail=true;
 const fetch=async(url,options)=>{sent.push(JSON.parse(options.body));if(fail)throw new Error('lost response');const v=sent.at(-1);return response({comment:{...v,id:'comment-1',authorName:'内部成员',canDelete:true,createdAt:'2026-10-29'}});};
 const first=setup({storage:store,fetch}).client;await assert.rejects(first.publish({anchor,body:'共享文字'}));assert.equal(sent.length,1);
 fail=false;const next=setup({storage:store,fetch,idFactory:()=>{throw new Error('must reuse ID');}}).client;assert.equal(sent.length,1);await next.publish({anchor,body:'共享文字'});assert.equal(sent[0].id,sent[1].id);assert.equal(next.getDraft(anchor,'public'),null);
});
test('a slow publish response cannot clear later edits or another account draft',async()=>{
 let resolve;const {client,switchOwner}=setup({fetch:async(_url,opts)=>new Promise(r=>{const body=JSON.parse(opts.body);resolve=()=>r(response({comment:{...body,authorName:'内部成员',canDelete:true,createdAt:'now'}}));})});
 const pending=client.publish({anchor,body:'先发送'});await Promise.resolve();assert(client.saveDraft(anchor,{body:'继续写的新稿'},'public').saved);resolve();await pending;assert.equal(client.getDraft(anchor,'public').body,'继续写的新稿');
 const again=client.publish({anchor,body:'继续写的新稿'});await Promise.resolve();switchOwner();resolve();await assert.rejects(again);assert.equal(client.getDraft(anchor,'public'),null);
});
test('local mode never fakes shared publication and corrupt responses remain failures',async()=>{
 const local=setup({useApi:false,fetch:()=>{throw new Error('must not call');}}).client;await assert.rejects(local.publish({anchor,body:'文字'}));
 const {client}=setup({fetch:async()=>response({comment:{id:'comment-1',body:'wrong response'}})});await assert.rejects(client.publish({anchor,body:'文字'}));assert.equal(client.getDraft(anchor,'public').body,'文字');
});
test('summary/list reject malformed output and authentication failure',async()=>{
 const {client}=setup({fetch:async()=>response({groups:[{anchor,count:1}]})});assert.equal((await client.summary('example')).groups[0].count,1);
 const bad=setup({fetch:async()=>response({groups:[{anchor,count:-1}]})}).client;await assert.rejects(bad.summary('example'));
 const denied=setup({fetch:async()=>response({error:'login'},401)}).client;await assert.rejects(denied.list(anchor),error=>error.status===401);
});
test('emptying a failed publish draft does not forget an uncertain request identity',async()=>{
 const store=storage();let fail=true,calls=0;const fetch=async(_url,opts)=>{calls++;const sent=JSON.parse(opts.body);if(fail)throw new Error('lost receipt');return response({comment:{...sent,authorName:'内部成员',canDelete:true,createdAt:'now'}});};
 const {client}=setup({storage:store,fetch});await assert.rejects(client.publish({anchor,body:'原文讨论'}));client.clearDraft(anchor,'public');fail=false;
 const next=setup({storage:store,fetch,idFactory:()=>{throw new Error('uncertain request must be reused');}}).client;await next.publish({anchor,body:'原文讨论'});assert.equal(calls,2);assert.equal(next.getDraft(anchor,'public'),null);
});
test('a slow receipt preserves same-text draft addressed to a different parent',async()=>{
 let done;const {client}=setup({fetch:async(_url,opts)=>new Promise(resolve=>{const sent=JSON.parse(opts.body);done=()=>resolve(response({comment:{...sent,authorName:'同学',createdAt:'now',canDelete:true}}));})});
 const pending=client.publish({anchor,body:'同样文字',parentId:'parent-a'});await Promise.resolve();client.saveDraft(anchor,{body:'同样文字',parentId:'parent-b'},'public');done();await pending;assert.equal(client.getDraft(anchor,'public')?.parentId,'parent-b');
});
