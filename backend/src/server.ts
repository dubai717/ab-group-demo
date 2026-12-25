import {documentScanner} from './document-scanner.js';
import {TrainingLegacyStorage,legacyDocumentBucket} from './training-legacy-storage.js';
import {LegacySourceIntake} from './legacy-source-intake.js';
import {openRuntimePool} from '../deploy/training-runtime.js';
import {startResearchJobs} from './group-agent-research-jobs.js';

import {remoteControl,markerPath} from '../reset/remote-control.js';
import {actionsGateway,installMaintenance} from '../reset/gateway.js';
import {configureMaintenance} from './core.js';
import {resetEnvironment} from './reset-control.js';
import {testUsersEnvironment} from './test-users.js';
import {releaseInfo} from '../deploy/release-info.js';
import {startPersonnelJobs} from './personnel-jobs.js';
import {startFinancialJobs} from './financial-jobs.js';
import {startVehicleBilling} from './vehicle-jobs.js';
import { build } from "./app.js";
import { supabase, supabaseKeys } from "./core.js";
const required = [
  "DATABASE_URL",
  "DATA_ENCRYPTION_KEY",
  "SUPABASE_URL",
  "PUBLIC_ORIGIN",
] as const;
for (const key of required)
  if (!process.env[key]) throw Error(key + " required");
if (process.env.APP_ENV !== "staging" && process.env.APP_ENV !== "local")
  throw Error(
    "This phase allows synthetic local/staging only; production activation requires a separate review.",
  );
const origin = process.env.PUBLIC_ORIGIN!;
const local = process.env.APP_ENV === "local";
if (!local && !origin.startsWith("https://")) throw Error("HTTPS required");
if (local && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))
  throw Error("Local cookie mode is loopback-only");
const keys = supabaseKeys();
const pool=await openRuntimePool(process.env);
const { auth, objects } = supabase(
  process.env.SUPABASE_URL!,
  keys.publishable,
  keys.secret,
  process.env.SUPABASE_BUCKET || "ab-private-test",
);
// A separately provisioned and access-controlled private persistent volume is
// mandatory. Never silently use the existing Auth project's object bucket or /tmp.
const legacyRoot=process.env.LEGACY_IMPORT_PRIVATE_ROOT;
if(legacyRoot&&!local&&process.env.LEGACY_IMPORT_PRIVATE_VOLUME_APPROVED!=='true')throw Error('LEGACY_IMPORT_PRIVATE_VOLUME_NOT_APPROVED');
const trainingStorage=!!process.env.TRAINING_IMPORT_STORAGE_SECRET;
if(trainingStorage&&(local||legacyRoot))throw Error('AMBIGUOUS_IMPORT_STORAGE');
const legacySourceIntake=trainingStorage?LegacySourceIntake.training(await TrainingLegacyStorage.open({
  origin:'https://kjqtupegxnnvghxfonui.supabase.co',bucket:legacyDocumentBucket,
  secret:process.env.TRAINING_IMPORT_STORAGE_SECRET||'',key:process.env.DATA_ENCRYPTION_KEY!,approved:true,createPrivate:true
}),process.env.DATA_ENCRYPTION_KEY!,Number(process.env.TRAINING_IMPORT_BUDGET_BYTES||8*1024**3)):legacyRoot?await LegacySourceIntake.open(legacyRoot,
  local?'ab-group-local-legacy-source-v1':'ab-group-training-legacy-source-v1',
  process.env.DATA_ENCRYPTION_KEY!,Number(process.env.LEGACY_IMPORT_MAX_BYTES||2*1024**3)):undefined;
const resetEnabled=resetEnvironment(process.env);
const resetStore=resetEnabled?remoteControl(process.env.SUPABASE_URL!,keys.secret,process.env.DATA_ENCRYPTION_KEY!):undefined;
const resetWorker=resetStore&&process.env.RESET_WORKER_GITHUB_TOKEN?actionsGateway(pool,process.env.DATA_ENCRYPTION_KEY!,process.env.RESET_WORKER_GITHUB_TOKEN,resetStore):undefined;
const app = await build({
  reportSchedules:true,
  legacySourceIntake,
  importScanner:trainingStorage&&process.env.SCANNER_URL&&process.env.SCANNER_TOKEN?
   documentScanner(new URL(process.env.SCANNER_URL),process.env.SCANNER_TOKEN):undefined,
  pool,
  key: process.env.DATA_ENCRYPTION_KEY!,
  origin,
  secureCookies: !local,
  demoBankingMode:local||process.env.APP_ENV==='staging',
  auth,
  objects,
  testUsersEnabled:testUsersEnvironment(process.env),
  resetEnabled,
  resetWorker,
  resetStatus:resetStore?async(id:string)=>{const m=await resetStore.get(markerPath);if(m?.id===id)return {status:m.status,active:m.active};const result=await resetStore.get('ab-group-reset-control/requests/'+id+'/result.enc');return result||{status:'queued',active:false};}:undefined,
});
if(resetStore)configureMaintenance(installMaintenance(app,resetStore));
app.get('/api/reset-capability',async()=>({enabled:resetEnabled,workerConfigured:!!resetWorker,maintenanceFencing:!!resetStore}));
app.get('/api/release',async()=>({...releaseInfo(process.env),...(!local?{trainingDatabaseVerified:true}:{})}));
await app.listen({
  host: local ? "127.0.0.1" : "0.0.0.0",
  port: Number(process.env.PORT || 3100),
});
const stopBilling=startVehicleBilling(pool,process.env.DATA_ENCRYPTION_KEY!,process.env.VEHICLE_BILLING_ENABLED==='true');
const stopFinancial=startFinancialJobs(pool,process.env.DATA_ENCRYPTION_KEY!,process.env.FINANCIAL_JOBS_ENABLED==='true');

const stopResearch=startResearchJobs(pool,process.env.DATA_ENCRYPTION_KEY!,process.env.AB_AGENTS_RESEARCH_WORKER_ENABLED==='true');
const stop = async () => {
  await stopResearch();

  stopPersonnelJobs();
  await stopFinancial();
  await stopBilling();
  await app.close();
  await pool.end();
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

const stopPersonnelJobs=startPersonnelJobs(pool,process.env.DATA_ENCRYPTION_KEY!);

