import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deploymentId,verifier,submit} from './render-verification.mjs';
const sha='a'.repeat(40),id='dep-1234567890abcdef',old='dep-abcdef1234567890';
const live={id,commit:{id:sha},status:'live',finishedAt:'2026-12-23T10:00:00Z'};
const response=data=>({status:200,json:async()=>data});
const fake=(deploy,newest=id)=>verifier('synthetic',async(url,opts)=>{
  assert.equal(opts.redirect,'error');
  if(url.endsWith('?limit=1'))return response([{deploy:{id:newest}}]);
  assert.ok(url.endsWith('/'+id));return response(deploy);
});
test('hook has to supply a new deployment even for the same commit',async()=>{
  for(const args of [[202,{id}],[200,{}],[200,{deploy:{id:old}}],[200,{id:'../path'}]])
    assert.throws(()=>deploymentId(...args,old));
  const url=new URL('https://api.render.com/deploy/srv-dbkedmou01pc73de5fh0');
  assert.equal(await submit(url,sha,fake(live,old),async(u,opts)=>{
    assert.equal(u.searchParams.get('ref'),sha);assert.equal(opts.method,'POST');
    return response({deploy:{id}});
  }),id);
});
test('old live instance cannot mask failure, pending or superseded deployment',async()=>{
  for(const status of ['update_failed','build_failed','canceled','deactivated','unexpected'])
    await assert.rejects(fake({...live,status},old).live(id,sha),/NOT_LIVE/);
  assert.equal(await fake({...live,status:'update_in_progress'},old).live(id,sha),false);
  await assert.rejects(fake(live,old).live(id,sha),/SUPERSEDED/);
  await assert.rejects(fake({...live,id:old}).live(id,sha),/WRONG_DEPLOY/);
  await assert.rejects(fake(live).live(id,'b'.repeat(40)),/WRONG_DEPLOY/);
  await assert.rejects(fake({...live,finishedAt:null}).live(id,sha),/NOT_LIVE/);
  assert.equal(await fake(live).live(id,sha),true);
});
test('missing key or denied read never triggers a release',async()=>{
  assert.throws(()=>verifier(''));
  const v=verifier('test',async()=>({status:403}));
  let sent=false;
  await assert.rejects(submit(new URL('https://api.render.com/deploy/srv-dbkedmou01pc73de5fh0'),sha,v,async()=>{sent=true;}));
  assert.equal(sent,false);
});
