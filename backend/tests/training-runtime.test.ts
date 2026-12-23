import test from 'node:test';
import assert from 'node:assert/strict';
import {validateTrainingRoute,verifyTrainingRoute} from '../deploy/training-runtime.js';
import {randomUUID} from 'node:crypto';
const fixture=new URL('postgresql://aws-0-ap-south-1.pooler.supabase.com:5432/postgres');
fixture.username='ab_runtime.kjqtupegxnnvghxfonui';
fixture.password=randomUUID();
const db=fixture.href;
const env={APP_ENV:'staging',PUBLIC_ORIGIN:'https://ab-group-demo.onrender.com',SUPABASE_URL:'https://gwcujfbckejzacdoobua.supabase.co',DATABASE_URL:db};
test('allow only reviewed training DB + existing auth and document origin',()=>{
 validateTrainingRoute(env);
 validateTrainingRoute({...env,DATABASE_URL:db+'?sslmode=verify-full'});
 for(const DATABASE_URL of [db.replace('kjqtupegxnnvghxfonui','gwcujfbckejzacdoobua'),db.replace('ab_runtime','postgres'),db.replace('5432','6543'),db.replace('aws-0','other'),db+'?user=postgres',db+'?sslmode=disable',db+'?options=test',db+'?host=localhost',db+'#x','invalid'])
   assert.throws(()=>validateTrainingRoute({...env,DATABASE_URL}));
 for(const bad of [{APP_ENV:'production'},{PUBLIC_ORIGIN:'https://other.example'},{SUPABASE_URL:'https://kjqtupegxnnvghxfonui.supabase.co'},{SUPABASE_BUCKET:'other'}])
   assert.throws(()=>validateTrainingRoute({...env,...bad}));
});
test('startup uses a read-only, transaction-local actor and destroys the connection even on error',async()=>{
 for(const mode of ['clean','no-cycle','no-isolation','query-failed','rollback-failed']){
  const events:string[]=[];
  const pool:any={connect:async()=>({connection:{stream:{encrypted:true,authorized:true}},
    query:async(sql:string,args?:string[])=>{
      events.push(sql);
      if(sql.includes('row_security_active'))return {rowCount:mode==='no-isolation'?0:1};
      if(sql.includes("set_config('ab.actor'"))assert.deepEqual(args,['00000000-0000-4000-8000-000000000001']);
      if(sql.includes('hr_actor_allowed')){
        if(mode==='query-failed')throw Error('query');
        return {rowCount:mode==='no-cycle'?0:1};
      }
      if(sql==='rollback'&&mode==='rollback-failed')throw Error('rollback');
    },release:(destroy:boolean)=>events.push(destroy?'discard':'reuse')})};
  if(mode==='clean')await verifyTrainingRoute(pool);
  else await assert.rejects(verifyTrainingRoute(pool),new RegExp({'no-cycle':'TRAINING_CYCLE_NOT_VERIFIED','no-isolation':'TRAINING_ISOLATION_FAILED','query-failed':'query','rollback-failed':'rollback'}[mode]!));
  assert.equal(events[0],'begin read only');
  assert.match(events[1],/set_config\('ab.tenant',\$1,true\)/);
  if(mode!=='no-isolation')assert.match(events[3],/set_config\('ab.actor',\$1,true\)/);
  else assert.ok(!events.some(s=>s.includes("set_config('ab.actor'")));
  assert.deepEqual(events.slice(-2),['rollback','discard']);
 }
});
