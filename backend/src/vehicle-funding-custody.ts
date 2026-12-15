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
 if(m.actor.roleId!=='owner'||!(await c.query("select to_regclass('ab.vehicle_funds') ok")).rows[0].ok)return [];
 const staff=(await c.query("select to_regclass('ab.hr_employees') ok")).rows[0].ok;
 const rows=await c.query(`select f.id,f.receiver_id,f.amount::text,f.currency,f.payload_cipher,r.request_number::text,
  o.reference,${staff?'(select h.payload_cipher from ab.hr_employees h where h.tenant_id=f.tenant_id and h.user_id=f.receiver_id limit 1)':'null'} employee
  from ab.vehicle_funds f join ab.vehicle_requests r on r.id=f.request_id and r.company_id=f.company_id and r.tenant_id=f.tenant_id
  left join ab.finance_operations o on o.id=f.payment_operation_id and o.company_id=f.company_id and o.tenant_id=f.tenant_id
  where f.company_id=$1 and f.state='Held' and f.received_at is not null order by f.received_at desc,f.id`,[companyId]);
 const users=new Map<string,any>(m.state.users.map((u:any)=>[u.id,u]));
 return rows.rows.flatMap((row:any)=>{
  const payment=cipher.open(row.payload_cipher);
  const amount=remainingCustody(row.amount,payment);
  if(!amount)return [];
  const person=row.employee?cipher.open(row.employee):users.get(row.receiver_id);
  return [{id:row.id,companyId,requestNumber:row.request_number,amount:V.money(amount),currency:row.currency,
   receiverAr:person?.nameAr||person?.nameEn||person?.fullName,receiverEn:person?.nameEn||person?.nameAr||person?.fullName,
   reference:payment.paymentReference||row.reference||payment.cashJournalId||row.id}];
 });
}
