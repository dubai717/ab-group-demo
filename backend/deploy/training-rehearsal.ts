import {diagnostic} from './training-guard.js';
let stage='controller';
// No remote database, Auth or bucket credentials in this step. Container removed by existing cleanup.
import {readFile,writeFile} from 'node:fs/promises';
import {Pool} from 'pg';
import {requireController} from './v2/context.mjs';
import {cleanCandidate} from './training-copy.js';
import {trainingTenant} from '../src/training-cycle.js';

async function rehearsal(){
  const e=process.env;
  requireController(e);
  if(e.GITHUB_EVENT_NAME!=='workflow_dispatch'||e.AB_CATALOGUE_OWNER_APPROVAL!=='success'||
    !/^[0-9a-f]{40}$/.test(e.AB_STAGING_SOURCE_SHA||'')||
    e.DATABASE_URL||e.MIGRATION_DATABASE_URL||e.SUPABASE_SECRET_KEY||e.BACKUP_ENCRYPTION_KEY)throw Error();
  stage='proof';
  const proof=JSON.parse(await readFile('work/backups/restore-proof.json','utf8'));
  const age=Date.now()-Date.parse(proof.createdAt);
  if(!(proof.format==='AB-BACKUP-RESTORE-DRILL-1'&&proof.sourceCommit===e.AB_STAGING_SOURCE_SHA&&
    proof.sourceReadOnly===true&&proof.restoreVerified===true&&proof.encryptedObjectsVerified===true&&
    age>=0&&age<900000&&proof.archiveRetention==='existing private bucket; create-only'))throw Error();
  const local={host:'127.0.0.1',port:5547,user:'postgres',ssl:false,max:1,statement_timeout:30000};
  const pool=new Pool({...local,database:'ab_drill',options:'-c default_transaction_read_only=on -c search_path=pg_catalog'});
  try{
    stage='identity_links';
    const auth=await pool.query(`select count(*)::int n from ab.users u join auth.users a on a.id=u.auth_id
      where u.tenant_id=$1 and a.deleted_at is null and lower(a.email)=lower(u.auth_email)`,[trainingTenant]);
    if(auth.rows[0].n!==5)throw Error();
    stage='candidate_1';
    const first=await cleanCandidate(pool,'ab-backup-drill-postgres',e.DATA_ENCRYPTION_KEY!);
    const next=new Pool({...local,database:first.database,options:'-c default_transaction_read_only=on'});
    try{
      stage='candidate_2';
      const second=await cleanCandidate(next,'ab-backup-drill-postgres',e.DATA_ENCRYPTION_KEY!);
      stage='compare';
      if(first.protectedHash!==second.protectedHash||first.cycle===second.cycle)throw Error();
      stage='scope';
      if(e.TRAINING_EXPECTED_SCOPE){
        if(!/^[a-f0-9]{64}$/.test(e.TRAINING_EXPECTED_SCOPE)||first.fingerprint!==e.TRAINING_EXPECTED_SCOPE)
          throw Error('scope changed');
        await writeFile('work/backups/training-candidate.json',JSON.stringify({archive:proof.archiveSha256,
          database:first.database,cycle:first.cycle,protectedHash:first.protectedHash}),{flag:'wx',mode:0o600});
      }
      console.log('ISOLATED_TRAINING_ONLY',JSON.stringify({scope:first.fingerprint,protected:first.protectedHash,
        identityLinks:5,repeatVerified:true,counts:first.report.map(r=>[r.table,r.before,r.after])}));
    }finally{await next.end();}
  }finally{await pool.end();}
}
rehearsal().catch((error:unknown)=>{console.error('TRAINING_STOP stage='+stage+' reason='+diagnostic(error));console.error('STOP: isolated training verification failed. No cutover.');process.exitCode=1;});
