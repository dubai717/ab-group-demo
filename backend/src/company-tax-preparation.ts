import {z} from 'zod';
import {requireOk} from './core.js';
import {L,need,company,item,event,evidence} from './ledger-domain.js';
const period=z.object({from:z.iso.date(),to:z.iso.date()}).strict().refine(p=>p.to>=p.from,{message:'invalidTaxPeriod'});
export const companyTaxSchema=z.object({
 companyId:z.uuid(),revision:z.number().int().min(0),trn:z.string().regex(/^\d{15}$/),
 vatPeriods:z.array(period).max(120),corporatePeriods:z.array(period).max(30),
 mappings:z.array(z.object({itemId:z.uuid(),category:z.enum(['standard','zero','exempt','outside_scope','reverse_charge','review']),
  rateBasisPoints:z.number().int().min(0).max(10000).nullable(),inputRecovery:z.enum(['review','recoverable','blocked','partial']),
  reason:z.string().trim().min(1).max(2000)}).strict()).max(500),
 adjustments:z.array(z.object({id:z.uuid(),from:z.iso.date(),to:z.iso.date(),direction:z.enum(['add','deduct']),
  amount:z.string().regex(/^\d{1,15}(\.\d{1,3})?$/),reason:z.string().trim().min(1).max(2000),
  evidenceVersionId:z.uuid().nullable()}).strict()).max(500),
 notes:z.string().max(4000),confirm:z.literal(true)
}).strict().superRefine((d,ctx)=>{
 for(const key of ['vatPeriods','corporatePeriods'] as const){const sorted=[...d[key]].sort((a,b)=>a.from.localeCompare(b.from));
  if(sorted.some((p,i)=>i>0&&p.from<=sorted[i-1].to))ctx.addIssue({code:'custom',path:[key],message:'overlappingTaxPeriods'});}
 if(new Set(d.mappings.map(x=>x.itemId)).size!==d.mappings.length)ctx.addIssue({code:'custom',path:['mappings'],message:'duplicateTaxMapping'});
 if(new Set(d.adjustments.map(x=>x.id)).size!==d.adjustments.length)ctx.addIssue({code:'custom',path:['adjustments'],message:'duplicateTaxAdjustment'});
 for(const [i,m] of d.mappings.entries())if((['zero','exempt','outside_scope'].includes(m.category)&&m.rateBasisPoints!==0)||
  (m.category==='standard'&&(!m.rateBasisPoints||m.rateBasisPoints<=0))||
  (m.category==='review'&&m.rateBasisPoints!==null))ctx.addIssue({code:'custom',path:['mappings',i],message:'taxClassificationReviewRequired'});
 for(const [i,a] of d.adjustments.entries())if(a.to<a.from||L.units(a.amount)<=0n)ctx.addIssue({code:'custom',path:['adjustments',i],message:'invalidTaxAdjustment'});
});
const key=(co:string)=>'tax-preparation-v1:'+co;
const sharedTaxKey='tax-preparation-v1:group';
export async function companyTaxDraft(c:any,cipher:any,co:string){
 const rows=(await c.query('select key,value from ab.settings where key=any($1::text[])',[[key(co),sharedTaxKey]])).rows;
 const local=rows.find((r:any)=>r.key===key(co)),group=rows.find((r:any)=>r.key===sharedTaxKey);
 const draft=local?cipher.open(local.value.cipher):null;
 if(!group)return draft;
 // Share item classifications only. Registration, periods, evidence,
 // adjustments and tax filing status are never copied to another company.
 const shared=cipher.open(group.value.cipher).mappings.filter((x:any)=>!draft?.mappings.some((y:any)=>y.itemId===x.itemId));
 return {...(draft||{companyId:co,revision:0,vatPeriods:[],corporatePeriods:[],adjustments:[],status:'DraftForTaxReview'}),
    mappings:[...(draft?.mappings||[]),...shared],inheritedItemIds:shared.map((x:any)=>x.itemId)};
}
export function taxBridge(profit:string,adjustments:any[],from:string,to:string){
 const rows=adjustments.filter(a=>a.from===from&&a.to===to),adds=rows.filter(a=>a.direction==='add').reduce<bigint>((n,a)=>n+L.units(a.amount),0n),
  deductions=rows.filter(a=>a.direction==='deduct').reduce<bigint>((n,a)=>n+L.units(a.amount),0n);
 return{currency:'AED',accountingProfit:profit,proposedAdditions:L.money(adds),proposedDeductions:L.money(deductions),
  proposedTaxableIncome:L.money(L.units(profit)+adds-deductions),taxableIncome:null,taxDue:null,
  adjustments:rows,filingReady:false,status:'DraftForTaxReview',source:'posted income/expense journals; exact selected period only'};
}
export function registerCompanyTaxPreparation(app:any,route:any,cipher:any){
 app.post('/api/ledger/package/tax-config',route(async(c:any,m:any,s:any,req:any)=>{
  const {sharedItemId,...input}=z.object({sharedItemId:z.uuid().optional()}).passthrough().parse(req.body);
  const d=companyTaxSchema.parse(input);need(m,'configure',d.companyId);company(m,d.companyId);
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[key(d.companyId)]);
  await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+sharedTaxKey]);
  const old=await companyTaxDraft(c,cipher,d.companyId);requireOk((old?.revision||0)===d.revision,409,'revisionConflict');
  for(const mapping of d.mappings)await item(c,cipher,m,mapping.itemId,d.companyId,true);
  for(const adjustment of d.adjustments)if(adjustment.evidenceVersionId)await evidence(c,m,d.companyId,adjustment.evidenceVersionId);
  if(sharedItemId){
   requireOk(m.actor.roleId==='owner',403,'ownerOnly');
   const mapping=d.mappings.find(x=>x.itemId===sharedItemId);
   const it=await item(c,cipher,m,sharedItemId,d.companyId,true);
   requireOk(mapping&&it.category!=='monthly_followup'&&!it.data.permission,422,'invalidItem');
   const row=(await c.query('select value from ab.settings where key=$1',[sharedTaxKey])).rows[0];
   const previous=row?cipher.open(row.value.cipher).mappings:[];
   const mappings=[...previous.filter((x:any)=>x.itemId!==sharedItemId),mapping];
   requireOk(mappings.length<=500,422,'registerTooLarge');
   await c.query('insert into ab.settings values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value',
     [s.tenant_id,sharedTaxKey,{cipher:cipher.seal({mappings})}]);
   await event(c,cipher,s,d.companyId,sharedItemId,'shared_tax_classification_saved',previous.find((x:any)=>x.itemId===sharedItemId)||null,mapping);
  }
  d.mappings=d.mappings.filter(x=>x.itemId!==sharedItemId&&!(old?.inheritedItemIds?.includes(x.itemId)&&
   JSON.stringify(x)===JSON.stringify(old.mappings.find((y:any)=>y.itemId===x.itemId))));
  // Configuration drafts have no posting, invoice, rate-change or filing authority.
  const value={...d,revision:d.revision+1,status:'DraftForTaxReview',updatedBy:s.user_id,updatedAt:new Date().toISOString()};
  await c.query('insert into ab.settings(tenant_id,key,value)values($1,$2,$3)on conflict(tenant_id,key)do update set value=excluded.value',
   [s.tenant_id,key(d.companyId),{cipher:cipher.seal(value)}]);
  await event(c,cipher,s,d.companyId,d.companyId,'tax_preparation_draft_saved',old,value);
  return{saved:true,revision:value.revision,status:value.status,financialEffect:false,filingReady:false};
 }));
 app.get('/api/ledger/package/tax-config',route(async(c:any,m:any,s:any,req:any)=>{
  const co=z.uuid().parse(req.query.companyId);need(m,'view',co);company(m,co);
  return{configuration:await companyTaxDraft(c,cipher,co),filingReady:false,automaticTaxPosting:false,
   electronicInvoice:{status:'NotConnected',standard:'PINT-AE',submissionEnabled:false}};
 }));
 app.get('/api/ledger/package/tax-bridge',route(async(c:any,m:any,s:any,req:any)=>{
  const q=z.object({companyId:z.uuid(),from:z.iso.date(),to:z.iso.date()}).strict().parse(req.query);
  requireOk(q.to>=q.from,422,'invalidTaxPeriod');need(m,'report',q.companyId);company(m,q.companyId);
  const rows=(await c.query("select ch.kind,sum(e.debit)::text debit,sum(e.credit)::text credit from ab.finance_entries e join ab.finance_journals j on j.id=e.journal_id join ab.finance_chart ch on ch.id=e.chart_id where j.status='Posted' and j.company_id=$1 and j.currency='AED' and j.effective_on between $2 and $3 and ch.kind in('income','expense') group by ch.kind",[q.companyId,q.from,q.to])).rows;
  const profit=rows.reduce((n:bigint,r:any)=>n+L.units(r.credit)-L.units(r.debit),0n),cfg=await companyTaxDraft(c,cipher,q.companyId);
  const registeredPeriod=cfg?.corporatePeriods.some((p:any)=>p.from===q.from&&p.to===q.to)||false;
  return{companyId:q.companyId,from:q.from,to:q.to,registeredPeriod,...taxBridge(L.money(profit),cfg?.adjustments||[],q.from,q.to)};
 }));
}
