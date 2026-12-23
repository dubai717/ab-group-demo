import {investorNumbers} from './investor-numbers.js';
import {settlePrincipal} from './investor-settlement.js';
import {fundingPayments} from './investor-payments.js';
import {ensureInvestorCapitalAccount} from './investor-capital-account.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ApiError,requireOk} from './core.js';
import {audit,BankPolicy} from './data.js';
import {V} from './vehicle-domain.js';
import {withdrawAttachment} from './attachment-history.js';
const id=z.uuid(),text=z.string().trim().min(1).max(2000),money=z.string().regex(/^\d{1,15}(\.\d{1,3})?$/),positive=money.refine(v=>V.units(v)>0n);
export const investorToday=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Dubai'});
export async function investorRegistryReady(c:any){if(!(await c.query("select to_regclass('ab.investor_agreement_versions') is not null and to_regprocedure('ab.investor_registry_schema_version()') is not null ok")).rows[0].ok)return false;return (await c.query("select ab.investor_registry_schema_version() version")).rows[0].version==='INVESTOR-REGISTRY-REVIEW-1';}
export async function groupInvestorAgreementsReady(c:any){
 return !!(await c.query("select to_regclass('ab.investor_group_series_scope') ready")).rows[0].ready;
}
export async function investorSeries(c:any,agreement:string){if(!await investorRegistryReady(c))return null;return (await c.query('select * from ab.investor_agreement_series where agreement_id=$1',[agreement])).rows[0]||null;}
function stagingManualApprovalEnabled(){
 const endpoint=process.env.SUPABASE_URL;
 return process.env.APP_ENV==='staging'&&endpoint?.replace(/\/$/,'')==='https://gwcujfbckejzacdoobua.supabase.co';
}
async function stagingManualApprovalAvailable(c:any){
 if(!stagingManualApprovalEnabled())return false;
 const {rows:[row]}=await c.query("select exists(select 1 from pg_attribute where attrelid='ab.investor_version_approvals'::regclass and attname='manual_unscanned' and not attisdropped) as ready");
 return row.ready===true;
}
export async function currentInvestorVersion(c:any,cipher:any,agreement:string,on=investorToday(),pinnedVersionId?:string){
 const series=await investorSeries(c,agreement);if(!series)return null;
 const v=(await c.query(`select v.*,v.effective_on::text effective_date,to_jsonb(a)->>'manual_unscanned' manual_unscanned from ab.investor_agreement_versions v join ab.investor_version_approvals a on a.version_id=v.id where v.series_id=$1 and v.effective_on<=$2::date and ($3::uuid is null or v.id=$3) order by v.effective_on desc,v.version desc limit 1`,[series.id,on,pinnedVersionId||null])).rows[0];requireOk(v,409,'approvedInvestorVersionRequired');requireOk((await c.query("select 1 from ab.document_versions v join ab.documents d on d.id=v.document_id where v.id=$1 and (v.scan_status='clean' or ($2::boolean and v.scan_status='pending')) and not exists(select 1 from ab.audit_events a where a.entity_type='document'and a.entity_id=d.id::text and a.action='attachment_withdrawn')",[v.document_version_id,stagingManualApprovalEnabled()&&v.manual_unscanned==='true'])).rowCount,409,'signedInvestorVersionUnavailable');return {series,v,terms:{...cipher.open(v.terms_cipher),documentVersionId:v.document_version_id}};
}
export async function investorProfileData(c:any,cipher:any,p:any){
 if(!await investorRegistryReady(c))return cipher.open(p.payload_cipher);
 const v=(await c.query('select * from ab.investor_profile_versions where investor_id=$1 order by revision desc limit 1',[p.id])).rows[0];return {...cipher.open(p.payload_cipher),...(v?cipher.open(v.payload_cipher):{}),status:v?.status||'Active',revision:v?.revision||0};
}
export async function registryInvestorReferences(c:any,m:any,cipher:any,company?:string){
 if(!await investorRegistryReady(c))return null;const rows=(await c.query('select * from ab.investor_profiles order by created_at')).rows,items=[];
 for(const p of rows){const d=await investorProfileData(c,cipher,p);if(d.status!=='Active')continue;if(m.actor.roleId!=='owner'&&!(await c.query('select 1 from ab.investor_agreements where investor_id=$1'+(company?' and company_id=$2':''),[p.id,...(company?[company]:[])])).rowCount)continue;items.push({id:p.id,name:d.nameAr||d.nameEn,userId:p.user_id});}return items;
}
export async function registryFundingSnapshot(c:any,cipher:any,a:any,request:any,confirm:boolean){
 const pinned=request?.investor_agreement_version_id??(request?.payload_cipher?cipher.open(request.payload_cipher).investorAgreementVersionId:undefined);
 const current=await currentInvestorVersion(c,cipher,a.id,investorToday(),pinned);if(!current)return null;requireOk(confirm===true,422,'ownerConfirmationRequired');
 const p=(await c.query('select * from ab.investor_profiles where id=$1',[a.investor_id])).rows[0],profile=await investorProfileData(c,cipher,p);requireOk(profile.status==='Active',409,'investorInactive');
 return {...cipher.open(a.payload_cipher),...current.terms,agreementNumber:current.series.number,agreementVersionId:current.v.id,agreementVersion:current.v.version,contractScope:current.series.scope,agreementEffectiveOn:current.v.effective_date,approvedOn:investorToday()};
}
export async function recordInvestorFundingVersion(c:any,s:any,a:any,funding:string,terms:any,cipher:any){
 if(!terms.agreementVersionId)return;
 await c.query('insert into ab.investor_funding_versions(id,tenant_id,funding_id,version_id,approved_on,created_by)values($1,$2,$3,$4,$5,$6)',[randomUUID(),s.tenant_id,funding,terms.agreementVersionId,terms.approvedOn,s.user_id]);
 if(!a.user_id){requireOk((await c.query("select 1 from ab.users where id=$1 and role_id='owner'",[s.user_id])).rowCount,403,'ownerOnly');await c.query("update ab.investor_funding_requests set state='Accepted',response_cipher=$2 where id=$1",[funding,cipher.seal({reason:'Owner-confirmed allocation under independently signed version',agreementVersionId:terms.agreementVersionId,documentVersionId:terms.documentVersionId})]);}
}
export async function investorCurrentVersionInfo(c:any,cipher:any,agreement:string){try{const v=await currentInvestorVersion(c,cipher,agreement);return v?{id:v.v.id,number:v.series.number,version:v.v.version,effectiveOn:v.v.effective_date,registrationBaseFee:v.terms.registrationBaseFee,registrationShareAmount:v.terms.registrationShareAmount}:null;}catch(error:any){if(['approvedInvestorVersionRequired','signedInvestorVersionUnavailable'].includes(error.code))return null;throw error;}}
export async function effectiveInvestorAgreements(c:any,cipher:any,investorId:string,companyId:string,currency?:string,vehicleRequest?:'preview'|'save'){
 if(!await investorRegistryReady(c))return [];
 const profile=(await c.query('select * from ab.investor_profiles where id=$1 or user_id=$1',[investorId])).rows[0];
 if(!profile||(await investorProfileData(c,cipher,profile)).status!=='Active')return [];
 const agreements=(await c.query(`select * from ab.investor_agreements
  where investor_id=$1 and (company_id=$2 or company_id is null) and state='Active'
  and ($3::text is null or currency=$3)
  and (not $4::boolean or exists(select 1 from ab.investor_agreement_series s where s.agreement_id=investor_agreements.id
   and s.scope in ('vehicle_financing','legacy_vehicle_financing'))) order by created_at,id
  ${vehicleRequest==='save'?'for share':''}`,[profile.id,companyId,currency||null,!!vehicleRequest])).rows;
 const options=[];
 for(const agreement of agreements){
  const current=await investorCurrentVersionInfo(c,cipher,agreement.id);
  if(current)options.push({agreement,current});
 }
 return options;
}
export async function investorRecycledPrincipal(c:any,agreement:string){if(!await investorRegistryReady(c))return 0n;return V.units((await c.query('select coalesce(sum(p.amount),0)::text amount from ab.investor_principal_releases p join ab.investor_funding_requests f on f.id=p.funding_id where f.agreement_id=$1 and not exists(select 1 from ab.investor_principal_release_reversals x where x.release_id=p.id)',[agreement])).rows[0].amount);}
export async function investorReleasedForFunding(c:any,funding:string){if(!await investorRegistryReady(c))return 0n;return V.units((await c.query('select coalesce(sum(p.amount),0)::text amount from ab.investor_principal_releases p where funding_id=$1 and not exists(select 1 from ab.investor_principal_release_reversals x where x.release_id=p.id)',[funding])).rows[0].amount);}
export async function investorFixedRegistrationShare(c:any,f:any,terms:any,bills:any[]){
 if(terms.registrationShareAmount===undefined)return null;
 const source=(await c.query(`select existing.invoice_id from ab.investor_registration_sources existing where existing.funding_id=$1
  union all select i.id from ab.vehicle_invoices i join ab.vehicles v on v.id=i.vehicle_id and v.tenant_id=i.tenant_id
  where v.request_id=$2 and i.kind='admin' and i.source_key='investor-registration:'||$1::uuid::text
   and not exists(select 1 from ab.investor_registration_sources linked where linked.funding_id=$1)`,[f.id,f.request_id])).rows[0];if(!source)return {share:0n,sourcePending:bills.some(b=>b.kind==='admin'&&V.units(b.paid)>0n)};
 const bill=bills.find(b=>b.id===source.invoice_id);requireOk(bill,409,'registrationSourceUnavailable');const base=BigInt(V.units(terms.registrationBaseFee)),paid=BigInt(V.units(bill.paid));return {share:(paid>base?base:paid)*BigInt(V.units(terms.registrationShareAmount))/base,sourcePending:false,invoiceId:bill.id,plateCollections:V.money(paid)};
}
export async function pendingInvestorAmounts(c:any,cipher:any,tenantId:string){
 // The vehicle form stores investor selection in the encrypted request payload.
 // Existing financing links take precedence so a request is counted only once.
 const requests=(await c.query(`select r.payload_cipher,link.id linked_funding,link.investor_id,link.currency,link.amount,link.state,link.financing_state
  from ab.vehicle_requests r
  left join lateral (
   select f.id,a.investor_id,a.currency,f.amount,f.state,f.financing_state
   from ab.investor_funding_requests f join ab.investor_agreements a on a.tenant_id=f.tenant_id and a.id=f.agreement_id
   where f.tenant_id=r.tenant_id and f.request_id=r.id
   order by (f.financing_state<>'Terminated' and f.state in ('Requested','Accepted')) desc,f.created_at desc,f.id desc limit 1
  ) link on true
  where r.tenant_id=$1 and r.finance_type='investor' and r.funding_state in ('Requested','Approved')
   and not exists(select 1 from ab.vehicle_funds x where x.tenant_id=r.tenant_id and x.request_id=r.id)`,[tenantId])).rows;
 const amounts=new Map<string,Map<string,bigint>>();
 function add(id:string,currency:string,amount:string){
  if(!id||!currency||!amount)return;
  const group=amounts.get(id)??new Map<string,bigint>();
  group.set(currency,(group.get(currency)||0n)+V.units(amount));
  amounts.set(id,group);
 }
 for(const row of requests){
  if(row.linked_funding){
   if(row.financing_state!=='Terminated'&&['Requested','Accepted'].includes(row.state))
    add(row.investor_id,row.currency,row.amount);
   continue;
  }
  const request=cipher.open(row.payload_cipher);
  add(request.investorId,request.currency,request.expectedFunding);
 }
 return amounts;
}
export async function investorFundingOverview(c:any,cipher:any,profile:any,agreements:any[],pending?:Awaited<ReturnType<typeof pendingInvestorAmounts>>){
 const totals=new Map<string,{balance:bigint;unpaid:bigint}>();
 const forCurrency=(currency:string)=>{
  let total=totals.get(currency);
  if(!total){total={balance:0n,unpaid:0n};totals.set(currency,total);}
  return total;
 };
 for(const a of agreements)forCurrency(a.currency).balance+=V.units(a.statement.capital.unused);
 const amounts=pending??await pendingInvestorAmounts(c,cipher,profile.tenant_id);
 for(const id of new Set([profile.id,profile.user_id].filter(Boolean))){
  for(const [currency,amount] of amounts.get(id)||[])forCurrency(currency).unpaid+=amount;
 }
 return [...totals].sort(([a],[b])=>a.localeCompare(b)).map(([currency,total])=>({
  currency,balance:V.money(total.balance),unpaid:V.money(total.unpaid)
 }));
}
export function investorRegisterTotals(statements:any[]){
 const groups=new Map<string,any>();
 for(const row of statements){
  const {capital,entitlement,financings}=row;
  const current=groups.get(capital.currency)||{currency:capital.currency,vehicles:new Set<string>(),values:new Map<string,bigint>()};
  for(const financing of financings)if(financing.vehicle?.id&&V.units(financing.actualSpent)>0n)current.vehicles.add(financing.vehicle.id);
  const values={capitalReceived:capital.received,actualSpent:capital.financed,availableFunding:capital.unusedAfterReservations,
   investorCollected:entitlement.accrued,investorTransferred:entitlement.paid,investorUnpaid:V.money(V.units(entitlement.available)+V.units(entitlement.reserved)),
   capitalReturned:capital.refunded,capitalRemaining:capital.remainingPrincipal};
  for(const [key,value] of Object.entries(values))current.values.set(key,(current.values.get(key)||0n)+V.units(value as string));
  groups.set(capital.currency,current);
 }
 return [...groups.values()].map(row=>({currency:row.currency,vehicleCount:row.vehicles.size,
  ...Object.fromEntries([...row.values].map(([key,value])=>[key,V.money(value)]))}));
}
export async function investorRegistryDocumentRead(c:any,m:any,document:string){
 if(!await investorRegistryReady(c))return false;
 const profile=(await c.query('select p.user_id from ab.investor_profile_documents l join ab.document_versions v on v.id=l.version_id join ab.investor_profiles p on p.id=l.investor_id where v.document_id=$1',[document])).rows;
 if(profile.some((p:any)=>m.actor.roleId==='owner'||p.user_id===m.actor.id))return true;
 return !!(await c.query('select 1 from ab.investor_agreement_versions v join ab.document_versions d on d.id=v.document_version_id join ab.investor_agreement_series s on s.id=v.series_id join ab.investor_profiles p on p.id=s.investor_id where d.document_id=$1 and p.user_id=$2',[document,m.actor.id])).rowCount;
}
export async function investorCapitalMovements(c:any,a:any,view:any,ownerCipher?:any){
 if(!await investorSeries(c,a.id))return null;
 const items:any[]=view.receipts.map((r:any)=>({id:'deposit:'+(r.cashReceiptId||r.operationId),kind:'capital_deposit',amount:r.amount,date:r.date,state:'Approved',source:r.cashReceiptId||r.operationId,currency:a.currency}));
 const funding=(await c.query('select f.id,f.amount::text,f.state,f.financing_state,f.created_at,v.id funds_id,v.created_at funded_at from ab.investor_funding_requests f left join ab.vehicle_funds v on v.request_id=f.request_id where f.agreement_id=$1',[a.id])).rows;
 for(const r of view.cashRefunds||[])items.push({id:'cash-refund:'+r.id,kind:'capital_refund',amount:r.amount,date:r.date,state:'Paid',source:r.id,currency:a.currency});
 const payments=new Map(ownerCipher&&funding.some((f:any)=>f.funds_id)
  ?(await fundingPayments(c,ownerCipher,a.investor_id)).map(p=>[p.fundingId,p]):[]);
 for(const f of funding)items.push({details:payments.get(f.id),id:'funding:'+f.id,kind:f.funds_id?'vehicle_funding':'funding_reservation',amount:f.amount,date:f.funded_at||f.created_at,state:f.financing_state!=='Active'?f.financing_state:f.funds_id?'Funded':f.state,source:f.id,currency:a.currency});
 const collections=(await c.query("select x.id,x.amount::text,x.created_at,x.invoice_id,exists(select 1 from ab.finance_allocation_reversals rev where rev.allocation_id=x.id) reversed from ab.vehicle_allocations x join ab.vehicle_invoices i on i.id=x.invoice_id join ab.vehicles v on v.id=i.vehicle_id join ab.investor_funding_requests f on f.request_id=v.request_id where f.agreement_id=$1 and i.kind='finance'",[a.id])).rows;
 for(const r of collections)items.push({id:'collection:'+r.id,kind:'installment_collection',amount:r.amount,date:r.created_at,state:r.reversed?'Reversed':'Collected',source:r.invoice_id,currency:a.currency});
 const releases=(await c.query('select p.*,x.id reversal_id,x.created_at reversed_at from ab.investor_principal_releases p join ab.investor_funding_requests f on f.id=p.funding_id left join ab.investor_principal_release_reversals x on x.release_id=p.id where f.agreement_id=$1',[a.id])).rows;
 for(const r of releases){items.push({id:'release:'+r.id,kind:'principal_released',amount:String(r.amount),date:r.effective_on,state:r.reversal_id?'Reversed':'Approved',source:r.id,currency:a.currency,canReverse:!r.reversal_id&&!ownerCipher?.open(r.payload_cipher).settlement});if(r.reversal_id)items.push({id:'reversal:'+r.reversal_id,kind:'release_reversal',amount:String(r.amount),date:r.reversed_at,state:'Approved',source:r.id,currency:a.currency});}
 for(const r of view.payouts)items.push({id:'payout:'+r.id,kind:r.kind,amount:r.amount,date:r.issuedOn,state:r.status,source:r.voucherId,currency:a.currency});
 return items.sort((x,y)=>(new Date(x.date).getTime()||0)-(new Date(y.date).getTime()||0)||x.id.localeCompare(y.id));
}
export const investorBankKeys=['bankName','accountHolder','accountNumber','iban'];
export async function investorProfileLock(c:any,key:string){await c.query("select pg_advisory_xact_lock(hashtext($1))",['investor-profile:'+key]);}
export function validateInvestorBank(d:any,complete=false){d.iban=BankPolicy.normalize(d.iban||'');requireOk(!d.iban||BankPolicy.validIban(d.iban),422,'invalidIban');if(complete)requireOk(investorBankKeys.every(k=>typeof d[k]==='string'&&d[k].trim()),422,'investorBankIncomplete');return d;}
export function investorBankFingerprint(cipher:any,d:any){return cipher.digest(JSON.stringify(investorBankKeys.map(k=>String(d[k]||'').trim())));}
export async function approvedInvestorBank(c:any,cipher:any,key:string){if(!await investorRegistryReady(c))return null;await investorProfileLock(c,key);const p=(await c.query('select * from ab.investor_profiles where id=$1',[key])).rows[0];requireOk(p,404,'notFound');const d=validateInvestorBank(await investorProfileData(c,cipher,p),true),fingerprint=investorBankFingerprint(cipher,d);requireOk(d.bankApproval?.fingerprint===fingerprint,409,'investorBankApprovalRequired');return {fingerprint,approvedBy:d.bankApproval.actorId,approvedAt:d.bankApproval.at};}
const investorIdentity=(cipher:any,d:any)=>{const normalize=(v:string)=>v.normalize('NFKC').replace(/\s|[-/]/g,'').toUpperCase();return cipher.digest([d.type,normalize(d.identityAuthority),normalize(d.identityNumber)].join(':'));};
const profileFields=z.object({nameAr:text,nameEn:text,type:z.enum(['individual','company']),identityNumber:text,identityAuthority:text,nationality:text,phone:text,email:z.union([z.email(),z.literal('')]).default(''),address:text,bankName:z.string().trim().max(2000).default(''),accountHolder:z.string().trim().max(2000).default(''),accountNumber:z.string().trim().max(2000).default(''),iban:z.string().trim().max(64).default(''),notes:z.string().max(4000).default('')}).strict();
const versionFields=z.object({effectiveOn:z.iso.date(),registrationBaseFee:positive,registrationShareAmount:money,documentVersionId:id,principalRecoveryMethod:z.enum(['principal_first','pro_rata']).optional(),yieldBps:z.number().int().min(0).max(10000).default(0),capitalReturnFrom:z.iso.date().optional(),returnsDueFrom:z.iso.date().optional(),notes:z.string().max(4000).default('')}).strict();
export function registerInvestorRegistry(app:any,call:any,cipher:any,{statement,event,manager}:any){
 const route=(fn:any)=>call(async(c:any,m:any,s:any,r:any)=>{requireOk(await investorRegistryReady(c),503,'investorRegistryReviewPending');if(r.method!=='GET')requireOk(r.headers['idempotency-key'],422,'idempotencyRequired');return fn(c,m,s,r);});
 const owner=(m:any)=>requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 async function profile(c:any,m:any,key:string){const p=(await c.query('select * from ab.investor_profiles where id=$1',[id.parse(key)])).rows[0];requireOk(p,404,'notFound');requireOk(m.actor.roleId==='owner'||p.user_id===m.actor.id||(await c.query('select 1 from ab.investor_agreements where investor_id=$1',[p.id])).rowCount,403,'denied');return p;}
 async function root(c:any,m:any,key:string,write=false){const a=(await c.query('select a.*,p.user_id from ab.investor_agreements a join ab.investor_profiles p on p.id=a.investor_id where a.id=$1 for update of a',[id.parse(key)])).rows[0];requireOk(a,404,'notFound');requireOk(write?m.actor.roleId==='owner':a.user_id===m.actor.id||manager(m,a.company_id),403,'denied');return a;}
 async function proof(c:any,m:any,key:string,company?:string,allowPending=false){const d=(await c.query('select v.*,d.company_id,d.user_id from ab.document_versions v join ab.documents d on d.id=v.document_id where v.id=$1',[key])).rows[0];requireOk(d&&!(await c.query("select 1 from ab.audit_events where entity_type='document'and entity_id=$1 and action='attachment_withdrawn'",[d.document_id])).rowCount&&(d.scan_status==='clean'||allowPending&&d.scan_status==='pending')&&['application/pdf','image/png','image/jpeg','image/webp'].includes(d.mime)&&(company?d.company_id===company:d.company_id===null&&d.user_id===m.actor.id),422,'cleanInvestorDocumentRequired');return d;}
 async function draftProof(c:any,m:any,key:string,company?:string){
  const {rows:[cap]}=await c.query("select to_regprocedure('ab.investor_approval_requires_clean_document()') is not null as ready");
  return proof(c,m,key,company,cap.ready);
 }
 const withdrawnDraft = (versionAlias:string) => `exists(select 1 from ab.audit_events e where e.tenant_id=${versionAlias}.tenant_id and e.entity_type='investor_agreement_version' and e.entity_id=${versionAlias}.id::text and e.action='investor_agreement_draft_withdrawn')`;
 async function versions(c:any,series:string){const manualAvailable=await stagingManualApprovalAvailable(c);const replacementAvailable=(await c.query("select to_regprocedure('ab.investor_draft_document_guard()') is not null as ready")).rows[0].ready;return (await c.query(`select v.*,v.effective_on::text effective_date,a.id approval_id,to_jsonb(a)->>'manual_unscanned' manual_unscanned,d.scan_status,${withdrawnDraft('v')} withdrawn,(select e.fields[3] from ab.audit_events e where e.tenant_id=v.tenant_id and e.actor_type='service' and e.action='scanned' and e.entity_type='document_version' and e.entity_id=d.id::text and e.fields[2]='rejected' order by e.created_at desc limit 1) scan_rejection_reason from ab.investor_agreement_versions v left join ab.document_versions d on d.id=v.document_version_id and d.tenant_id=v.tenant_id left join ab.investor_version_approvals a on a.version_id=v.id where v.series_id=$1 order by v.version`,[series])).rows.map((v:any)=>({id:v.id,version:v.version,effectiveOn:v.effective_date,status:v.approval_id?'Approved':v.withdrawn?'Withdrawn':'Draft',documentScanStatus:v.scan_status||null,manualApproval:v.manual_unscanned==='true',canApproveManually:!v.withdrawn&&manualAvailable&&v.scan_status==='pending'&&!v.approval_id,documentScanRejectionReason:v.scan_rejection_reason||null,createdAt:v.created_at,...cipher.open(v.terms_cipher),documentVersionId:v.document_version_id,canReplaceDraft:replacementAvailable&&!v.approval_id&&!v.withdrawn}));}
 async function addVersion(c:any,m:any,s:any,series:any,d:any){requireOk(V.units(d.registrationShareAmount)<=V.units(d.registrationBaseFee),422,'registrationShareExceedsBase');await draftProof(c,m,d.documentVersionId,series.company_id);const number=(await c.query('select coalesce(max(version),0)+1 n from ab.investor_agreement_versions where series_id=$1',[series.id])).rows[0].n,key=randomUUID();const company=m.state.companies.find((co:any)=>co.id===series.company_id);const terms={...d,...(!d.principalRecoveryMethod?{collectionPolicy:'explicit_records',principalRecoveryMethod:null,capitalReturnFrom:null,returnsDueFrom:null}:{}),companyLicenseId:company?.licenseId||null,companyLicenseNumber:company?.tradeLicenseNumber||'',registrationBps:0,serviceBps:0,feeBasis:'collected_gross',feeRecognition:'explicit_registration_invoice_collections',currency:series.currency};await c.query('insert into ab.investor_agreement_versions(id,tenant_id,series_id,version,effective_on,document_version_id,terms_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)',[key,s.tenant_id,series.id,number,d.effectiveOn,d.documentVersionId,cipher.seal(terms),s.user_id]);await event(c,s,series.investor_id,series.agreement_id,'agreement_version_created',{versionId:key,version:number,effectiveOn:d.effectiveOn,documentVersionId:d.documentVersionId});return {id:key,version:number,saved:true,status:'Draft'};}
 app.get('/api/investor-registry/profiles',route(async(c:any,m:any)=>{const result=[];const agreements=(await c.query('select * from ab.investor_agreements')).rows;for(const p of(await c.query('select p.*,v.payload_cipher latest_cipher,v.status latest_status,v.revision latest_revision from ab.investor_profiles p left join lateral(select payload_cipher,status,revision from ab.investor_profile_versions where investor_id=p.id order by revision desc limit 1)v on true order by p.created_at desc')).rows){const d={...cipher.open(p.payload_cipher),...(p.latest_cipher?cipher.open(p.latest_cipher):{}),status:p.latest_status||'Active',revision:p.latest_revision||0};const allowed=agreements.filter((a:any)=>a.investor_id===p.id&&(m.actor.roleId==='owner'||p.user_id===m.actor.id||manager(m,a.company_id)));
 if(m.actor.roleId!=='owner'&&p.user_id!==m.actor.id&&!allowed.length)continue;
 const summaries=[];for(const a of allowed)summaries.push(await statement(c,cipher,a));
 result.push({id:p.id,userId:p.user_id,nameAr:d.nameAr,nameEn:d.nameEn,type:d.type||'individual',status:d.status,revision:d.revision,financialTotals:investorRegisterTotals(summaries)});}return {rows:result,canCreate:m.actor.roleId==='owner',groupAgreementsAvailable:await groupInvestorAgreementsReady(c)};}));
 const draftPrefix=(userId:string)=>'investor-profile-draft:'+userId+':';
 app.get('/api/investor-registry/drafts',route(async(c:any,m:any,s:any)=>{
  owner(m);
  const prefix=draftPrefix(s.user_id);
  const {rows}=await c.query("select key,value from ab.settings where left(key,length($1))=$1 and not (value ? 'completed') order by value->>'savedAt' desc limit 100",[prefix]);
  return {rows:rows.map((row:any)=>{
   const values=cipher.open(row.value.payload);
   return {id:row.key.slice(prefix.length),name:values.nameAr||values.nameEn||'',savedAt:row.value.savedAt};
  })};
 }));
 app.get('/api/investor-registry/drafts/:id',route(async(c:any,m:any,s:any,r:any)=>{
  owner(m);
  const draftId=id.parse(r.params.id);
  const {rows}=await c.query("select value from ab.settings where key=$1 and not (value ? 'completed')",[draftPrefix(s.user_id)+draftId]);
  requireOk(rows.length,404,'notFound');
  return {id:draftId,fields:cipher.open(rows[0].value.payload)};
 }));
 app.post('/api/investor-registry/drafts/:id',route(async(c:any,m:any,s:any,r:any)=>{
  owner(m);
  const draftId=id.parse(r.params.id);
  const fields=z.record(z.string().max(64),z.string().max(4000)).parse(r.body);
  requireOk(JSON.stringify(fields).length<=24000,422,'invalid');
  const saved=await c.query("insert into ab.settings(tenant_id,key,value) values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value where not (ab.settings.value ? 'completed')",
   [s.tenant_id,draftPrefix(s.user_id)+draftId,{savedAt:new Date().toISOString(),payload:cipher.seal(fields)}]);
  requireOk(saved.rowCount,409,'draftReadOnly');
  return {id:draftId};
 }));
 app.post('/api/investor-registry/profiles',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const {userId,draftId,...d}=profileFields.extend({userId:id.optional(),draftId:id.optional()}).strict().parse(r.body);validateInvestorBank(d);if(userId)requireOk(m.state.users.some((u:any)=>u.id===userId&&u.roleId==='investor'&&u.status==='Active'),422,'existingInvestorLoginRequired');const identity=investorIdentity(cipher,d);const existing=(await c.query('select id from ab.investor_profiles where identity_hash=$1 or id in(select investor_id from ab.investor_identity_links where identity_hash=$1)or($2::uuid is not null and user_id=$2) order by (identity_hash=$1) desc nulls last,id limit 1',[identity,userId||null])).rows[0];if(existing)throw Object.assign(new ApiError(409,'investorExists'),{existingInvestorId:existing.id});const key=randomUUID();await c.query('insert into ab.investor_profiles(id,tenant_id,user_id,payload_cipher,created_by,identity_hash)values($1,$2,$3,$4,$5,$6)',[key,s.tenant_id,userId||null,cipher.seal(d),s.user_id,identity]);await investorNumbers(c,cipher,s.tenant_id,true);await c.query("insert into ab.investor_profile_versions(id,tenant_id,investor_id,revision,status,payload_cipher,created_by)values($1,$2,$3,1,'Active',$4,$5)",[randomUUID(),s.tenant_id,key,cipher.seal(d),s.user_id]);await c.query('insert into ab.investor_identity_links(id,tenant_id,investor_id,identity_hash,created_by)values($1,$2,$3,$4,$5)',[randomUUID(),s.tenant_id,key,identity,s.user_id]);if(draftId)await c.query("update ab.settings set value='{\"completed\":true}'::jsonb where key=$1",[draftPrefix(s.user_id)+draftId]);await ensureInvestorCapitalAccount(c,cipher,s,key);await event(c,s,key,null,'independent_profile_created',{companyRequired:false,authenticationCreated:false});return {id:key,saved:true};}));
 app.get('/api/investor-registry/profiles/:id',route(async(c:any,m:any,_s:any,r:any)=>{const p=await profile(c,m,r.params.id),d=await investorProfileData(c,cipher,p),agreements=(await c.query('select * from ab.investor_agreements where investor_id=$1 order by created_at',[p.id])).rows;const records=[];for(const a of agreements){if(p.user_id!==m.actor.id&&!manager(m,a.company_id))continue;const series=await investorSeries(c,a.id);records.push({id:a.id,companyId:a.company_id,currency:a.currency,state:a.state,series,versions:series?await versions(c,series.id):[],statement:await statement(c,cipher,a)});}for(const a of records){a.statement.capital.activeAllocated=V.money(a.statement.financings.filter((f:any)=>f.fundingState==='Funded').reduce((n:bigint,f:any)=>n+(BigInt(V.units(f.amount))>BigInt(V.units(f.capitalCollected))?BigInt(V.units(f.amount))-BigInt(V.units(f.capitalCollected)):0n),0n));a.statement.capital.activeFinancings=String(a.statement.financings.filter((f:any)=>f.fundingState==='Funded'&&f.state==='Active').length);a.statement.capital.closedFinancings=String(a.statement.financings.filter((f:any)=>f.state==='Terminated').length);}const documents=m.actor.roleId==='owner'||p.user_id===m.actor.id?(await c.query(`select l.*,v.original_name,v.scan_status,v.mime,v.sha256,v.size,exists(select 1 from ab.audit_events x where x.entity_type='document'and x.entity_id=v.document_id::text and x.action='attachment_withdrawn') withdrawn from ab.investor_profile_documents l join ab.document_versions v on v.id=l.version_id where investor_id=$1 order by created_at`,[p.id])).rows:[];const links=documents.length?(await c.query("select payload_cipher from ab.investor_events where investor_id=$1 and kind='profile_document_linked' order by created_at desc",[p.id])).rows.map((x:any)=>cipher.open(x.payload_cipher)):[];const classifications=new Map();for(const link of links)if(!classifications.has(link.versionId))classifications.set(link.versionId,link.classification);for(const doc of documents){doc.classification=classifications.get(doc.version_id)||doc.kind;doc.canRemove=m.actor.roleId==='owner'&&!doc.withdrawn;}
 const privateAccess=m.actor.roleId==='owner'||p.user_id===m.actor.id,visible=privateAccess?d:{nameAr:d.nameAr,nameEn:d.nameEn,type:d.type,status:d.status,nationality:d.nationality,phone:d.phone,email:d.email,address:d.address};const history=(await c.query('select id,kind,agreement_id,created_at from ab.investor_events where investor_id=$1 order by created_at desc,id limit 500',[p.id])).rows;return {id:p.id,userId:p.user_id,...visible,history,canEdit:m.actor.roleId==='owner',documents,agreements:records,financialTotals:m.actor.roleId==='owner'?investorRegisterTotals(records.map(a=>a.statement)):[],fundingOverview:m.actor.roleId==='owner'?await investorFundingOverview(c,cipher,p,records):[],...(m.actor.roleId==='owner'?{electronicAccessAvailable:!!(await c.query("select to_regprocedure('ab.investor_link_login(uuid,uuid)')ok")).rows[0].ok,loginOptions:m.state.users.filter((u:any)=>u.roleId==='investor'&&u.status==='Active').map((u:any)=>({id:u.id,name:u.nameAr||u.nameEn||u.username}))}:{} )};}));
 app.post('/api/investor-registry/profiles/:id/details',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const p=await profile(c,m,r.params.id),d=profileFields.extend({revision:z.number().int().nonnegative(),status:z.enum(['Active','Suspended','Terminated']),confirm:z.literal(true)}).parse(r.body),before=(await investorProfileLock(c,p.id),await investorProfileData(c,cipher,p));requireOk(d.revision===before.revision,409,'revisionConflict');requireOk(before.status!=='Terminated'||d.status==='Terminated',409,'investorTerminal');requireOk(!before.identityNumber||d.identityNumber===before.identityNumber&&d.identityAuthority===before.identityAuthority&&d.type===before.type,409,'investorIdentityCorrectionRequired');validateInvestorBank(d);const identity=investorIdentity(cipher,d);requireOk(!(await c.query('select 1 from ab.investor_profiles where identity_hash=$1 and id<>$2 union all select 1 from ab.investor_identity_links where identity_hash=$1 and investor_id<>$2',[identity,p.id])).rowCount,409,'investorExists');if(!(await c.query('select 1 from ab.investor_identity_links where investor_id=$1',[p.id])).rowCount)await c.query('insert into ab.investor_identity_links(id,tenant_id,investor_id,identity_hash,created_by)values($1,$2,$3,$4,$5)',[randomUUID(),s.tenant_id,p.id,identity,s.user_id]);const {revision,confirm,...details}=d;await c.query('insert into ab.investor_profile_versions(id,tenant_id,investor_id,revision,status,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),s.tenant_id,p.id,before.revision+1,d.status,cipher.seal({...details,...(before.bankApproval&&investorBankFingerprint(cipher,before)===investorBankFingerprint(cipher,details)?{bankApproval:before.bankApproval}:{})}),s.user_id]);await event(c,s,p.id,null,'profile_revision_created',{revision:before.revision+1,status:d.status});return {saved:true,id:p.id};}));
 app.post('/api/investor-registry/profiles/:id/documents',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const p=await profile(c,m,r.params.id);await investorProfileLock(c,p.id);const d=z.object({versionId:id,kind:z.enum(['identity','license','bank','other']),classification:z.enum(['idFront','idBack','tradeLicense','passport','bank','other']).optional()}).strict().parse(r.body),file=await proof(c,m,d.versionId);requireOk(['application/pdf','image/png','image/jpeg'].includes(file.mime),422,'invalidFile');const old=(await c.query('select l.version_id,v.sha256 from ab.investor_profile_documents l join ab.document_versions v on v.id=l.version_id where investor_id=$1',[p.id])).rows;requireOk(!old.some((x:any)=>x.version_id===d.versionId||x.sha256===file.sha256),409,'duplicateInvestorDocument');await c.query('insert into ab.investor_profile_documents(id,tenant_id,investor_id,version_id,kind,created_by)values($1,$2,$3,$4,$5,$6)',[randomUUID(),s.tenant_id,p.id,d.versionId,d.kind,s.user_id]);await event(c,s,p.id,null,'profile_document_linked',d);return {saved:true};}));
 app.post('/api/investor-registry/profiles/:id/documents/:versionId/withdraw',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const p=await profile(c,m,r.params.id),d=z.object({reason:text,confirm:z.literal(true)}).strict().parse(r.body),file=(await c.query('select v.document_id from ab.investor_profile_documents l join ab.document_versions v on v.id=l.version_id where l.investor_id=$1 and l.version_id=$2',[p.id,id.parse(r.params.versionId)])).rows[0];requireOk(file,404,'notFound');const result=await withdrawAttachment(c,s.tenant_id,s.user_id,'document',file.document_id,d.reason);await event(c,s,p.id,null,'profile_document_withdrawn',{versionId:r.params.versionId,historyRetained:true});return result;}));
 app.post('/api/investor-registry/profiles/:id/bank-approve',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const p=await profile(c,m,r.params.id),d=z.object({revision:z.number().int().positive(),confirm:z.literal(true)}).strict().parse(r.body);await investorProfileLock(c,p.id);const before=validateInvestorBank(await investorProfileData(c,cipher,p),true);requireOk(d.revision===before.revision,409,'revisionConflict');if(before.bankApproval?.fingerprint===investorBankFingerprint(cipher,before))return {saved:true,alreadyApproved:true};const bankApproval={fingerprint:investorBankFingerprint(cipher,before),actorId:s.user_id,at:new Date().toISOString()},next={...before,bankApproval};await c.query('insert into ab.investor_profile_versions(id,tenant_id,investor_id,revision,status,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),s.tenant_id,p.id,before.revision+1,before.status,cipher.seal(next),s.user_id]);await event(c,s,p.id,null,'bank_details_approved',{revision:before.revision+1});return {saved:true};}));
 app.post('/api/investor-registry/profiles/:id/electronic-access',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const p=await profile(c,m,r.params.id),d=z.object({userId:id,confirm:z.literal(true)}).strict().parse(r.body);requireOk((await c.query("select to_regprocedure('ab.investor_link_login(uuid,uuid)')ok")).rows[0].ok,503,'investorElectronicAccessPending');if(p.user_id===d.userId)return {saved:true,alreadyLinked:true};await c.query('select ab.investor_link_login($1,$2)',[p.id,d.userId]);await event(c,s,p.id,null,'existing_login_linked',{userId:d.userId,authenticationCreated:false,grantsChanged:false});return {saved:true};}));
 app.post('/api/investor-registry/agreements',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const d=versionFields.extend({investorId:id,companyId:id.optional(),openingBalance:money.optional(),currency:z.string().regex(/^[A-Z]{3}$/).default('AED'),mode:z.enum(['prefunded','committed']),pledged:money.optional(),scope:z.string().trim().min(1).max(120).default('vehicle_financing')}).strict().parse(r.body),p=await profile(c,m,d.investorId),pd=await investorProfileData(c,cipher,p);requireOk(pd.status==='Active',409,'investorInactive');const companyId=d.companyId??null;
 if(companyId){
  requireOk(d.pledged!==undefined&&d.openingBalance===undefined,422,'invalid');
  requireOk(m.state.companies.some((co:any)=>co.id===companyId),403,'denied');
 }else{
  requireOk(await groupInvestorAgreementsReady(c),503,'investorRegistryReviewPending');
  requireOk(d.openingBalance!==undefined&&d.pledged===undefined,422,'invalid');
 }
 await investorProfileLock(c,p.id);await draftProof(c,m,d.documentVersionId,d.companyId);requireOk(!(await c.query('select 1 from ab.investor_agreement_series where investor_id=$1 and company_id is not distinct from $2::uuid and currency=$3 and scope=$4',[p.id,companyId,d.currency,d.scope])).rowCount,409,'agreementScopeExists');const key=randomUUID(),seriesId=randomUUID(),number='INV-'+seriesId.slice(0,8).toUpperCase();await c.query("insert into ab.investor_agreements(id,tenant_id,company_id,investor_id,mode,currency,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)",[key,s.tenant_id,companyId,p.id,d.mode,d.currency,cipher.seal({...d,pledged:d.pledged??d.openingBalance,registrationBps:0,serviceBps:0,feeBasis:'collected_gross',legalBasis:'Independent signed version '+number}),s.user_id]);const series={id:seriesId,investor_id:p.id,agreement_id:key,company_id:companyId,currency:d.currency};await c.query('insert into ab.investor_agreement_series(id,tenant_id,agreement_id,investor_id,company_id,currency,scope,number,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[seriesId,s.tenant_id,key,p.id,d.companyId,d.currency,d.scope,number,s.user_id]);const {investorId,companyId:requestCompanyId,currency,mode,pledged,openingBalance,scope,...terms}=d;return {...await addVersion(c,m,s,series,terms),agreementId:key,number};}));
 app.post('/api/investor-registry/agreements/:id/adopt',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const a=await root(c,m,r.params.id,true),d=versionFields.extend({scope:z.string().min(1).max(120),confirm:z.literal(true)}).strict().parse(r.body);requireOk(!await investorSeries(c,a.id),409,'agreementSeriesExists');requireOk(a.state==='Active',409,'investmentInactive');const seriesId=randomUUID(),series={id:seriesId,agreement_id:a.id,investor_id:a.investor_id,company_id:a.company_id,currency:a.currency};await c.query('insert into ab.investor_agreement_series(id,tenant_id,agreement_id,investor_id,company_id,currency,scope,number,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[seriesId,s.tenant_id,a.id,a.investor_id,a.company_id,a.currency,d.scope,'INV-'+seriesId.slice(0,8).toUpperCase(),s.user_id]);const {scope,confirm,...terms}=d;return {...await addVersion(c,m,s,series,terms),agreementId:a.id,legacyFinancialDataUnchanged:true};}));
 app.get('/api/investor-registry/agreements/:id/versions',route(async(c:any,m:any,_s:any,r:any)=>{const a=await root(c,m,r.params.id),series=await investorSeries(c,a.id);requireOk(series,404,'notFound');return {series,rows:await versions(c,series.id)};}));
 app.post('/api/investor-registry/agreements/:id/versions',route(async(c:any,m:any,s:any,r:any)=>{const a=await root(c,m,r.params.id,true),series=await investorSeries(c,a.id);requireOk(series&&a.state==='Active',409,'investmentInactive');return addVersion(c,m,s,series,versionFields.parse(r.body));}));
 app.post('/api/investor-registry/agreements/:id/replace-rejected-document',route(async(c:any,m:any,s:any,r:any)=>{
  owner(m);
  const a=await root(c,m,r.params.id,true),series=await investorSeries(c,a.id);
  requireOk(series,404,'notFound');
  const d=z.object({rejectedVersionId:id,documentVersionId:id}).strict().parse(r.body);
  const latest=(await c.query(`select v.*,doc.scan_status,approval.id approval_id,${withdrawnDraft('v')} withdrawn
   from ab.investor_agreement_versions v
   join ab.document_versions doc on doc.id=v.document_version_id and doc.tenant_id=v.tenant_id
   left join ab.investor_version_approvals approval on approval.version_id=v.id and approval.tenant_id=v.tenant_id
   where v.series_id=$1 and v.tenant_id=$2 order by v.version desc limit 1`,[series.id,s.tenant_id])).rows[0];
  requireOk(latest?.id===d.rejectedVersionId&&latest.scan_status==='rejected'&&!latest.approval_id&&!latest.withdrawn,409,'rejectedDraftReplacementUnavailable');
  const terms={...cipher.open(latest.terms_cipher),documentVersionId:d.documentVersionId};
  return addVersion(c,m,s,series,terms);
 }));
 app.patch('/api/investor-registry/versions/:id/document',route(async(c:any,m:any,s:any,r:any)=>{
  owner(m);
  const key=id.parse(r.params.id);
  const d=z.object({documentVersionId:id,previousDocumentVersionId:id}).strict().parse(r.body);
  const series=(await c.query('select s.agreement_id from ab.investor_agreement_versions v join ab.investor_agreement_series s on s.id=v.series_id where v.id=$1',[key])).rows[0];
  requireOk(series,404,'notFound');
  const a=await root(c,m,series.agreement_id,true);
  const prior=(await c.query(`select v.document_version_id,approval.id approval_id,${withdrawnDraft('v')} withdrawn from ab.investor_agreement_versions v left join ab.investor_version_approvals approval on approval.version_id=v.id where v.id=$1`,[key])).rows[0];
  requireOk(prior&&!prior.approval_id&&!prior.withdrawn&&prior.document_version_id===d.previousDocumentVersionId,409,'draftDocumentChanged');
  await draftProof(c,m,d.documentVersionId,a.company_id);
  const updated=await c.query('update ab.investor_agreement_versions set document_version_id=$1 where id=$2 returning id',[d.documentVersionId,key]);
  requireOk(updated.rowCount===1,409,'draftDocumentChanged');
  await event(c,s,a.investor_id,a.id,'agreement_draft_document_replaced',{versionId:key,previousDocumentVersionId:prior.document_version_id,documentVersionId:d.documentVersionId});
  return {saved:true};
 }));
 app.post('/api/investor-registry/versions/:id/withdraw',route(async(c:any,m:any,s:any,r:any)=>{
  owner(m);
  z.object({confirm:z.literal(true)}).strict().parse(r.body);
  const key=id.parse(r.params.id);
  const series=(await c.query('select s.agreement_id from ab.investor_agreement_versions v join ab.investor_agreement_series s on s.id=v.series_id where v.id=$1',[key])).rows[0];
  requireOk(series,404,'notFound');
  const a=await root(c,m,series.agreement_id,true);
  const version=(await c.query(`select approval.id approval_id,${withdrawnDraft('v')} withdrawn
   from ab.investor_agreement_versions v left join ab.investor_version_approvals approval on approval.version_id=v.id
   where v.id=$1`,[key])).rows[0];
  requireOk(version&&!version.approval_id,409,'draftDocumentChanged');
  if(version.withdrawn)return {saved:true};
  await audit(c,s.tenant_id,s.user_id,'investor_agreement_draft_withdrawn','investor_agreement_version',key,[]);
  await event(c,s,a.investor_id,a.id,'agreement_draft_withdrawn',{versionId:key});
  return {saved:true};
 }));
 app.post('/api/investor-registry/versions/:id/approve',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const input=z.object({confirm:z.literal(true),manualUnscanned:z.literal(true).optional()}).strict().parse(r.body);
 const manual=input.manualUnscanned===true;
 if(manual)requireOk(await stagingManualApprovalAvailable(c),409,'manualAgreementApprovalUnavailable');const v=(await c.query('select v.*,v.effective_on::text effective_date,s.agreement_id,s.investor_id,s.company_id from ab.investor_agreement_versions v join ab.investor_agreement_series s on s.id=v.series_id where v.id=$1',[id.parse(r.params.id)])).rows[0];requireOk(v,404,'notFound');await root(c,m,v.agreement_id,true);const current=(await c.query(`select v.document_version_id,${withdrawnDraft('v')} withdrawn from ab.investor_agreement_versions v where v.id=$1`,[v.id])).rows[0];requireOk(current?.document_version_id===v.document_version_id&&!current.withdrawn,409,'draftDocumentChanged');const document=await proof(c,m,v.document_version_id,v.company_id,manual);
 if(manual)requireOk(document.scan_status==='pending',409,'manualAgreementApprovalUnavailable');const prior=(await c.query('select max(a.effective_on)::text effective_day,max(v.version) latest_version from ab.investor_version_approvals a join ab.investor_agreement_versions v on v.id=a.version_id where a.series_id=$1',[v.series_id])).rows[0];
 requireOk(prior.latest_version===null||(v.version>prior.latest_version&&v.effective_date>=investorToday()&&v.effective_date>=prior.effective_day),409,'versionEffectiveConflict');await c.query('insert into ab.investor_version_approvals(id,tenant_id,series_id,version_id,effective_on,created_by'+(manual?',manual_unscanned':'')+')values($1,$2,$3,$4,$5,$6'+(manual?',true':'')+')',[randomUUID(),s.tenant_id,v.series_id,v.id,v.effective_date,s.user_id]);await event(c,s,v.investor_id,v.agreement_id,'agreement_version_approved',{versionId:v.id,effectiveOn:v.effective_date,priorFinancingUnchanged:true,manualUnscanned:manual});return {saved:true};}));
 app.get('/api/investor-registry/funding-options',route(async(c:any,m:any,_s:any,r:any)=>{const q=z.object({companyId:id,investorId:id}).strict().parse(r.query);requireOk(manager(m,q.companyId),403,'denied');const p=(await c.query('select * from ab.investor_profiles where id=$1 or user_id=$1',[q.investorId])).rows[0];requireOk(p,404,'notFound');const data=await investorProfileData(c,cipher,p);requireOk(data.status==='Active',409,'investorInactive');const options=[];for(const {agreement:a,current} of await effectiveInvestorAgreements(c,cipher,p.id,q.companyId)){const series=await investorSeries(c,a.id),balances=await statement(c,cipher,a);options.push({...current,id:a.id,agreementId:a.id,versionId:current.id,scope:series.scope,groupScope:a.company_id===null,currency:a.currency,available:balances.capital.unused});}return {rows:options,previewOnly:true};}));
 const registrationDefaultsKey=(scope:string,companyId?:string)=>'investor-registration:'+(companyId||'group')+':'+scope;
 app.get('/api/investor-registry/fee-defaults',route(async(c:any,m:any,_s:any,r:any)=>{
  owner(m);
  const q=z.object({companyId:id.optional(),scope:z.string().max(120).default('vehicle_financing')}).parse(r.query);
  const row=(await c.query('select value from ab.settings where key=$1',[registrationDefaultsKey(q.scope,q.companyId)])).rows[0];
  return {baseFee:row?.value?.baseFee||'300',currency:row?.value?.currency||'AED'};
 }));
 app.post('/api/investor-registry/fee-defaults',route(async(c:any,m:any,s:any,r:any)=>{
  owner(m);
  const d=z.object({companyId:id.optional(),scope:z.string().min(1).max(120),baseFee:positive,currency:z.string().regex(/^[A-Z]{3}$/),confirm:z.literal(true)}).strict().parse(r.body);
  if(d.companyId)requireOk(m.state.companies.some((co:any)=>co.id===d.companyId),403,'denied');
  await c.query('insert into ab.settings(tenant_id,key,value)values($1,$2,$3)on conflict(tenant_id,key)do update set value=excluded.value',
   [s.tenant_id,registrationDefaultsKey(d.scope,d.companyId),{baseFee:d.baseFee,currency:d.currency}]);
  await audit(c,s.tenant_id,s.user_id,'investor_registration_default_changed',d.companyId?'company':'organization',d.companyId||s.tenant_id,['futureDefaultsOnly']);
  return {saved:true};
 }));
 app.post('/api/investor-registry/funding/:id/registration-source',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const d=z.object({invoiceId:id,confirm:z.literal(true)}).strict().parse(r.body),f=(await c.query('select * from ab.investor_funding_requests where id=$1',[id.parse(r.params.id)])).rows[0];requireOk(f,404,'notFound');await c.query('select id from ab.vehicles where request_id=$1 for update',[f.request_id]);requireOk(!(await c.query("select 1 from ab.vehicle_invoices i join ab.vehicles v on v.id=i.vehicle_id and v.tenant_id=i.tenant_id where v.request_id=$1 and i.source_key=$2",[f.request_id,'investor-registration:'+f.id])).rowCount,409,'registrationSourceAlreadyIssued');const a=await root(c,m,f.agreement_id,true),terms=cipher.open(f.terms_cipher),v=(await c.query('select i.* from ab.vehicle_invoices i join ab.vehicles v on v.id=i.vehicle_id where v.request_id=$1 and i.id=$2',[f.request_id,d.invoiceId])).rows[0];requireOk(terms.agreementVersionId&&v?.kind==='admin'&&v.currency===a.currency&&V.units(v.amount)===V.units(terms.registrationBaseFee),422,'registrationFeeInvoiceRequired');await c.query('insert into ab.investor_registration_sources(id,tenant_id,funding_id,invoice_id,created_by)values($1,$2,$3,$4,$5)',[randomUUID(),s.tenant_id,f.id,d.invoiceId,s.user_id]);await event(c,s,a.investor_id,a.id,'registration_fee_source_linked',{fundingId:f.id,invoiceId:d.invoiceId});return {saved:true};}));
 app.post('/api/investor-registry/funding/:id/release',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const d=z.object({bankAccountId:id.optional(),amount:positive,effectiveOn:z.iso.date(),documentVersionId:id,reason:text,confirm:z.literal(true)}).strict().parse(r.body),f=(await c.query('select * from ab.investor_funding_requests where id=$1',[id.parse(r.params.id)])).rows[0];requireOk(f,404,'notFound');const a=await root(c,m,f.agreement_id,true);const co=a.company_id||(await c.query('select company_id from ab.vehicle_requests where id=$1',[f.request_id])).rows[0]?.company_id;
 await proof(c,m,d.documentVersionId,co);
 const prior=(await c.query('select * from ab.investor_principal_releases where funding_id=$1 and document_version_id=$2',[f.id,d.documentVersionId])).rows[0];
 if(!a.company_id&&prior){
  const saved=cipher.open(prior.payload_cipher);
  requireOk(saved.settlement&&V.units(prior.amount)===V.units(d.amount)&&prior.created_by===s.user_id&&saved.reason===d.reason
   &&(!d.bankAccountId||d.bankAccountId===saved.settlement.bankId)&&d.effectiveOn===saved.settlement.date,409,'idempotencyConflict');
  return {id:prior.id,saved:true,newCash:false};
 }
 requireOk(d.effectiveOn===investorToday(),422,'currentDateRequired');const view=await statement(c,cipher,a),fin=view.financings.find((x:any)=>x.id===f.id),released=await investorReleasedForFunding(c,f.id),capitalReserved=(await c.query("select coalesce(sum(v.amount),0)::text amount from ab.investor_payouts p join ab.finance_vouchers v on v.id=p.voucher_id where p.funding_request_id=$1 and p.kind='capital_refund' and v.status<>'Cancelled'",[f.id])).rows[0].amount;requireOk(fin&&V.units(d.amount)<=V.units(fin.capitalCollected)-released-V.units(capitalReserved),409,'collectedPrincipalInsufficient');const releaseId=randomUUID();
 let settlement;
 if(!a.company_id){
  requireOk(!view.policyIncomplete&&V.units(fin.capitalAvailable)>=V.units(d.amount),409,'collectedPrincipalInsufficient');
  settlement=await settlePrincipal(c,cipher,m,s,f,d,releaseId);
 }
 await c.query('insert into ab.investor_principal_releases(id,tenant_id,funding_id,amount,effective_on,document_version_id,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)',[releaseId,s.tenant_id,f.id,d.amount,d.effectiveOn,d.documentVersionId,cipher.seal({reason:d.reason,settlement,source:'actual_collected_principal',newCash:false}),s.user_id]);await event(c,s,a.investor_id,a.id,'collected_principal_released',{fundingId:f.id,amount:d.amount,settlement,newCash:false});return {id:releaseId,saved:true,newCash:false};}));
 app.post('/api/investor-registry/releases/:id/reverse',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const d=z.object({documentVersionId:id,reason:text,confirm:z.literal(true)}).strict().parse(r.body),release=(await c.query('select r.*,f.agreement_id from ab.investor_principal_releases r join ab.investor_funding_requests f on f.id=r.funding_id where r.id=$1',[id.parse(r.params.id)])).rows[0];requireOk(release,404,'notFound');requireOk(!cipher.open(release.payload_cipher).settlement,409,'linkedFundingCorrectionRequired');const a=await root(c,m,release.agreement_id,true);await proof(c,m,d.documentVersionId,a.company_id);const view=await statement(c,cipher,a);requireOk(V.units(view.capital.unusedAfterReservations)>=V.units(release.amount),409,'releasedPrincipalAlreadyReserved');await c.query('insert into ab.investor_principal_release_reversals(id,tenant_id,release_id,funding_id,effective_on,document_version_id,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6,$7,$8)',[randomUUID(),s.tenant_id,release.id,release.funding_id,investorToday(),d.documentVersionId,cipher.seal({reason:d.reason,newCash:false}),s.user_id]);await event(c,s,a.investor_id,a.id,'principal_release_reversed',{releaseId:release.id,amount:String(release.amount),reason:d.reason,newCash:false});return {saved:true,newCash:false};}));
 app.post('/api/investor-registry/funding/:id/settle',route(async(c:any,m:any,s:any,r:any)=>{owner(m);const d=z.object({documentVersionId:id,reason:text,confirm:z.literal(true)}).strict().parse(r.body),f=(await c.query('select * from ab.investor_funding_requests where id=$1',[id.parse(r.params.id)])).rows[0];requireOk(f,404,'notFound');const a=await root(c,m,f.agreement_id,true);await proof(c,m,d.documentVersionId,a.company_id);const fin=(await statement(c,cipher,a)).financings.find((x:any)=>x.id===f.id);requireOk(fin&&V.units(fin.capitalCollected)>=V.units(f.amount),409,'unrecoveredPrincipal');await c.query('insert into ab.investor_financing_settlements(id,tenant_id,funding_id,document_version_id,payload_cipher,created_by)values($1,$2,$3,$4,$5,$6)',[randomUUID(),s.tenant_id,f.id,d.documentVersionId,cipher.seal({reason:d.reason,collectionsPreserved:true}),s.user_id]);await c.query("update ab.investor_funding_requests set financing_state='Terminated'where id=$1",[f.id]);await event(c,s,a.investor_id,a.id,'financing_settled',{fundingId:f.id,reason:d.reason});return {saved:true};}));
}
