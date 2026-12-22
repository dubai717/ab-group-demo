import {openVehicleCustody} from './vehicle-funding-custody.js';
import {V} from './vehicle-domain.js';
import {financeRight} from './finance.js';
import {customerCan} from './customers.js';

// A current balance must include earlier receipts and all confirmed offsets, even
// when dashboard activity has a date filter. Pending requests produce no moves.
export async function dashboardCustody(c:any,m:any,cipher:any,scope:string[]|null){
 const owner=m.actor.roleId==='owner';
 const companies=new Map<string,any>(m.state.companies.filter((co:any)=>
  (!scope||scope.includes(co.id))&&(!owner||financeRight(m,'ledger_audit',co.id))
 ).map((co:any)=>[co.id,co]));
 const ids=[...companies.keys()];
 const entries:any[]=await openVehicleCustody(c,m,cipher,ids,true);
 if(ids.length&&(await c.query("select to_regclass('ab.finance_custody_moves') ok")).rows[0].ok){
  const {rows}=await c.query(`select r.id,r.company_id,b.holder_id,b.currency,r.kind,r.receipt_number::text,r.reference,
   b.amount::text,b.original::text,cu.file_number::text,b.moves
   from (select tenant_id,company_id,receipt_id,holder_id,currency,sum(amount) amount,
    sum(amount) filter(where amount>0) original,
    json_agg(json_build_object('id',id,'date',effective_on,'amount',amount::text,'action',split_part(source_key,':',1)) order by created_at,id) moves
    from ab.finance_custody_moves where company_id=any($1::uuid[]) and ($2::uuid is null or holder_id=$2)
    group by tenant_id,company_id,receipt_id,holder_id,currency having sum(amount)>0) b
   join ab.finance_receipts r on r.id=b.receipt_id and r.company_id=b.company_id and r.tenant_id=b.tenant_id
   left join ab.customers cu on cu.id=r.customer_id and cu.tenant_id=r.tenant_id and cu.company_id=r.company_id
   order by r.created_at,r.id`,[ids,owner?null:m.actor.id]);
  for(const r of rows)entries.push({
   id:r.id,companyId:r.company_id,holderId:r.holder_id,kind:r.kind,currency:r.currency,
   reference:r.receipt_number||r.reference,amount:r.amount,original:r.original,moves:r.moves,
   settled:V.money(V.units(r.original)-V.units(r.amount)),
   customerFile:customerCan(m,'view',r.company_id)||financeRight(m,'ledger_view',r.company_id)?r.file_number:null
  });
 }
 const users=new Map<string,any>(m.state.users.map((u:any)=>[u.id,u]));
 const groups=new Map<string,any>(),byCompany=new Map<string,any>(),totals=new Map<string,bigint>();
 for(const entry of entries){
  const {holderId,companyId,currency,receiverAr,receiverEn,...detail}=entry;
  const user=users.get(holderId),company=companies.get(companyId);
  const key=[holderId,companyId,currency,!!entry.pending].join(':');
  const group=groups.get(key)||{holderId,pending:!!entry.pending,companyAr:company.arabicName||company.englishName,companyEn:company.englishName||company.arabicName,
   holderAr:receiverAr||user?.nameAr||user?.fullName||user?.username||holderId,
   holderEn:receiverEn||user?.nameEn||user?.fullName||user?.username||holderId,
   currency,amount:'0',rows:[]};
  group.rows.push(detail);
  group.amount=V.money(V.units(group.amount)+V.units(entry.amount));
  groups.set(key,group);
  if(entry.pending)continue;
  if(owner){
   const companyKey=companyId+':'+currency;
   const subtotal=byCompany.get(companyKey)||{ar:group.companyAr,en:group.companyEn,currency,amount:'0'};
   subtotal.amount=V.money(V.units(subtotal.amount)+V.units(entry.amount));
   byCompany.set(companyKey,subtotal);
  }
  totals.set(currency,(totals.get(currency)||0n)+V.units(entry.amount));
 }
 return {owner,byCompany:[...byCompany.values()],groups:[...groups.values()],totals:[...totals].map(([currency,value])=>({currency,amount:V.money(value)}))};
}
