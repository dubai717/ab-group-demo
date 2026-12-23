// Copied by the protected workflow into the pinned controller checkout.
// No hosted DB, storage or auth credentials are supplied to this step.
import {Pool} from 'pg';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {security} from '../src/core.js';
import {requireController} from './v2/context.mjs';

const source='f3becf364f7cbe188f869865babb6d6543f28c81';
const expected='d51ab4d8baa5a8b2fc2b800b9b007936dd6fa4ad38e12f8c9748022ef5f538cd';
const tables='bank_accounts collection_attempts customer_drafts customer_file_reviews customer_files customers document_versions documents finance_accounts finance_chart finance_custody_moves finance_custody_transfers finance_entries finance_invoice_links finance_journals finance_kpi_facts finance_notifications finance_operations finance_receipt_batches finance_receipts finance_vouchers investor_agreement_series investor_agreement_versions investor_agreements investor_capital_links investor_cash_receipts investor_cash_refunds investor_custody investor_funding_requests investor_funding_versions investor_identity_links investor_profile_versions investor_profiles investor_version_approvals notification_receipts tasks vehicle_allocations vehicle_assets vehicle_contracts vehicle_funds vehicle_invoices vehicle_requests vehicles'.split(' ');
function check(ok:unknown){if(!ok)throw Error('REVIEW_REQUIRED');}
async function run(){
 const e=process.env;
 requireController(e);
 check(e.GITHUB_EVENT_NAME==='workflow_dispatch'&&e.AB_CATALOGUE_OWNER_APPROVAL==='success'&&
   e.AB_STAGING_SOURCE_SHA===source&&!e.DATABASE_URL&&!e.MIGRATION_DATABASE_URL&&!e.SUPABASE_SECRET_KEY);
 const proof=JSON.parse(await readFile('work/backups/restore-proof.json','utf8'));
 check(proof.sourceCommit===source&&proof.sourceReadOnly&&proof.restoreVerified&&proof.encryptedObjectsVerified&&
   Date.now()-Date.parse(proof.createdAt)<900000&&proof.archiveRetention==='existing private bucket; create-only');
 const cipher=security(e.DATA_ENCRYPTION_KEY!);
 const pool=new Pool({host:'127.0.0.1',port:5547,user:'postgres',database:'ab_drill',ssl:false,max:1,
  options:'-c default_transaction_read_only=on -c search_path=pg_catalog',statement_timeout:30000});
 const c=await pool.connect();
 try{
  await c.query('begin isolation level repeatable read read only');
  check((await c.query("select current_database()='ab_drill' and current_setting('transaction_read_only')='on' ok")).rows[0].ok);
  const org=(await c.query('select tenant_id from ab.finance_items group by tenant_id having count(*)=63')).rows;
  check(org.length===1);
  const query=async(sql:string)=>(await c.query(sql,[org[0].tenant_id])).rows;
  const read=(table:string,fields:string)=>query('select '+fields+' from ab.'+table+' where tenant_id=$1');
  for(const [table,n] of Object.entries({users:5,hr_employees:5,companies:3,company_licenses:3,finance_items:63,finance_funds:3,investor_profiles:2,bank_accounts:2,customers:8,vehicles:2})){
   check(Number((await read(table,'count(*) n'))[0].n)===n);
  }
  check((await read('customers','file_number')).map(r=>Number(r.file_number)).sort().join(',')==='1,2,3,4,5,6,7,8');
  const versions=new Set((await query('select document_version_id id from ab.investor_agreement_versions where tenant_id=$1 union select document_version_id from ab.finance_operations where tenant_id=$1')).map(r=>r.id));
  const docs=new Set((await read('document_versions','id,document_id')).filter(r=>versions.has(r.id)).map(r=>r.document_id));
  const accounts=await read('finance_accounts','id,code,kind,active');
  const selected=new Set(accounts.filter(r=>/^(INV|IF)-[a-f0-9]{32}$/.test(r.code)||r.code==='QA-182-BANK').map(r=>r.id));
  const charts=await read('finance_chart','id,company_id,definition_id,currency,active,kind');
  const receipts=await read('finance_receipts','id,receipt_number,company_id,currency');
  const transfers=await read('finance_custody_transfers','id,company_id,status,currency,payload_cipher');
  const include:Record<string,Set<string>>={
   customer_drafts:new Set((await read('customer_drafts','id,final_customer_id')).filter(r=>r.final_customer_id).map(r=>r.id)),
   document_versions:versions,documents:docs,finance_accounts:selected,
   finance_chart:new Set(charts.filter(r=>selected.has(r.definition_id)).map(r=>r.id)),
   finance_custody_transfers:new Set(transfers.filter(r=>r.status==='Accepted').map(r=>r.id))
  };
  const picked:string[]=[], all:string[]=[];
  for(const t of tables){
   const rows=await read(t,t==='notification_receipts'?"'read-'||notification_id::text id":'id');
   for(const {id} of rows){
    const key=t+':'+id;
    all.push(key);
    if(!include[t]||include[t].has(id))picked.push(key);
   }
  }
  check(picked.length===225&&createHash('sha256').update(picked.sort().join('|')).digest('hex')===expected);
  console.log('CHECK: S01_020_EXACT_ID_SET_AND_PROTECTED_COUNTS_PASS');
  const remaining=new Set(all);
  for(const id of picked)check(remaining.delete(id));
  check(all.length===remaining.size+picked.length);
  for(const t of ['customers','vehicles','vehicle_requests','finance_entries','finance_journals','finance_vouchers','investor_profiles','bank_accounts']){
   check(![...remaining].some(v=>v.startsWith(t+':')));
  }
  check(![...docs].some(d=>!d));
  const protectedDocs=await query('select id from ab.documents where tenant_id=$1 and employee_id is not null');
  check(protectedDocs.every(d=>remaining.has('documents:'+d.id)));
  const totals=await query(`select company_id,coalesce(journal_id,operation_id),currency from ab.finance_entries
     where tenant_id=$1 group by 1,2,3 having sum(debit)<>sum(credit)`);
  check(!totals.length);
  const handovers=transfers.filter(t=>{
   const parts=cipher.open(t.payload_cipher).receipts;
   return Array.isArray(parts)&&parts.length&&parts.every((p:any)=>receipts.some(r=>r.id===p.receiptId&&r.company_id===t.company_id&&r.currency===t.currency));
  });
  console.log('CHECK: HANDOVERS_WITH_EXCLUSIVE_RECEIPTS='+handovers.length);
  const settlements=await query("select payload_cipher from ab.finance_events where tenant_id=$1 and action='work_settlement'");
  check(settlements.length===1);
  const ws=cipher.open(settlements[0].payload_cipher).after;
  check(ws.documentNumber==='WS-1'&&ws.newMoneyReceived===false&&receipts.some(r=>Number(r.receipt_number)===3&&r.id===ws.sourceReceiptId));
  const items=await read('finance_items','code,active,payload_cipher');
  const loan=items.find(i=>i.code==='FI-000001');
  check(loan?.active&&!(await query("select 1 from ab.settings where tenant_id=$1 and key like 'ledger-item-mapping:%'")).length);
  const data=cipher.open(loan.payload_cipher);
  const available=(id:string,kinds:string[])=>accounts.some(a=>a.id===id&&a.active&&kinds.includes(a.kind)&&!selected.has(a.id)&&
   new Set(charts.filter(h=>h.active&&h.currency==='AED'&&h.definition_id===id&&h.kind===a.kind).map(h=>h.company_id)).size===3);
  const complete=!data.mappingPending&&data.invoice&&data.receipt&&available(data.receivableId,['asset'])&&
   available(data.revenueId,['liability','income'])&&(!Number(data.taxRate)||available(data.taxAccountId,['liability']));
  const principalRisk=Boolean(data.invoice&&available(data.revenueId,['income']));
  console.log('CHECK: PRINCIPAL_SPLIT_REVIEW='+ (principalRisk?'REQUIRED':'CHECK_CONTRACT'));
  console.log('CHECK: INSTALLMENT_SHARED_INVOICE_RECEIPT_ACCOUNTS='+ (complete?'PRESENT':'REVIEW_REQUIRED'));
  console.log('CHECK: INSTALLMENT_CREDIT_KIND='+(['liability','income'].find(k=>available(data.revenueId,[k]))||'UNAVAILABLE'));
  console.log('CHECK: INSTALLMENT_PAYOUT_ACCOUNTS='+ (data.payment&&available(data.payableId,['liability'])&&available(data.expenseId,['asset','expense','liability'])?'PRESENT':'REVIEW_REQUIRED'));
  // Only an in-memory projection. Preserve all historical links and surface blockers.
  const ids=new Set(picked.map(x=>x.split(':')[1]));
  const links=await query(`select customer_id id from ab.customer_events where tenant_id=$1
    union all select investor_id from ab.investor_events where tenant_id=$1
    union all select agreement_id from ab.investor_events where tenant_id=$1
    union all select task_id from ab.hr_task_events where tenant_id=$1
    union all select entity_id from ab.finance_events where tenant_id=$1
    union all select request_id from ab.vehicle_events where tenant_id=$1
    union all select vehicle_id from ab.vehicle_events where tenant_id=$1`);
  console.log('RESULT: PROTECTED_EVENT_REFERENCES='+links.filter(r=>ids.has(r.id)).length+'; NO_DELETE_AUTHORITY');
 }finally{await c.query('rollback').catch(()=>{});c.release();await pool.end();}
}
run().catch(()=>{console.error('RESULT: ISOLATED_CHECK_STOPPED; DETAILS_WITHHELD');process.exitCode=1;});
