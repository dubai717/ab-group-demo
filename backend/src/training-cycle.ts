import {isOwnerIdentity,ownerTenant} from './owner-identity.js';
import type {PoolClient} from 'pg';
import {requireOk,security,sha} from './core.js';
import {testUsersEnvironment} from './test-users.js';

// This policy is specific to the reviewed staging organization. Never infer scope from a role alone.
export const trainingTenant=ownerTenant;
export function trainingOwner(actor:any,s:any,env=process.env){
  return testUsersEnvironment(env)&&s.tenant_id===trainingTenant&&!s.viewAs&&
    actor.roleId==='owner'&&actor.status==='Active'&&isOwnerIdentity(s.tenant_id,actor.id)&&actor.id===s.user_id;
}
export const retain='organizations roles permissions role_permissions emirates users areas area_aliases bank_references companies company_licenses departments user_companies user_departments permission_grants hr_employees hr_library documents document_versions hr_library_versions hr_document_records hr_models hr_incentive_rules finance_accounts finance_chart finance_funds finance_custody_routes finance_items finance_notification_rules settings communication_templates customer_templates vehicle_letter_templates saved_reports report_schedules report_shares contact_channels wa_settings wa_routes hr_eos_estimates'.split(' ');
const archive=new Set('audit_events bank_accounts collection_attempts contracting_companies contracting_events customer_drafts customer_events customer_file_reviews customer_files customer_numbers customers document_archive_events finance_custody_moves finance_custody_transfers finance_entries finance_events finance_invoice_links finance_journals finance_kpi_facts finance_notifications finance_operations finance_receipt_batches finance_receipts finance_vouchers hr_audit_events hr_task_events investor_agreement_series investor_agreement_versions investor_agreements investor_capital_links investor_cash_receipts investor_cash_refunds investor_custody investor_events investor_funding_requests investor_funding_versions investor_identity_links investor_profile_versions investor_profiles investor_version_approvals marketing_contracts marketing_events notification_receipts request_dedup sessions tasks vehicle_allocations vehicle_assets vehicle_contracts vehicle_events vehicle_funds vehicle_invoices vehicle_numbers vehicle_requests vehicles finance_work_amounts finance_cheques finance_deposits finance_handovers finance_handover_items report_runs'.split(' '));
const shared=new Set(['permissions','roles','role_permissions','emirates']);
const expected:Record<string,number>={organizations:1,users:5,hr_employees:5,companies:3,finance_items:63};
const account="a.code ~ '^[0-9]+$'";
const rules:Record<string,string>={
  finance_accounts:account,
  finance_chart:"a.bank_account_id is null and exists(select 1 from ab.finance_accounts d where d.tenant_id=a.tenant_id and d.id=a.definition_id and d.code ~ '^[0-9]+$')",
  documents:"(a.employee_id is not null or a.personnel_library_id is not null) and a.bank_account_id is null",
  document_versions:"exists(select 1 from ab.documents d where d.tenant_id=a.tenant_id and d.id=a.document_id and (d.employee_id is not null or d.personnel_library_id is not null) and d.bank_account_id is null)",
  settings:"a.key !~ '^(billing-documents:|investor-profile-draft:|ledger-investor-sequence-v1$|training-cycle-v1$)' and not exists(select 1 from ab.finance_accounts d where d.tenant_id=a.tenant_id and a.key='ledger-account-local:'||d.id::text and d.code='QA-182-BANK')"
};
export function scope(table:string){
  requireOk(/^[a-z_][a-z_0-9]*$/.test(table),409,'unexpectedTable');
  const where=shared.has(table)?'true':(table==='organizations'?'a.id':'a.tenant_id')+'=$1';
  return {from:'ab."'+table+'" a',where,args:shared.has(table)?[]:[trainingTenant],keep:rules[table]??String(retain.includes(table))};
}
export async function inventory(c:PoolClient,cipher:ReturnType<typeof security>){
  const tables=(await c.query("select tablename t,has_table_privilege(quote_ident(schemaname)||'.'||quote_ident(tablename),'SELECT') ok from pg_tables where schemaname='ab' order by tablename")).rows;
  const blockers:string[]=[],rows:{table:string,before:number,keep:number,exclude:number}[]=[];
  const hashes:string[]=[],protectedHashes:string[]=[];
  await c.query("set local timezone='UTC'");
  for(const {t,ok} of tables){
    if(!ok){blockers.push(t);continue;}
    const {from,where,args,keep}=scope(t);
    const r=(await c.query(`select count(*)::int n,count(*) filter(where keep)::int k,
       string_agg(h,'' order by h) filter(where keep) safe,string_agg(h,'' order by h) all_rows
       from (select (${keep}) keep,encode(sha256(convert_to(to_jsonb(a)::text,'UTF8')),'hex') h from ${from} where ${where}) q`,args)).rows[0];
    if(r.n&&!archive.has(t)&&!retain.includes(t))blockers.push(t);
    if(r.n||expected[t])rows.push({table:t,before:r.n,keep:r.k,exclude:r.n-r.k});
    if(!['sessions','audit_events','request_dedup'].includes(t))hashes.push(t+':'+sha(r.all_rows||''));
    protectedHashes.push(t+':'+sha(r.safe||''));
  }
  for(const [t,n] of Object.entries(expected))if(rows.find(x=>x.table===t)?.keep!==n)blockers.push(t);
  const unknown=await c.query(`select 1 from ab.finance_accounts a where a.tenant_id=$1 and not (${account})
    and a.code<>'QA-182-BANK' and not exists(select 1 from ab.investor_profiles p where p.tenant_id=a.tenant_id
    and a.code in ('INV-'||replace(p.id::text,'-',''),'IF-'||replace(p.id::text,'-',''))) limit 1`,[trainingTenant]);
  if(unknown.rowCount)blockers.push('finance_accounts');
  const unreviewed=await c.query(`select 1 from ab.settings where tenant_id=$1 and
    split_part(key,':',1)<>all($2::text[]) limit 1`,[trainingTenant,
    'customer-prefs ledger-account-local managed-test-users-v1 group-agent-directive billing-documents user-enrollment-v1 department-profile marketing-enabled ledger personnel-positions vehicle-prefs personnel-job-permissions investor-profile-draft dashboard ledger-prefs ledger-investor-sequence-v1 training-cycle-v1 companyDocumentAlertDays'.split(' ')]);
  if(unreviewed.rowCount)blockers.push('settings');
  const digest=(v:string[])=>cipher.digest(JSON.stringify([trainingTenant,v]));
  return {rows,blockers,fingerprint:digest(hashes),protectedHash:digest(protectedHashes)};
}
