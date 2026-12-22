import {requireOk} from './core.js';
import {V} from './vehicle-domain.js';

export function remainingCustody(amount:string,payment:any){
 const settled=payment.settlement;
 const remaining=V.units(amount)-(settled?V.units(settled.used)+V.units(settled.returned):0n);
 requireOk(remaining>=0n,409,'custodyMismatch');
 return remaining;
}

// Vehicle handovers are separate from collection receipts. Never create a custody move here.
export async function vehicleFundingCustody(c:any,m:any,cipher:any,companyId:string){
 if(m.actor.roleId!=='owner')return [];
 return openVehicleCustody(c,m,cipher,[companyId]);
}

// The holder is always taken from the authenticated dashboard actor.
export async function openVehicleCustody(c:any,m:any,cipher:any,companies:string[],includePending=false){
 if(!companies.length||!(await c.query("select to_regclass('ab.vehicle_funds') ok")).rows[0].ok)return [];
 const staff=(await c.query("select to_regclass('ab.hr_employees') ok")).rows[0].ok;
 const rows=await c.query(`select f.id,f.request_id,f.state,f.company_id,f.receiver_id,f.amount::text,f.currency,f.payload_cipher,r.request_number::text,
  (f.received_at at time zone 'Asia/Dubai')::date::text received_on,
  (select json_agg(json_build_object('id',e.id,'day',(e.created_at at time zone 'Asia/Dubai')::date,'payload',e.payload_cipher) order by e.created_at)
   from ab.vehicle_events e where e.tenant_id=f.tenant_id and e.request_id=f.request_id
    and e.company_id=f.company_id and e.kind='custody_partially_settled') parts,
  o.reference,${staff?'(select h.payload_cipher from ab.hr_employees h where h.tenant_id=f.tenant_id and h.user_id=f.receiver_id order by (h.company_id=f.company_id) desc,h.id limit 1)':'null'} employee
  from ab.vehicle_funds f join ab.vehicle_requests r on r.id=f.request_id and r.company_id=f.company_id and r.tenant_id=f.tenant_id
  left join ab.finance_operations o on o.id=f.payment_operation_id and o.company_id=f.company_id and o.tenant_id=f.tenant_id
  where f.company_id=any($1::uuid[]) and ($2::uuid is null or f.receiver_id=$2) and ((f.state='Held' and f.received_at is not null) or ($3 and f.state='AwaitingReceipt' and f.received_at is null)) order by f.received_at desc,f.id`,[companies,m.actor.roleId==='owner'?null:m.actor.id,includePending]);
 const users=new Map<string,any>(m.state.users.map((u:any)=>[u.id,u]));
 return rows.rows.flatMap((row:any)=>{
  const payment=cipher.open(row.payload_cipher);
  const amount=remainingCustody(row.amount,payment);
  if(!amount)return [];
  const person=row.employee?cipher.open(row.employee):users.get(row.receiver_id);
  const pending=row.state==='AwaitingReceipt';
  const moves=pending?[]:[{id:row.id,date:row.received_on,action:'funding',amount:row.amount}];
  for(const part of row.parts||[]){
   const d=cipher.open(part.payload).after;
   if(d.fundsId===row.id)moves.push({id:part.id,date:part.day,action:'settlement',amount:V.money(-V.units(d.used)-V.units(d.returned))});
  }
  return [{id:row.id,requestId:row.request_id,pending,moves,companyId:row.company_id,holderId:row.receiver_id,kind:"vehicle",original:row.amount,settled:V.money(V.units(row.amount)-amount),requestNumber:row.request_number,amount:V.money(amount),currency:row.currency,
   receiverAr:person?.nameAr||person?.nameEn||person?.fullName,receiverEn:person?.nameEn||person?.nameAr||person?.fullName,
   reference:payment.paymentReference||row.reference||payment.cashJournalId||row.id}];
 });
}
