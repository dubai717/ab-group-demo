import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {vehicleReleaseGuard,releasePlan,applyVehicleRelease} from '../deploy/vehicle-release.js';
import {vehicleFixture} from './vehicle-fixture.js';
import {vehicleBillingTick} from '../src/vehicle-jobs.js';
import {security} from '../src/core.js';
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
