// Run only on loopback. All records, attachments and provider responses are synthetic.
import {chromium} from 'playwright';
import {randomUUID,randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from '../src/app.ts';
import {businessCentersFixture} from './business-centers-fixture.ts';
import {TrainingLegacyStorage,legacyDocumentBucket as bucket} from '../src/training-legacy-storage.ts';
import {LegacySourceIntake} from '../src/legacy-source-intake.ts';
import {initialImportMigration} from '../deploy/business-centers-catalog.mjs';
import {scalarFields,attachmentFields,exportBundle} from '../legacy-import/prepare.mjs';

const large=process.env.AB_LARGE_FIXTURE==='1';
const temp=await mkdtemp(join(tmpdir(),'ab-ui-')),folder=join(temp,'test');
const f=await businessCentersFixture(),origin='http://127.0.0.1:3654',objects=new Map();
let browser,app;
try{
 await f.admin.query("insert into ab.settings values($1,'training-cycle-v1',$2)",[f.org.tenant,{cycle:randomUUID()}]);
 await f.admin.query(initialImportMigration().sql);
 const storage=await TrainingLegacyStorage.open({origin:'https://kjqtupegxnnvghxfonui.supabase.co',bucket,
  key:f.secret.key,secret:'sb_secret_synthetic',approved:true},async(url,init)=>{
  const path=new URL(url).pathname.replace('object/authenticated/','object/');
  if(path.includes('/bucket/'))return Response.json({id:bucket,public:false});
  if(init.method==='POST'){assert(!objects.has(path));objects.set(path,init.body);return Response.json({});}
  return new Response(objects.get(path),{status:objects.has(path)?200:404});
 });
 const legacySourceIntake=LegacySourceIntake.training(storage,f.secret.key,(large?256:32)*1024**2);
 app=await build({origin,pool:f.runtime,auth:f.auth,objects:f.objects,key:f.secret.key,secureCookies:false,legacySourceIntake});
 await app.listen({host:'127.0.0.1',port:3654});
 const keys=[...scalarFields,...attachmentFields];
 const row={...Object.fromEntries(keys.map(k=>[k,null])),'Costomer ID':717031,'Costomer Stute':'Terminated',
  'Costomer Name':'Synthetic historical','Costomer Mobil NO':'004-OLD','Visa Branch':'Historic name',
  'Costomer PIC':[{extraction:'decoded',data:Buffer.concat([Buffer.from('BM'),randomBytes((large?129:9)*1024**2)]),rawMetadata:{FileName:'sample.bmp'}}]};
 exportBundle({columns:keys.map(name=>({name,type:'fixture'})),rows:[row,{...row,'Costomer ID':717032,'Costomer PIC':null}],sourceSha256:'b'.repeat(64),sourceBytes:large?140000000:10000000,tableName:'Costomer'},folder);
 browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 const p=await browser.newPage({viewport:{width:1440,height:980}}),errors=[];
 p.setDefaultTimeout(large?120000:12000);
 p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
 p.on('response',r=>{if(r.status()>=400)console.log('HTTP',r.status(),new URL(r.url()).pathname);});
 const click=selector=>p.locator(selector).first().click(),byName=name=>p.getByRole('button',{name,exact:true}).first().click();
 await p.goto(origin);await p.fill('#username',f.username);await p.fill('#password',f.password);
 await click('#login-form [type=submit]');await p.locator('.stats-grid').waitFor();await p.evaluate(()=>setLocale('en'));
 await click('[data-page=customers]');await click('[data-ws=customer][data-value=import]');
 await p.locator('input[webkitdirectory]').setInputFiles(folder);
 await p.getByRole('button',{name:'Preview all records'}).waitFor();
 await click('[data-close]');await click('[data-ws=customer][data-value=import]');
 await byName('Preview all records');
 await p.getByText('004-OLD',{exact:true}).first().waitFor();
 assert.equal((await f.admin.query('select id from ab.customers where file_number=717031')).rowCount,0);
 await byName('Approve full import');
 await p.getByText(/Saved and reconciled 100%.*2\/2/).first().waitFor();
 await click('[data-close]');console.log('PASS customers');
 const companyId=f.co1,customerFileNumber='717031',fileNumber='800101';
 const upload=async(kind,doc)=>{
  const picker=p.locator('input[accept=".jsonl"]');
  await picker.locator('xpath=ancestor::details[1]').locator('summary').first().click();
  const n=kind==='vehicles'?26:51;
  const lines=Array.from({length:n},(_,i)=>JSON.stringify({companyId,kind,...doc,...(!i?{}:kind==='vehicles'?
   {fileNumber:String(800101+i),plate:String(5000+i)}:{sourceKey:kind+'-extra-'+i})}));
  await picker.setInputFiles({name:kind+'.jsonl',mimeType:'application/octet-stream',buffer:Buffer.from(lines.join('\n'))});
  await byName('Preview all records');
  const approve=p.getByRole('button',{name:'Approve full import'});
  await approve.waitFor();
  assert.equal(await picker.locator('xpath=ancestor::details[1]').locator('table tr').count(),n+1);
  await approve.click();
  await p.getByText(new RegExp('Saved and reconciled 100%.*'+n+'/'+n)).first().waitFor();
  console.log('PASS '+kind);
 };
 await click('[data-page=vehicles]');await click('[data-ws=vehicle][data-value=import]');
 await p.locator('dialog[open] [name=companyId]').selectOption(companyId);
 await upload('vehicles',{fileNumber,customerFileNumber,vehicleType:'Bus',financeType:'cash',currency:'AED',plate:'0043',status:'Terminated'});
 await click('[data-close]');await click('[data-page=financialManagement]');await p.locator('#ld-company').selectOption(companyId);
 for(const [tab,kind] of Object.entries({invoices:'invoice',collect:'receipt',vouchers:'voucher',deposits:'deposit'})){
  await click('.ld-navigation [data-id='+tab+']');
  await click('[data-ld=section-import][data-id='+kind+']');
  await upload(kind,{sourceKey:kind+'-001',date:'2012-07-09',customerNumber:customerFileNumber,vehicleNumber:fileNumber,
   amount:'100.05',currency:'AED',links:kind==='invoice'?[]:[{kind:'invoice',reference:'invoice-001'}]});
 }
 assert.equal((await f.admin.query('select id from ab.initial_documents')).rowCount,204);
 assert.deepEqual(errors,[]);
}finally{await browser?.close();await app?.close();await f.close();await rm(temp,{recursive:true,force:true});}
