// Pre-merge drill. The entry point is deliberately restricted to the runner clone.
import {Pool} from 'pg';
import {requireController} from './v2/context.mjs';
import {verifiedBackup} from './staging-migration-rehearsal.js';
import {companyPermissionsName,validateBusinessLedger,verifyBusinessCandidate,type BusinessMigration} from './business-centers-catalog.mjs';
import {approvedCatalog} from './safe-staging-additives.js';
import {applyBusinessCenters,assertCompanyPermissions} from './business-centers-release.js';

export async function rehearseCompanyPermissions(pool:Pool,context:any,plan:BusinessMigration[]){
 const pending=validateBusinessLedger(context.ledger,await approvedCatalog(),plan);
 if(pending.length!==1||pending[0].name!==companyPermissionsName)throw Error('ONLY_043_EXPECTED');
 const result=await applyBusinessCenters(pool,context,{dryRun:true,plan});
 const client=await pool.connect();
 try{
  const ledger=(await client.query('select name,sha256 from public.ab_schema_migrations order by name')).rows;
  if(result.applied!==1||JSON.stringify(ledger)!==JSON.stringify(context.ledger))throw Error('COMPANY_PERMISSIONS_ROLLBACK_LEDGER');
  await assertCompanyPermissions(client,false);
 }finally{client.release();}
}

async function run(){
 const env=process.env;
 requireController(env);
 if(env.GITHUB_EVENT_NAME!=='workflow_dispatch'||env.AB_BACKUP_DRILL_APPROVED!=='read-only-source-isolated-restore'||
    env.AB_CATALOGUE_OWNER_APPROVAL!=='success')throw Error('PROTECTED_DRILL_REQUIRED');
 const {context,proof}=await verifiedBackup();
 if(proof.sourceCommit!==env.AB_STAGING_SOURCE_SHA||proof.sourceReadOnly!==true)throw Error('WRONG_SNAPSHOT');
 const pool=new Pool({host:'127.0.0.1',port:5547,user:'postgres',database:'ab_drill',ssl:false,max:1,options:'-c timezone=UTC -c search_path=pg_catalog'});
 try{
  await rehearseCompanyPermissions(pool,context,verifyBusinessCandidate());
  console.log('RESULT: ONLY_043_REHEARSED_ON_RESTORED_COPY; ROLLBACK_VERIFIED');
 }finally{await pool.end();}
}
if(/[/\\]company-permissions-restore-check\.(ts|js)$/.test(process.argv[1]||''))await run().catch(()=>{
 console.error('RESULT: COMPANY_PERMISSIONS_RESTORE_CHECK_FAILED; DETAILS_WITHHELD');process.exitCode=1;
});
