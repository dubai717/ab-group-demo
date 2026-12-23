import {investorKey} from './investor-numbers.js';
import {randomUUID} from 'node:crypto';
import {requireOk} from './core.js';

export async function ensureInvestorCapitalAccount(c:any,cipher:any,s:any,investorId:string) {
 const code=await investorKey(c,cipher,s.tenant_id,investorId,true);
 const created=(await c.query(`insert into ab.finance_accounts
  (id,tenant_id,code,name_ar,name_en,kind,cash_flow,created_by)
  values($1,$2,$3,'رأس مال المستثمر','Investor capital','liability','financing',$4)
  on conflict(tenant_id,code) do nothing returning id`,[randomUUID(),s.tenant_id,code,s.user_id])).rows[0];
 const definition=created || (await c.query(`select id from ab.finance_accounts
  where tenant_id=$1 and code=$2 and kind='liability' and active`,[s.tenant_id,code])).rows[0];
 requireOk(definition,409,'investorCapitalAccountMismatch');
 return {id:definition.id,code};
}

export async function investorDepositAccount(c:any,cipher:any,m:any,s:any,agreementId:string,companyId:string,currency:string) {
 requireOk(m.actor.roleId==='owner',403,'ownerOnly');
 const agreement=(await c.query(`select id,investor_id from ab.investor_agreements
  where tenant_id=$1 and id=$2 and company_id is null and currency=$3 and state='Active'`,[s.tenant_id,agreementId,currency])).rows[0];
 requireOk(agreement,422,'actualInvestorReceiptRequired');
 const definition=await ensureInvestorCapitalAccount(c,cipher,s,agreement.investor_id);
 // The cash receipt/refund constraints verify this technical chart key.
 const code='INV-'+agreement.investor_id.replaceAll('-','')+'-'+currency;
 await c.query(`insert into ab.finance_chart
  (id,tenant_id,company_id,code,name_ar,name_en,kind,currency,created_by,definition_id)
  values($1,$2,$3,$4,'رأس مال المستثمر','Investor capital','liability',$5,$6,$7)
  on conflict(tenant_id,company_id,code) do nothing`,[randomUUID(),s.tenant_id,companyId,code,currency,s.user_id,definition.id]);
 const chart=(await c.query(`select id from ab.finance_chart
  where tenant_id=$1 and company_id=$2 and code=$3 and currency=$4
  and definition_id=$5 and kind='liability' and active`,[s.tenant_id,companyId,code,currency,definition.id])).rows[0];
 requireOk(chart,409,'investorCapitalAccountMismatch');
 return {agreement,chartId:chart.id};
}
