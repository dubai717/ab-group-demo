import {currentAttachmentRows} from './attachment-history.js';
import {assignedCollectorCompanies} from './collector-access.js';
import {makeTask,notice,taskEvent} from './personnel-domain.js';
import {today} from './vehicle-domain.js';

const prefix='billing-documents:';
async function requiredFiles(c:any,cipher:any,id:string){
 const files=await currentAttachmentRows(c,'vehicle_file',(await c.query(`select f.*,coalesce(r.verdict,f.scan_status) verdict
  from ab.vehicle_files f left join ab.vehicle_file_reviews r on r.file_id=f.id where f.vehicle_id=$1`,[id])).rows);
 const parents=new Set(files.map(f=>f.parent_id));
 const latest=files.filter(f=>!parents.has(f.id));
 return ['ownership','insurance'].map(kind=>{
  const states=latest.filter(f=>cipher.open(f.payload_cipher).kind===kind).map(f=>f.verdict);
  const status=states.includes('clean')?'clean':states.includes('pending')?'pending':states.length?'replace':'missing';
  return {kind,status};
 });
}

// Run inside the billing transaction, on file changes and in the regular personnel
// job after asynchronous scanning. Only a request reference is stored in the queue.
export async function reconcileDocuments(c:any,m:any,s:any,cipher:any,id:string,start=false){
 const key=prefix+id;
 if(!start&&!(await c.query('select 1 from ab.settings where key=$1',[key])).rowCount)return;
 const v=(await c.query(`select v.id,v.request_id,v.company_id,v.file_number,r.request_number,r.customer_id,cu.file_number customer_file
  from ab.vehicles v join ab.vehicle_requests r on r.id=v.request_id join ab.customers cu on cu.id=r.customer_id
  where v.id=$1 for update of v`,[id])).rows[0];
 if(!v)return;
 const co=v.company_id,documents=await requiredFiles(c,cipher,id);
 const missing=documents.some(d=>d.status!=='clean');
 const queue=async(state:string)=>c.query('insert into ab.settings(tenant_id,key,value) values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
  [s.tenant_id,key,{companyId:co,requestId:v.request_id,state}]);
 if(!(await c.query("select to_regclass('ab.tasks') ok")).rows[0].ok){
  await queue(missing?'unassigned':'complete');return missing?'unassigned':'complete';
 }
 const sourceKey=prefix+v.request_id;
 const old=(await c.query('select * from ab.tasks where company_id=$1 and source_key=$2 for update',[co,sourceKey])).rows[0];
 const closed=old&&['Closed','Completed'].includes(old.state);
 if(!missing){
  if(old&&!closed){
   await c.query("update ab.tasks set state='Completed',completed_at=now(),revision=revision+1,payload_cipher=$2 where id=$1",[old.id,cipher.seal({...cipher.open(old.payload_cipher),title:'اكتملت مستندات المركبة / Vehicle documents verified #'+v.request_number,documents,expectedResult:'اكتملت الملكية والتأمين / Ownership and insurance verified'})]);
   await taskEvent(c,cipher,s,old.id,'source_verified',{documents});
  }
  await queue('complete');return 'complete';
 }
 const staff=(await c.query(`select e.* from ab.hr_employees e where e.state='Active' and e.user_id is not null
  and (e.company_id=$1 or exists(select 1 from ab.hr_assignments a where a.employee_id=e.id and a.company_id=$1
  and a.effective_on<=$2 and (a.until_on is null or a.until_on>=$2)))
  order by (e.id=$3) desc,e.employee_number`,[co,today(),old?.employee_id||null])).rows;
 let collector;
 for(const e of staff){
  const actor=m.state.users.find((u:any)=>u.id===e.user_id&&u.roleId!=='owner'&&u.status==='Active');
  if(actor&&(await assignedCollectorCompanies(c,{...m,actor},[co])).includes(co)){collector=e;break;}
 }
 if(!collector){await queue('unassigned');return 'unassigned';}
 const labels:any={clean:'مكتمل / verified',pending:'قيد الفحص / scanning',replace:'إعادة الرفع / replace',missing:'مطلوب / upload'};
 const expectedResult=documents.map(d=>(d.kind==='ownership'?'الملكية / Ownership':'التأمين / Insurance')+' — '+labels[d.status]).join(' · ');
 const statuses=documents.map(d=>labels[d.status].split(' / '));
 const title='متابعة مستندات المركبة '+v.file_number+' · الملكية '+statuses[0][0]+' · التأمين '+statuses[1][0]+
  ' / Vehicle '+v.file_number+' documents · Ownership '+statuses[0][1]+' · Insurance '+statuses[1][1]+' #'+v.request_number;
 const details={vehicleId:id,vehicleNumber:v.file_number,requestId:v.request_id,requestNumber:v.request_number,customerId:v.customer_id,customerFileNumber:v.customer_file,documents};
 if(!old){
  await makeTask(c,cipher,s,{companyId:co,employeeId:collector.id,sourceId:v.request_id,sourceType:'vehicle_documents',sourceKey,title,expectedResult,details,dueOn:today(),priority:'urgent'});
 }else if(closed||old.employee_id!==collector.id||cipher.open(old.payload_cipher).expectedResult!==expectedResult){
  const reopen=closed||old.employee_id!==collector.id;
  await c.query("update ab.tasks set employee_id=$2,state=$3,completed_at=null,revision=revision+1,payload_cipher=$4 where id=$1",
   [old.id,collector.id,reopen?'Open':old.state,cipher.seal({...details,title,expectedResult})]);
  await taskEvent(c,cipher,s,old.id,'documents_updated',{documents,previous:old.employee_id,employeeId:collector.id});
  if(reopen)await notice(c,s,co,collector.user_id,old.id,'task_assigned',old.id+':documents:'+old.revision);
 }
 await queue('assigned');return 'assigned';
}

export async function reconcileCompanyDocuments(c:any,m:any,s:any,cipher:any,company:string){
 const pending=await c.query("select key from ab.settings where key like 'billing-documents:%' and value->>'companyId'=$1 and value->>'state'<>'complete' order by key",[company]);
 for(const row of pending.rows)await reconcileDocuments(c,m,s,cipher,row.key.slice(prefix.length));
}
