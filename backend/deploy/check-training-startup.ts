// Runs on the protected controller only, using the exact checked startup module.
// No account provisioning, administrative database URL, tokens or document keys.
import {requireController,origin} from './v2/context.mjs';
import {openRuntimePool} from './training-runtime.js';

async function check(){
  const e=process.env;
  requireController(e);
  if(!e.TRAINING_DATABASE_URL||e.MIGRATION_DATABASE_URL||e.TRAINING_MIGRATION_DATABASE_URL||
    e.DATABASE_URL||e.SUPABASE_SECRET_KEY||e.DATA_ENCRYPTION_KEY)throw Error('TRAINING_CHECK_ENV');
  const pool=await openRuntimePool({
    APP_ENV:'staging',PUBLIC_ORIGIN:origin,SUPABASE_URL:e.SUPABASE_URL,
    DATABASE_URL:e.TRAINING_DATABASE_URL,SUPABASE_BUCKET:'ab-private-test',
  });
  try{
    const result=await pool.query(`select current_user='ab_runtime' and session_user='ab_runtime'
      and nullif(current_setting('ab.actor',true),'') is null and ab.tenant() is null
      and not exists(select from ab.settings where key='training-cycle-v1') as isolated`);
    if(result.rows[0]?.isolated!==true)throw Error('TRAINING_CONTEXT_LEAK');
    console.log('PASS: REAL_TRAINING_RUNTIME_STARTUP TLS_ROLE_RLS_CYCLE_AND_CONTEXT_CLEANUP');
  }finally{await pool.end();}
}
check().catch(error=>{
  const allowed=['TRAINING_ISOLATION_FAILED','TRAINING_CYCLE_NOT_VERIFIED','TRAINING_CHECK_ENV',
    'TRAINING_CONTEXT_LEAK','DATABASE_TARGET_MISMATCH','AUTH_STORAGE_TARGET','DATABASE_URL_INVALID'];
  console.error('STOP: '+(allowed.includes(error?.message)?error.message:'TRAINING_STARTUP_FAILED'));
  process.exitCode=1;
});
