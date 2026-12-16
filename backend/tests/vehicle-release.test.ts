import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {vehicleReleaseGuard,releasePlan,applyVehicleRelease} from '../deploy/vehicle-release.js';
import {vehicleFixture} from './vehicle-fixture.js';
import {issue} from '../src/vehicle-domain.js';
import {vehicleBillingTick} from '../src/vehicle-jobs.js';
import {security,transaction} from '../src/core.js';
const proof=()=>({format:'AB-VEHICLE-RESTORE-PROOF-1',restoreVerified:true,encryptedObjectsVerified:true,snapshotId:'synthetic-fixture-only',archiveSha256:'a'.repeat(64),createdAt:new Date().toISOString()});
test('unapproved release stops before credentials/network and never echoes a secret canary',async()=>{assert.throws(()=>vehicleReleaseGuard({MIGRATION_DATABASE_URL:'postgres://CANARY_DO_NOT_PRINT@invalid/postgres'}),/approved/);const r=spawnSync(process.execPath,['--import','tsx','backend/deploy/vehicle-release.ts'],{env:{...process.env,GITHUB_ACTIONS:'false',MIGRATION_DATABASE_URL:'postgres://CANARY_DO_NOT_PRINT@invalid/postgres'},encoding:'utf8'});assert.notEqual(r.status,0);assert((r.stdout+r.stderr).includes('STOP:'));assert(!(r.stdout+r.stderr).includes('CANARY_DO_NOT_PRINT'));await assert.rejects(()=>applyVehicleRelease({connect:()=>{throw Error('must not connect');}}as any,{...proof(),createdAt:'invalid'}),/proof/);});
test('reviewed release applies once in order, preserves eight-migration data and roles, and validates a retry without reapplying',async()=>{const f=await vehicleFixture(false);try{const before=(await f.admin.query('select id,data from ab.companies order by id')).rows,roles=(await f.admin.query('select * from ab.role_permissions order by role_id,permission_id')).rows;const plan=await releasePlan();assert.equal(plan.migrations.length,3);assert(plan.rlsTables.includes('vehicle_invoices'));assert.equal((await applyVehicleRelease(f.admin,proof())).applied,3);assert.equal((await applyVehicleRelease(f.admin,proof())).applied,0);assert.equal(Number((await f.admin.query('select count(*) n from public.ab_schema_migrations')).rows[0].n),11);assert.deepEqual((await f.admin.query('select id,data from ab.companies order by id')).rows,before);assert.deepEqual((await f.admin.query('select * from ab.role_permissions order by role_id,permission_id')).rows,roles);assert.equal((await f.req('GET','/api/vehicles/capabilities')).available,true);}finally{await f.close();}});
test('same-service billing worker runs only for explicitly enabled companies, records service audit and is idempotent in December',async(t)=>{const f=await vehicleFixture();try{const r=await f.request({financeType:'cash',expectedFunding:'0'}),v=await f.register(r.id);
 // Use November for initial billing so the December rollover cannot affect fixture setup.
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-28T08:00:00Z')});
 await f.contract(v.id,{principal:'0',total:'0',startOn:'2027-01-01',serviceMonthly:'10'});assert.equal((await vehicleBillingTick(f.runtime,security(f.secret.key),'2026-12-01')).issued,0);await f.req('POST','/api/vehicle-configuration',{companyId:f.co1,graceDays:45,expiryDays:30,recoveryDays:10,automaticBilling:true});assert.equal((await vehicleBillingTick(f.runtime,security(f.secret.key),'2026-12-01')).issued,0);assert.equal((await vehicleBillingTick(f.runtime,security(f.secret.key),'2027-01-01')).issued,1);assert.equal((await vehicleBillingTick(f.runtime,security(f.secret.key),'2027-01-15')).issued,0);assert.equal(Number((await f.admin.query("select count(*) n from ab.audit_events where action='vehicle_recurring_billing' and actor_type='service'")).rows[0].n),1);}finally{await f.close();}});

test('automatic billing respects the approved day, activation boundary and vehicle status',async t=>{
 const f=await vehicleFixture();
 try{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-16T08:00:00Z')});
  const vehicles=[];
  const run=(date:string)=>vehicleBillingTick(f.runtime,security(f.secret.key),date);
  const configure=(automaticBilling:boolean)=>f.req('POST','/api/vehicle-configuration',{companyId:f.co1,graceDays:45,expiryDays:30,recoveryDays:10,automaticBilling});
  for(const day of ['01','15','28']){
   const request=await f.request(),v=await f.register(request.id);
   await f.fund(request.id);
   await f.contract(v.id,{startOn:'2027-02-'+day,serviceMonthly:'300'});
   vehicles.push(v.id);
   const profile=await f.read(v.id);
   assert.deepEqual(profile.invoices.map((i:any)=>i.dueOn),['02','03','04'].map(m=>'2027-'+m+'-'+day));
   assert.equal(profile.serviceProjection.forecast[0].dueOn,'2027-02-'+day);
  }
  await configure(true);
  for(const date of ['2027-01-31','2027-02-01','2027-02-14','2027-02-15','2027-02-27','2027-02-28']){
   const expected=['01','15','28'].includes(date.slice(-2))?1:0;
   assert.equal((await run(date)).issued,expected);
   assert.equal((await run(date)).issued,0);
  }
  for(const [index,id] of vehicles.entries()){
   const fees=(await f.read(id)).invoices.filter((i:any)=>i.kind==='service');
   assert.equal(fees.length,1);
   assert.equal(fees[0].dueOn,'2027-02-'+['01','15','28'][index]);
   await f.req('POST','/api/vehicles/'+id+'/allocate',{invoiceId:fees[0].id,operationId:crypto.randomUUID(),amount:'1'},409);
  }
  assert.equal((await run('2027-05-28')).issued,3);
  await configure(false);
  t.mock.timers.setTime(Date.parse('2027-06-16T08:00:00Z'));
  await configure(true);
  assert.equal((await run('2027-06-16')).issued,0);
  assert.equal((await run('2027-06-28')).issued,1);
  await f.admin.query("update ab.vehicles set status='Terminated' where company_id=$1",[f.co1]);
  assert.equal((await run('2027-07-28')).issued,0);
 }finally{await f.close();}
});

test('mid-month activation and reactivation keep each circular on its original day, with no catch-up',async t=>{
 const f=await vehicleFixture();
 try{
  const request=await f.request({financeType:'cash',expectedFunding:'0'});
  const vehicle=await f.register(request.id);
  const cipher=security(f.secret.key);
  const input={companyId:f.co1,title:'Synthetic circular',description:'Synthetic notice',
   effectiveOn:'2026-12-01',types:[],required:true,monthlyFee:'5',
   legalBasis:'Test clause',notificationEvidence:'Test notice',requiresFile:false,responsibleId:f.org.user};
  const first=await f.req('POST','/api/vehicle-circulars',{...input,feeStart:'2027-01-01'});
  // Exercise previously stored anchors without relaxing the authoring policy.
  const historical=async(day:string)=>{
   const terms={...input,feeStart:'2027-01-'+day};
   return (await f.admin.query(`insert into ab.vehicle_circulars
    (id,tenant_id,company_id,payload_cipher,effective_on,created_by)
    values(gen_random_uuid(),$1,$2,$3,$4,$5) returning id`,
    [f.org.tenant,f.co1,cipher.seal(terms),input.effectiveOn,f.org.user])).rows[0];
  };
  const middle=await historical('15'),late=await historical('28'),end=await historical('31');
  const configure=(automaticBilling:boolean)=>f.req('POST','/api/vehicle-configuration',
   {companyId:f.co1,graceDays:45,expiryDays:30,recoveryDays:10,automaticBilling});
  const run=(day:string)=>vehicleBillingTick(f.runtime,cipher,day);
  const manual=()=>f.req('POST','/api/vehicle-billing/run',{companyId:f.co1});
  const dates=async(id:string)=>(await f.admin.query(`select due_on::text as day from ab.vehicle_invoices
    where vehicle_id=$1 and kind='circular' and source_key like $2 order by due_on`,
    [vehicle.id,'circular:'+id+':%'])).rows.map((r:any)=>r.day);
  t.mock.timers.enable({apis:['Date'],now:new Date('2027-02-16T08:00:00Z')});
  assert.equal((await run('2027-02-15')).issued,0);
  await configure(true);
  assert.equal((await run('2027-02-15')).issued,0);
  assert.equal((await run('2027-02-16')).issued,0);
  assert.equal((await manual()).issued,0);
  assert.equal((await run('2027-02-27')).issued,0);
  t.mock.timers.setTime(Date.parse('2027-02-28T08:00:00Z'));
  const race=await Promise.all([run('2027-02-28'),manual()]);
  assert.equal(race[0].issued+race[1].issued,2);
  assert.equal((await run('2027-02-28')).issued,0);
  assert.equal((await run('2027-03-01')).issued,1);
  assert.equal((await run('2027-03-15')).issued,1);
  assert.equal((await run('2027-03-28')).issued,1);
  assert.equal((await run('2027-03-31')).issued,1);
  t.mock.timers.setTime(Date.parse('2027-04-01T08:00:00Z'));
  await configure(false);
  assert.equal((await run('2027-04-15')).issued,0);
  t.mock.timers.setTime(Date.parse('2027-05-16T08:00:00Z'));
  await configure(true);
  assert.equal((await run('2027-05-16')).issued,0);
  assert.equal((await manual()).issued,0);
  assert.equal((await run('2027-05-28')).issued,1);
  assert.equal((await run('2027-05-31')).issued,1);
  assert.equal((await run('2027-06-01')).issued,1);
  assert.equal((await run('2027-06-15')).issued,1);
  assert.deepEqual(await dates(first.id),['2027-03-01','2027-06-01']);
  assert.deepEqual(await dates(middle.id),['2027-03-15','2027-06-15']);
  assert.deepEqual(await dates(late.id),['2027-02-28','2027-03-28','2027-05-28']);
  assert.deepEqual(await dates(end.id),['2027-02-28','2027-03-31','2027-05-31']);
  // Simulate an old June charge carrying the wrong day. Never issue a second
  // invoice or rewrite the first, even if its original anchor is reached.
  const prior=await transaction(f.runtime,f.org.tenant,f.org.user,async c=>{
   const row=(await c.query('select * from ab.vehicles where id=$1',[vehicle.id])).rows[0];
   return issue(c,cipher,{tenant_id:f.org.tenant,user_id:f.org.user},row,'circular',
    'circular:'+late.id+':2027-06-16','2027-06-16','5',{circularId:late.id,legalBasis:input.legalBasis});
  });
  assert.equal((await run('2027-06-28')).issued,0);
  assert.deepEqual(await dates(late.id),['2027-02-28','2027-03-28','2027-05-28','2027-06-16']);
  assert.equal((await f.admin.query('select amount::text from ab.vehicle_invoices where id=$1',[prior])).rows[0].amount,'5.000');
  await configure(false);
  t.mock.timers.setTime(Date.parse('2027-07-15T08:00:00Z'));
  await configure(true);
  assert.equal((await run('2027-07-15')).issued,1);
  assert.equal((await manual()).issued,0);
  assert.deepEqual(await dates(middle.id),['2027-03-15','2027-06-15','2027-07-15']);
 }finally{await f.close()}
});
