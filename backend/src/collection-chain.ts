import {randomUUID} from 'node:crypto';
import {requireOk} from './core.js';
import {makeTask,taskEvent,notice} from './personnel-domain.js';
export const contactResults=[{id:'off',nameAr:'مغلق',nameEn:'Switched off',minutes:60,color:'closed'},{id:'busy',nameAr:'مشغول',nameEn:'Busy',minutes:30,color:'busy'},{id:'no_answer',nameAr:'لا يرد',nameEn:'No answer',minutes:30,color:'unanswered'},{id:'answered',nameAr:'رد',nameEn:'Answered',minutes:null,color:'answered'}];
// Runs inside the original attempt endpoint's locked database transaction.
export async function recordChain(c:any,m:any,s:any,cipher:any,t:any,i:any,d:any,supplemental=false){
 const outcome=contactResults.find(o=>o.id===d.outcome);requireOk(outcome,422,'invalidOutcome');
 requireOk(d.outcome!=='answered'||d.note?.trim(),422,'callNoteRequired');
 const now=new Date();let due=supplemental?null:outcome!.minutes?new Date(now.getTime()+outcome!.minutes*60000):d.nextAt?new Date(d.nextAt):null;
 if(BigInt(i.legalOutstanding.replace('.',''))<=0n)due=null;requireOk(d.outcome==='answered'||!d.nextAt,422,'outcomeScheduleFixed');
 requireOk(!due||due>now,422,'followupMustBeFuture');
 requireOk(!due||d.outcome!=='answered'||['payment','call','visit'].includes(d.followupType),422,'followupTypeRequired');
 requireOk(!d.followupType||due,422,'followupRequired');
 const schedule=(await c.query('select value from ab.settings where key=$1',['personnel:'+t.company_id])).rows[0]?.value;if(due&&schedule?.cipher){const cfg=cipher.open(schedule.cipher);if(Array.isArray(cfg.workdays)&&cfg.workdays.length){let n=0;while(n++<366){const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(due);if(cfg.workdays.includes(new Date(day+'T00:00:00Z').getUTCDay())&&!(cfg.holidays||[]).includes(day))break;due=new Date(due.getTime()+86400000);}requireOk(n<366,422,'workScheduleUnavailable');}}const previous=cipher.open(t.payload_cipher),attemptId=randomUUID();requireOk(!d.appointmentMissed||(previous.followupType==='payment'&&previous.dueAt&&new Date(previous.dueAt)<=now&&!d.receiptId),422,'paymentAppointmentNotDue');let next:any=null;
 const grouped=t.source_type==='collection_account';
 if(due&&!grouped){next=await makeTask(c,cipher,s,{companyId:t.company_id,employeeId:t.employee_id,sourceType:'collection_invoice',sourceId:i.id,sourceKey:'collection:next:'+t.id,dueOn:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(due),title:(d.followupType==='payment'?'متابعة تسليم المبلغ / Payment appointment':d.followupType==='visit'?'زيارة أو مقابلة / Visit':'إعادة الاتصال / Call again')+' #'+i.invoiceNumber,expectedResult:'Record actual follow-up; only approved financial records settle the invoice',details:{invoiceId:i.id,customerId:i.customer_id,vehicleId:i.vehicle_id,chainVersion:2,rootTaskId:previous.rootTaskId||t.id,previousTaskId:t.id,previousAttemptId:attemptId,dueAt:due.toISOString(),followupType:d.followupType||'call',lastOutcome:d.outcome,lastNote:d.note||''}});}
 await c.query(`insert into ab.collection_attempts(id,tenant_id,company_id,customer_id,vehicle_id,invoice_id,task_id,outcome,next_at,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[attemptId,s.tenant_id,t.company_id,i.customer_id,i.vehicle_id,i.id,t.id,d.outcome,due,cipher.seal({note:d.note||'',scheduledAt:previous.dueAt||null,phoneId:d.phoneId,outcomeSnapshot:outcome,outstandingSnapshot:i.legalOutstanding,currency:i.currency,chainVersion:2,followupType:d.followupType||null,receiptId:d.receiptId||null,actionKind:d.receiptId?'payment':'contact',supplemental,appointmentMissed:d.appointmentMissed===true,nextTaskId:next?.id||null,previousTaskId:previous.previousTaskId||null}),s.user_id]);
 if(grouped){
  if(supplemental){
   await c.query('update ab.tasks set revision=revision+1,payload_cipher=$2 where id=$1',
    [t.id,cipher.seal({...previous,lastOutcome:d.outcome,lastNote:d.note||''})]);
   await taskEvent(c,cipher,s,t.id,'collection_attempt_recorded',{attemptId,outcome:d.outcome,supplemental:true});
   return {id:attemptId,saved:true,taskClosed:false,nextAt:previous.dueAt||null,financialBalanceChanged:false};
  }
  const dueOn=due?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(due):null;
  await c.query('update ab.tasks set due_on=coalesce($2::date,due_on),revision=revision+1,payload_cipher=$3 where id=$1',
   [t.id,dueOn,cipher.seal({...previous,dueAt:due?.toISOString()||null,lastOutcome:d.outcome,lastNote:d.note||'',attemptId,dispatchIdle:!due})]);
  await taskEvent(c,cipher,s,t.id,'collection_attempt_recorded',{attemptId,outcome:d.outcome,nextAt:due,financialBalanceChanged:false});
  return {id:attemptId,saved:true,taskClosed:false,nextAt:due,financialBalanceChanged:false};
 }
 await c.query("update ab.tasks set state='Completed',completed_at=now(),revision=revision+1,payload_cipher=$2 where id=$1",[t.id,cipher.seal({...previous,lastOutcome:d.outcome,lastNote:d.note||'',attemptId,nextTaskId:next?.id||null})]);
 await taskEvent(c,cipher,s,t.id,'collection_attempt_completed',{attemptId,outcome:d.outcome,nextTaskId:next?.id||null,nextAt:due,financialBalanceChanged:false});
 if(next){const e=(await c.query('select user_id from ab.hr_employees where id=$1',[t.employee_id])).rows[0];if(e?.user_id)await c.query("insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id,due_at)values($1,$2,$3,$4,'collection:followup',$5,$6,$7) on conflict(tenant_id,user_id,event_key)do nothing",[randomUUID(),s.tenant_id,t.company_id,e.user_id,'collection:'+attemptId,next.id,due]);}
 return{id:attemptId,saved:true,taskClosed:true,nextTaskId:next?.id||null,nextAt:due,invoiceSettled:BigInt(i.legalOutstanding.replace('.',''))<=0n,financialBalanceChanged:false};
}
