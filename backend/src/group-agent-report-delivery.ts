import {createHash,randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {ApiError,requireOk,transaction,security} from './core.js';
import {audit,has,model} from './data.js';
import {financeRight} from './finance.js';
import {contractingRight} from './contracting-access.js';
import {marketingAllowed} from './marketing.js';
import {executiveIdentity,requireExecutiveDelegation} from './group-agent-executive-policy.js';

export const schedulePrefix='group-agent-research-schedule:';
const directivePrefix='group-agent-directive:';
export function stableReportId(value:string){
 const h=createHash('sha256').update(value).digest('hex');
 return h.slice(0,8)+'-'+h.slice(8,12)+'-5'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);
}
export function scheduleIdentity(tenant:string,key:string,config:any){return config.scheduleId||stableReportId(tenant+':'+key);}
export function scheduleState(value:any,config:any,asOf=new Date(Date.now()+4*3600000).toISOString().slice(0,10)){
 if(value.state==='cancelled'||config.state==='cancelled')return 'cancelled';
 if(!value.enabled&&(value.state==='paused'||config.enabled===false))return 'paused';
 if(value.state==='expired'||(config.endOn&&(asOf>config.endOn||value.nextOn>config.endOn)))return 'expired';
 return value.enabled?'active':'paused';
}
export function reportRecipients(config:any,owner:string):string[]{
 return [...new Set<string>([...(config.recipientIds||[owner]),...(config.responsibleUserId?[config.responsibleUserId]:[])])];
}
export function reportRecipientAllowed(m:any,kind:string,ids:string[]){
 if(!has(m.actor,'view_reports')||!ids.length)return false;
 return ids.every(id=>m.state.companies.some((co:any)=>co.id===id&&co.status==='Active')&&
  (m.actor.roleId==='owner'||(m.actor.companyIds?.includes(id)&&
   (kind==='research'?marketingAllowed(m,id):kind==='collection'?
    financeRight(m,'ledger_view',id)&&financeRight(m,'ledger_report',id)&&contractingRight(m,'view',id):
    financeRight(m,'finance_view',id)&&financeRight(m,'ledger_view',id)&&financeRight(m,'finance_sensitive',id)))));
}
export async function recipientAllowed(c:any,cipher:any,ownerModel:any,userId:string,kind:string,ids:string[]){
 if(!ownerModel.state.users.some((u:any)=>u.id===userId&&u.status==='Active'))return false;
 try{return reportRecipientAllowed(await model(c,userId,cipher),kind,ids);}
 catch(e){if(e instanceof ApiError&&[401,403,404].includes(e.status))return false;throw e;}
}
export async function reportSnapshot(c:any,m:any,s:any,cipher:any,id:string){
 const row=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2',[s.tenant_id,directivePrefix+id])).rows[0];
 if(!row)return null;
 const d=cipher.open(row.value.encrypted),delivery=d.reportDelivery;
 if(!delivery||delivery.state!=='distributed'||!delivery.recipients.some((r:any)=>r.userId===m.actor.id&&r.authorized)||
  !reportRecipientAllowed(m,d.scheduleKind,d.companyIds))return null;
 return {id:d.id,companyIds:d.companyIds,companyScope:d.companyScope,kind:d.scheduleKind,scheduledFor:d.scheduledFor,
  responsible:m.actor.id===delivery.responsibleUserId,followup:delivery.followup||null,
  result:d.result,report:d.scheduleKind==='research'?{summary:d.research?.summary,findings:d.research?.findings,opportunities:d.research?.opportunities,managerReview:d.research?.managerReview}:
  {tasks:d.tasks.map((t:any)=>({companyId:t.companyId,agent:t.agent,result:t.result}))}};
}
export function deliveryPending(d:any){
 return d.reportDelivery?.state==='pending'&&((d.scheduleKind==='research'&&d.status==='review'&&d.research?.managerReview)||
  (d.scheduleKind!=='research'&&d.status==='completed'&&d.tasks.every((t:any)=>t.status==='completed')));
}
// Scheduled distribution uses only the explicitly authorizing, still-active owner, like report-jobs.ts.
// The agent itself gets no users/financial notification permissions. Every recipient is revalidated
// here and again when reading. No external transport is constructed in this module.
export async function distributeAgentReport(pool:Pool,cipher:ReturnType<typeof security>,tenantId:string,id:string){
 const claim=await transaction(pool,tenantId,executiveIdentity.manager,async c=>{
  const row=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2',[tenantId,directivePrefix+id])).rows[0];
  if(!row)return null;
  const d=cipher.open(row.value.encrypted);
  if(!deliveryPending(d))return null;
  return {ownerId:d.ownerId};
 });
 if(!claim)return;
 await transaction(pool,tenantId,claim.ownerId,async c=>{
  const row=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2 for update',[tenantId,directivePrefix+id])).rows[0];
  if(!row)return;
  const d=cipher.open(row.value.encrypted);
  if(!deliveryPending(d))return;
  const delivery=d.reportDelivery;
  const owner=await model(c,claim.ownerId,cipher);
  requireOk(owner.actor.roleId==='owner'&&d.ownerId===owner.actor.id,403,'denied');
  const ids=d.companyIds as string[],kind=d.scheduleKind;
  requireOk(reportRecipientAllowed(owner,kind,ids),403,'denied');
  await requireExecutiveDelegation(c,tenantId,ids,'manager',kind==='research'?'research_review':'plan_directive');
  await requireExecutiveDelegation(c,tenantId,ids,kind==='research'?'marketer':kind==='collection'?'collector':'auditor',
   kind==='research'?'research_draft':kind==='collection'?'collection_report':'audit_review');
  const recipients=[];
  for(const userId of reportRecipients(delivery,d.ownerId)){
   const authorized=await recipientAllowed(c,cipher,owner,userId,kind,ids);
   const prefs=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2',[tenantId,'notification-preferences:'+userId])).rows[0]?.value;
   const internal=authorized&&delivery.channels.includes('internal')&&prefs?.optionalInternal!==false;
   if(internal)await c.query("insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id) values($1,$2,$3,$4,'agent-report:available',$5,$6) on conflict(tenant_id,user_id,event_key) do nothing",
    [randomUUID(),tenantId,ids[0],userId,'agent-report:'+d.id,d.id]);
   // The WhatsApp phase owns contact consent, allow-list, template and spend validation.
   // Store one encrypted delivery intent, not a send or a claim that delivery occurred.
   recipients.push({userId,authorized,internal:internal?'available':'disabled',
    whatsapp:authorized&&delivery.channels.includes('whatsapp')?'awaiting-approved-channel':'disabled'});
  }
  delivery.recipients=recipients;
  delivery.state='distributed';
  delivery.distributedAt=new Date().toISOString();
  await c.query('update ab.settings set value=$3 where tenant_id=$1 and key=$2',[tenantId,directivePrefix+id,
   {...row.value,researchQueue:d.status,
    ...(recipients.some(r=>r.whatsapp==='awaiting-approved-channel')?{waReportDue:delivery.distributedAt}:{}),
    encrypted:cipher.seal(d)}]);
  await audit(c,tenantId,claim.ownerId,'group_agent_report_distributed','group_agent_directive',id,['recipients','responsibleUserId','channels','scopeRechecked']);
 }).catch(async error=>{
  // A permanently revoked authorization must not keep the queue busy or disclose the report.
  if(!(error instanceof ApiError)||![401,403,404].includes(error.status))throw error;
  await transaction(pool,tenantId,executiveIdentity.manager,async c=>{
   const row=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2 for update',[tenantId,directivePrefix+id])).rows[0];
   if(!row)return;const d=cipher.open(row.value.encrypted);if(!deliveryPending(d))return;
   d.reportDelivery.state='blocked';d.reportDelivery.reason='authorization-revoked';
   await c.query('update ab.settings set value=$3 where tenant_id=$1 and key=$2',[tenantId,directivePrefix+id,{...row.value,researchQueue:d.status,encrypted:cipher.seal(d)}]);
  });
 });
}

// Integration seam for #207. Only an approved communication service may supply this
// transactional adapter. It must authorize the staff contact, approved template,
// opt-in, channel activation and spend cap, and enqueue once on eventKey. No network
// request or credential is accepted here; the actual transport rechecks at dispatch.
export type ApprovedReportNoticeAdapter=(c:any,notice:{
 tenantId:string;ownerId:string;recipientId:string;companyIds:string[];
 reportId:string;eventKey:string;relativeLink:string;
})=>Promise<{queued:boolean}>;
export async function enqueueApprovedReportNotice(c:any,m:any,s:any,cipher:any,id:string,userId:string,adapter:ApprovedReportNoticeAdapter){
 requireOk(m.actor.roleId==='owner'&&m.actor.id===s.user_id&&!s.viewAs,403,'denied');
 const row=(await c.query('select value from ab.settings where tenant_id=$1 and key=$2 for update',[s.tenant_id,directivePrefix+id])).rows[0];
 requireOk(row,404,'notFound');
 const d=cipher.open(row.value.encrypted),delivery=d.reportDelivery;
 requireOk(d.ownerId===s.user_id&&delivery?.state==='distributed'&&delivery.channels.includes('whatsapp'),403,'denied');
 const recipient=delivery.recipients.find((r:any)=>r.userId===userId&&r.authorized);
 requireOk(recipient,404,'notFound');
 requireOk(await recipientAllowed(c,cipher,m,userId,d.scheduleKind,d.companyIds),403,'reportRecipientDenied');
 await requireExecutiveDelegation(c,s.tenant_id,d.companyIds,'manager',d.scheduleKind==='research'?'research_review':'plan_directive');
 if(recipient.whatsapp==='queued')return {queued:true,duplicate:true};
 requireOk(recipient.whatsapp==='awaiting-approved-channel',409,'reportChannelNotRequested');
 const eventKey='agent-report:'+id+':'+userId+':whatsapp';
 const result=await adapter(c,{tenantId:s.tenant_id,ownerId:s.user_id,recipientId:userId,companyIds:d.companyIds,
  reportId:id,eventKey,relativeLink:'/?agent-report='+id});
 if(!result.queued)return {queued:false,reason:'channel-not-approved'};
 recipient.whatsapp='queued';
 await c.query('update ab.settings set value=$3 where tenant_id=$1 and key=$2',[s.tenant_id,directivePrefix+id,{...row.value,encrypted:cipher.seal(d)}]);
 await audit(c,s.tenant_id,s.user_id,'group_agent_report_notice_queued','group_agent_directive',id,['whatsapp','recipient','approvedChannel']);
 return {queued:true,duplicate:false};
}
