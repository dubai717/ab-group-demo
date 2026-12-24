import test from 'node:test';
import assert from 'node:assert/strict';
import {checkStorage,listStatus} from './training-storage.mjs';
const key='TRAINING_IMPORT_STORAGE_SECRET',value='sb_secret_synthetic',item={key,value};
const check=(row,reply=[])=>checkStorage('synthetic',async(url,opt)=>{
 if(opt.redirect!=='error')throw Error();
 if(url==='https://api.render.com/v1/services/srv-dbkedmou01pc73de5fh0/env-vars/'+key&&opt.headers.authorization==='Bearer synthetic')return Response.json(row);
 if(url==='https://kjqtupegxnnvghxfonui.supabase.co/storage/v1/bucket'&&opt.headers.apikey===value&&!opt.headers.authorization)return reply instanceof Response?reply:Response.json(reply);
 throw Error();
});
test('single variable, training only, missing private bucket may be provisioned by runtime',async()=>{
 assert.equal(await check(item),'OK');
 assert.equal(await check(item,[{id:'ab-legacy-training-private',public:true}]),'TRAINING_BUCKET_POLICY');
 assert.equal(await check(item,new Response('',{status:403})),'TRAINING_STORAGE_HTTP_403');
});
test('refuse absent tokens, wrong variable, empty, publishable, malformed and unrelated keys',async()=>{
 assert.equal(await checkStorage(''),'RENDER_TOKEN_MISSING');
 for(const row of [{},[item],{key,value:''},{key,value:'sb_publishable_demo'},{key,value:'eyJ0.e30.sig'}])assert.notEqual(await check(row),'OK');
});
test('safe status codes distinguish authentication, authorization, absence and outages',async()=>{
 for(const status of [400,401,403,404,406,429,500])assert.equal(await checkStorage('x',async()=>new Response(value,{status})),'RENDER_ENV_HTTP_'+status);
 assert.equal(await checkStorage('x',async()=>{throw Error(value)}),'RENDER_CHECK_FAILED');
 assert.equal(await listStatus('x',async()=>new Response(value,{status:406})),406);
});
