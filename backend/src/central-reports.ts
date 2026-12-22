import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {requireOk} from './core.js';
import {has,audit,model,reportCompanyAllowed} from './data.js';
import {today,V} from './vehicle-domain.js';
import {filterRegister,registerResponse} from './register-query.js';
import {centralDataset,centralDatasetPermissionProof,centralDatasetProofAllowed,datasetColumns,datasetNames,numericColumns} from './central-read-models.js';
import {documentRight} from './document-access.js';
import {financeRight} from './finance.js';
import {customerCan} from './customers.js';

// Keep the report-only sources out of dashboard and agent widget policies.
 const words:Record<string,string>={
  companies:'شركات المجموعة',contractingCompanies:'الشركات المتعاقدة',banks:'البنوك',customers:'العملاء',vehicles:'المركبات',invoices:'الفواتير',employees:'الموظفون',tasks:'المهام',marketing:'التسويق',investments:'الاستثمارات',collections:'التحصيلات المؤكدة',documents:'مستندات الشركات',
  id:'المعرّف',companyId:'معرّف الشركة',companyName:'الشركة',nameAr:'الاسم بالعربية',nameEn:'الاسم بالإنجليزية',status:'الحالة',emirate:'الإمارة',licenseNumber:'رقم الرخصة',relationship:'العلاقة',accountName:'اسم الحساب',bankId:'معرّف البنك',currency:'العملة',number:'الرقم',name:'الاسم',nationality:'الجنسية',type:'النوع',plate:'اللوحة',customerId:'معرّف العميل',customerName:'العميل',kind:'النوع',dueOn:'تاريخ الاستحقاق',amount:'المبلغ',paid:'المدفوع',outstanding:'المتبقي',contractingCompanyName:'الشركة المتعاقدة',vehicleNumber:'رقم المركبة',jobTitle:'المسمى الوظيفي',hiredOn:'تاريخ التعيين',departmentId:'معرّف الوحدة',title:'العنوان',employeeId:'معرّف الموظف',stage:'المرحلة',createdAt:'تاريخ الإنشاء',mode:'النمط',count:'العدد',value:'القيمة',calculationState:'حالة الحساب',receivedOn:'تاريخ القبض',documentDate:'تاريخ المستند',version:'الإصدار',
  none:'دون تجميع',sum:'المجموع',average:'المتوسط',ratio:'النسبة المئوية',table:'جدول',bar:'أعمدة',kpi:'مؤشر أداء',once:'مرة واحدة',daily:'يومي',weekly:'أسبوعي',monthly:'شهري',gte:'أكبر من أو يساوي',gt:'أكبر من',lte:'أقل من أو يساوي',lt:'أقل من',eq:'يساوي',
  Dubai:'دبي','Abu Dhabi':'أبوظبي',Sharjah:'الشارقة',Ajman:'عجمان',Fujairah:'الفجيرة','Ras Al Khaimah':'رأس الخيمة','Umm Al Quwain':'أم القيوين',
  Prospect:'محتمل',Contracted:'متعاقد',Ended:'منتهية',Returned:'مرتجع',Delivered:'تم التسليم',UnderReview:'قيد المراجعة',Submitted:'مقدّم',Deferred:'مؤجل',Waiting:'قيد الانتظار',InService:'في الخدمة',Sold:'مباع',Available:'متاح',Reserved:'محجوز',Expired:'منتهي',Valid:'ساري',Customer:'عميل',Corporate:'مؤسسة',Person:'فرد',Private:'خاص',Commercial:'تجاري',Fixed:'ثابت',Variable:'متغير',NewLead:'عميل محتمل جديد',Contacted:'تم التواصل',Qualified:'مؤهل',Negotiation:'تفاوض',Won:'ناجح',Lost:'مفقود',service:'خدمات',insurance:'تأمين',commission:'عمولة',expense:'مصروف',gps:'تتبع المركبة',monthly_followup:'متابعة شهرية',invoice:'فاتورة',vehicle:'مركبة',rental:'إيجار',transfer:'تحويل',
  Active:'نشط',Inactive:'غير نشط',Paused:'متوقف مؤقتًا',Completed:'مكتمل',Cancelled:'ملغى',Pending:'قيد الانتظار',Cleared:'مؤكد',Unpaid:'غير مدفوعة',Paid:'مدفوعة',Partial:'مدفوعة جزئيًا',PartiallyPaid:'مدفوعة جزئيًا',Overdue:'متأخرة',Suspended:'موقوف',Archived:'مؤرشف',OnLeave:'في إجازة',Notice:'فترة الإنذار',Terminated:'منتهية الخدمة',Resigned:'مستقيل',Closed:'مغلق',Approved:'معتمد',Rejected:'مرفوض',Open:'مفتوح',InProgress:'قيد التنفيذ',Assigned:'مسندة',Draft:'مسودة',New:'جديد',Done:'منجز',Blocked:'متعثر',Failed:'فشل',Individual:'فرد',Company:'شركة',individual:'فرد',company:'شركة',loan:'قسط',finance:'تمويل',salik:'سالك',number_fee:'رسوم الأرقام',general:'عام',manual:'يدوي',work_amount:'مستحقات العمل',installment:'قسط',cash:'نقدًا',cheque:'شيك',clean:'سليم',Clean:'سليم',pending:'قيد الانتظار',infected:'مصاب',zero_denominator:'المقام صفر',available:'متاح'
 };
 const english:Record<string,string>={kpi:'KPI',gte:'Greater than or equal to',gt:'Greater than',lte:'Less than or equal to',lt:'Less than',eq:'Equal to',ratio:'Percentage',none:'No aggregation',collections:'Confirmed collections',documents:'Company documents'};
Object.assign(words,{Accepted:'مقبول',AwaitingReceipt:'بانتظار الاستلام',Held:'بعهدة المستلم',Submitted:'مقدّم',Waiting:'بانتظار المتابعة',transfer:'تحويل بنكي',credit:'تسوية داخلية',service:'رسوم إدارية شهرية',admin:'رسوم إدارية',insurance:'تأمين',gps:'تتبع المركبة',financial:'مالي',Truck:'شاحنة',Sedan:'سيارة صالون',Bus:'حافلة'});
function exportReport(columns:string[],rows:any[],format:string,name:string,locale?:string,companies:any[]=[]){
 const regions=locale?new Intl.DisplayNames([locale],{type:'region',fallback:'none'}):null;
 const caption=(k:string)=>!locale?k:locale==='ar'?words[k]||k:english[k]||k.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/_/g,' ').replace(/^./,v=>v.toUpperCase());
 const names=columns.map(caption);
 const values=rows.map(row=>Object.fromEntries(columns.map((k,i)=>{
  const v=row[k];
  if(locale&&k==='companyName'&&v){
   const matches=companies.filter(c=>row.companyId?c.id===row.companyId:[c.arabicName,c.englishName].includes(v));
   if(matches.length===1)return [names[i],(locale==='ar'?matches[0].arabicName:matches[0].englishName)||v];
  }
  if(regions&&k==='nationality'&&/^[a-z]{2}$/i.test(v))return [names[i],regions.of(v.toUpperCase())||v];
  const translate=locale&&['status','kind','type','stage','mode','calculationState','relationship','emirate'].includes(k)&&Object.hasOwn(words,v);
  return [names[i],translate?caption(v):v];
 })));
 if(format!=='word')return registerResponse(values,{grid:'{}',search:'',full:'true',format},names,name);
 const escape=(v:any)=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]!));
 const xml='<?xml version="1.0"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"><w:body><w:tbl>'+
  [names,...values.map(row=>names.map(k=>row[k]))].map(row=>'<w:tr>'+row.map(cell=>'<w:tc><w:p><w:r><w:t>'+escape(cell)+'</w:t></w:r></w:p></w:tc>').join('')+'</w:tr>').join('')+'</w:tbl></w:body></w:wordDocument>';
 return {data:xml,mime:'application/msword',filename:name+'.xml',count:rows.length};
}
const sources=z.enum([...datasetNames.options,'collections','documents']);
const fieldsBySource:Record<string,string[]>={...datasetColumns,
 collections:['id','companyId','companyName','number','receivedOn','kind','currency','amount','status'],
 documents:['id','companyId','companyName','title','documentDate','version','status']};
async function reportRows(c:any,m:any,cipher:any,source:string):Promise<any[]>{
 if(source!=='collections'&&source!=='documents')return centralDataset(c,m,cipher,source);
 const companies=new Map<string,string>();
 for(const co of m.state.companies){
  if(source==='collections'){
   if(!financeRight(m,'ledger_view',co.id))continue;
  }else{
   try{documentRight(m,{company_id:co.id},false);}catch(err:any){if(err.status===403)continue;throw err;}
  }
  companies.set(co.id,co.englishName||co.arabicName);
 }
 if(!companies.size)return [];
 const scope=[...companies.keys()];
 const rows=source==='collections'?(await c.query(`select r.id,r.company_id,r.receipt_number as number,
    r.received_on::text as "receivedOn",r.kind,r.currency,r.amount::text,r.payment_state as status
    from ab.finance_receipts r where r.company_id=any($1::uuid[]) and r.item_id is not null
    and r.payment_state='Cleared' and r.kind in ('cash','cheque','transfer')
    and (r.customer_id is null or exists(select 1 from ab.customers u where u.id=r.customer_id and u.company_id=any($2::uuid[])))
    order by r.received_on desc,r.id limit 20001`,[scope,m.state.companies.filter((co:any)=>customerCan(m,'view',co.id)).map((co:any)=>co.id)])).rows:
   (await c.query(`select distinct on(d.id) v.id,d.company_id,v.title,v.document_date::text as "documentDate",v.version,v.scan_status as status
    from ab.documents d join ab.document_versions v on v.document_id=d.id
    where d.company_id=any($1::uuid[]) and d.bank_account_id is null and d.user_id is null
    and not exists(select 1 from ab.audit_events a where a.entity_type='document' and a.entity_id=d.id::text and a.action='attachment_withdrawn')
    order by d.id,v.version desc limit 20001`,[scope])).rows;
 requireOk(rows.length<=20000,422,'registerTooLarge');
 return rows.map(({company_id,...r}:any)=>({...r,companyId:company_id,companyName:companies.get(company_id)}));
}
const definition=z.object({views:z.array(z.object({search:z.string().max(200),grid:z.string().max(40000)}).strict()).max(10).optional(),source:sources,balance:z.enum(['outstanding','overdue']).optional(),columns:z.array(z.string().max(80)).min(1).max(30),search:z.string().max(200).default(''),grid:z.string().max(40000).default('{}'),companyId:z.uuid().optional(),from:z.iso.date().optional(),to:z.iso.date().optional(),groupBy:z.array(z.string().max(80)).max(5).default([]),aggregate:z.enum(['none','count','sum','average','ratio']).default('none'),presentation:z.enum(['table','bar','kpi']).default('table'),measure:z.string().max(80).optional(),denominator:z.string().max(80).optional()}).strict();
const fieldDate=(r:any)=>r.dueOn||r.documentDate||r.receivedOn||r.createdAt||r.hiredOn;
export async function runCentralReport(c:any,m:any,cipher:any,input:any){
 requireOk(has(m.actor,'view_reports'));
 const d=definition.parse(input);
 const result=await reportData(c,m,cipher,d);
 for(const view of d.views||[]){
  result.rows=filterRegister(result.rows,view,result.columns,{value:'number',count:'number'}).rows;
 }
 if(d.views?.length&&d.aggregate==='none')result.total=result.rows.length;
 return result;
}
async function reportData(c:any,m:any,cipher:any,d:z.infer<typeof definition>){
 const fields=fieldsBySource[d.source];requireOk(!d.from||!d.to||d.to>=d.from,422,'invalidPeriod');requireOk([...d.columns,...d.groupBy].every(k=>fields.includes(k)),422,'reportColumnDenied');
 if(['sum','average','ratio'].includes(d.aggregate))requireOk(d.measure&&fields.includes(d.measure)&&numericColumns.has(d.measure),422,'numericMeasureRequired');
 if(d.aggregate==='ratio')requireOk(d.denominator&&fields.includes(d.denominator)&&numericColumns.has(d.denominator),422,'numericDenominatorRequired');
 requireOk(!d.balance||d.source==='invoices',422,'reportColumnDenied');
 const asOf=today();
 const all=await reportRows(c,m,cipher,d.source),selected=filterRegister(all.filter((r:any)=>
 (!d.balance||V.units(r.outstanding||'0')>0n&&(d.balance!=='overdue'||r.dueOn&&r.dueOn<asOf))&&(!d.companyId||d.companyId===r.companyId)&&(!d.from||String(fieldDate(r)||'').slice(0,10)>=d.from)&&(!d.to||String(fieldDate(r)||'').slice(0,10)<=d.to)),{search:d.search,grid:d.grid},fields);
 const selectedIds=new Set(selected.rows.map((r:any)=>r.id)),relatedProof=centralDatasetPermissionProof(all.filter((r:any)=>selectedIds.has(r.id)));
 if(d.aggregate==='none')return {...selected,columns:d.columns,presentation:d.presentation,source:d.source,total:selected.rows.length,scopeProof:{version:2,source:d.source,recordIds:selected.rows.map((r:any)=>r.id),related:relatedProof}};
 const groups=new Map<string,{keys:any,count:number,total:bigint,denominator:bigint}>(),groupBy=[...new Set([...d.groupBy,...(d.aggregate!=='count'&&fields.includes('currency')?['currency']:[])])];
 for(const r of selected.rows){const keys=Object.fromEntries(groupBy.map(k=>[k,r[k]])),key=JSON.stringify(keys),g=groups.get(key)||{keys,count:0,total:0n,denominator:0n};g.count++;if(d.measure)g.total+=V.units(r[d.measure]||'0');if(d.denominator)g.denominator+=V.units(r[d.denominator]||'0');groups.set(key,g);}
 return {rows:[...groups.values()].map(g=>({...g.keys,count:g.count,...(d.aggregate==='count'?{}:{value:d.aggregate==='ratio'?(g.denominator===0n?null:V.money(g.total*100000n/g.denominator)):V.money(d.aggregate==='average'?g.total/BigInt(g.count):g.total),...(d.aggregate==='ratio'?{calculationState:g.denominator===0n?'zero_denominator':'available'}:{})})})),columns:[...groupBy,'count',...(d.aggregate==='count'?[]:['value']),...(d.aggregate==='ratio'?['calculationState']:[])],source:d.source,presentation:d.presentation,total:selected.rows.length,aggregate:d.aggregate,scopeProof:{version:2,source:d.source,recordIds:selected.rows.map((r:any)=>r.id),related:relatedProof}};
}
export function registerCentralReports(app:any,call:any,cipher:any){
 const route=(fn:any)=>call(async(c:any,m:any,s:any,req:any)=>{requireOk(has(m.actor,req.method==='GET'?'view_reports':'view_reports'));if(req.method!=='GET')requireOk(req.headers['idempotency-key'],422,'idempotencyRequired');return fn(c,m,s,req);});
 async function get(c:any,m:any,key:string){const r=(await c.query('select * from ab.saved_reports where id=$1',[z.uuid().parse(key)])).rows[0];requireOk(r,404,'notFound');requireOk(r.owner_id===m.actor.id||m.actor.roleId==='owner'||(await c.query('select 1 where ab.report_shared($1,$2)',[r.id,m.actor.id])).rowCount);return r;}
 app.get('/api/central-reports/catalog',route(async(c:any,m:any)=>({words,english,sources:sources.options.map(id=>({id,columns:fieldsBySource[id]})),ai:'notActivated',rawSql:false,externalDelivery:false})));
 app.post('/api/central-reports/preview',route(async(c:any,m:any,_s:any,req:any)=>runCentralReport(c,m,cipher,req.body)));
 app.post('/api/central-reports/export',route(async(c:any,m:any,s:any,req:any)=>{requireOk(has(m.actor,'export_reports'));const d=z.object({definition,locale:z.enum(['ar','en']).optional(),format:z.enum(['excel','csv','print','word']),resultGrid:z.string().max(40000).default('{}'),resultSearch:z.string().max(200).default('')}).strict().parse(req.body),r=await runCentralReport(c,m,cipher,d.definition);r.rows=filterRegister(r.rows,{search:d.resultSearch,grid:d.resultGrid},r.columns,{value:'number',count:'number'}).rows;await audit(c,s.tenant_id,s.user_id,'report_export','report',null,r.columns);
  return exportReport(r.columns,r.rows,d.format,'report',d.locale,m.state.companies);
 }));
 app.post('/api/central-reports',route(async(c:any,m:any,s:any,req:any)=>{const d=z.object({title:z.string().trim().min(1).max(200),definition}).strict().parse(req.body);await runCentralReport(c,m,cipher,d.definition);requireOk((await c.query("select to_regclass('ab.saved_reports') ok")).rows[0].ok,503,'reportsMigrationPending');const key=randomUUID();await c.query('insert into ab.saved_reports(id,tenant_id,owner_id,title,definition_cipher)values($1,$2,$3,$4,$5)',[key,s.tenant_id,s.user_id,d.title,cipher.seal(d.definition)]);await audit(c,s.tenant_id,s.user_id,'report_saved','report',key,['title','definition']);return {id:key,saved:true};}));
 app.get('/api/central-reports',route(async(c:any,m:any)=>{if(!(await c.query("select to_regclass('ab.saved_reports') ok")).rows[0].ok)return {available:false,rows:[]};const rows=(await c.query('select r.* from ab.saved_reports r where owner_id=$1 or $2 or ab.report_shared(r.id,$1) order by created_at desc',[m.actor.id,m.actor.roleId==='owner'])).rows;return {available:true,rows:rows.map((r:any)=>({id:r.id,title:r.title,ownerId:r.owner_id,createdAt:r.created_at,definition:cipher.open(r.definition_cipher)}))};}));
 app.get('/api/central-reports/:id',route(async(c:any,m:any,_s:any,req:any)=>{const r=await get(c,m,req.params.id);return {id:r.id,title:r.title,...await runCentralReport(c,m,cipher,cipher.open(r.definition_cipher))};}));
 app.post('/api/central-reports/:id/shares',route(async(c:any,m:any,s:any,req:any)=>{const r=await get(c,m,req.params.id);requireOk(r.owner_id===m.actor.id||m.actor.roleId==='owner');const d=z.object({userId:z.uuid(),active:z.boolean().default(true)}).strict().parse(req.body),u=m.state.users.find((u:any)=>u.id===d.userId&&u.status==='Active');requireOk(u,422,'invalidRecipient');const target=await model(c,u.id,cipher);requireOk(has(target.actor,'view_reports'),422,'recipientCannotViewReports');if(d.active)await runCentralReport(c,target,cipher,cipher.open(r.definition_cipher));await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[r.id+':'+u.id]);await c.query('insert into ab.report_shares(id,tenant_id,report_id,user_id,created_by)values($1,$2,$3,$4,$5)on conflict(tenant_id,report_id,user_id)do nothing',[randomUUID(),s.tenant_id,r.id,u.id,s.user_id]);await c.query('insert into ab.report_share_events(id,tenant_id,report_id,user_id,active,created_by)values($1,$2,$3,$4,$5,$6)',[randomUUID(),s.tenant_id,r.id,u.id,d.active,s.user_id]);await audit(c,s.tenant_id,s.user_id,d.active?'report_shared':'report_share_revoked','report',r.id,['recipient']);return {saved:true,sourcePermissionsUnchanged:true};}));
 const recipients=z.array(z.uuid()).min(1).max(100);
 async function checkRecipients(c:any,m:any,reportId:string,companyId:string,ids:string[]){
  requireOk(reportCompanyAllowed(m,companyId),403,'reportCompanyDenied');
  for(const id of new Set(ids)){
   requireOk(m.state.users.some((u:any)=>u.id===id&&u.status==='Active'),422,'invalidRecipient');
   const target=await model(c,id,cipher);
   requireOk(reportCompanyAllowed(target,companyId),403,'recipientCannotViewReports');
   const report=await get(c,target,reportId);
   await runCentralReport(c,target,cipher,cipher.open(report.definition_cipher));
  }
 }
 app.post('/api/central-reports/:id/schedules',route(async(c:any,m:any,s:any,req:any)=>{const r=await get(c,m,req.params.id);requireOk(r.owner_id===m.actor.id||m.actor.roleId==='owner');const d=z.object({companyId:z.uuid(),frequency:z.enum(['once','daily','weekly','monthly']),format:z.enum(['excel','word','print']).default('excel'),nextAt:z.iso.datetime({offset:true}),recipientIds:recipients,alert:z.object({operator:z.enum(['gte','gt','lte','lt','eq']),threshold:z.string().regex(/^-?\d{1,15}(\.\d{1,3})?$/),currency:z.string().regex(/^[A-Z]{3}$/).optional()}).strict().optional()}).strict().parse(req.body);if(d.alert){const report=cipher.open(r.definition_cipher);requireOk(['count','sum','average'].includes(report.aggregate),422,'aggregateAlertRequired');requireOk(report.aggregate==='count'||d.alert.currency,422,'alertCurrencyRequired');}requireOk(new Date(d.nextAt).getTime()>Date.now(),422,'scheduleMustBeFuture');await checkRecipients(c,m,r.id,d.companyId,d.recipientIds);const key=randomUUID();await c.query('insert into ab.report_schedules(id,tenant_id,report_id,owner_id,next_at,frequency,payload_cipher)values($1,$2,$3,$4,$5,$6,$7)',[key,s.tenant_id,r.id,s.user_id,d.nextAt,d.frequency,cipher.seal({companyId:d.companyId,format:d.format,recipientIds:[...new Set(d.recipientIds)],anchorDay:new Date(new Date(d.nextAt).getTime()+4*3600000).getUTCDate(),...(d.alert?{alert:d.alert}:{})})]);await audit(c,s.tenant_id,s.user_id,'report_scheduled','report',r.id,['frequency','nextAt']);return {id:key,saved:true,channel:'internal',externalDelivery:false};}));
 app.post('/api/central-reports/schedules/:id',route(async(c:any,m:any,s:any,req:any)=>{const r=(await c.query('select * from ab.report_schedules where id=$1 for update',[z.uuid().parse(req.params.id)])).rows[0];requireOk(r,404,'notFound');requireOk(r.owner_id===m.actor.id||m.actor.roleId==='owner');const d=z.object({recipientIds:recipients.optional(),state:z.enum(['Active','Paused']).optional(),nextAt:z.iso.datetime({offset:true}).optional(),frequency:z.enum(['once','daily','weekly','monthly']).optional()}).strict().parse(req.body);if(d.nextAt)requireOk(new Date(d.nextAt).getTime()>Date.now(),422,'scheduleMustBeFuture');
  requireOk(d.state||d.recipientIds,422,'scheduleChangeRequired');
  const state=d.state||r.state;
  requireOk(state!=='Completed',409,'scheduleCompleted');
  requireOk(state!=='Active'||d.nextAt||r.next_at>new Date(),422,'futureScheduleRequired');
  const cfg=cipher.open(r.payload_cipher);
  if(d.recipientIds)cfg.recipientIds=[...new Set(d.recipientIds)];
  if(d.recipientIds||state==='Active'){
   await get(c,m,r.report_id);
   await checkRecipients(c,m,r.report_id,cfg.companyId,cfg.recipientIds);
  }
  if(d.nextAt)cfg.anchorDay=new Date(new Date(d.nextAt).getTime()+4*3600000).getUTCDate();await c.query('update ab.report_schedules set state=$2,next_at=coalesce($3,next_at),frequency=coalesce($4,frequency),payload_cipher=$5 where id=$1',[r.id,state,d.nextAt||null,d.frequency||null,cipher.seal(cfg)]);await audit(c,s.tenant_id,s.user_id,'report_schedule_changed','report',r.report_id,Object.keys(d));return {saved:true};}));
 app.get('/api/central-reports/schedules',route(async(c:any,m:any)=>{
  const rows=(await c.query('select s.id,s.report_id,s.owner_id,s.next_at,s.frequency,s.state,s.payload_cipher,r.title from ab.report_schedules s join ab.saved_reports r on r.id=s.report_id where s.owner_id=$1 or $2 order by s.next_at',[m.actor.id,m.actor.roleId==='owner'])).rows;
  return {rows:rows.flatMap(({payload_cipher,...row}:any)=>{
   const cfg=cipher.open(payload_cipher);
   return reportCompanyAllowed(m,cfg.companyId)?[{...row,companyId:cfg.companyId,recipientIds:cfg.recipientIds}]:[];
  })};
 }));
 async function readRun(c:any,m:any,s:any,req:any){const r=(await c.query('select x.*,sc.report_id,sc.payload_cipher from ab.report_runs x join ab.report_schedules sc on sc.id=x.schedule_id where x.id=$1',[z.uuid().parse(req.params.id)])).rows[0];requireOk(r,404,'notFound');requireOk(r.user_id===m.actor.id||m.actor.roleId==='owner');requireOk(reportCompanyAllowed(m,cipher.open(r.payload_cipher).companyId));await get(c,m,r.report_id);if(r.status!=='available')return {status:r.status,rows:[],columns:[],generatedAt:r.created_at};const stored=cipher.open(r.result_cipher);requireOk(await centralDatasetProofAllowed(c,m,stored.scopeProof),403,'reportSnapshotPermissionsChanged');const currentIds=new Set((await reportRows(c,m,cipher,stored.scopeProof.source)).map(r=>r.id));requireOk(stored.scopeProof.recordIds.every((id:string)=>currentIds.has(id)),403,'reportSnapshotPermissionsChanged');await audit(c,s.tenant_id,s.user_id,'scheduled_report_read','report',r.report_id,['snapshot']);return {...stored,status:r.status,generatedAt:r.created_at,scheduledFor:r.due_at,reportId:r.report_id};}
 app.get('/api/central-reports/runs/:id',route(readRun));
 app.post('/api/central-reports/runs/:id/export',route(async(c:any,m:any,s:any,req:any)=>{requireOk(has(m.actor,'export_reports'));const d=z.object({locale:z.enum(['ar','en']).optional(),format:z.enum(['excel','csv','print','word']),grid:z.string().max(40000).default('{}'),search:z.string().max(200).default('')}).strict().parse(req.body),r=await readRun(c,m,s,req);requireOk(r.status==='available',409,'reportSnapshotUnavailable');const filtered=filterRegister(r.rows,{grid:d.grid,search:d.search},r.columns,{value:'number',count:'number'}).rows;await audit(c,s.tenant_id,s.user_id,'scheduled_report_export','report',r.reportId,r.columns);return exportReport(r.columns,filtered,d.format,'scheduled-report',d.locale,m.state.companies);}));

}
