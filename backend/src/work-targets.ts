import {randomUUID} from 'node:crypto';
import {requireOk} from './core.js';
import {L,event,item,linkInvoice,financialItemChoices} from './ledger-domain.js';
import {itemAccountCharts,validItemAccounts} from './item-accounting-mapping.js';
import {today,vehicleRight} from './vehicle-domain.js';

// The dedicated registration source is issued only for an approved fixed
// agreement fee. A generic admin invoice or a reimbursement is insufficient.
async function registration(c:any,cipher:any,b:any,p:any){
 if(p.reason!=='Investor agreement registration fee'||!p.agreementVersionId)return false;
 const f=(await c.query(`select f.terms_cipher,l.version_id from ab.vehicles v
  join ab.investor_funding_requests f on f.request_id=v.request_id and f.company_id=v.company_id
  join ab.investor_funding_versions l on l.funding_id=f.id
  join ab.investor_version_approvals a on a.version_id=l.version_id
  left join ab.investor_registration_sources rs on rs.funding_id=f.id
  where v.id=$1 and v.customer_id=$2 and v.company_id=$3 and 'investor-registration:'||f.id::text=$4
  and (rs.invoice_id is null or rs.invoice_id=$5)`,[b.vehicle_id,b.customer_id,b.company_id,b.source_key,b.id])).rows[0];
 if(!f||p.agreementVersionId!==f.version_id)return false;
 const terms=cipher.open(f.terms_cipher);
 return terms.agreementVersionId===f.version_id&&terms.registrationShareAmount!==undefined&&
  L.units(terms.registrationBaseFee)===L.units(b.amount)&&L.units(terms.registrationShareAmount)<=L.units(b.amount);
}

const code='VEHICLE-REGISTRATION';
async function registrationAccounts(c:any,co:string){
 const rows=(await c.query(`select a.id,a.code from ab.finance_accounts a join ab.finance_chart h on h.definition_id=a.id
  where h.company_id=$1 and h.active and a.active and h.kind=a.kind and h.bank_account_id is null and h.currency='AED'
  and ((a.code='1101' and a.kind='asset') or (a.code='4102' and a.kind='income'))
  and not exists(select 1 from ab.settings where key='ledger-account-local:'||a.id::text) order by a.code`,[co])).rows;
 if(rows.length===2&&rows[0].code!==rows[1].code)return {receivableId:rows[0].id,revenueId:rows[1].id};
}

// Preview is read-only. Resolve again under the collection and invoice locks.
// The group item, original-invoice link, accrual and allocation commit together.
export async function nativeTargets(c:any,cipher:any,m:any,d:any,ids:string[],s?:any){
 const result=new Map<string,any>(),co=d.companyId;
 if(!ids.length||!vehicleRight(m,'view',co))return result;
 if(s)await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':work-native']);
 const rows=(await c.query(`select i.*,exists(select 1 from ab.vehicle_allocations where invoice_id=i.id)
  or exists(select 1 from ab.vehicle_invoice_adjustments where invoice_id=i.id)
  or exists(select 1 from ab.finance_journals where source_key='invoice:'||i.id::text) as historical
  from ab.vehicle_invoices i join ab.vehicles v on v.id=i.vehicle_id and v.customer_id=i.customer_id and v.company_id=i.company_id
  where i.id=any($1::uuid[]) and i.company_id=$2 and i.customer_id=$3
  and not exists(select 1 from ab.finance_invoice_links where invoice_id=i.id)
  order by i.id`,[ids,co,d.customerId])).rows;
 if(!rows.length)return result;
 const items=(await c.query("select id,code,category from ab.finance_items where code not like 'TEST_DATA-%'")).rows;
 const choices=await financialItemChoices(c,cipher,m,co),charts=await itemAccountCharts(c,co);
 for(const b of rows){
  const p=cipher.open(b.payload_cipher),due=b.due_on.toISOString().slice(0,10);
  let reason='accountMappingRequired',accounts;
  const reg=b.kind==='admin'&&b.source_key.startsWith('investor-registration:');
  const loan=b.kind==='finance'&&b.contract_id&&b.source_key.startsWith('finance:'+b.contract_id+':')&&!p.rescheduleNumber;
  const plate=b.kind==='service'&&b.contract_id&&b.source_key.startsWith('service:')&&
   (p.feeType==='plate'||p.itemCode==='FI-000002'||p.plateFee===true);
  const fixed=reg?code:loan?'FI-000001':plate?'FI-000002':null;
  const matches=items.filter((i:any)=>fixed?i.code===fixed:
   ['fine','insurance','gps','circular','service'].includes(b.kind)&&i.category===b.kind);
  if(b.currency!=='AED')reason='currency';
  else if(b.historical||p.rescheduleNumber||p.reimbursement||p.paidOnBehalf)reason='history';
  else if(b.kind==='service'&&due>(d.effectiveOn||today()))reason='invoiceNotDue';
  else if(reg&&!(await registration(c,cipher,b,p)))reason='history';
  else if(!reg||(accounts=await registrationAccounts(c,co))){
   if(reg&&!matches.length&&!items.some((i:any)=>i.category==='registration')){
    if(!s){result.set(b.id,{eligible:true});continue;}
    const id=randomUUID(),data={...accounts,companyIds:m.state.companies.map((x:any)=>x.id),invoice:true,receipt:true,payment:false,
     taxRate:'0',methods:['manual'],recurrence:'none',recurrenceBinding:'explicit',priority:100,active:true,code,category:'registration',
     nameAr:'رسوم تسجيل المركبة',nameEn:'Vehicle registration fee'};
    await c.query(`insert into ab.finance_items(id,tenant_id,code,name_ar,name_en,category,priority,active,payload_cipher,created_by)
     values($1,$2,$3,$4,$5,$6,100,true,$7,$8)`,[id,s.tenant_id,code,data.nameAr,data.nameEn,data.category,cipher.seal(data),s.user_id]);
    await event(c,cipher,s,co,id,'registration_mapping_created',null,data);
    const row={id,code,category:data.category};
    items.push(row);matches.push(row);choices.push({id,mappingReady:true});
   }
   if(matches.length===1&&choices.some((x:any)=>x.id===matches[0].id&&x.mappingReady)){
    const it=await item(c,cipher,m,matches[0].id,co),a=it.data;
    if(a?.invoice&&a.receipt&&!a.refundable&&it.category!=='work_amount'&&validItemAccounts(a,charts,'AED')&&
     (!reg||it.category==='registration'&&a.receivableId===accounts?.receivableId&&a.revenueId===accounts?.revenueId&&!Number(a.taxRate))&&
     (!p.taxRate||Number(p.taxRate)===Number(a.taxRate))){
     if(s)await linkInvoice(c,cipher,m,s,b.id,it,d.effectiveOn,'vehicle:'+b.id);
     result.set(b.id,{eligible:true,rankItem:it.id});continue;
    }
   }
  }
  result.set(b.id,{reason});
 }
 if(s)for(const row of rows)requireOk(result.get(row.id)?.eligible,409,'accountMappingRequired');
 return result;
}
