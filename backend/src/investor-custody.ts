import {audit} from './data.js';
import {V} from './vehicle-domain.js';

export async function custodyReady(c:any){
 return !!(await c.query("select to_regclass('ab.investor_custody') ok")).rows[0].ok;
}
export async function custodyBalance(c:any,fund:string,agreement?:string,date?:string){
 const res=await c.query(`select coalesce(sum(case when kind in ('refund','funding') then -amount
  when $3::date is null or effective_on<=$3 then amount else 0 end),0)::text amount
  from ab.investor_custody where fund_id=$1 and ($2::uuid is null or agreement_id=$2)`,[fund,agreement,date]);
 return V.units(res.rows[0].amount);
}
type Movement={
 id:string;kind:'receipt'|'refund'|'funding'|'release';fund:{id:string;holder_id:string;currency:string};
 agreementId:string;versionId:string;investorId:string;date:string;amount:string;hash:string;
 journalId?:string;operationId?:string;snapshot:object;
};
export async function recordCustody(c:any,cipher:any,s:any,r:Movement){
 await c.query(`insert into ab.investor_custody(id,tenant_id,investor_id,agreement_id,version_id,fund_id,holder_id,
  kind,amount,currency,effective_on,reference_hash,journal_id,operation_id,payload_cipher,created_by)
  values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
  [r.id,s.tenant_id,r.investorId,r.agreementId,r.versionId,r.fund.id,r.fund.holder_id,
   r.kind,r.amount,r.fund.currency,r.date,r.hash,r.journalId,r.operationId,cipher.seal(r.snapshot),s.user_id]);
 await audit(c,s.tenant_id,s.user_id,'investor_custody_'+r.kind,'investor_custody',r.id,['investor_id','fund_id','amount','effective_on']);
}
