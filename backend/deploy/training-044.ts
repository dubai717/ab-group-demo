// Runs only from the reviewed protected main controller, never candidate code.
import {Pool} from 'pg';
import {readFile} from 'node:fs/promises';
import {requireController} from './v2/context.mjs';
import {runtimeConfiguration} from '../actions/runtime-setup.js';
import {databaseOptions,assertVerifiedDatabaseTls} from '../src/database.js';
import {archive,restoreArchive} from '../src/backup.js';
import {sha,security} from '../src/core.js';
import {docker} from './backup-restore-drill.js';
import {sourceTableFingerprints} from './source-fingerprint.js';
import {privateBackupStore,newBackupPaths} from './private-backup-store.js';

const training='kjqtupegxnnvghxfonui',tenant='0e2799e4-f391-4cc9-8f5c-66e5b20b60af';
const chain='7f206ecc082cdafe2551ebea1e666136adb33a50d423d4a4da2466af3e7986e2';
const name='044_initial_import.sql',pin='581a31c941857b1c89215374614cb6a4d347fa8957efc49283ea79ae1cd7c602';
const container='ab-backup-drill-postgres';
let stage='CONFIG';
function need(x:unknown):asserts x{if(!x)throw Error('Guard failed');}
export function trainingConfig(e:NodeJS.ProcessEnv){
 requireController(e);
 need(e.AB_CATALOGUE_OWNER_APPROVAL==='success'&&!e.MIGRATION_DATABASE_URL&&!e.DATABASE_URL&&
  e.SUPABASE_URL?.replace(/\/$/,'')==='https://gwcujfbckejzacdoobua.supabase.co'&&
  e.SUPABASE_SECRET_KEY&&e.BACKUP_ENCRYPTION_KEY&&Buffer.from(e.BACKUP_ENCRYPTION_KEY,'base64').length===32&&
  e.DATA_ENCRYPTION_KEY&&e.BACKUP_ENCRYPTION_KEY!==e.DATA_ENCRYPTION_KEY);
 const cfg=runtimeConfiguration({SUPABASE_URL:'https://'+training+'.supabase.co',DATABASE_URL:e.TRAINING_DATABASE_URL,MIGRATION_DATABASE_URL:e.TRAINING_MIGRATION_DATABASE_URL});
 for(const url of [cfg.administratorUri,cfg.runtimeUri]){
  const u=new URL(url);
  need(/^aws-[0-9]+-ap-south-1\.pooler\.supabase\.com$/.test(u.hostname)&&u.password&&
   (u.port||'5432')==='5432'&&u.pathname==='/postgres'&&!u.hash&&(!u.search||u.search==='?sslmode=verify-full'));
 }
 return cfg;
}
export function sqlBody(body:string){
 need(sha(body)===pin);
 const envelope=/^-- [^\n]+\nBEGIN;\n([\s\S]+)\nCOMMIT;\n$/.exec(body);
 need(envelope);return envelope[1];
}
async function baseline(c:any){
 const rows=(await c.query('select name,sha256,applied_at from public.ab_schema_migrations order by name collate "C"')).rows;
 const before=rows.filter((x:any)=>x.name!==name);
 need(before.length===45&&sha(before.map((x:any)=>x.name+':'+x.sha256).join('\n'))===chain);
 const done=rows.find((x:any)=>x.name===name);need(!done||done.sha256===pin);
 const r=(await c.query(`select
    (select count(*)=5 from ab.users where tenant_id=$1) and
    (select count(*)=5 from ab.hr_employees where tenant_id=$1) and
    (select count(*)=3 from ab.companies where tenant_id=$1) and
    (select count(*)=63 from ab.finance_items where tenant_id=$1) and
    exists(select 1 from ab.settings where tenant_id=$1 and key='training-cycle-v1' and value->>'cycle' is not null) ok`,[tenant])).rows[0];
 need(r.ok);
 const n=(await c.query("select count(*)::int n from pg_class where relnamespace='ab'::regnamespace and relkind='r' and relname in ('initial_documents','initial_sources') and relrowsecurity")).rows[0].n;
 need(n===(done?2:0));
 return {done:!!done,rows};
}
export async function witness(c:any){
 const tables=(await c.query("select 'ab' s,tablename t from pg_tables where schemaname='ab' and tablename not in ('initial_documents','initial_sources') order by tablename collate \"C\"")).rows;
 need(tables.length===174);
 const hashes=(await sourceTableFingerprints(c,tables)).sort((a,b)=>a.t<b.t?-1:a.t>b.t?1:0);
 const policies=(await c.query("select * from pg_policies where schemaname='ab' and tablename not in ('initial_documents','initial_sources') order by tablename collate \"C\",policyname collate \"C\"")).rows;
 return {hashes,policies};
}
export async function apply(c:any,sql:string,expected:any){
 await c.query('begin');
 try{
  await c.query("set local lock_timeout='10s'");
  await c.query("set local timezone='UTC'");
  await c.query('select pg_advisory_xact_lock(hashtext($1))',[tenant]);
  await c.query('lock table public.ab_schema_migrations in share row exclusive mode');
  need(!(await baseline(c)).done);
  const old=await witness(c);
  need(JSON.stringify(old.hashes)===JSON.stringify(expected.hashes));
  const original=(await c.query('select id,to_jsonb(x) doc from ab.customers x order by id')).rows;
  await c.query(sqlBody(sql));
  await c.query('insert into public.ab_schema_migrations(name,sha256) values($1,$2)',[name,pin]);
  need((await baseline(c)).done);
  const after=await witness(c);
  const unchanged=(w:any)=>JSON.stringify([w.hashes.filter((x:any)=>x.t!=='customers'),w.policies]);
  need(unchanged(old)===unchanged(after));
  need(JSON.stringify(original)===JSON.stringify((await c.query("select id,to_jsonb(x)-'initial_source_id' doc from ab.customers x order by id")).rows));
  need((await c.query("select not exists(select from ab.customers where initial_source_id is not null) and not exists(select from ab.initial_documents) and not exists(select from ab.initial_sources) ok")).rows[0].ok);
  await c.query('commit');
 }catch(e){await c.query('rollback');throw e;}
}
// S01-021. Only the original sealed training cohort, never subsequent imports.
// Only Visa Branch can establish both links. Bank, work location, activity
// dates and expired documents are not evidence for any other classification.
const customerScope='2f134aaf3168a718abb210fc791e5e4a358f955ef30581395b0e7add70ea58e7';
const cohortSql=`select encode(sha256(convert_to(string_agg(concat_ws('|',id,initial_source_id,file_number,
 coalesce(status,'-'),coalesce(type,'-'),coalesce(company_id::text,'-'),revision,md5(payload_cipher::text)),E'\\n'
 order by file_number),'utf8')),'hex') scope from ab.customers`;
function label(x:unknown){return typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():'';}
const statuses=new Map(Object.entries({ok:'Active',active:'Active','نشط':'Active',pending:'Suspended',suspended:'Suspended','معلق':'Suspended',
 prospect:'Prospect','محتمل':'Prospect',terminated:'Ended',ended:'Ended','منتهي':'Ended'}));
const types=new Map(Object.entries({owner:'owner',ownar:'owner','مالك':'owner',driver:'driver','سائق':'driver',
 'owner and driver':'owner_driver','ownar and driver':'owner_driver','owner & driver':'owner_driver','owner_driver':'owner_driver','مالك وسائق':'owner_driver'}));
function absent(x:unknown){return x==null||typeof x==='string'&&['','none','nil'].includes(label(x));}
function dateValue(x:any){
 const s=x?.$accessDate??x;
 if(typeof s!=='string'||!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z?)?$/.test(s))return '';
 const d=s.slice(0,10),parsed=new Date(d+'T00:00:00Z');
 return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===d?d:'';
}
export function projectCustomer(row:any,original:any,companies:any[]){
 const profile=structuredClone(original),raw=profile.legacy.raw,fields:string[]=[],review:string[]=[];
 need(raw['Costomer ID']===Number(row.file_number)&&row.company_id===null&&row.revision===1);
 const status=statuses.get(label(raw['Costomer Stute']))??null;
 const originalType=types.get(label(raw['Kind of Costomer']))??null;
 need((!row.status||row.status===status)&&(!row.type||row.type===originalType));
 const visa=raw['Visa Branch'],category=raw['Kind of Visa'];
 const noResidence=[visa,category,raw['Visa Issued Date'],raw['Visa Ex Date']].every(absent);
 const type=noResidence?'owner':originalType;
 if(!status)review.push(absent(raw['Costomer Stute'])?'missingStatus':label(raw['Costomer Stute'])==='panding'?'statusPanding':'unknownStatus');
 else if(!row.status)fields.push('status');
 if(!type)review.push(absent(raw['Kind of Costomer'])?'missingType':'unknownType');
 else if(type!==row.type)fields.push('type');
 if(noResidence)fields.push('noResidence');
 const matched=companies.filter(co=>[co.data.arabicName,co.data.englishName].some(v=>label(v)&&label(v)===label(visa)));
 const company=!absent(visa)&&matched.length===1?matched[0].id:null;
 need(!profile.residencyCompanyId&&!profile.sponsorCompanyId&&profile.identityDocuments.length===0);
 if(company){profile.residencyCompanyId=company;fields.push('companyId','residencyCompanyId');}
 else if(!noResidence)review.push(absent(visa)?'missingVisaBranch':'unmatchedVisaBranch');
 const issuedOn=dateValue(raw['Visa Issued Date']),expiresOn=dateValue(raw['Visa Ex Date']);
 const invalid=(!issuedOn&&!absent(raw['Visa Issued Date']))||(!expiresOn&&!absent(raw['Visa Ex Date']))||
   (issuedOn&&expiresOn&&issuedOn>expiresOn);
 const kind=typeof category==='string'&&!absent(category)&&category.length<=100?category:'';
 if(!kind&&!absent(category))review.push('visaCategory');
 if(invalid)review.push('visaDates');
 if(kind||!invalid&&(issuedOn||expiresOn)){
  profile.identityDocuments.push({kind:'residence',number:'',category:kind,issuedOn:invalid?'':issuedOn,
    expiresOn:invalid?'':expiresOn,residenceCompanyId:company});
  fields.push('identityDocuments');
 }
 return {status,type,company,profile,fields,review};
}

import {createDecipheriv} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const image='clamav/clamav@sha256:46eb6eaa5c37f92e472b9347090a5bb09f6d2ed57a0fce36af0843ddea98eddd';
const sourceChunkBytes=4*1024*1024;
const origin='https://kjqtupegxnnvghxfonui.supabase.co',bucket='ab-legacy-training-private';
const run=promisify(execFile);
async function get(url:string,headers:Record<string,string>){
 const r=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(45000)});
 need(r.status===200);return r;
}
async function scanArchive(manifest:any,files:any[],key:string){
 stage='PRIVATE_TRAINING_READER';
 const token=process.env.RENDER_API_KEY;need(token);
 const name='TRAINING_IMPORT_STORAGE_SECRET';
 const entry=await (await get('https://api.render.com/v1/services/srv-dbkedmou01pc73de5fh0/env-vars/'+name,{authorization:'Bearer '+token})).json() as any;
 need(entry.key===name&&entry.value&&entry.value!==token);
 const headers:Record<string,string>={apikey:entry.value};
 if(!entry.value.startsWith('sb_secret_'))headers.Authorization='Bearer '+entry.value;
 const config=await (await get(origin+'/storage/v1/bucket/'+bucket,headers)).json() as any;
 need(config.id===bucket&&config.public===false);
 const f=manifest.files[0];
 need([manifest.id,f.objectId].every(x=>/^[0-9a-f-]{36}$/.test(x)));
 const folder=await mkdtemp('/tmp/ab-scan-');
 try{
  stage='TRAINING_PART_INTEGRITY';
  let index=-1,part:Buffer=Buffer.alloc(0),last=0;
  const items=files.filter(x=>x.bytes>0).sort((a,b)=>a.offset-b.offset);
  need(items.length===3513);
  for(const [i,a] of items.entries()){
   need(a.offset>=last&&a.offset+a.bytes<=f.size&&a.bytes<=100*1024*1024);
   const out=Buffer.alloc(a.bytes);
   for(let n=0;n<a.bytes;){
    const pos=a.offset+n,k=Math.floor(pos/sourceChunkBytes);
    if(index!==k){
     index=k;
     const path=['legacy-v1',tenant,'customers',manifest.id,f.objectId,k].join('/');
     const {digest,bytes}=f.parts[k];
     need(bytes===Math.min(sourceChunkBytes,f.size-k*sourceChunkBytes));
     const r=await get(origin+'/storage/v1/object/authenticated/'+bucket+'/'+path,headers);
     const encrypted=Buffer.from(await r.arrayBuffer());
     need(encrypted.length===bytes+28);
     const d=createDecipheriv('aes-256-gcm',Buffer.from(key,'base64'),encrypted.subarray(0,12));
     d.setAAD(Buffer.from(JSON.stringify([origin,bucket,path,digest,bytes])));
     d.setAuthTag(encrypted.subarray(12,28));
     part=Buffer.concat([d.update(encrypted.subarray(28)),d.final()]);
     need(sha(part)===digest);
    }
    const count=part.copy(out,n,pos%sourceChunkBytes);need(count>0);n+=count;
   }
   need(sha(out)===a.sha256);
   await writeFile(folder+'/'+i,out,{flag:'wx',mode:0o600});
   last=a.offset+a.bytes;
  }
  stage='OFFLINE_ATTACHMENT_SCAN';
  // No network, no credentials, no workspace or Docker socket in the scanner.
  const {stdout}=await run('docker',['run','--rm','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
   '--user',process.getuid!()+':'+process.getgid!(),'--tmpfs','/tmp:rw,noexec,nosuid,size=512m',
   '-v',folder+':/input:ro','--entrypoint','clamscan',image,'--no-summary','--alert-exceeds-max=yes','--recursive','/input'],
   {env:{PATH:process.env.PATH},timeout:600000,maxBuffer:1024*1024});
  const lines=new Set(stdout.split(/\r?\n/));
  need(items.every((_,i)=>lines.has('/input/'+i+': OK')));
  return new Set<string>(items.map(x=>x.sha256));
 }finally{await rm(folder,{recursive:true,force:true});}
}
export function indexedFiles(state:any,files:any[],clean=new Set<string>()){
 const f=state.files[0];
 return files.map((a,i)=>{
  const {offset,bytes:size,sha256}=a;
  need(state.state==='sealed'&&Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(size)&&size>=0&&offset+size<=f.size);
  const parts=[];
  for(let index=Math.floor(offset/sourceChunkBytes);index*sourceChunkBytes<offset+size&&size;index++){
   const p=f.parts[index];need(p);
   parts.push({index,digest:p.digest,bytes:p.bytes});
  }
  const kind=({'ownership':'ownership','insurance':'insurance','Photo':'photo','Costomer PIC':'photo','Passport Copy':'passport','Driving LIC Copy':'driving','Natonal ID':'emiratesId'} as any)[a.field]||'other';
  const name=String(a.originalMetadata?.FileName||a.path||a.field||'document').split(/[\\/]/).pop()!.replace(/[\x00-\x1f]/g,'').slice(-200)||'document';
  const format=String(a.detectedFormat||name.split('.').pop()).toLowerCase();
  const mime=({pdf:'application/pdf',png:'image/png',jpeg:'image/jpeg',jpg:'image/jpeg',bmp:'image/bmp',webp:'image/webp'} as any)[format]||'application/octet-stream';
  const status=!size?'empty':clean.has(sha256)?'clean':'pending';
  return {id:'access-'+i,version:1,retained:true,kind,name,title:a.field||name,size,mime,scanStatus:status,
   locator:{tenant:state.tenant,kind:state.kind,session:state.id,attachment:f.objectId,parts,offset,sha256}};
 });
}
// Map source-only attributes without inventing defaults, verification, or payments.
export function operationalProfile(p:any,companies:any[]){
 const raw=p.legacy.raw;
 const value=(key:string,max=100)=>{
  const v=raw[key],s=String(v?.$accessBigInt??(['string','number'].includes(typeof v)?v:'')).trim();
  return !/^(none|nil|null|n\/a)$/i.test(s)&&s.length<=max?s:'';
 };
 const day=(key:string)=>{
  const v=raw[key],d=String(v?.$accessDate??v??'').split('T')[0];
  return /^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)?d:'';
 };
 const docs=p.identityDocuments;
 function add(kind:string,fields:any){
  if(!Object.values(fields).some(Boolean)||docs.some((x:any)=>x.kind===kind))return;
  docs.push({kind,number:'',issuedOn:'',expiresOn:'',...fields});
 }
 const national=value('Natonal ID NO');
 if(/^784-?\d{4}-?\d{7}-?\d$/.test(national))add('emiratesId',{number:national,expiresOn:day('Natonal ID Ex Date')});
 add('passport',{number:value('Passport No'),expiresOn:day('Passport Ex Date')});
 add('driving',{number:value('Driving LIC NO'),issuer:value('ISSUED PLACE',240)});
 if(!p.workPermitNumber&&value('Labour Card NO'))p.workPermitNumber=value('Labour Card NO');
 const issuedOn=day('Visa Issued Date'),expiresOn=day('Visa Ex Date');
 if(!issuedOn||!expiresOn||issuedOn<=expiresOn)add('residence',{category:value('Kind of Visa'),issuedOn,expiresOn});
 const norm=(v:unknown)=>String(v??'').normalize('NFKC').toLowerCase().replace(/[\s.,\-،]+/g,'');
 const label=norm(value('Visa Branch',240));
 const matches=companies.filter(c=>label&&[c.arabicName,c.englishName,c.shortName,c.tradeLicenseNumber].some(x=>norm(x)===label));
 const co=matches.length===1?matches[0]:null;
 if(co&&(!p.residencyCompanyId||p.residencyCompanyId===co.id)){
  p.residencyCompanyId=co.id;
  if(co.tradeLicenseNumber&&!p.residencyTradeLicense)p.residencyTradeLicense=co.tradeLicenseNumber;
  add('residence',{residenceCompanyId:co.id});
  for(const doc of docs)if(doc.kind==='residence'&&!doc.residenceCompanyId)doc.residenceCompanyId=co.id;
 }
 return p;
}

// Registration and sponsorship are separate facts. Resolve only explicit names
// or licence numbers. Never choose between the two 77 entities by number alone.
function companyLabel(v:unknown){
 return String(v??'').normalize('NFKC').toLowerCase()
  .replace(/[٠-٩]/g,x=>String(x.charCodeAt(0)-1632)).replace(/[أإآ]/g,'ا')
  .replace(/[\u064B-\u065Fـ]/g,'').replace(/[^\p{L}\p{N}]/gu,'')
  .replace(/(?:llc|ذمم)$/,'');
}
const companyNames:Record<string,string[]>={
 '580217':['دار بار','دار بار للنقل العام','Darbar','Darbar Transport','Dar Bar General Transport','Darbar Transport Transport'],
 '537194':[],
 '579355':[]
};
for(const prefix of ['77','Seventy Seven','Saba Wasabein','Saba Wasabeein','Saba Wasabin','سبعة وسبعين','سبعه وسبعين','سبهة وسبعين']){
 for(const suffix of ['General Land Transport','Gen Land Transport','Land Transport','General Transport','Transport','للنقل البري العام','للنقل البري','نقل بري عام','للنقل العام'])companyNames['537194'].push(prefix+suffix);
 for(const suffix of ['Bus','Buses','Bus Rental','Buses Rental','Bus Rentals','Rent a Bus','لتأجير الحافلات','تأجير الحافلات','للحافلات','للباصات','باصات'])companyNames['579355'].push(prefix+suffix);
}
const aliases=new Map(Object.entries(companyNames).map(([n,values])=>[n,new Set(values.map(companyLabel))]));
// Approved former trading names. Empty targets explicitly exclude
// retired and unassigned entities even if a display name later overlaps.
const formerNames=new Map([
 ['d285da2d7f76e75a363e5cdc84f7f5db5ca53b4d43615c2bf9dd6cecdddb4639','537194'],
 ['149f1055a8af32c14c35ac65d1b873a1c764184098a9c25f5d3378ac4aa2a4f5','580217'],
 ['0a6b0102d5ee3314d2d4d89766860b3ef2b5a4a81eff1a00897554b7c4e41a98','579355'],
 ['20164c1aee9264dd28bd99eeab6951edeefb3741e6942cda96720d7ca7c67f75','580217'],
 ['1a9853f424c89551c5604ec1854d6d979da39eaf9cc9b26f67a6e53eb925926c',''],
 ['5866d362bdadb7873e3f7f790413f479a9bee11182c3bc1ee46e6dbd9ee90c5c',''],
]);
export function legacyCompany(value:unknown,companies:any[]){
 const key=companyLabel(value);
 if(!key||key==='77')return null;
 const licence=formerNames.get(sha(key));
 if(licence!==undefined){
  const matched=companies.filter(c=>licence&&c.tradeLicenseNumber===licence);
  return matched.length===1?matched[0]:null;
 }
 const matches=companies.filter(c=>[c.id,c.arabicName,c.englishName,c.shortName,c.tradeLicenseNumber].some(x=>companyLabel(x)===key)||
   aliases.get(String(c.tradeLicenseNumber))?.has(key));
 return matches.length===1?matches[0]:null;
}
export function applyVisa(p:any,type:string|null,companies:any[]){
 const raw=p.legacy.raw;
 const branch=raw['Visa Branch'];
 const co=legacyCompany(branch,companies);
 const day=(key:string)=>{
  const v=raw[key],s=String(v?.$accessDate??v??'').trim();
  const match=/^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/.exec(s);
  let d=match?.[1]||'';
  // A short local date is accepted only if its order is unambiguous.
  const local=/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/.exec(s);
  if(local){
   const a=+local[1],b=+local[2];
   if(a>12||b>12||a===b)d=[local[3],String(b>12?a:b).padStart(2,'0'),String(b>12?b:a).padStart(2,'0')].join('-');
  }
  return d&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)?d:'';
 };
 const required=['owner_driver','driver'].includes(type||'');
 const issued=day('Visa Issued Date'),expires=day('Visa Ex Date');
 const docs=p.identityDocuments;
 let doc=docs.find((x:any)=>x.kind==='residence');
 if(!doc&&(required||co||issued||expires)){
  doc={kind:'residence',number:'',issuedOn:'',expiresOn:''};docs.push(doc);
 }
 if(doc){
  const start=doc.issuedOn||issued,end=doc.expiresOn||expires;
  if(!start||!end||start<=end){doc.issuedOn=start;doc.expiresOn=end;}
 }
 if(co&&(!p.residencyCompanyId||p.residencyCompanyId===co.id)&&(!doc.residenceCompanyId||doc.residenceCompanyId===co.id)&&
   (!p.residencyTradeLicense||p.residencyTradeLicense===co.tradeLicenseNumber)){
  p.residencyCompanyId=doc.residenceCompanyId=co.id;
  if(co.tradeLicenseNumber)p.residencyTradeLicense=co.tradeLicenseNumber;
 }
 return p;
}

async function reconcile(c:any,key:string,expected:string,reference?:{proof:string}){
 const cipher=security(key);
 await c.query('begin isolation level repeatable read');
 try{
  await c.query("set local lock_timeout='5s'");
  await c.query('lock table ab.customers,ab.initial_sources,ab.companies,ab.company_licenses in share row exclusive mode');
  need((await c.query(cohortSql)).rows[0].scope===expected);
  const [source,...others]=(await c.query(`select s.* from ab.initial_sources s join ab.users u on u.tenant_id=s.tenant_id and u.id=s.actor_id
   where s.tenant_id=$1 and s.kind='customers' and not s.current_source and s.imported_rows=783 and u.role_id='owner' and u.status='Active'`,[tenant])).rows;
  need(source&&!others.length);
  const manifest=cipher.open(source.state_cipher);
  need(manifest.actor===source.actor_id&&manifest.tenant===tenant&&manifest.id===source.id&&manifest.kind==='customers'&&
   manifest.state==='sealed'&&manifest.files.length===1&&manifest.files[0].size===Number(source.next_byte));
  const companies=(await c.query(`select c.id,c.data,l.number from ab.companies c join ab.company_licenses l on l.company_id=c.id and l.tenant_id=c.tenant_id and l.is_primary where c.tenant_id=$1 order by c.id`,[tenant])).rows.map((r:any)=>({...r.data,id:r.id,tradeLicenseNumber:r.number}));
  need(companies.length===3&&new Set(companies.map((x:any)=>x.id)).size===3);
  const read=async()=> (await c.query('select * from ab.customers where tenant_id=$1 and initial_source_id=$2 order by file_number',[tenant,source.id])).rows;
  const before=await read();
  need(before.length===783&&new Set(before.map((r:any)=>r.file_number)).size===783);
  let attachments=0,empty=0;
  const hashes=new Set<string>(),updates:any[]=[],projection:any[]=[],events:any[]=[];
  for(const row of before){
   const original=cipher.open(row.payload_cipher);
   hashes.add(original.legacy.source);
   const seen=new Set();
   for(const a of original.legacy.attachments){
    const tag=a.field+':'+a.ordinal;
    need(!seen.has(tag)&&a.fileNumber===Number(row.file_number)&&Number.isSafeInteger(a.offset)&&a.offset>=0&&
     Number.isSafeInteger(a.bytes)&&a.bytes>=0&&a.offset+a.bytes<=manifest.files[0].size&&
     (!a.bytes||/^[0-9a-f]{64}$/.test(a.sha256)));
    seen.add(tag);attachments++;if(!a.bytes)empty++;
   }
   need(original.legacy.raw['Costomer ID']===Number(row.file_number)&&[2,3].includes(row.revision));
   need(original.legacy.documents.length===original.legacy.attachments.length);
   for(const [i,doc] of original.legacy.documents.entries()){
    const a=original.legacy.attachments[i];
    need(doc.locator.session===source.id&&doc.locator.offset===a.offset&&doc.size===a.bytes&&doc.locator.sha256===a.sha256);
   }
   const profile=applyVisa(structuredClone(original),row.type,companies);
   const company=profile.residencyCompanyId||row.company_id;
   need(!row.company_id||row.company_id===company);
   if(company)need(companies.some((co:any)=>co.id===company&&co.tradeLicenseNumber===profile.residencyTradeLicense));
   need(JSON.stringify(profile.legacy)===JSON.stringify(original.legacy));
   const changed=company!==row.company_id||JSON.stringify(profile)!==JSON.stringify(original);
   projection.push({id:row.id,company,profile,changed});
   if(changed){
    updates.push({id:row.id,company,payload_cipher:cipher.seal(profile)});
    events.push({id:row.id,fields:['identityDocuments',...(company?['companyId','residencyCompanyId','residencyTradeLicense']:[])]});
   }
  }
  need(hashes.size===1&&attachments===3515&&empty===2);
  const proof=sha(JSON.stringify([companies,projection]));
  if(reference)need(reference.proof===proof);
  const result=await c.query(`update ab.customers c set company_id=x.company,payload_cipher=x.payload_cipher,revision=c.revision+1,updated_at=now()
   from jsonb_to_recordset($1::jsonb) as x(id uuid,company uuid,payload_cipher text)
   where c.id=x.id and c.tenant_id=$2 and c.initial_source_id=$3 and c.revision in (2,3)`,[JSON.stringify(updates),tenant,source.id]);
  need(result.rowCount===updates.length);
  const log=await c.query(`insert into ab.audit_events(id,tenant_id,actor_id,action,entity_type,entity_id,fields,request_id)
   select gen_random_uuid(),$1,$2,'initial_customer_residency','customer',id,fields,$3
   from jsonb_to_recordset($4::jsonb) as x(id text,fields text[])`,[tenant,source.actor_id,source.id,JSON.stringify(events)]);
  need(log.rowCount===updates.length);
  const after=await read();need(after.length===before.length);
  function fixed({company_id,payload_cipher,revision,updated_at,...rest}:any){return JSON.stringify(rest);}
  for(const [i,row] of after.entries()){
   const p=projection[i];
   need(fixed(row)===fixed(before[i])&&row.company_id===p.company&&row.revision===before[i].revision+Number(p.changed)&&
    JSON.stringify(cipher.open(row.payload_cipher))===JSON.stringify(p.profile));
   if(!p.changed)need(before[i].payload_cipher===row.payload_cipher);
  }
  const linked=companies.map((co:any)=>projection.filter(x=>x.company===co.id).length);
  const unresolved=projection.filter((x,i)=>!x.company&&['owner_driver','driver'].includes(before[i].type));
  const counts=companies.map((co:any,i:number)=>co.tradeLicenseNumber+'='+linked[i]);
  console.log('PASS CUSTOMER_LICENCES '+counts.join(' ')+' unassignedDrivers='+unresolved.length);
  console.log('PASS CUSTOMER_RESIDENCE checked=783 linked='+linked.reduce((n:number,v:number)=>n+v,0)+' updated='+updates.length);
  await c.query('commit');
  return {proof,updated:updates.length,attachments,empty};
 }catch(e){await c.query('rollback');throw e;}
}

async function main(){
 const e=process.env,cfg=trainingConfig(e),sql=await readFile('candidate/supabase/proposed/'+name,'utf8');
 sqlBody(sql);
 const admin=new Pool({...databaseOptions(cfg.administratorUri),max:1,statement_timeout:90000});
 const local=new Pool({host:'127.0.0.1',port:5547,user:'postgres',database:'ab_drill',ssl:false,max:1});
 const web=new Pool({...databaseOptions(cfg.runtimeUri),max:1});
 for(const pool of [admin,local,web])pool.on('error',()=>{process.exitCode=1;});
 try{
  stage='TRAINING_BASELINE';
  const c=await admin.connect();
  try{
   assertVerifiedDatabaseTls(c);
   await c.query('begin isolation level repeatable read read only');
   await c.query("set local timezone='UTC'");
   const ledger=await baseline(c);
   const repair=ledger.done&&e.AB_STAGING_SOURCE_SHA==='da0fb9a049268f81e1e595fffc1ccc25058658ec';
   if(ledger.done&&!repair){await c.query('rollback');}
   else{
    if(repair){
     stage='CUSTOMER_SCOPE';
     need((await c.query(cohortSql)).rows[0].scope===customerScope);
    }
    let rehearsal:Awaited<ReturnType<typeof reconcile>>|undefined;
    const before=await witness(c);
    const roles=(await c.query("select rolname from pg_roles where rolname not like 'pg\\_%' and rolname<>'postgres' order by rolname")).rows;
    const snapshot=(await c.query('select pg_export_snapshot() id')).rows[0].id;
    need(/^[0-9A-Fa-f-]+$/.test(snapshot));
    const u=new URL(cfg.administratorUri);
    const env={PGUSER:decodeURIComponent(u.username),PGHOST:u.hostname,PGPORT:'5432',PGDATABASE:'postgres',PGPASSWORD:decodeURIComponent(u.password),
      PGSSLMODE:'verify-full',PGSSLROOTCERT:'/tmp/ab-ca.crt',PGOPTIONS:'-c default_transaction_read_only=on'};
    stage='ENCRYPTED_BACKUP';
    const dump=await docker(['exec','-i',...Object.keys(env).flatMap(k=>['--env',k]),container,'pg_dump','--format=custom','--no-owner','--schema=ab','--snapshot='+snapshot],env);
    await c.query('rollback');
    const key=e.BACKUP_ENCRYPTION_KEY!,store=privateBackupStore(e.SUPABASE_URL!,e.SUPABASE_SECRET_KEY!),paths=newBackupPaths();
    const meta=Buffer.from(JSON.stringify({roles,ledger:ledger.rows,training}));
    const bytes=archive(dump,new Map([['metadata/restore-context.json',meta]]),key);
    await store.verifyBucket(1);await store.upload(paths.archive,bytes);
    const restored=restoreArchive(await store.downloadVerified(paths.archive,bytes),key);
    await store.verifyNotPublic(paths.archive);
    need(restored.database.equals(dump)&&restored.objects.get('metadata/restore-context.json')?.equals(meta));
    stage='ISOLATED_RESTORE';
    const t=await local.connect();
    try{
     for(const {rolname} of roles){
      need(/^[a-zA-Z0-9_-]+$/.test(rolname));
      await t.query('create role "'+rolname+'" nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls');
     }
     await docker(['exec','-i',container,'pg_restore','--host=127.0.0.1','--username=postgres','--dbname=ab_drill','--no-owner','--exit-on-error','--single-transaction'],{},restored.database);
     await t.query('create table public.ab_schema_migrations(name text primary key,sha256 text not null,applied_at timestamptz not null default now())');
     const restoredLedger=JSON.parse(restored.objects.get('metadata/restore-context.json')!.toString()).ledger;
     await t.query('insert into public.ab_schema_migrations select * from json_populate_recordset(null::public.ab_schema_migrations,$1::json)',[JSON.stringify(restoredLedger)]);
     if(repair){
      stage='ISOLATED_CUSTOMER_REHEARSAL';
      need((await baseline(t)).done);
      await t.query("set timezone='UTC'");
      const restored=await witness(t);
      need(JSON.stringify(restored.hashes)===JSON.stringify(before.hashes));
      rehearsal=await reconcile(t,e.DATA_ENCRYPTION_KEY!,customerScope);
     }else{
      stage='ISOLATED_044';
      await apply(t,sql,before);
     }
    }finally{t.release();}
    const proof=Buffer.from('AB-BACKUP-META-1\n'+security(key).seal({training,archivePath:paths.archive,archiveSha256:sha(bytes),sourceCommit:e.AB_STAGING_SOURCE_SHA,createdAt:new Date().toISOString(),migration:pin}));
    await store.upload(paths.metadata,proof);await store.downloadVerified(paths.metadata,proof);await store.verifyNotPublic(paths.metadata);
    console.log('PASS TRAINING_044_RESTORE '+paths.archive);
    if(repair){
     stage='TRAINING_CUSTOMER_CORRECTION';
     need(rehearsal);
     const receipt=await reconcile(c,e.DATA_ENCRYPTION_KEY!,customerScope,rehearsal);
     console.log('PASS TRAINING_CUSTOMER_CORRECTION rows_checked=783 updated='+receipt.updated+' attachments='+receipt.attachments+' empty='+receipt.empty);
    }else{
     stage='APPLY_TRAINING_044';
     await apply(c,sql,before);
    }
   }
  }finally{c.release(true);}
  stage='RUNTIME_ISOLATION';
  const r=await web.connect();
  try{
   assertVerifiedDatabaseTls(r);
   need((await r.query(`select current_user='ab_runtime' and ab.tenant() is null and not exists(select from ab.initial_documents) and not exists(select from ab.initial_sources) ok`)).rows[0].ok);
  }finally{r.release();}
  console.log('PASS TRAINING_044_CHECKED');
 }finally{await Promise.all([admin.end(),web.end(),local.end()]);}
}
if(process.argv[1]?.endsWith('/training-044.ts'))main().catch(()=>{console.error('STOP TRAINING_044 '+stage);process.exitCode=1;});
