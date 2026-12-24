// Standalone main-controller check. Never log provider bodies, keys or exceptions.
const env='https://api.render.com/v1/services/srv-dbkedmou01pc73de5fh0/env-vars';
const key='TRAINING_IMPORT_STORAGE_SECRET';
const storage='https://kjqtupegxnnvghxfonui.supabase.co/storage/v1/bucket';
const bucket='ab-legacy-training-private';
const opts=headers=>({headers,redirect:'error',signal:AbortSignal.timeout(20000)});
export async function checkStorage(token,request=fetch){
 if(!token?.trim())return 'RENDER_TOKEN_MISSING';
 let stage='RENDER';
 try{
  const r=await request(env+'/'+key,opts({authorization:'Bearer '+token,accept:'application/json','cache-control':'no-cache'}));
  if(r.status!==200)return 'RENDER_ENV_HTTP_'+Number(r.status);
  stage='RENDER_RESPONSE';
  const entry=await r.json();
  if(entry?.key!==key)return 'RENDER_ENV_SHAPE';
  const value=entry.value;
  if(typeof value!=='string'||!value.trim())return 'RENDER_ENV_EMPTY';
  if(value.trim()!==value||value===token)return 'STORAGE_KEY_INVALID';
  const headers={apikey:value,accept:'application/json'};
  if(!/^sb_secret_[A-Za-z0-9_-]+$/.test(value)){
   if(!/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(value))return 'STORAGE_KEY_FORMAT';
   stage='STORAGE_KEY_FORMAT';
   const claim=JSON.parse(Buffer.from(value.split('.')[1],'base64url'));
   if(claim.ref!=='kjqtupegxnnvghxfonui'||claim.role!=='service_role')return 'STORAGE_KEY_SCOPE';
   headers.Authorization='Bearer '+value;
  }
  stage='TRAINING';
  const s=await request(storage,opts(headers));
  if(s.status!==200)return 'TRAINING_STORAGE_HTTP_'+Number(s.status);
  stage='TRAINING_RESPONSE';
  const rows=await s.json();
  if(!Array.isArray(rows)||rows.some(x=>typeof x?.id!=='string'))return 'TRAINING_BUCKET_SHAPE';
  const b=rows.find(x=>x.id===bucket);
  if(b&&(b.public!==false||(b.file_size_limit!=null&&b.file_size_limit<4194332)||
    (b.allowed_mime_types!=null&&!b.allowed_mime_types.includes('application/octet-stream'))))return 'TRAINING_BUCKET_POLICY';
  return 'OK';
 }catch{return stage+'_CHECK_FAILED';}
}
// Reproduce #237 once for diagnosis. Do not parse or retain other variables.
export async function listStatus(token,request=fetch){
 try{
  const r=await request(env+'?limit=100',opts({authorization:'Bearer '+token}));
  await r.body?.cancel();return Number(r.status);
 }catch{return 0;}
}
if(process.argv[1]?.endsWith('/training-storage.mjs')){
 const token=process.env.RENDER_API_KEY;
 if(process.argv.includes('--diagnose-237')&&token&&process.env.AB_STAGING_SOURCE_SHA==='843e57d40c965b404c798f8aaa0c5ea097e67e58')console.log('RENDER_LIST_237_HTTP',await listStatus(token));
 const outcome=await checkStorage(token);
 if(outcome!=='OK'){console.error('STOP TRAINING_STORAGE_CONFIG_UNVERIFIED',outcome);process.exitCode=1;}
 else console.log('PASS Render variable and training storage read verified');
}
