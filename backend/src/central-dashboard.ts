import {dashboardCustody} from './dashboard-custody.js';
import { customerCan } from './customers.js';
import {dashboardPreviewScope,projectDashboard,registerDashboardPreviewTargets} from './dashboard-preview.js';
import {approvalRows} from './approval-center.js';
import {today} from './vehicle-domain.js';
import {dashboardOverview} from './dashboard-overview.js';
import {dashboardSecurity,registerDashboardSecurity} from './dashboard-security.js';
import {effectiveDashboardLayout,registerDashboardPreferences} from './dashboard-preferences.js';
import {centralDatasetAccess} from './central-read-models.js';
import {registerVehicleMovementReport} from './vehicle-movement-report.js';
import {dashboardFinancial,registerDashboardDeposits} from './dashboard-financial.js';
import {financeRight} from './finance.js';
import {hrRight} from './personnel-domain.js';
import {marketingAllowed} from './marketing.js';
import { z } from 'zod';
import {requireOk} from './core.js';
import {has} from './data.js';
import {centralDataset,datasetNames} from './central-read-models.js';
import {V} from './vehicle-domain.js';

export function registerCentralDashboard(app:any,call:any,cipher:any){
 registerDashboardSecurity(app,call,cipher);
 registerDashboardDeposits(app,call,cipher);
 registerDashboardPreviewTargets(app,call);
 registerVehicleMovementReport(app,call,cipher);
 registerDashboardPreferences(app,call,cipher);
 app.get('/api/central-dashboard',call(async(c:any,original:any,s:any,req:any)=>{
  const q=z.object({companyId:z.uuid().optional(),departmentId:z.uuid().optional(),from:z.iso.date().optional(),to:z.iso.date().optional(),asUserId:z.uuid().optional(),source:datasetNames.optional()}).strict().parse(req.query);
  const preview=q.asUserId?await projectDashboard(c,original,cipher,q.asUserId,q.companyId,s):null;
  const m=preview?.projected||original;
  const security=preview?.security||await dashboardSecurity(c,m),emptySecurityScope=security.companyIds?.length===0||security.departmentIds?.length===0;requireOk(security.open,403,'dashboardDenied');if(q.companyId&&security.companyIds!==null)requireOk(security.companyIds.includes(q.companyId),403,'dashboardCompanyDenied');if(q.departmentId&&security.departmentIds!==null)requireOk(security.departmentIds.includes(q.departmentId),403,'dashboardDepartmentDenied');if(q.source)requireOk(!emptySecurityScope&&security.widgets.includes(q.source)&&security.details.includes(q.source),403,'dashboardDetailDenied');
  requireOk(has(m.actor,'view_dashboard'));if(q.companyId)requireOk(m.state.companies.some((co:any)=>co.id===q.companyId),403,'companyScopeDenied');requireOk(!q.from||!q.to||q.to>=q.from,422,'invalidPeriod');const departments=m.state.departments.filter((d:any)=>(!preview?.delegated||security.companyIds.includes(d.companyId))&&(m.actor.roleId==='owner'||m.actor.departmentIds?.includes(d.id)||hrRight(m,'view',d.companyId)||marketingAllowed(m,d.companyId)));if(q.departmentId)requireOk(departments.some((d:any)=>d.id===q.departmentId));const departmentSources=new Set(['employees','tasks','marketing']);
  const tables=['vehicle_requests','vehicle_invoices','customer_events','contracting_companies','customers','vehicles','finance_invoice_links','hr_employees','tasks','marketing_opportunities','investor_agreements','investor_profiles'];const present=(await c.query("select name from unnest($1::text[])name where to_regclass('ab.'||name)is not null",[tables])).rows;const context={tables:new Set(present.map((r:any)=>r.name)),rows:new Map()};
  const filtered=new Map<string,any[]>();const datasetCache=new Map<string,any[]>();const read=async(source:string)=>{if(!datasetCache.has(source))datasetCache.set(source,(await centralDataset(c,m,cipher,source,{...context,relatedCompanyIds:preview?.delegated?security.companyIds:null})).filter((r:any)=>(security.companyIds===null||security.companyIds.includes(r.companyId))&&(security.departmentIds===null||security.departmentIds.includes(r.departmentId))));return datasetCache.get(source)!;};
  const availability:any={},layout=await effectiveDashboardLayout(c,m);layout.widgets=layout.widgets.filter((k:string)=>!emptySecurityScope&&security.widgets.includes(k)&&(security.departmentIds===null||departmentSources.has(k)));Object.assign(layout,{detailWidgets:security.details,securityConfigured:security.configured});for(const k of ['charts','reports','tasks','alerts'])if(!security.panels.includes(k))layout.sections[k as keyof typeof layout.sections]=false;const sources:any={},counts:any={},money=new Map<string,{currency:string,amount:bigint,paid:bigint,outstanding:bigint}>();
  for(const source of datasetNames.options){if((q.departmentId||security.departmentIds!==null)&&!departmentSources.has(source)){counts[source]=null;availability[source]={allowed:false,state:'unattributed'};if(q.source===source){requireOk(security.departmentIds===null,403,'dashboardDepartmentAttributionUnavailable');sources[source]=[];}continue;}if(emptySecurityScope||!security.widgets.includes(source)){counts[source]=null;availability[source]={allowed:false,state:'denied'};continue;}const raw=await read(source);const allowed=centralDatasetAccess(m,source,raw.filter((r:any)=>!q.companyId||r.companyId===q.companyId),q.companyId);availability[source]={allowed,state:'ready'};if(!allowed){counts[source]=null;if(q.source===source)requireOk(false,403,'dashboardSourceDenied');continue;}const table=({contractingCompanies:'contracting_companies',customers:'customers',vehicles:'vehicles',invoices:'finance_invoice_links',employees:'hr_employees',tasks:'tasks',marketing:'marketing_opportunities',investments:'investor_agreements'}as any)[source];if(table&&!context.tables.has(table)){counts[source]=null;availability[source].state='unavailable';if(q.source===source)requireOk(false,503,'dashboardSourceUnavailable');continue;}const data=raw.filter(r=>(!q.departmentId||r.departmentId===q.departmentId)&&(!q.companyId||r.companyId===q.companyId)&&(!q.from||!r.dueOn&&!r.createdAt&&!r.hiredOn||String(r.dueOn||r.createdAt||r.hiredOn).slice(0,10)>=q.from)&&(!q.to||!r.dueOn&&!r.createdAt&&!r.hiredOn||String(r.dueOn||r.createdAt||r.hiredOn).slice(0,10)<=q.to));filtered.set(source,data);counts[source]=data.length;if(q.source===source)sources[source]=data;if(source==='invoices')for(const r of data){const key=r.currency,value=money.get(key)||{currency:r.currency,amount:0n,paid:0n,outstanding:0n};for(const field of ['amount','paid','outstanding']as const)value[field]+=V.units(r[field]);money.set(key,value);}}
  const visibleCompanyIds=new Set<string>();for(const source of ['companies','contractingCompanies','banks','customers','vehicles','employees','investments'])if(security.widgets.includes(source))for(const row of await read(source))if(row.companyId)visibleCompanyIds.add(row.companyId);
  for(const co of m.state.companies)if(financeRight(m,'ledger_view',co.id)||financeRight(m,'finance_view',co.id))visibleCompanyIds.add(co.id);const postedFinancial=q.departmentId||security.departmentIds!==null||!security.panels.includes('financial')?{ledger:[],banks:[],departmentAttributionAvailable:false}:await dashboardFinancial(c,m,cipher,{...q,companyIds:security.companyIds});
  const employeeNumbers=new Map<string,string[]>();if(!preview&&original.actor.roleId==='owner'&&(await c.query("select to_regclass('ab.hr_employees') ok")).rows[0].ok)for(const row of(await c.query('select user_id,employee_number::text from ab.hr_employees where user_id is not null order by employee_number')).rows)employeeNumbers.set(row.user_id,[...(employeeNumbers.get(row.user_id)||[]),row.employee_number]);
  const overviewRows=new Map(filtered);
  if(!security.panels.includes('financial')||!security.panels.includes('reports'))overviewRows.delete('invoices');
  if(!security.panels.includes('charts'))overviewRows.delete('employees');
  for(const key of ['companies','marketing','investments','employees'])if(!security.details.includes(key))overviewRows.delete(key);
  const reviewDate=new Date(((q.to&&q.to<today())?q.to:today()).slice(0,7)+'-01T00:00:00Z');
  if(!q.to||q.to>=today())reviewDate.setUTCMonth(reviewDate.getUTCMonth()-1);
  const overview=await dashboardOverview(c,m,overviewRows,cipher,reviewDate.toISOString().slice(0,10),{...q,companyIds:security.companyIds,departmentScoped:!!q.departmentId||security.departmentIds!==null});
  const approvals=security.panels.includes('charts')&&!q.departmentId&&security.departmentIds===null&&(!security.companyIds||security.companyIds.length)?(await approvalRows(c,m,q.companyId?{companyId:q.companyId}:{},cipher)).rows.filter((r:any)=>(!security.companyIds||security.companyIds.includes(r.companyId))&&(!q.from||String(r.createdAt instanceof Date?r.createdAt.toISOString():r.createdAt).slice(0,10)>=q.from)&&(!q.to||String(r.createdAt instanceof Date?r.createdAt.toISOString():r.createdAt).slice(0,10)<=q.to)):null;
  const dated=approvals?.filter((r:any)=>r.dueOn&&r.completedAt)||[];
  const management=approvals?{eligible:dated.length,onTime:dated.filter((r:any)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(r.completedAt))<=r.dueOn).length,overdue:approvals.some((r:any)=>r.dueOn)?approvals.filter((r:any)=>r.pending&&r.dueOn&&r.dueOn<today()).length:null,returned:approvals.filter((r:any)=>r.state==='Returned').length}:null;
  // Only resolve file numbers for visible tasks. Do not expand related companies in a preview.
  const tasks=layout.sections.tasks||layout.sections.alerts?filtered.get('tasks')||[]:[];
  const taskFiles=new Map<string,string>();
  if(tasks.length&&context.tables.has('customers')){
   const links=["when t.source_type in ('customer_data','collection_account') then t.source_id"];
   if(context.tables.has('vehicle_requests'))links.push("when t.source_type like 'vehicle_%' then (select customer_id from ab.vehicle_requests where id=t.source_id and company_id=t.company_id and tenant_id=t.tenant_id)");
   if(context.tables.has('customer_events'))links.push("when t.source_type in ('customer_followup','customer_service_request') then (select customer_id from ab.customer_events where id=t.source_id and company_id=t.company_id and tenant_id=t.tenant_id)");
   if(context.tables.has('vehicle_invoices'))links.push("when t.source_type='collection_invoice' then (select customer_id from ab.vehicle_invoices where id=t.source_id and company_id=t.company_id and tenant_id=t.tenant_id)");
   const files=await c.query(`select t.id,cu.file_number::text,cu.company_id,h.user_id from ab.tasks t
    join ab.hr_employees h on h.id=t.employee_id and h.tenant_id=t.tenant_id
    join ab.customers cu on cu.tenant_id=t.tenant_id and cu.company_id=t.company_id and cu.id=case ${links.join(' ')} end
    where t.id=any($1::uuid[])`,[tasks.map(t=>t.id)]);
   for(const row of files.rows)if(row.user_id===m.actor.id||customerCan(m,'view',row.company_id))taskFiles.set(row.id,row.file_number);
  }
  const panelTask=(row:any)=>({...row,customerFileNumber:taskFiles.get(row.id)||null});
  const delegation=preview?[]:await dashboardPreviewScope(c,original);
  const custody=!preview&&!q.source&&!q.departmentId&&security.departmentIds===null&&security.panels.includes('financial')
   ?await dashboardCustody(c,m,cipher,q.companyId?[q.companyId]:security.companyIds):null;
  return {custody,selectedCompanyId:q.companyId||null,canPreview:!preview&&(delegation===null||delegation.length>0),overview,management,counts,sources,availability,layout,panels:{tasks:layout.sections.tasks?tasks.map(panelTask):[],alerts:layout.sections.alerts?(filtered.get('tasks')||[]).filter((r:any)=>(r.priority==='urgent'||r.dueOn&&r.dueOn<today())&&!['Done','Completed','Cancelled','Closed'].includes(r.status)).slice(0,10).map(panelTask):[]},postedFinancial,departments:departments.filter((d:any)=>security.departmentIds===null||security.departmentIds.includes(d.id)).map((d:any)=>({id:d.id,companyId:d.companyId,name:d.name})),departmentAttribution:q.departmentId?'direct employee, assignee and task department only; financial attribution unavailable':'notApplied',financial:(!security.panels.includes('financial')?[]:[...money.values()]).map(r=>({currency:r.currency,amount:V.money(r.amount),paid:V.money(r.paid),outstanding:V.money(r.outstanding)})),actor:{id:m.actor.id,roleId:m.actor.roleId,name:m.actor.fullName||m.actor.nameEn||m.actor.username},viewAs:q.asUserId?{readOnly:true,ownerId:original.actor.id,scope:'dashboard projection'}:null,companies:m.state.companies.filter((co:any)=>visibleCompanyIds.has(co.id)&&(security.companyIds===null||security.companyIds.includes(co.id))).map((co:any)=>({id:co.id,name:co.englishName||co.arabicName})),targets:!preview&&original.actor.roleId==='owner'?original.state.users.map((u:any)=>({id:u.id,name:u.fullName||u.nameAr||u.nameEn||u.username,username:u.username,status:u.status,employeeNumber:(employeeNumbers.get(u.id)||[]).join(', '),roleId:u.roleId})):[],externalAI:'notActivated',branchFilterAvailable:false};
 }));
}
