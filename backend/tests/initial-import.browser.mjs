// Run only on loopback. All records, attachments and provider responses are synthetic.
import {zipSync} from 'fflate';
import {security,sha} from '../src/core.ts';
import {mkdir,writeFile} from 'node:fs/promises';
const chunked=process.env.AB_CHUNK_FIXTURE==='1';
const packages=chunked||process.env.AB_PACKAGE_FIXTURE==='1';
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
const f=await businessCentersFixture(),origin='http://127.0.0.1:3655',objects=new Map();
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
 const legacySourceIntake=LegacySourceIntake.training(storage,f.secret.key,(large?256:packages?128:32)*1024**2);
 app=await build({origin,pool:f.runtime,auth:f.auth,objects:f.objects,key:f.secret.key,secureCookies:false,legacySourceIntake,scan:async()=>'clean'});
 await app.listen({host:'127.0.0.1',port:3655});
 const keys=[...scalarFields,...attachmentFields];
 const photo=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
 const row={...Object.fromEntries(keys.map(k=>[k,null])),'Costomer ID':717031,'Costomer Stute':'Terminated',
  'Costomer Name':'Synthetic historical','Costomer Mobil NO':'004-OLD','Visa Branch':'Historic name',
  'Costomer PIC':[{extraction:'decoded',data:Buffer.concat([Buffer.from('BM'),randomBytes((large?129:9)*1024**2)]),rawMetadata:{FileName:'sample.bmp'}}]};
 exportBundle({columns:keys.map(name=>({name,type:'fixture'})),rows:[row,{...row,'Costomer ID':455,'Passport No':'P00455','Driving LIC NO':'D455','Natonal ID NO':'784-1990-1234567-1',
   ...Object.fromEntries(['Costomer PIC','Passport Copy','Natonal ID','Driving LIC Copy'].map(field=>[field,[{extraction:'decoded',data:photo,rawMetadata:{FileName:'test.png'}}]]))}],sourceSha256:'b'.repeat(64),sourceBytes:large?140000000:10000000,tableName:'Costomer'},folder);
 browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 const p=await browser.newPage({viewport:{width:1440,height:980}}),errors=[];
 p.setDefaultTimeout(packages?240000:large?120000:12000);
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
 await click('[data-close]');const customer=(await f.admin.query('select id from ab.customers where file_number=455')).rows[0];
 await p.evaluate(id=>CustomerUI.open(id),customer.id);
 await p.waitForFunction(()=>[...document.querySelectorAll('[data-customer-thumbnail] img')].some(img=>img.naturalWidth===1));
 for(const kind of ['passport','driving','emiratesId'])await p.locator('[data-customer-document="'+kind+'"] img').first().waitFor();
 assert.match(await p.locator('body').innerText(),/P00455/);
 const again=await p.evaluate(async id=>{
  const key='customers/'+id,info=await CenterForms.api(key);
  await CenterForms.api(key+'/group-profile','PATCH',{revision:info.revision,fullName:'Edited 455',birthDate:'',residencyEmployer:'Historic name',nationality:'',notes:'edited'},crypto.randomUUID());
  await CustomerUI.open(id);
  const list=await CenterForms.api(key+'/files');
  return Promise.all(list.rows.map(async file=>[file.locator,(await CenterForms.api(key+'/files/'+file.id)).base64]));
 },customer.id);
 assert.equal(again.length,4);for(const [locator,bytes] of again){assert.ok(!locator);assert.equal(bytes,photo.toString('base64'));}
 await p.waitForFunction(()=>[...document.querySelectorAll('[data-customer-thumbnail] img')].some(img=>img.naturalWidth===1));
 console.log('PASS customers 455 PNG and documents');
 const companyId=f.co1,customerFileNumber='717031',fileNumber='800101';
 const upload=async(kind,doc)=>{
  const picker=p.locator('input[accept=".jsonl"]');
  await picker.locator('xpath=ancestor::details[1]').locator('summary').first().click();
  const n=kind==='vehicles'?(packages?880:26):51;
  const lines=Array.from({length:n},(_,i)=>JSON.stringify({companyId,kind,...doc,...(!i?{}:kind==='vehicles'?
   {fileNumber:String(800101+i),plate:String(5000+i)}:{sourceKey:kind+'-extra-'+i})}));
  if(packages){
   const records=lines.map((l,i)=>{
    const raw=JSON.parse(l);if(kind==='vehicles'&&i%2)raw.companyId=f.co2;
    else if(kind!=='vehicles'&&kind!=='deposit')raw.oldNumber='000'+(i+1);
    if(chunked&&kind==='vehicles')return {fileNumber:raw.fileNumber,originalCustomerFileNumber:raw.customerFileNumber,
     legacyCompanyName:i===879?null:raw.companyId,raw:{'Servece ID':Number(raw.fileNumber),'Costomer ID':Number(raw.customerFileNumber),'Vhicel Branch':i===879?null:raw.companyId},
     candidate:{companyId:null,vehicleDescription:raw.vehicleType,make:'2010',financeType:raw.financeType,status:[2,302].includes(i)?'Active':raw.status,plate:raw.plate,vin:i===1||i===401?'TESTVIN0000000001':i===2?'5302ABC12345':i===302?'OTHER456':'',customerFileNumber:raw.customerFileNumber}};
    return {originalReference:raw.fileNumber||raw.sourceKey,raw};
   });
   const files={},attachments=[];
   const count=kind==='vehicles'?1180:1;
   for(let i=0;i<count;i++){
    const path='files/'+i+'.png',b=i===1?randomBytes(5*1024**2):photo;
    files[path]=b;
    attachments.push({...(records[i%n].fileNumber?{fileNumber:records[i%n].fileNumber,field:'Recestration'}:{originalReference:records[i%n].originalReference,field:'Photo'}),path,bytes:b.length,sha256:sha(b)});
   }
   const manifest={format:'ab-group-legacy-'+kind+'-review-v1',records,attachments,summary:{records:n,attachments:count}};
   if(chunked&&kind==='vehicles'){
    manifest.ownershipHistory=[{vehicleFileNumber:fileNumber,transferDate:'2010-01-01',fromCustomerFileNumber:'455',toCustomerFileNumber:customerFileNumber,reference:'OWN-001'}];
    for(const [i,a] of attachments.entries()){
     const all=files[a.path];delete files[a.path];delete a.path;
     a.fileNumber??=a.originalReference;delete a.originalReference;
     a.originalMetadata={FileName:i+'.png'};a.chunks=[];
     const split=Math.min(4194304,Math.ceil(all.length/2));
     for(let off=0;off<all.length;off+=split){
      const path='parts/'+i+'-'+off+'.bin',data=all.subarray(off,off+split);
      files[path]=data;a.chunks.push({path,bytes:data.length,sha256:sha(data)});
     }
    }
   }
   files['manifest.json']=Buffer.from(JSON.stringify(manifest));
   if(kind==='receipt'){
    const dir=join(temp,kind);await mkdir(join(dir,'files'),{recursive:true});
    for(const [name,bytes] of Object.entries(files))await writeFile(join(dir,name),bytes);
    await p.getByLabel('Access package folder').setInputFiles(dir);
   }else await p.getByLabel('Package file',{exact:true}).setInputFiles({name:kind+'.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync(files))});
  }else await picker.setInputFiles({name:kind+'.jsonl',mimeType:'application/octet-stream',buffer:Buffer.from(lines.join('\n'))});
  await byName('Preview all records');
  const approve=p.getByRole('button',{name:'Approve full import'});
  await approve.waitFor();
  assert.equal(await picker.locator('xpath=ancestor::details[1]').locator('table tr').count(),n+1);
  if(packages){
   const panel=picker.locator('xpath=ancestor::details[1]');
   assert.match(await panel.innerText(),new RegExp('Attachments '+(kind==='vehicles'?1180:1)));
   if(kind!=='vehicles'&&kind!=='deposit')assert.match(await panel.innerText(),/Old number[\s\S]*0001/);
   if(kind==='vehicles')assert.equal((await f.admin.query('select * from ab.vehicles where file_number>=800101')).rowCount,0);
  }
  await approve.click();
  await p.getByText(new RegExp('Saved and reconciled 100%.*'+n+'/'+n)).first().waitFor();
  console.log('PASS '+kind);
 };
 await click('[data-page=vehicles]');await click('[data-ws=vehicle][data-value=import]');
 await p.locator('dialog[open] [name=companyId]').selectOption(companyId);
 await upload('vehicles',{fileNumber,customerFileNumber,vehicleType:'Bus',financeType:'cash',currency:'AED',plate:'0043',status:'Terminated'});
 await click('[data-close]');
 if(chunked){
  await click('[data-legacy-vehicles] summary');
  await click('[data-legacy-vehicles] details summary');
  await p.locator('[data-legacy-vehicles] details button:enabled').first().waitFor({timeout:10000});
  const first=(await f.admin.query('select id from ab.vehicles where file_number=800101')).rows[0];
  await p.evaluate(id=>VehicleUI.openNotification(id),first.id);
  await click('[data-ve=tab][data-id=documents]');
  await p.locator('[data-vehicle-thumbnail]').first().scrollIntoViewIfNeeded({timeout:10000});
  await p.waitForFunction(()=>[...document.querySelectorAll('[data-vehicle-thumbnail] img')].some(x=>x.naturalWidth===1),null,{timeout:10000});
  await click('[data-ve=tab][data-id=history]');
  assert.match(await p.locator('body').innerText(),/OWN-001[\s\S]*455[\s\S]*717031/);
  console.log('PASS vehicle document rendered and ownership transfer visible');
 }
 await click('[data-page=financialManagement]');await p.locator('#ld-company').selectOption(companyId);
 for(const [tab,kind] of Object.entries({invoices:'invoice',collect:'receipt',vouchers:'voucher',deposits:'deposit'})){
  await click('.ld-navigation [data-id='+tab+']');
  await click('[data-ld=section-import][data-id='+kind+']');
  await upload(kind,{sourceKey:kind+'-001',date:'2012-07-09',customerNumber:customerFileNumber,vehicleNumber:fileNumber,
   amount:'100.05',currency:'AED',links:kind==='invoice'?[]:[{kind:'invoice',reference:'invoice-001'}]});
 }
 assert.equal((await f.admin.query('select id from ab.initial_documents')).rowCount,204);
 if(packages){
  const cipher=security(f.secret.key);
  const vehicles=(await f.admin.query('select * from ab.vehicles where file_number>=800101 order by file_number')).rows;
  assert.equal(vehicles.length,chunked?879:880);
  if(chunked){
   const archive=await p.evaluate(()=>CenterForms.api('vehicle-history-files'));
   assert.equal(archive.rows.length,1);
   const x=archive.rows[0];assert.equal(x.fileNumber,'800980');assert.equal(x.companyId,undefined);
   assert.equal(x.status,'Terminated');assert.equal(x.files.length,1);
   const file=await p.evaluate(()=>CenterForms.api('vehicle-history-files/800980/files/access-0'));
   assert.equal(file.base64,photo.toString('base64'));
  }
  let total=chunked?1:0;
  for(const [i,v] of vehicles.entries()){
   assert.equal(String(v.file_number),String(800101+i));assert.equal(v.company_id,i%2?f.co2:f.co1);
   if(chunked){
    const req=(await f.admin.query('select payload_cipher from ab.vehicle_requests where id=$1',[v.request_id])).rows[0];
    const archive=cipher.open(cipher.open(req.payload_cipher).retainedArchive),docs=archive.documents;
    if(i===1||i===401)assert.deepEqual(archive.ownershipHistory.map(x=>x.reference),['800102','800502']);
    assert.equal(docs.length,i<300?2:1);assert.equal(docs[0].kind,'ownership');assert.equal(cipher.open(v.payload_cipher).year,'2010');
    for(const d of docs){
     assert.equal(d.scanStatus,'clean');assert.equal(d.mime,'image/png');
     if(d.size===photo.length)assert.equal(d.locator.sha256,sha(photo));
    }
   }
   const data=cipher.open(v.payload_cipher).legacyData;
   total+=Number(data.attachmentCount);assert.ok(Number(data.sourceEnd)>Number(data.sourceOffset));
  }
  assert.equal(total,1180);
  for(const r of (await f.admin.query('select * from ab.initial_documents')).rows){
   const saved=cipher.open(r.payload_cipher);
   if(r.kind!=='deposit')assert.match(saved.oldNumber,/^000[0-9]+$/);
   assert.ok(saved.archive.end>saved.archive.offset);
  }
  const retrieved=await p.evaluate(async ([id,co])=>{
   const read=async path=>{
    const list=await CenterForms.api(path+'/files');
    return (await CenterForms.api(path+'/files/'+list.rows[0].id)).base64;
   };
   const results=[await read('vehicles/'+id)];
   for(const kind of ['invoice','receipt','voucher','deposit']){
    const path='legacy-source-intake/'+kind+'/history',query='?companyId='+co;
    const rows=(await CenterForms.api(path+query)).rows.concat((await CenterForms.api(path+query+'&offset=50')).rows);
    const record=rows.find(x=>x.documents.length);
    results.push((await CenterForms.api(path+'/'+record.id+'/files/'+record.documents[0].id+query)).base64);
   }
   return results;
  },[vehicles[0].id,f.co1]);
  assert.deepEqual(retrieved,Array(5).fill(photo.toString('base64')));
  console.log('PASS 880 vehicles, 1180 attachments, company links and financial old numbers');
 }
 assert.deepEqual(errors,[]);
}finally{await browser?.close();await app?.close();await f.close();await rm(temp,{recursive:true,force:true});}
