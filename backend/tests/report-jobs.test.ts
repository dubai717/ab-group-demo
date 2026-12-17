import test from 'node:test';
import assert from 'node:assert/strict';
import {businessCentersFixture} from './business-centers-fixture.js';
import {nextReportDate,executeReportSchedules} from '../src/report-jobs.js';
import {transaction,security} from '../src/core.js';
import {model} from '../src/data.js';

test('Scheduled reports recheck recipients and use existing internal notifications without duplicate delivery',async()=>{
 const f=await businessCentersFixture();try{
  await f.bill('100');const report=await f.req('POST','/api/central-reports',{title:'Synthetic scheduled invoice count',definition:{source:'invoices',columns:['number'],aggregate:'count',groupBy:[]}}),due=new Date(Date.now()+60000);
  await f.req('POST','/api/central-reports/'+report.id+'/schedules',{companyId:f.co1,frequency:'once',nextAt:due.toISOString(),recipientIds:[f.org.user]});
  const cipher=security(f.secret.key),run=()=>transaction(f.runtime,f.org.tenant,f.org.user,async c=>executeReportSchedules(c,cipher,await model(c,f.org.user,cipher),{tenant_id:f.org.tenant,user_id:f.org.user},new Date(due.getTime()+1000)));
  const result=await run();assert.equal(result.processed,1);assert.equal(result.available,1);assert.equal((await run()).processed,0);
  assert.equal((await f.admin.query('select count(*)::int n from ab.report_runs')).rows[0].n,1);const runId=(await f.admin.query('select id from ab.report_runs')).rows[0].id,view=await f.req('GET','/api/central-reports/runs/'+runId);assert.equal(view.status,'available');assert.equal(view.rows[0].count,1);const cacheBefore=(await f.admin.query('select count(*)::int n from ab.request_dedup')).rows[0].n;const exported=await f.req('POST','/api/central-reports/runs/'+runId+'/export',{format:'excel'});assert.equal((await f.admin.query('select count(*)::int n from ab.request_dedup')).rows[0].n,cacheBefore);assert.ok(exported.data.includes('count'));assert.equal((await f.admin.query('select result_cipher from ab.report_runs')).rows[0].result_cipher.includes('recordIds'),false);
  const notices=(await f.req('GET','/api/notifications')).rows;assert.equal(notices.filter((r:any)=>r.source==='report').length,1);
 }finally{await f.close();}
});

test('Monthly schedules retain the explicitly chosen UAE calendar anchor across short months',()=>{
 const january=new Date('2026-01-31T09:00:00+04:00'),february=nextReportDate(january,'monthly',31,january)!;
 assert.equal(february.toISOString(),'2026-02-28T05:00:00.000Z');assert.equal(nextReportDate(february,'monthly',31,february)!.toISOString(),'2026-03-31T05:00:00.000Z');
 assert.equal(nextReportDate(january,'once',31,january),null);
});

test('Scheduled snapshots reject revoked permissions on joined fields, not only source row IDs',async()=>{
 const f=await businessCentersFixture();try{await f.bill('100');const manager=await f.employee('general_manager');for(const action of ['ledger_view','customer_view'])await f.req('POST','/api/users/'+manager.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});const report=await f.req('POST','/api/central-reports',{title:'Scoped joined snapshot',definition:{source:'invoices',columns:['number','customerName','amount']}});await f.req('POST','/api/central-reports/'+report.id+'/shares',{userId:manager.id});const due=new Date(Date.now()+60000);await f.req('POST','/api/central-reports/'+report.id+'/schedules',{companyId:f.co1,frequency:'once',nextAt:due.toISOString(),recipientIds:[manager.id]});const cipher=security(f.secret.key);await transaction(f.runtime,f.org.tenant,f.org.user,async c=>executeReportSchedules(c,cipher,await model(c,f.org.user,cipher),{tenant_id:f.org.tenant,user_id:f.org.user},new Date(due.getTime()+1000)));const run=(await f.admin.query('select id from ab.report_runs where user_id=$1',[manager.id])).rows[0];await f.login(manager.username,manager.password);assert.ok((await f.req('GET','/api/central-reports/runs/'+run.id)).rows[0].customerName);await f.login();const grant=(await f.admin.query("select id from ab.permission_grants where user_id=$1 and permission_id='customer_view'and revoked_at is null",[manager.id])).rows[0];await f.req('POST','/api/users/'+manager.id+'/revoke',{grantId:grant.id});await f.login(manager.username,manager.password);const current=await f.req('GET','/api/central-reports/'+report.id);assert.equal(current.rows.length,1);assert.equal(current.rows[0].customerName,'');await f.req('GET','/api/central-reports/runs/'+run.id,undefined,403);
 }finally{await f.close();}
});

test('Explicit report thresholds suppress notices when unmet without pretending access failure or financial execution',async()=>{
 const f=await businessCentersFixture();try{await f.bill('100');const report=await f.req('POST','/api/central-reports',{title:'Synthetic threshold',definition:{source:'invoices',columns:['number'],aggregate:'count'}}),due=new Date(Date.now()+60000);await f.req('POST','/api/central-reports/'+report.id+'/schedules',{companyId:f.co1,frequency:'once',nextAt:due.toISOString(),recipientIds:[f.org.user],alert:{operator:'gte',threshold:'2'}});const cipher=security(f.secret.key),result=await transaction(f.runtime,f.org.tenant,f.org.user,async c=>executeReportSchedules(c,cipher,await model(c,f.org.user,cipher),{tenant_id:f.org.tenant,user_id:f.org.user},new Date(due.getTime()+1000)));assert.equal(result.available,0);assert.equal(result.denied,0);assert.equal(result.thresholdNotMet,1);assert.equal((await f.admin.query('select status from ab.report_runs')).rows[0].status,'threshold_not_met');assert.equal((await f.req('GET','/api/notifications')).rows.filter((r:any)=>r.source==='report').length,0);
 }finally{await f.close();}
});

test('Central schedules edit multiple recipients in place and recheck sharing before delivery',async()=>{
 const f=await businessCentersFixture();
 try{
  await f.bill('100');
  const manager=await f.employee('general_manager'),owner=f.org.user;
  await f.req('POST','/api/users/'+manager.id+'/grants',{action:'ledger_view',scope:{type:'company',id:f.co1},delegable:false});
  const root='/api/central-reports/',report=await f.req('POST',root.slice(0,-1),{title:'Scheduled count',definition:{source:'invoices',columns:['number'],aggregate:'count'}});
  const share=(active:boolean)=>f.req('POST',root+report.id+'/shares',{userId:manager.id,active});
  const due=new Date(Date.now()+3600000),body={companyId:f.co1,frequency:'daily',nextAt:due.toISOString(),recipientIds:[owner]};
  const schedule=await f.req('POST',root+report.id+'/schedules',body),path=root+'schedules/'+schedule.id;
  const list=async()=> (await f.req('GET',root+'schedules')).rows.find((r:any)=>r.id===schedule.id);
  await f.req('POST',path,{recipientIds:[owner,manager.id]},403);
  assert.deepEqual((await list()).recipientIds,[owner]);
  await share(true);
  await f.req('POST',root+report.id+'/schedules',{...body,companyId:f.co2,recipientIds:[manager.id]},403);
  await f.req('POST',path,{recipientIds:[owner,manager.id,manager.id]});
  assert.deepEqual((await list()).recipientIds,[owner,manager.id]);
  await f.login(manager.username,manager.password);
  assert.equal(await list(),undefined);
  await f.req('POST',path,{recipientIds:[manager.id]},403);
  await f.login();
  const cipher=security(f.secret.key);
  const run=(day:number)=>transaction(f.runtime,f.org.tenant,owner,async c=>executeReportSchedules(c,cipher,await model(c,owner,cipher),{tenant_id:f.org.tenant,user_id:owner},new Date(+due+day*86400000+1000)));
  assert.equal((await run(0)).available,2);
  assert.equal((await run(0)).processed,0);
  const notices=()=>f.admin.query("select entity_id from ab.finance_notifications where user_id=$1 and action='report:available'",[manager.id]);
  const snapshot=(await notices()).rows[0].entity_id;
  await share(false);
  assert.equal((await run(1)).denied,1);
  assert.equal((await notices()).rowCount,1);
  await f.login(manager.username,manager.password);
  await f.req('GET',root+'runs/'+snapshot,undefined,403);
  assert.equal((await f.req('GET','/api/notifications')).rows.some((r:any)=>r.entityId===snapshot),false);
  await f.login();
  await f.req('POST',path,{recipientIds:[owner]});
  assert.equal((await run(2)).available,1);
  assert.equal((await notices()).rowCount,1);
 }finally{await f.close();}
});

test('PostgreSQL calendar dates retain the same ISO day on UAE and UTC hosts', async()=>{
 const {spawnSync}=await import('node:child_process');
 for(const TZ of ['Asia/Dubai','UTC']){
  const result=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',`
   import './backend/src/core.ts';
   import {types} from 'pg';
   console.log(types.getTypeParser(types.builtins.DATE)('2027-02-01').toISOString());
   console.log(types.getTypeParser(types.builtins.TIMESTAMPTZ)('2027-02-01 00:15:00+04').toISOString());
  `],{encoding:'utf8',env:{...process.env,TZ}});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/),['2027-02-01T00:00:00.000Z','2027-01-31T20:15:00.000Z']);
 }
});
