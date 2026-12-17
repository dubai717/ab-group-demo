import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {model} from '../src/data.js';
import {businessCentersFixture} from './business-centers-fixture.js';
import {security,transaction} from '../src/core.js';
import {enqueueScheduledResearch,runResearchJob} from '../src/group-agent-research-jobs.js';
import {scheduleState,stableReportId,enqueueApprovedReportNotice} from '../src/group-agent-report-delivery.js';

test('schedule state and occurrence identities remain distinct and stable',()=>{
 assert.equal(scheduleState({enabled:true,nextOn:'2026-01-02'},{enabled:true,endOn:'2026-01-01'},'2026-01-01'),'expired');
 assert.equal(scheduleState({enabled:false,state:'paused'},{enabled:false,endOn:'2026-01-01'},'2026-01-02'),'paused');
 assert.equal(scheduleState({enabled:false,state:'cancelled'},{enabled:false},'2026-01-02'),'cancelled');
 assert.equal(stableReportId('tenant:schedule:date'),stableReportId('tenant:schedule:date'));
 assert.notEqual(stableReportId('tenant:schedule:date'),stableReportId('other:schedule:date'));
});

test('scheduled reports distribute once to authorized people, support editable responsibility and Manager proposals',async()=>{
 const f=await businessCentersFixture(),oldFetch=globalThis.fetch;
 const env={OPENAI_API_KEY:'synthetic',AB_AGENTS_OPENAI_MODEL:'synthetic',AB_AGENTS_PRICED_MODEL:'synthetic',AB_AGENTS_INPUT_USD_PER_MILLION:'1',AB_AGENTS_OUTPUT_USD_PER_MILLION:'2'};
 const original=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
 try{
  Object.assign(process.env,env);
  await f.admin.query(await readFile('supabase/proposed/034_group_agent_research_jobs.sql','utf8'));
  const path='/api/group-agents',schedulePath=path+'/research-schedules',cipher=security(f.secret.key);
  const manager=await f.employee('general_manager'),other=await f.employee();
  const managerPolicy={enabled:true,companyIds:[f.co1,f.co2],actions:['research_review','plan_directive'],monthlyBudgetMicros:950000};
  await f.req('POST',path+'/policies/manager',managerPolicy);
  await f.req('POST',path+'/policies/marketer',{enabled:true,companyIds:[f.co1,f.co2],actions:['research_draft'],monthlyBudgetMicros:950000});
  const scheduleId=randomUUID(),base={scheduleId,kind:'research',enabled:true,companyId:f.co1,frequency:'weekly',firstOn:'2026-01-01',at:'08:30',text:'Synthetic report',sources:[],recipientIds:[manager.id,manager.id,f.org.user],responsibleUserId:manager.id,channels:['internal','whatsapp']};
  await f.req('POST',schedulePath,{...base,recipientIds:[other.id]},403);
  await f.req('POST',schedulePath,{...base,companyId:f.co2},403);
  const saved=await f.req('POST',schedulePath,base);
  assert.equal(saved.recipientIds.length,2);
  const changed=await f.req('POST',schedulePath,{...base,at:'09:00',frequency:'daily'});
  assert.equal(changed.scheduleId,saved.scheduleId);assert.equal(changed.nextAt,'2026-01-01T05:00:00.000Z');
  assert.equal((await f.req('GET',schedulePath)).length,1);
  const key='group-agent-research-schedule:'+scheduleId;
  let mode='research',calls=0;
  globalThis.fetch=async(request,options)=>{
   if(String(request)!=='https://api.openai.com/v1/chat/completions')return oldFetch(request,options);
   calls++;
   const body=JSON.parse(String(options?.body));
   const plan=mode==='schedule'?{understanding:'Pause schedule',question:null,action:'pause',targetId:scheduleId,changes:{}}:
    body.messages[0].content.startsWith('You are AB Group manager')?{summary:'Manager review',opinions:[]}:{summary:'Synthetic report',findings:[],opportunities:[]};
   return Response.json({choices:[{message:{content:JSON.stringify(plan)}}]});
  };
  await Promise.all([enqueueScheduledResearch(f.runtime,cipher,f.org.tenant,key),enqueueScheduledResearch(f.runtime,cipher,f.org.tenant,key)]);
  const record=(await f.req('GET',schedulePath))[0],runId=record.lastRun.id;
  await runResearchJob(f.runtime,cipher,f.org.tenant,runId);await runResearchJob(f.runtime,cipher,f.org.tenant,runId);
  await runResearchJob(f.runtime,cipher,f.org.tenant,runId);
  assert.equal(calls,2);
  const notices=await f.admin.query("select user_id from ab.finance_notifications where tenant_id=$1 and action='agent-report:available' and entity_id=$2",[f.org.tenant,runId]);
  assert.equal(notices.rowCount,2);
  const run=await f.req('GET',path+'/'+runId);
  assert.equal(run.reportDelivery.state,'distributed');
  assert(run.reportDelivery.recipients.every((r:any)=>r.whatsapp==='awaiting-approved-channel'));
  let queued=0;
  const queue=(approved:boolean)=>transaction(f.runtime,f.org.tenant,f.org.user,async c=>enqueueApprovedReportNotice(c,await model(c,f.org.user,cipher),{tenant_id:f.org.tenant,user_id:f.org.user},cipher,runId,manager.id,async(_c,n)=>{
   assert.equal(n.relativeLink,'/?agent-report='+runId);assert(!('report' in n));
   if(approved)queued++;return {queued:approved};
  }));
  assert.equal((await queue(false)).queued,false);
  assert.equal((await queue(true)).queued,true);
  assert.equal((await queue(true)).duplicate,true);assert.equal(queued,1);
  await f.login(manager.username,manager.password);
  assert.equal((await f.req('GET',path+'/received-reports/'+runId)).responsible,true);
  assert.equal((await f.req('GET','/api/notifications')).rows.filter((r:any)=>r.entityId===runId).length,1);
  const update={operationId:randomUUID(),state:'completed',note:'Reviewed'};
  assert.deepEqual(await f.req('POST',path+'/received-reports/'+runId+'/followup',update),await f.req('POST',path+'/received-reports/'+runId+'/followup',update));
  await f.req('POST',schedulePath,base,403);
  await f.login(other.username,other.password);
  await f.req('GET',path+'/received-reports/'+runId,undefined,404);
  await f.login();
  await f.admin.query("update ab.user_companies set active=false where user_id=$1",[manager.id]);
  await f.login(manager.username,manager.password);
  await f.req('GET',path+'/received-reports/'+runId,undefined,404);
  assert.equal((await f.req('GET','/api/notifications')).rows.some((r:any)=>r.entityId===runId),false);
  await f.login();
  // The archived recipient can no longer receive a future report nor be selected.
  await f.req('POST',schedulePath,{...base,at:'10:00'},403);
  await f.req('POST',schedulePath,{...base,recipientIds:[f.org.user],responsibleUserId:null});
  mode='schedule';
  await f.req('POST',path+'/policies/manager',{...managerPolicy,monthlyBudgetMicros:0});
  const blocked=await f.req('POST',path,{operationId:randomUUID(),mode:'schedule',companyIds:[f.co1],text:'أوقف التقرير الدوري'});
  await runResearchJob(f.runtime,cipher,f.org.tenant,blocked.id);
  assert.equal((await f.req('GET',path+'/'+blocked.id)).providerFailure,'agentBudgetExceeded');
  assert.equal(calls,2);
  await f.req('POST',path+'/policies/manager',managerPolicy);
  const command=await f.req('POST',path,{operationId:randomUUID(),mode:'schedule',companyIds:[f.co1],text:'أوقف التقرير الدوري'});
  await runResearchJob(f.runtime,cipher,f.org.tenant,command.id);
  assert.equal((await f.req('GET',path+'/'+command.id)).status,'review');
  assert.equal((await f.req('GET',schedulePath))[0].enabled,true);
  const confirmed=await f.req('POST',path+'/'+command.id+'/schedule-confirm',{confirm:true});
  assert.equal(confirmed.scheduleSaved.state,'paused');
  assert.equal((await f.req('POST',path+'/'+command.id+'/schedule-confirm',{confirm:true})).scheduleSaved.revision,confirmed.scheduleSaved.revision);
  assert.equal((await f.req('GET',schedulePath)).length,1);
  const cancelled=await f.req('POST',schedulePath,{...base,enabled:false,state:'cancelled',recipientIds:[f.org.user],responsibleUserId:null});
  assert.equal(cancelled.state,'cancelled');
  await f.req('POST',schedulePath,{...base,recipientIds:[f.org.user],responsibleUserId:null},409);
 }finally{
  globalThis.fetch=oldFetch;for(const [k,v] of Object.entries(original)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await f.close();
 }
});
