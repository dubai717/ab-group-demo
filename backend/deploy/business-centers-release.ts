import {accessWitness,assertAccessContinuity} from './access-continuity.js';
import {sourceTableFingerprints,sourceDifference} from './source-fingerprint.js';
// Exact reviewed SQL only. Every change is transactional; original rows and grants are compared.
import {assertPrincipalSettlementGuard,reviewedSettlementPreservation,reviewedRefundBudgetPreservation,reviewedCashBudgetPreservation,reviewedVehicleInvestorPinPreservation,reviewedInvestorAmendmentPreservation,reviewedManualInvestorPreservation,reviewedInvestorDraftPreservation,reviewedGroupInvestorPreservation,reviewedInvestorPreservation} from './investor-schema-preservation.js';
import type {Pool,PoolClient} from 'pg';
import {manifest} from './backup-restore-drill.js';
import {preserveSnapshot,assertPreserved} from './preserved-staging-release.js';
import {approvedCatalog} from './safe-staging-additives.js';
import {checkCommunication,reconcileCommunication} from './communication-guards.js';
import {companyPermissionsName,fundsName,isCommunication,businessCatalog,collectionAccountFollowupsMigration,validateBusinessLedger,type BusinessMigration} from './business-centers-catalog.mjs';
const qi=(s:string)=>'"'+s.replaceAll('"','""')+'"';
function need(ok:unknown,label:string):asserts ok{if(!ok)throw Error(label);}
export async function assertCompanyPermissions(c:PoolClient,installed:boolean){
 const existing=['view_company','create_company','edit_company','view_company_documents'];
 const added=['manage_company_documents','activate_company','deactivate_company'];
 const {rows}=await c.query('select id from ab.permissions where id=any($1::text[])',[[...existing,...added]]);
 const ids=new Set(rows.map(row=>row.id));
 need(existing.every(id=>ids.has(id))&&added.every(id=>ids.has(id)===installed),'COMPANY_PERMISSIONS_DRIFT');
}
export async function assertFundLimits(c:PoolClient,applied:boolean){
 const {rows}=await c.query(`select column_name,is_nullable,column_default,data_type,numeric_precision,numeric_scale
 from information_schema.columns where table_schema='ab' and table_name='finance_funds'
 and column_name in ('ceiling','threshold')`);
 need(rows.length===2&&rows.every(r=>r.data_type==='numeric'&&r.numeric_precision===21&&r.numeric_scale===3&&
   (applied?r.is_nullable==='YES'&&r.column_default===null:
    r.is_nullable==='NO'&&r.column_default===(r.column_name==='ceiling'?'1000':'200'))),'FUNDS_COLUMN_DRIFT');
}
async function integrity(c:PoolClient){
 need(!(await c.query("select 1 from pg_constraint where connamespace='ab'::regnamespace and not convalidated limit 1")).rowCount,'BUSINESS_UNVALIDATED_CONSTRAINT');
 need(!(await c.query("select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='ab'and c.relkind in('r','p')and c.relname=any($1::text[])and not c.relrowsecurity limit 1",[businessCatalog().flatMap(m=>m.tables)])).rowCount,'BUSINESS_RLS_DISABLED');
 need(!(await c.query("select 1 from ab.finance_journals j where j.status='Posted'and(select coalesce(sum(e.debit-e.credit),0)from ab.finance_entries e where e.journal_id=j.id)<>0 limit 1")).rowCount,'BUSINESS_UNBALANCED_JOURNAL');
}
async function guardSnapshot(c:PoolClient){
 const structure=await manifest(c),roles=(await c.query("select rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,rolconfig from pg_roles order by rolname")).rows,members=(await c.query('select * from pg_auth_members order by roleid,member,grantor')).rows;
 const columns=(await c.query("select n.nspname s,t.relname t,a.attname n,format_type(a.atttypid,a.atttypmod)type,a.attnotnull required,pg_get_expr(d.adbin,d.adrelid)def from pg_attribute a join pg_class t on t.oid=a.attrelid join pg_namespace n on n.oid=t.relnamespace left join pg_attrdef d on d.adrelid=t.oid and d.adnum=a.attnum where n.nspname='ab'and t.relkind in('r','p','v')and a.attnum>0 and not a.attisdropped order by 1,2,a.attnum")).rows;
 const schemaAcl=(await c.query("select nspname,nspacl::text from pg_namespace where nspname in('ab','public','auth','storage')order by nspname")).rows;
 const columnAcl=(await c.query("select table_schema,table_name,column_name,grantee,privilege_type,is_grantable from information_schema.column_privileges where table_schema='ab'order by 1,2,3,4,5,6")).rows;
 return {structure,roles,members,columns,schemaAcl,columnAcl};
}
async function checkGuard(c:PoolClient,before:Awaited<ReturnType<typeof guardSnapshot>>,pending:string[]){
 const after=await guardSnapshot(c),columnMap=new Map(after.columns.map(x=>[x.s+'.'+x.t+'.'+x.n,x])),aclSet=new Set(after.columnAcl.map(x=>JSON.stringify(x)));
 for(const key of ['roles','members','schemaAcl']as const)need(JSON.stringify(before[key])===JSON.stringify(after[key]),'BUSINESS_EXISTING_SECURITY_CHANGED');
 for(const old of before.columns){const actual=columnMap.get(old.s+'.'+old.t+'.'+old.n);need(actual,'BUSINESS_COLUMN_LOST');if(pending.includes('042')&&old.s==='ab'&&old.t==='finance_funds'&&['ceiling','threshold'].includes(old.n)){
   need(JSON.stringify(actual)===JSON.stringify({...old,required:false,def:null}),'FUNDS_COLUMN_CHANGED');
   continue;
  }
  const relaxed=pending.includes('communication')&&old.t==='communication_messages'&&old.n==='sender_id'||pending.includes('023')&&['vehicle_invoices','finance_receipt_batches'].includes(old.t)&&old.n==='customer_id'||pending.includes('025')&&old.t==='marketing_contracts'&&old.n==='prospect_id'||pending.includes('026')&&old.t==='investor_profiles'&&old.n==='user_id'||pending.includes('034')&&['investor_agreements','investor_agreement_series'].includes(old.t)&&old.n==='company_id';need(JSON.stringify(actual)===JSON.stringify(relaxed?{...old,required:false}:old),'BUSINESS_COLUMN_CHANGED');}
 for(const old of before.columnAcl)need(aclSet.has(JSON.stringify(old)),'BUSINESS_COLUMN_GRANT_LOST');
 const oldColumns=new Set(before.columns.map(x=>x.t+'.'+x.n));const newAgreementColumnGrant=(x:any)=>x.table_name==='investor_agreement_versions'&&x.column_name==='document_version_id'&&x.grantee==='ab_runtime'&&x.privilege_type==='UPDATE'&&x.is_grantable==='NO';
 const amendment=pending.includes('037');
 if(amendment)need(!before.columnAcl.some(newAgreementColumnGrant)&&after.columnAcl.filter(newAgreementColumnGrant).length===1,'INVESTOR_AMENDMENT_COLUMN_GRANT_REQUIRED');
 need(after.columnAcl.filter(x=>oldColumns.has(x.table_name+'.'+x.column_name)&&!(amendment&&newAgreementColumnGrant(x))).length===before.columnAcl.length,'BUSINESS_COLUMN_GRANT_CHANGED');
 for(const kind of ['constraints','policies','triggers']as const){const values=new Set(after.structure[kind].map((x:any)=>JSON.stringify(x)));for(const old of before.structure[kind]){if(kind==='triggers'&&pending.includes('027')&&old.s==='ab'&&old.t==='investor_profiles'&&old.n==='immutable_history'){const original='CREATE TRIGGER immutable_history BEFORE DELETE OR UPDATE ON ab.investor_profiles FOR EACH ROW EXECUTE FUNCTION ab.vehicle_immutable()';need(old.d===original&&old.e==='O','INVESTOR_ORIGINAL_PROFILE_TRIGGER_CHANGED');need(values.has(JSON.stringify({...old,d:original.replace('ab.vehicle_immutable()','ab.investor_profile_link_guard()')})),'INVESTOR_LINK_TRIGGER_NOT_REVIEWED');}else if(amendment&&kind==='triggers'&&old.s==='ab'&&old.t==='investor_agreement_versions'&&old.n==='immutable_history'){
  const original='CREATE TRIGGER immutable_history BEFORE DELETE OR UPDATE ON ab.investor_agreement_versions FOR EACH ROW EXECUTE FUNCTION ab.vehicle_immutable()';
  need(old.d===original&&old.e==='O'&&values.has(JSON.stringify({...old,d:original.replace('ab.vehicle_immutable()','ab.investor_draft_document_guard()')})),'INVESTOR_AMENDMENT_TRIGGER_CHANGED');
 }else if(amendment&&kind==='constraints'&&old.s==='ab'&&old.t==='investor_version_approvals'&&old.y==='u'&&old.d==='UNIQUE (tenant_id, series_id, effective_on)'){
  need(!values.has(JSON.stringify(old)),'INVESTOR_AMENDMENT_OLD_DATE_LIMIT_RETAINED');
 }else if(kind==='constraints'&&pending.includes('034')&&reviewedGroupInvestorConstraint(old)){
  need(!values.has(JSON.stringify(old)),'GROUP_INVESTOR_OLD_CONSTRAINT_RETAINED');
 }else need(values.has(JSON.stringify(old)),'BUSINESS_ORIGINAL_'+kind.toUpperCase()+'_CHANGED');}}
 for(const t of before.structure.rows){const now=after.structure.rows.find((x:any)=>x.s===t.s&&x.t===t.t);need(now&&now.r===t.r&&now.f===t.f,'BUSINESS_ORIGINAL_RLS_CHANGED');if(['auth','storage'].includes(t.s))need(now.n===t.n&&now.h===t.h,'BUSINESS_AUTH_OR_STORAGE_CHANGED');}
}
function reviewedGroupInvestorConstraint(old:any){
 const reviewed=[
  {t:"investor_funding_requests",n:"investor_funding_requests_tenant_id_company_id_agreement_i_fkey",d:"FOREIGN KEY (tenant_id, company_id, agreement_id) REFERENCES ab.investor_agreements(tenant_id, company_id, id)",y:"f"},
  {t:"investor_payouts",n:"investor_payouts_check",d:"CHECK (((kind = 'capital_refund'::text) = ((source_capital_operation_id IS NOT NULL) AND (capital_source IS NOT NULL))))",y:"c"},
  {t:"investor_payouts",n:"investor_payouts_check2",d:"CHECK (((capital_source = 'collected_principal'::text) OR (funding_request_id IS NULL)))",y:"c"},
 ];
 return old.s==='ab'&&old.v===true&&reviewed.some(x=>x.t===old.t&&x.n===old.n&&x.y===old.y&&x.d===old.d);
}
export async function assertGroupInvestorSchema(c:PoolClient){
 const {rows:[row]}=await c.query(`select
  to_regclass('ab.investor_group_series_scope') is not null as scope,
  not exists(select 1 from pg_attribute where attrelid in('ab.investor_agreements'::regclass,'ab.investor_agreement_series'::regclass) and attname='company_id' and attnotnull) as nullable,
  exists(select 1 from pg_attribute where attrelid='ab.investor_funding_requests'::regclass and attname='direct_cash' and attnotnull and atttypid='boolean'::regtype) as cash,
  exists(select 1 from pg_trigger where tgrelid='ab.investor_funding_requests'::regclass and tgname='investor_group_funding_scope_check' and tgenabled='O'
   and tgfoid=to_regprocedure('ab.investor_group_funding_scope_check()')) as guarded,
  (select count(*)=2 from pg_constraint where connamespace='ab'::regnamespace and conname in('investor_series_agreement_tenant_fk','investor_funding_agreement_tenant_fk') and contype='f' and convalidated) as linked`);
 need(row?.scope&&row.nullable&&row.cash&&row.guarded&&row.linked,'GROUP_INVESTOR_SCHEMA_NOT_READY');
}
export async function assertInvestorDraftSchema(c:PoolClient){
 const {rows:[row]}=await c.query(`select
  exists(select 1 from pg_trigger where tgrelid='ab.investor_version_approvals'::regclass and tgname='investor_approval_requires_clean_document'
   and tgenabled='O' and tgfoid=to_regprocedure('ab.investor_approval_requires_clean_document()')) as approval_guard,
  has_function_privilege('ab_scanner','ab.record_scan(uuid,text,text)','EXECUTE')
   and not has_function_privilege('ab_runtime','ab.record_scan(uuid,text,text)','EXECUTE') as scanner_scope`);
 need(row?.approval_guard&&row.scanner_scope,'INVESTOR_DRAFT_SCHEMA_NOT_READY');
}
export async function assertManualInvestorSchema(c:PoolClient){
 const {rows:[row]}=await c.query("select exists(select 1 from pg_attribute a join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid='ab.investor_version_approvals'::regclass and a.attname='manual_unscanned' and a.attnotnull and a.atttypid='boolean'::regtype and pg_get_expr(d.adbin,d.adrelid)='false' and not a.attisdropped) as ready");
 need(row?.ready,'MANUAL_INVESTOR_SCHEMA_NOT_READY');
}
export async function assertInvestorRefundSchema(c:PoolClient){
 const {rows:[r]}=await c.query(`select relrowsecurity
  and has_table_privilege('ab_runtime',oid,'SELECT') and has_table_privilege('ab_runtime',oid,'INSERT')
  and not has_table_privilege('ab_runtime',oid,'UPDATE,DELETE,TRUNCATE')
  and (select count(*)=3 and bool_and(case polname
   when 'tenant_actor' then not polpermissive and polcmd='*'
   when 'owner_create' then polcmd='a' and polwithcheck is not null
   when 'scoped_read' then polcmd='r' and polqual is not null else false end)
   from pg_policy where polrelid=t.oid)
  and exists(select 1 from pg_trigger where tgrelid=t.oid and tgenabled='O'
    and tgname='check_posting' and tgfoid='ab.check_investor_refund()'::regprocedure)
  and exists(select 1 from pg_trigger where tgrelid=t.oid and tgenabled='O'
    and tgname='immutable_history' and tgfoid='ab.vehicle_immutable()'::regprocedure)
  and (select count(*)=2 from pg_constraint where conrelid=t.oid and contype='u'
    and pg_get_constraintdef(oid) in ('UNIQUE (journal_id)','UNIQUE (tenant_id, investor_id, reference_hash)'))
  and strpos(pg_get_functiondef('ab.investor_binding_budget()'::regprocedure),
   'SELECT withdrawn+coalesce(sum(amount),0) INTO withdrawn FROM ab.investor_cash_refunds WHERE tenant_id=NEW.tenant_id AND agreement_id=root;')>0 as ready
  from pg_class t where oid='ab.investor_cash_refunds'::regclass`);
 need(r?.ready,'INVESTOR_CASH_REFUND_SCHEMA_NOT_READY');
}
export async function assertInvestorCashSchema(c:PoolClient){
 const {rows:[r]}=await c.query(`select relrowsecurity
  and has_table_privilege('ab_runtime',oid,'SELECT') and has_table_privilege('ab_runtime',oid,'INSERT')
  and not has_table_privilege('ab_runtime',oid,'UPDATE,DELETE,TRUNCATE')
  and (select count(*)=3 from pg_policy where polrelid=t.oid and polname in ('tenant_actor','scoped_read','owner_create'))
  and (select count(*)=2 from pg_trigger where tgrelid=t.oid and tgenabled='O'
    and tgname in ('immutable_history','check_posting'))
  and strpos(pg_get_functiondef('ab.investor_binding_budget()'::regprocedure),'FROM ab.investor_cash_receipts WHERE agreement_id=root AND tenant_id=NEW.tenant_id')>0 as ready
  from pg_class t where oid='ab.investor_cash_receipts'::regclass`);
 need(r?.ready,'INVESTOR_CASH_SCHEMA_NOT_READY');
}
export async function assertVehicleInvestorPinSchema(c:PoolClient){
 const {rows:[row]}=await c.query(`select
  exists(select 1 from pg_trigger where tgrelid='ab.vehicle_requests'::regclass and tgname='vehicle_investor_version_pin_guard'
   and tgenabled='O' and tgfoid=to_regprocedure('ab.vehicle_investor_version_pin_guard()')) as guarded,
  exists(select 1 from pg_constraint where conrelid='ab.vehicle_requests'::regclass and conname='vehicle_request_investor_edition_fk'
   and contype='f' and convalidated and confrelid='ab.investor_agreement_versions'::regclass) as linked,
  strpos(pg_get_functiondef('ab.investor_version_binding_guard()'::regprocedure),'IF pinned IS NOT NULL THEN expected:=pinned; END IF;')>0 as bound`);
 need(row?.guarded&&row.linked&&row.bound,'VEHICLE_INVESTOR_PIN_SCHEMA_NOT_READY');
}
export async function assertInvestorAmendmentSchema(c:PoolClient){
 const {rows:[row]}=await c.query(`select
  exists(select 1 from pg_trigger where tgrelid='ab.investor_agreement_versions'::regclass and tgname='immutable_history' and tgenabled='O'
   and tgfoid=to_regprocedure('ab.investor_draft_document_guard()')) as guarded,
  exists(select 1 from pg_policies where schemaname='ab' and tablename='investor_agreement_versions' and policyname='owner_replace_draft_document'
   and roles=ARRAY['ab_runtime']::name[] and cmd='UPDATE' and qual='ab.investor_registry_owner()' and with_check=qual) as scoped,
  has_column_privilege('ab_runtime','ab.investor_agreement_versions','document_version_id','UPDATE')
   and not has_table_privilege('ab_runtime','ab.investor_agreement_versions','UPDATE') as writable,
  not exists(select 1 from pg_constraint where conrelid='ab.investor_version_approvals'::regclass and contype='u'
   and pg_get_constraintdef(oid)='UNIQUE (tenant_id, series_id, effective_on)') as same_day,
  strpos(pg_get_functiondef('ab.investor_version_binding_guard()'::regprocedure),'ORDER BY v.effective_on DESC, v.version DESC LIMIT 1')>0 as ordered`);
 need(row?.guarded&&row.scoped&&row.writable&&row.same_day&&row.ordered,'INVESTOR_AMENDMENT_SCHEMA_NOT_READY');
}
export async function runtimeOwner(c:PoolClient){
 const owner=(await c.query("select id,tenant_id,auth_id,auth_email from ab.users where role_id='owner'and status='Active'order by id limit 1")).rows[0];need(owner,'BUSINESS_OWNER_REQUIRED');
 const identity=(await c.query('select email=$2 matching,email_confirmed_at is not null confirmed,deleted_at is null retained,banned_until is null or banned_until<=now() allowed from auth.users where id=$1',[owner.auth_id,owner.auth_email])).rows[0];need(identity?.matching&&identity.confirmed&&identity.retained&&identity.allowed,'BUSINESS_OWNER_AUTH_IDENTITY');
 const role=(await c.query("select rolsuper,rolbypassrls from pg_roles where rolname='ab_runtime'")).rows[0];need(role&&!role.rolsuper&&!role.rolbypassrls,'BUSINESS_RUNTIME_ROLE');
 return owner;
}
async function scopedReads(c:PoolClient,owner:any,tables:string[]){
 await c.query("select set_config('ab.tenant','',true),set_config('ab.actor','',true)");need((await c.query('select count(*)::int n from ab.companies')).rows[0].n===0,'BUSINESS_UNSCOPED_ACCESS');
 await c.query("select set_config('ab.tenant',$1,true),set_config('ab.actor',$2,true)",[owner.tenant_id,owner.id]);
 for(const t of new Set(['companies','bank_accounts','customers','vehicles','finance_journals','tasks',...tables]))await c.query('select count(*) from ab.'+qi(t));
}
export async function assertCatalogueGuard(c:PoolClient){
 const guard=(await c.query(`select t.tgenabled enabled,p.prosecdef secured,i.relrowsecurity rls,
  has_table_privilege('ab_runtime','ab.finance_items','DELETE') runtime_delete,
  not has_function_privilege('ab_runtime',p.oid,'EXECUTE') private_guard
  from pg_trigger t join pg_proc p on p.oid=t.tgfoid join pg_class i on i.oid=t.tgrelid
  where t.tgrelid='ab.finance_items'::regclass and t.tgname='catalogue_item_scope_guard'
   and t.tgfoid='ab.guard_catalogue_item_scope()'::regprocedure`)).rows[0];
 need(guard?.enabled==='O'&&guard.secured&&guard.rls&&guard.runtime_delete&&guard.private_guard,'CATALOGUE_DATABASE_GUARD_REQUIRED');
}
export async function assertScopedLedgerPermissions(c:PoolClient){
 const {rows:[row]}=await c.query(`select count(*)::int n from ab.permissions
  where id in ('ledger_collection_report_view','ledger_custody_view')`);
 need(row?.n===2,'SCOPED_LEDGER_PERMISSIONS_MISSING');
}
async function collectionSourceDefinition(c:PoolClient,sql:string){
 const expected=/FUNCTION ab\.collection_attempt_source_valid\(\)[\s\S]+?\$\$([\s\S]+?)\$\$/.exec(sql)?.[1];
 const {rows:[row]}=await c.query(`select oid::text id,prosrc,pg_get_functiondef(oid) def
  from pg_proc where oid='ab.collection_attempt_source_valid()'::regprocedure`);
 need(expected&&row?.prosrc===expected,'COLLECTION_SOURCE_FUNCTION_DRIFT');
 return row;
}
export async function assertAssignedCollectorPermission(c:PoolClient){
 const {rowCount}=await c.query("select 1 from ab.permissions where id='ledger_assigned_followup'");
 need(rowCount===1,'ASSIGNED_COLLECTOR_PERMISSION_MISSING');
}
export async function assertCollectionFollowups(c:PoolClient){
 const {rows:[row]}=await c.query(`select ab.collection_account_followups_ready() as ready,
  exists(select 1 from pg_trigger where tgrelid='ab.collection_attempts'::regclass
    and tgfoid='ab.collection_attempt_source_valid()'::regprocedure
    and tgname='collection_attempt_source_valid' and tgenabled='O') as guarded`);
 need(row?.ready&&row.guarded,'COLLECTION_ACCOUNT_FOLLOWUPS_NOT_READY');
 return collectionSourceDefinition(c,collectionAccountFollowupsMigration().sql);
}
export async function actualRuntimeReads(pool:Pool,owner:any,tables:string[]){
 const r=await pool.connect();try{await r.query('BEGIN READ ONLY');const role=(await r.query('select current_user n,rolsuper,rolbypassrls from pg_roles where rolname=current_user')).rows[0];need(role?.n==='ab_runtime'&&!role.rolsuper&&!role.rolbypassrls,'BUSINESS_REAL_RUNTIME_REQUIRED');await scopedReads(r,owner,tables);await r.query('ROLLBACK');}finally{await r.query('ROLLBACK').catch(()=>{});r.release();}
}
async function runtimeReads(c:PoolClient,tables:string[]){const owner=await runtimeOwner(c);await c.query('SET LOCAL ROLE ab_runtime');await scopedReads(c,owner,tables);await c.query('RESET ROLE');}
export async function applyBusinessCenters(pool:Pool,backupContext:any,options:{rehearsed?:boolean;dryRun?:boolean;runtimePool?:Pool;plan?:BusinessMigration[]}={}){
 const c=await pool.connect();let phase='BEGIN',committed=false;try{
 await c.query('BEGIN');await c.query("set local lock_timeout='10s'");await c.query("set local statement_timeout='120s'");await c.query("select pg_advisory_xact_lock(hashtext('ab-schema-migrations'))");
 const ledger=(await c.query('select name,sha256 from public.ab_schema_migrations order by name')).rows,plan=options.plan||businessCatalog(),pending=validateBusinessLedger(ledger,await approvedCatalog(),plan);
 const review='037_communication_review_scopes.sql';
 const communication=pending.some(m=>isCommunication(m.name)&&m.name!==review);
 const guards=pending.map(m=>m.name===review?'communication-review':isCommunication(m.name)?'communication':m.name.slice(0,3));
 if(plan.some(m=>isCommunication(m.name)))await checkCommunication(c,!communication,ledger.some(r=>r.name===review));
 if(plan.some(m=>m.name===companyPermissionsName))await assertCompanyPermissions(c,ledger.some(r=>r.name===companyPermissionsName));
 if(plan.some(m=>m.name===fundsName))await assertFundLimits(c,ledger.some(r=>r.name===fundsName));
 if(!pending.length){
  if(ledger.some(r=>r.name==='041_investor_principal_settlement.sql'))await assertPrincipalSettlementGuard(c,true);
  if(ledger.some(r=>r.name==='040_investor_cash_refunds.sql'))await assertInvestorRefundSchema(c);
  if(ledger.some(r=>r.name==='039_investor_cash_receipts.sql'))await assertInvestorCashSchema(c);if(ledger.some(r=>r.name==='038_vehicle_investor_version_pin.sql'))await assertVehicleInvestorPinSchema(c);if(ledger.some(r=>r.name==='037_investor_draft_attachment.sql'))await assertInvestorAmendmentSchema(c);if(ledger.some(r=>r.name==='036_staging_investor_manual_approval.sql'))await assertManualInvestorSchema(c);if(ledger.some(r=>r.name==='035_investor_agreement_draft_before_scan.sql'))await assertInvestorDraftSchema(c);if(ledger.some(r=>r.name==='034_group_investor_agreements.sql'))await assertGroupInvestorSchema(c);if(ledger.some(r=>r.name==='033_assigned_collection_followup_permission.sql'))await assertAssignedCollectorPermission(c);if(ledger.some(r=>r.name==='032_collection_account_followups.sql'))await assertCollectionFollowups(c);if(ledger.some(r=>r.name==='031_ledger_scoped_read_permissions.sql'))await assertScopedLedgerPermissions(c);if(ledger.some(r=>r.name==='030_accounting_item_catalogue.sql'))await assertCatalogueGuard(c);await integrity(c);if(options.runtimePool)await actualRuntimeReads(options.runtimePool,await runtimeOwner(c),plan.flatMap(m=>m.tables));else await runtimeReads(c,plan.flatMap(m=>m.tables));await c.query('ROLLBACK');return {applied:0};}
 need(options.dryRun===true||options.rehearsed===true,'BUSINESS_REHEARSAL_REQUIRED');
 need(JSON.stringify(ledger)===JSON.stringify(backupContext.ledger),'BUSINESS_BACKUP_LEDGER_CHANGED');
 phase='LOCK_CURRENT_TABLES';const names=(await c.query("select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='ab'and c.relkind in('r','p')order by relname")).rows.map(r=>r.relname);await c.query('LOCK TABLE '+names.map(n=>'ab.'+qi(n)).join(',')+' IN SHARE ROW EXCLUSIVE MODE');
 phase='VERIFY_SOURCE';const oldTables=backupContext.manifest.rows.filter((r:any)=>r.s==='ab'),fingerprints=await sourceTableFingerprints(c,oldTables);for(const t of oldTables){const now=fingerprints.find(r=>r.s===t.s&&r.t===t.t)!;if(sourceDifference(t,now)&&!['audit_events','sessions'].includes(t.t))throw Object.assign(Error('BUSINESS_SOURCE_CHANGED_SINCE_BACKUP'),{drift:{table:t.s+'.'+t.t,before:Number(t.n),after:Number(now.n),sameCount:t.n===now.n}});}
 phase='VERIFY_ACCESS_CONTINUITY';const access=assertAccessContinuity(backupContext.manifest.access,await accessWitness(c));
 phase='CAPTURE_PRE_MIGRATION';const before=await preserveSnapshot(c),guard=await guardSnapshot(c);await integrity(c);
 const followupsChanged=pending.some(m=>m.name==='032_collection_account_followups.sql');
 if(followupsChanged)await collectionSourceDefinition(c,businessCatalog().find(m=>m.name==='014_followup_and_eos.sql')!.sql);
 const owner=await runtimeOwner(c);if(options.runtimePool){phase='REAL_RUNTIME_BEFORE_MIGRATION';await actualRuntimeReads(options.runtimePool,owner,[]);}
 const settlementChanged=pending.some(m=>m.name==='041_investor_principal_settlement.sql');
 if(settlementChanged)await assertPrincipalSettlementGuard(c,false);
 for(const m of pending){phase='APPLY_'+m.name.slice(0,3);await c.query(m.sql);await c.query('insert into public.ab_schema_migrations(name,sha256)values($1,$2)',[m.name,m.sha256]);}
 if(guards.includes('043'))await assertCompanyPermissions(c,true);
 if(guards.includes('042'))await assertFundLimits(c,true);
 phase='VERIFY_MIGRATED_STATE';if([...pending,...ledger].some(r=>r.name==='033_assigned_collection_followup_permission.sql'))await assertAssignedCollectorPermission(c);await c.query('SET CONSTRAINTS ALL IMMEDIATE');const catalogueChanged=pending.some(m=>m.name==='030_accounting_item_catalogue.sql');if(catalogueChanged||ledger.some(r=>r.name==='030_accounting_item_catalogue.sql'))await assertCatalogueGuard(c);if([...pending,...ledger].some(r=>r.name==='031_ledger_scoped_read_permissions.sql'))await assertScopedLedgerPermissions(c);if([...pending,...ledger].some(r=>r.name==='032_collection_account_followups.sql')){
  const expected=await assertCollectionFollowups(c);
  if(followupsChanged){
   const original=before.functions.find(f=>f.id===expected.id);
   need(original,'COLLECTION_SOURCE_FUNCTION_ID_CHANGED');
   original.def=expected.def;
  }
 }
 const groupChanged=pending.some(m=>m.name==='034_group_investor_agreements.sql');
 if([...pending,...ledger].some(m=>m.name==='034_group_investor_agreements.sql'))await assertGroupInvestorSchema(c);
 const manualChanged=pending.some(m=>m.name==='036_staging_investor_manual_approval.sql');
 if([...pending,...ledger].some(m=>m.name==='036_staging_investor_manual_approval.sql'))await assertManualInvestorSchema(c);
 const draftChanged=pending.some(m=>m.name==='035_investor_agreement_draft_before_scan.sql');
 if([...pending,...ledger].some(m=>m.name==='035_investor_agreement_draft_before_scan.sql'))await assertInvestorDraftSchema(c);
 if(communication)await reconcileCommunication(c,before.policies,guard.structure);
 else if(pending.some(m=>m.name===review))await checkCommunication(c,true,true);
 const preserved=await reviewedInvestorPreservation(c,before,guards);
 const afterGroup=groupChanged?await reviewedGroupInvestorPreservation(c,preserved):preserved;
 const afterDraft=draftChanged?await reviewedInvestorDraftPreservation(c,afterGroup):afterGroup;
 const afterManual=manualChanged?await reviewedManualInvestorPreservation(c,afterDraft):afterDraft;
 const amendmentChanged=pending.some(m=>m.name==='037_investor_draft_attachment.sql');
 if([...pending,...ledger].some(m=>m.name==='037_investor_draft_attachment.sql'))await assertInvestorAmendmentSchema(c);
 const afterAmendment=amendmentChanged?await reviewedInvestorAmendmentPreservation(c,afterManual):afterManual;
 const pinChanged=pending.some(m=>m.name==='038_vehicle_investor_version_pin.sql');
 if([...pending,...ledger].some(m=>m.name==='038_vehicle_investor_version_pin.sql'))await assertVehicleInvestorPinSchema(c);
 const afterPin=pinChanged?await reviewedVehicleInvestorPinPreservation(c,afterAmendment):afterAmendment;
 const cashChanged=pending.some(m=>m.name==='039_investor_cash_receipts.sql');
 if([...pending,...ledger].some(m=>m.name==='039_investor_cash_receipts.sql'))await assertInvestorCashSchema(c);
 const afterCash=cashChanged?await reviewedCashBudgetPreservation(c,afterPin):afterPin;
 const refundChanged=pending.some(m=>m.name==='040_investor_cash_refunds.sql');
 if([...pending,...ledger].some(m=>m.name==='040_investor_cash_refunds.sql'))await assertInvestorRefundSchema(c);
 const afterRefund=refundChanged?await reviewedRefundBudgetPreservation(c,afterCash):afterCash;
 await assertPreserved(c,settlementChanged?await reviewedSettlementPreservation(c,afterRefund):afterRefund,{catalogueChanged});await checkGuard(c,guard,guards);await integrity(c);
 if(options.runtimePool){need(!options.dryRun&&options.rehearsed===true,'BUSINESS_ISOLATED_RUNTIME_REHEARSAL_REQUIRED');const rights=(await c.query("select bool_and(has_table_privilege('ab_runtime','ab.'||t,'SELECT')) ok from unnest($1::text[])t",[plan.flatMap(m=>m.tables)])).rows[0];need(rights?.ok,'BUSINESS_RUNTIME_NEW_TABLE_ACCESS');}else{phase='ISOLATED_RUNTIME_IMPERSONATION';await runtimeReads(c,plan.flatMap(m=>m.tables));}
 phase='COMMIT_VERIFIED_SCHEMA';await c.query(options.dryRun?'ROLLBACK':'COMMIT');committed=!options.dryRun;
 // Hosted operator is NOT granted SET ROLE. New schema cannot be read by a
 // second connection before commit; rehearse RLS on the clone first, verify
 // exact grants/structure in this transaction, then read through real runtime.
 if(options.runtimePool){phase='REAL_RUNTIME_AFTER_COMMIT';await actualRuntimeReads(options.runtimePool,owner,plan.flatMap(m=>m.tables));}
 return {applied:pending.length,access};
 }catch(error){await c.query('ROLLBACK').catch(()=>{});if(error&&typeof error==='object')Object.assign(error,{phase,committed});throw error;}finally{c.release();}
}
