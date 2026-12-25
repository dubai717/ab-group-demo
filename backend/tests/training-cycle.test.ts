import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {trainingOwner,trainingTenant as org,inventory} from '../src/training-cycle.js';
import {security} from '../src/core.js';
import {cleanCandidate} from '../deploy/training-copy.js';
import {approvedChain} from '../reset/schema.js';
import {businessCatalog,catalogueMigration} from '../deploy/business-centers-catalog.mjs';
import {localTestContainer,setupDatabase} from './setup.js';
import {disposeSyntheticDatabase} from './dispose-synthetic-database.js';

test('training control requires the real staging owner',()=>{
  const env={APP_ENV:'staging',PUBLIC_ORIGIN:'https://ab-group-demo.onrender.com',SUPABASE_URL:'https://gwcujfbckejzacdoobua.supabase.co'};
  const a={id:randomUUID(),roleId:'owner',status:'Active',username:'Ali'},s={user_id:a.id,tenant_id:org};
  // Neither an alias nor an owner role on a different account is sufficient.
  assert.ok(!trainingOwner(a,s,env));
  assert.ok(!trainingOwner({...a,username:'another-alias'},s,env));
  assert.ok(!trainingOwner(a,s,{...env,APP_ENV:'production'}));
  assert.ok(!trainingOwner(a,{...s,viewAs:{}},env));
  assert.ok(!trainingOwner(a,{...s,tenant_id:randomUUID()},env));
  assert.ok(!trainingOwner({...a,roleId:'employee'},s,env));
});
test('two independent cycles, source immutable, permissions and login bindings preserved',async()=>{
 const f=await setupDatabase('ab_backup_'+randomUUID().replaceAll('-',''));
 const pools=[f.admin],urls=[f.adminUrl],key=randomBytes(32).toString('base64');
 const uid=randomUUID(),co=randomUUID(),enc=security(key).seal({});
 const seed=async(db:Pool)=>{
   const client=randomUUID(),request=randomUUID();
   await db.query("insert into ab.customers(id,tenant_id,company_id,file_number,type,status,payload_cipher,created_by)values($1,$2,$3,1,'owner','Active',$4,$5)",[client,org,co,enc,uid]);
   await db.query("insert into ab.vehicle_requests(id,tenant_id,company_id,customer_id,request_number,finance_type,funding_state,payload_cipher,created_by)values($1,$2,$3,$4,1,'cash','NotRequired',$5,$6)",[request,org,co,client,enc,uid]);
   await db.query("insert into ab.vehicles(id,tenant_id,company_id,customer_id,request_id,file_number,status,payload_cipher,created_by)values(gen_random_uuid(),$1,$2,$3,$4,1,'Active',$5,$6)",[org,co,client,request,enc,uid]);
   await db.query("insert into ab.investor_profiles(id,tenant_id,payload_cipher,created_by)values(gen_random_uuid(),$1,$2,$3)",[org,enc,uid]);
 };
 try{
  for(const m of [...(await approvedChain()).slice(8),...businessCatalog(),catalogueMigration()])await f.admin.query(m.sql);
  await f.admin.query("insert into ab.organizations values($1,'Test')",[org]);
  for(let i=1;i<=5;i++){
   await f.admin.query("insert into ab.users(id,tenant_id,auth_id,auth_email,username,role_id,status)values($1,$2,gen_random_uuid(),$3,$4,$5,$6)",[i===1?uid:randomUUID(),org,'u'+i+'@example.test','synthetic'+i,i===1?'owner':'employee',i===5?'Disabled':'Active']);
  }
  for(let i=1;i<=3;i++)await f.admin.query("insert into ab.companies(id,tenant_id,data,created_by)values($1,$2,'{}',$3)",[i===1?co:randomUUID(),org,uid]);
  await f.admin.query("insert into ab.hr_employees(id,tenant_id,company_id,employee_number,state,hired_on,primary_since,payload_cipher,private_cipher,created_by,user_id)select gen_random_uuid(),tenant_id,$1,row_number()over(),'Active',current_date,current_date,$2,$2,$3,id from ab.users",[co,enc,uid]);
  await f.admin.query("insert into ab.finance_items(id,tenant_id,code,name_ar,name_en,category,payload_cipher,created_by)select gen_random_uuid(),$1,'FI-'||lpad(i::text,6,'0'),'بند','item','service',$2,$3 from generate_series(1,63)i",[org,enc,uid]);
  await f.admin.query("insert into ab.user_companies(tenant_id,user_id,company_id) values($1,$2,$3)",[org,uid,co]);
  const first=await f.runtime.connect();
  try{
   await first.query('begin');
   await first.query("select set_config('ab.tenant',$1,true),set_config('ab.actor',$2,true)",[org,uid]);
   const plan=await inventory(first,security(key));
   assert.equal(plan.rows.find(r=>r.table==='companies')?.keep,3);
  }finally{await first.query('rollback');first.release();}
  const hashes=new Set();
  for(let i=0;i<2;i++){
   const src=pools[i];await seed(src);
   const copy=await cleanCandidate(src,localTestContainer,key);
   hashes.add(copy.protectedHash);
   const url=new URL(f.adminUrl);url.pathname='/'+copy.database;
   const next=new Pool({connectionString:url.href});pools.push(next);urls.push(url.href);
   for(const t of ['customers','vehicle_requests','vehicles','investor_profiles']){
     assert.equal((await src.query('select count(*)::int n from ab.'+t)).rows[0].n,1);
     assert.equal((await next.query('select count(*)::int n from ab.'+t)).rows[0].n,0);
   }
   assert.equal((await next.query('select count(*)::int n from ab.user_companies')).rows[0].n,1);
  }
  assert.equal(hashes.size,1);
  await pools[2].query('create table ab.unknown(tenant_id uuid)');
  await pools[2].query('insert into ab.unknown values($1)',[org]);
  await assert.rejects(cleanCandidate(pools[2],localTestContainer,key),{code:'unclassifiedTrainingRows'});
 }finally{
   await f.runtime.end();
   for(const [i,pool] of pools.entries()){await pool.end();await disposeSyntheticDatabase(urls[i],new URL(urls[i]).pathname.slice(1));}
 }
});
