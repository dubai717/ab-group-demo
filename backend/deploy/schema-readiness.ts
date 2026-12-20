// Read-only fast path. No backup/DDL on releases with no pending approved SQL.
import {Pool} from 'pg';
import {appendFileSync} from 'node:fs';
import {controllerContext} from './v2/context.mjs';
import {backupDatabaseTarget} from './backup-staging.js';
import {databaseOptions,assertVerifiedDatabaseTls} from '../src/database.js';
import {sha} from '../src/core.js';
import {checkCommunication} from './communication-guards.js';
import {assertCompanyPermissions,assertFundLimits} from './business-centers-release.js';
import {companyPermissionsName,companyPermissionsMigration,fundsName,fundsMigration,communicationPlan,principalSettlementMigration,cashRefundMigration,cashReceiptMigration,vehiclePinMigration,investorAmendmentMigration,manualInvestorMigration,investorDraftMigration,groupInvestorMigration,assignedCollectorPermissionMigration,businessCatalog,catalogueMigration,collectionAccountFollowupsMigration,scopedLedgerPermissionsMigration,validateBusinessLedger} from './business-centers-catalog.mjs';
import {approvedCatalog} from './safe-staging-additives.js';
import {assertPrincipalSettlementGuard} from './investor-schema-preservation.js';
import {assertInvestorRefundSchema,assertInvestorCashSchema,assertVehicleInvestorPinSchema,assertInvestorAmendmentSchema,assertManualInvestorSchema,assertInvestorDraftSchema,assertGroupInvestorSchema,actualRuntimeReads,runtimeOwner,assertCatalogueGuard,assertAssignedCollectorPermission,assertCollectionFollowups,assertScopedLedgerPermissions} from './business-centers-release.js';
const need=(v:unknown,c:string)=>{if(!v)throw Error(c);};
export async function schemaReadiness(admin:Pool,runtime:Pool,catalogueSelected=false,scopedPermissionsSelected=false,collectionFollowupsSelected=false,assignedCollectorSelected=false,groupInvestorSelected=false,investorDraftSelected=false,manualInvestorSelected=false,investorAmendmentSelected=false,vehiclePinSelected=false,cashReceiptsSelected=false,cashRefundsSelected=false,principalSettlementSelected=false,communicationSelected=false,fundsSelected=false,companyPermissionsSelected=false){
 const c=await admin.connect();try{await c.query('BEGIN READ ONLY');
  const plan=[...businessCatalog(),...(catalogueSelected?[catalogueMigration()]:[]),...(scopedPermissionsSelected?[scopedLedgerPermissionsMigration()]:[]),...(collectionFollowupsSelected?[collectionAccountFollowupsMigration()]:[]),...(assignedCollectorSelected?[assignedCollectorPermissionMigration()]:[]),...(groupInvestorSelected?[groupInvestorMigration()]:[]),...(investorDraftSelected?[investorDraftMigration()]:[]),...(manualInvestorSelected?[manualInvestorMigration()]:[]),...(investorAmendmentSelected?[investorAmendmentMigration()]:[]),...(vehiclePinSelected?[vehiclePinMigration()]:[]),...(cashReceiptsSelected?[cashReceiptMigration()]:[]),...(cashRefundsSelected?[cashRefundMigration()]:[]),...(principalSettlementSelected?[principalSettlementMigration()]:[]),...(communicationSelected?communicationPlan():[]),...(fundsSelected?[fundsMigration()]:[]),...(companyPermissionsSelected?[companyPermissionsMigration()]:[])],ledger=(await c.query('select name,sha256 from public.ab_schema_migrations order by name')).rows,pending=validateBusinessLedger(ledger,await approvedCatalog(),plan);
  if(companyPermissionsSelected)await assertCompanyPermissions(c,ledger.some(r=>r.name===companyPermissionsName));
  if(fundsSelected)await assertFundLimits(c,ledger.some(r=>r.name===fundsName));
  if(communicationSelected)await checkCommunication(c,ledger.some(r=>r.name==='036_whatsapp_queue.sql'),ledger.some(r=>r.name==='037_communication_review_scopes.sql'));
  if(principalSettlementSelected)await assertPrincipalSettlementGuard(c,ledger.some(row=>row.name==='041_investor_principal_settlement.sql'));
  if(ledger.some(row=>row.name==='040_investor_cash_refunds.sql'))await assertInvestorRefundSchema(c);
  if(ledger.some(row=>row.name==='039_investor_cash_receipts.sql'))await assertInvestorCashSchema(c);
  if(ledger.some(row=>row.name==="038_vehicle_investor_version_pin.sql"))await assertVehicleInvestorPinSchema(c);
  if(ledger.some(row=>row.name==="037_investor_draft_attachment.sql"))await assertInvestorAmendmentSchema(c);
  if(ledger.some(row=>row.name==='036_staging_investor_manual_approval.sql'))await assertManualInvestorSchema(c);
  if(ledger.some(row=>row.name==='035_investor_agreement_draft_before_scan.sql'))await assertInvestorDraftSchema(c);
  if(ledger.some(row=>row.name==='034_group_investor_agreements.sql'))await assertGroupInvestorSchema(c);
  if(ledger.some(row=>row.name==='030_accounting_item_catalogue.sql'))await assertCatalogueGuard(c);
  if(ledger.some(row=>row.name==='033_assigned_collection_followup_permission.sql'))await assertAssignedCollectorPermission(c);
  if(ledger.some(row=>row.name==='032_collection_account_followups.sql'))await assertCollectionFollowups(c);
  if(ledger.some(row=>row.name==='031_ledger_scoped_read_permissions.sql'))await assertScopedLedgerPermissions(c);
  const canSet=(await c.query("select pg_has_role(session_user,'ab_runtime','SET') ok")).rows[0].ok===true;
  const owner=await runtimeOwner(c);await actualRuntimeReads(runtime,owner,pending.length?[]:plan.flatMap(m=>m.tables));
  need(!(await c.query("select 1 from pg_constraint where connamespace='ab'::regnamespace and not convalidated limit 1")).rowCount,'READINESS_INVALID_RELATION');
  need(!(await c.query("select 1 from ab.finance_journals j where j.status='Posted'and(select coalesce(sum(e.debit-e.credit),0)from ab.finance_entries e where e.journal_id=j.id)<>0 limit 1")).rowCount,'READINESS_UNBALANCED_JOURNAL');
  await c.query('ROLLBACK');return {pending:pending.length,canSet};
 }finally{await c.query('ROLLBACK').catch(()=>{});c.release();}
}
export async function runSchemaReadiness(){let admin:Pool|undefined,runtime:Pool|undefined;try{
 need(controllerContext(process.env),'READINESS_CONTEXT');const target=backupDatabaseTarget(process.env),cfg={uri:target.db.href,endpoint:target.endpoint.origin};need(sha(new URL(cfg.endpoint).origin)==='9ea1a5dcb06a135b7c29d99699651b34d11f795d525b7861865c0c842fff954f','READINESS_TARGET');
 const u=new URL(process.env.DATABASE_URL||''),a=new URL(cfg.uri);need(decodeURIComponent(u.username)==='ab_runtime.'+new URL(cfg.endpoint).hostname.split('.')[0]&&u.hostname===a.hostname&&u.port===a.port&&u.pathname===a.pathname&&[...u.searchParams.keys()].every(k=>k==='sslmode'),'READINESS_RUNTIME_TARGET');
 admin=new Pool({...databaseOptions(cfg.uri),max:1,options:'-c default_transaction_read_only=on -c timezone=UTC -c search_path=pg_catalog'});runtime=new Pool({...databaseOptions(u.href),max:1,options:'-c default_transaction_read_only=on'});
 for(const p of[admin,runtime]){p.on('error',()=>{});const c=await p.connect();try{assertVerifiedDatabaseTls(c);}finally{c.release();}}
 const r=await schemaReadiness(admin,runtime,process.env.AB_CATALOGUE_SELECTED==='true',process.env.AB_SCOPED_PERMISSIONS_SELECTED==='true',process.env.AB_COLLECTION_FOLLOWUPS_SELECTED==='true',process.env.AB_ASSIGNED_COLLECTOR_SELECTED==='true',process.env.AB_GROUP_INVESTOR_SELECTED==='true',process.env.AB_INVESTOR_DRAFT_SELECTED==='true',process.env.AB_MANUAL_INVESTOR_SELECTED==='true',process.env.AB_INVESTOR_AMENDMENT_SELECTED==='true',process.env.AB_VEHICLE_PIN_SELECTED==='true',process.env.AB_CASH_RECEIPTS_SELECTED==='true',process.env.AB_CASH_REFUNDS_SELECTED==='true',process.env.AB_PRINCIPAL_SETTLEMENT_SELECTED==='true',process.env.AB_COMMUNICATION_SELECTED==='true',process.env.AB_FUNDS_SELECTED==='true',process.env.AB_COMPANY_PERMISSIONS_SELECTED==='true');need(process.env.GITHUB_OUTPUT,'READINESS_OUTPUT');appendFileSync(process.env.GITHUB_OUTPUT!,'pending='+r.pending+'\n');
 console.log('CHECK: OPERATOR_CAN_SET_RUNTIME='+r.canSet+'; ACTUAL_RUNTIME_AUTH_AND_SCOPED_READS_PASS');
 console.log('RESULT: '+(r.pending?'APPROVED_MIGRATIONS_REQUIRE_FRESH_RESTORED_BACKUP':'ORDINARY_STAGING_SCHEMA_READ_ONLY_READY')+'; PENDING='+r.pending+'; NO_SOURCE_WRITES');
 }catch(e){console.log('RESULT: READINESS_STOP; CODE='+(e instanceof Error&&/^[A-Z_]+$/.test(e.message)?e.message:'DETAILS_WITHHELD'));process.exitCode=1;}finally{await admin?.end().catch(()=>{});await runtime?.end().catch(()=>{});}}
if(/[/\\]schema-readiness\.(ts|js)$/.test(process.argv[1]||''))await runSchemaReadiness();
