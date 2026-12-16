import {requireOk} from './core.js';
export const dueMonthPolicy='due_month_only_v1';
import {createRequire} from 'node:module';
const {installmentDate}=createRequire(import.meta.url)('../../vehicle-policy.js');
// Forecasts are data projections, never invoice rows or customer balances.
export function serviceBillingProjection(contract:any,asOf:string,amendments:any[]=[]){
 if(contract.serviceBillingPolicy!==dueMonthPolicy)return{policy:'legacy',due:[],forecast:[],historicalPolicyUnchanged:true};
 const start=contract.startOn,amount=String(contract.serviceMonthly);
 if(!start)return{policy:dueMonthPolicy,due:[],forecast:[],historicalPolicyUnchanged:true};
 const rates=[...amendments].sort((a,b)=>a.effectiveOn.localeCompare(b.effectiveOn)||a.revision-b.revision);
 const at=(date:string)=>{const rate=rates.filter(r=>r.effectiveOn<=date).at(-1);return{amount:String(rate?.amount??amount),rateRevision:rate?.revision||0};};
 const offset=Math.max(0,(Number(asOf.slice(0,4))-Number(start.slice(0,4)))*12+Number(asOf.slice(5,7))-Number(start.slice(5,7)));
 const current=installmentDate(start,offset),value=at(current);
 const due=current<=asOf&&/[1-9]/.test(value.amount)?[{dueOn:current,...value,sourceKey:'service:'+current,period:current.slice(0,7)}]:[];
 const first=offset+(current<=asOf?1:0);
 const forecast=Array.from({length:12},(_,i)=>{
  const dueOn=installmentDate(start,first+i);
  return {dueOn,...at(dueOn),period:dueOn.slice(0,7),forecast:true,posted:false};
 }).filter(r=>/[1-9]/.test(r.amount));
 return{policy:dueMonthPolicy,due,forecast,historicalPolicyUnchanged:true};
}

export async function serviceFeeAmendments(c:any,cipher:any,vehicleId:string,contractId:string){
 const rows=(await c.query("select payload_cipher from ab.vehicle_events where vehicle_id=$1 and kind='service_fee_amended' order by created_at,id limit 501",[vehicleId])).rows;
 requireOk(rows.length<=500,422,'serviceFeeHistoryReviewRequired');
 return rows.map((r:any)=>cipher.open(r.payload_cipher).after).filter((r:any)=>r.contractId===contractId);
}
