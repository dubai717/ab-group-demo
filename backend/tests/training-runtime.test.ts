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
test('a TLS runtime with no imported cycle cannot start; context always rolled back',async()=>{
 for(const n of [0,1]){
  const events:string[]=[];
  const pool:any={connect:async()=>({connection:{stream:{encrypted:true,authorized:true}},query:async(sql:string)=>{events.push(sql);return {rowCount:n};},release:()=>events.push('release')})};
  if(n)await verifyTrainingRoute(pool);else await assert.rejects(verifyTrainingRoute(pool),/TRAINING_CYCLE_NOT_VERIFIED/);
  assert.deepEqual(events.slice(-2),['rollback','release']);
 }
});
