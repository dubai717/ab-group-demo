import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makePlan,ProviderFailure} from '../src/group-agent-provider.js';

test('provider diagnostics classify failures without exposing text or credentials', async t=>{
 const key=process.env.OPENAI_API_KEY,model=process.env.AB_AGENTS_OPENAI_MODEL;
 const canary='synthetic-secret-canary';
 process.env.OPENAI_API_KEY=canary;
 process.env.AB_AGENTS_OPENAI_MODEL='synthetic';
 t.after(()=>{
  if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;
  if(model===undefined)delete process.env.AB_AGENTS_OPENAI_MODEL;else process.env.AB_AGENTS_OPENAI_MODEL=model;
 });
 const call=(ms?:number)=>makePlan([{author:'owner',text:canary}],null,[],ms);
 const envelope=(content:string,reason='stop')=>Response.json({choices:[{message:{content},finish_reason:reason}]});
 const cases=[
  ['http_rejected',()=>new Response(canary,{status:429})],
  ['response_json',()=>new Response(canary)],
  ['completion_missing',()=>Response.json({choices:[]})],
  ['completion_incomplete',()=>envelope('{}','length')],
  ['plan_json',()=>envelope(canary)],
  ['plan_schema',()=>envelope(JSON.stringify({understanding:canary}))],
 ] as const;
 for(const [kind,response] of cases){
  const mocked=t.mock.method(globalThis,'fetch',async()=>response());
  await assert.rejects(call(),(error:unknown)=>{
   assert(error instanceof ProviderFailure);
   assert.equal(error.diagnostic.kind,kind);
   assert(!JSON.stringify(error.diagnostic).includes(canary));
   return true;
  });
  mocked.mock.restore();
 }
 const timeout=t.mock.method(globalThis,'fetch',async (_input:unknown,init:RequestInit)=>{
  const signal=init.signal!;
  return new Promise((_resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('expected abort')),100);
   signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});
  });
 });
 await assert.rejects(call(5),(error:unknown)=>error instanceof ProviderFailure&&error.diagnostic.kind==='timeout');
 timeout.mock.restore();
 const success=t.mock.method(globalThis,'fetch',async()=>envelope('{"understanding":"ok","question":null,"tasks":[]}'));
 assert.equal((await call())?.plan.understanding,'ok');
 success.mock.restore();
});
