// Runs in the pinned controller checkout with the reviewed staging policy.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnostic,insertRetained} from './training-guard.js';
import {trainingTenant} from '../src/training-cycle.js';

test('only the catalogue insert receives transaction-local scope',async()=>{
  const calls:string[]=[];
  const db:any={query:async(sql:string,args?:unknown[])=>{
    if(sql.startsWith('select id')){
      assert.equal(args?.[0],trainingTenant);
      assert.match(String(args?.[1]),/^[a-f0-9]{64}$/);
      assert.doesNotMatch(sql,/username/);
      assert.match(sql,/role_id='owner' and status='Active'/);
      assert.match(sql,/tenant_id::text.*id::text/);
      return {rowCount:1,rows:[{id:'synthetic-owner'}]};
    }
    if(sql.startsWith('select ab.tenant'))return {rows:[{ok:true}]};
    if(sql.startsWith('insert'))calls.push('insert');
    else if(sql.includes("set_config('ab.tenant',$1,true)")){
      assert.deepEqual(args,[trainingTenant,'synthetic-owner']);calls.push('set');
    }else if(sql.includes("set_config('ab.actor','',true)"))calls.push('clear');
    else assert.fail();
  }};
  await insertRetained(db,'finance_items','id','[]');
  await insertRetained(db,'companies','id','[]');
  assert.deepEqual(calls,['set','insert','clear','insert']);
});
test('no owner, no insert. Diagnostics never forward supplied details',async()=>{
  let n=0;
  const db:any={query:async()=>{n++;return {rowCount:0};}};
  await assert.rejects(insertRetained(db,'finance_items','id','[]'));
  assert.equal(n,1);
  assert.equal(diagnostic({code:'42501',detail:'private'}),'42501');
  assert.equal(diagnostic({code:'private',message:'private'}),'CHECK_FAILED');
});
