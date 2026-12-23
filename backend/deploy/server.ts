// Staging entry only. Never migrate, provision users or log raw startup errors.
import {validateTrainingRoute} from './training-runtime.js';
import {connectionDiagnostic} from '../src/connection-diagnostics.js';
export function stagingOrigin(e:NodeJS.ProcessEnv){
 const configured=e.PUBLIC_ORIGIN;
 const value=configured||(e.RENDER==='true'?e.RENDER_EXTERNAL_URL:undefined);
 const u=new URL(value||'');
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||(!configured&&!u.hostname.endsWith('.onrender.com')))throw Error('HTTPS origin required');
 return u.origin;
}
async function run(){try{
 if(process.env.APP_ENV!=='staging')throw Error('staging only');
 if(['MIGRATION_DATABASE_URL','SCANNER_DATABASE_URL','BOOTSTRAP_AUTH_ID','BOOTSTRAP_USERNAME'].some(k=>process.env[k]))throw Error('administrative configuration rejected');
 process.env.PUBLIC_ORIGIN=stagingOrigin(process.env);
 validateTrainingRoute(process.env);
 const key=process.env.DATA_ENCRYPTION_KEY||'';
 if(Buffer.from(key,'base64').length!==32||Buffer.from(key,'base64').toString('base64')!==key)throw Error('protected encryption key required');
 await import('../src/server.js');
 console.log('PASS: staging application listening; configuration values withheld');
}catch(error){
 const label=error instanceof Error&&['AUTH_STORAGE_TARGET','DATABASE_URL_INVALID','DATABASE_TARGET_MISMATCH','TRAINING_CYCLE_NOT_VERIFIED','TRAINING_ISOLATION_FAILED'].includes(error.message)?error.message:connectionDiagnostic(error);
 console.log('STOP: staging startup; diagnostic='+label+'; details withheld');process.exitCode=1;}}
if(/[/\\]server\.(ts|js)$/.test(process.argv[1]||''))await run();
