import {security} from '../src/core.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {businessCentersFixture} from './business-centers-fixture.js';
import {trainingItems,referenceCode,importItem} from '../src/training-items.js';
import {today} from '../src/vehicle-domain.js';

test('S01-020: group references, import, authorization, replay and posting boundaries',async()=>{
 const f=await businessCentersFixture();
 try{
  await f.admin.query(await readFile('supabase/proposed/030_accounting_item_catalogue.sql','utf8'));
  const employee=await f.employee(),companies=[f.co1,f.co2],path='/api/ledger/items',apply=path+'/training-catalogue';
  const base={companyIds:companies,category:'general',invoice:true,receipt:true,payment:false,
   methods:['manual','bulk'],receivableId:f.accounts.ar.id,revenueId:f.accounts.income.id};
  const ids=new Map<number,string>();
  for(const n of [1,2,10,17]){
   const ref=trainingItems.find(x=>x.number===n)!;
   const row=await f.req('POST',path,{...base,nameEn:n===17?'Vehicle registration fee':ref.en,nameAr:ref.ar,
    code:referenceCode(n),category:n===17?'registration':n===10?'work_amount':'general',
    revenueId:n===10?f.accounts.work.id:base.revenueId});
   ids.set(n,row.id);
  }
  for(const code of ['2106','2110'])await f.req('POST','/api/ledger/accounts',{code,nameAr:'حساب اختبار '+code,
   nameEn:code==='2110'?'Output VAT Payable':'Work Amount VAT Retained',kind:code==='2110'?'income':'liability',companyIds:companies,currency:'AED'});
  await f.login(employee.username,employee.password);
  await f.req('POST',apply,{confirm:true},403);
  await f.login();
  const ledger=async()=> (await f.admin.query('select count(*) entries,sum(debit) debit,sum(credit) credit from ab.finance_entries')).rows;
  const before=await ledger();
  assert.deepEqual(await f.req('POST',apply,{confirm:true}),{created:59,linked:4});
  assert.deepEqual(await f.req('POST',apply,{confirm:true}),{created:0,linked:0});
  const book=async(co=f.co1)=>f.req('GET','/api/ledger/workbench?companyId='+co);
  const rows=(await book()).finance_items.filter((r:any)=>r.original);
  assert.equal(rows.length,63);
  assert.deepEqual(rows.map((r:any)=>r.number),Array.from({length:65},(_,i)=>i+1).filter(i=>i!==19&&i!==47));
  assert.deepEqual((await book(f.co2)).finance_items.filter((r:any)=>r.original).map((r:any)=>r.id),rows.map((r:any)=>r.id));
  for(const ref of trainingItems){
   const r=rows.find((x:any)=>x.number===ref.number);
   assert.deepEqual([r.invoice,r.receipt,r.payment],[ref.invoice,ref.receipt,ref.payment].map(b=>b?'✓':'×'));
   if(ids.has(ref.number))assert.equal(r.id,ids.get(ref.number));else assert.equal(r.mappingReady,false);
   assert.equal((await importItem(f.admin,security(f.secret.key),String(ref.number)))?.id,r.id);
  }
  for(const n of ['19','47'])assert.equal(await importItem(f.admin,null,n),undefined);
  assert.equal((await f.admin.query("select count(*) n from ab.finance_accounts where code in ('2106','2110') and kind='liability'")).rows[0].n,'2');
  const restricted=rows.find((r:any)=>r.number===52);
  assert.notEqual(restricted.id,rows.find((r:any)=>r.number===40).id);
  await f.req('POST','/api/ledger/invoices',{companyId:f.co1,customerId:f.client,itemId:restricted.id,amount:'10',currency:'AED',issuedOn:today(),dueOn:today(),sourceKey:'PENDING'},409);
  await f.req('PATCH',path+'/'+ids.get(2),{...base,nameAr:'رسوم الأرقام',nameEn:'Number Charge',payment:true},422);
  const customer=(await f.admin.query('select file_number from ab.customers where id=$1',[f.client])).rows[0].file_number;
  const csv='sourceKey,customerNumber,vehicleNumber,plate,itemCode,amount,currency,dueOn\n'+[1,2,19,47,3].map(n=>'REF-'+n+','+customer+',,,'+n+',25,AED,'+today()).join('\n');
  const preview=await f.req('POST','/api/ledger/invoice-imports',{mapping:Object.fromEntries(csv.split('\n')[0].split(',').map(k=>[k,k])),companyId:f.co1,format:'csv',name:'references.csv',base64:Buffer.from(csv).toString('base64')});
  assert.deepEqual(preview.rows.map((r:any)=>!r.error),[true,true,false,false,false]);
  const checkImport=async(type:string,csv:string)=>(await f.req('POST','/api/ledger/accounting-imports',
   {type,companyId:f.co1,format:'csv',name:type+'.csv',base64:Buffer.from(csv).toString('base64')})).rows;
  const receipt=await checkImport('receipt','sourceKey,customerNumber,invoiceReference,itemCode,amount,currency,receivedOn\n'+
   [1,2,5,36].map(n=>'RV-'+n+','+customer+',,'+n+',25,AED,'+today()).join('\n'));
  assert.deepEqual(receipt.map((r:any)=>!r.error),[true,true,false,false]);
  await f.req('POST','/api/ledger/vouchers',{companyId:f.co1,itemId:ids.get(1),amount:'25',currency:'AED',
   issuedOn:today(),beneficiary:'Synthetic',reason:'Missing payment mapping',sourceKey:'isolated-installment-block'},403);
  const voucher=await checkImport('voucher','sourceKey,beneficiary,customerNumber,itemCode,amount,currency,issuedOn,reason\n'+
   [2,5,36].map(n=>'PV-'+n+',Synthetic beneficiary,,'+n+',25,AED,'+today()+',Test draft').join('\n'));
  assert.deepEqual(voucher.map((r:any)=>!r.error),[false,false,false]);
  const exported=await f.req('GET','/api/ledger/register-view?companyId='+f.co1+'&source=finance_items&columns=number,name_ar,invoice,receipt,payment&format=excel&full=true');
  assert.match(exported.data,/رقم البند/);
  assert.match(exported.data,/مستحقات العمل/);
  assert(!exported.data.includes('FI-000003'));
  assert.equal((await importItem(f.admin,security(f.secret.key),'Work Amount'))?.id,ids.get(10));
  assert.notEqual((await importItem(f.admin,security(f.secret.key),'Office fine'))?.id,(await importItem(f.admin,security(f.secret.key),'Office Fine'))?.id);
  const next=await f.req('POST',path,{...base,nameAr:'جديد',nameEn:'New'});
  assert.equal((await book()).finance_items.find((r:any)=>r.id===next.id).number,66);
  assert.deepEqual(await ledger(),before);
  if(process.env.AB_CATALOGUE_BROWSER==='1'){
   const {chromium}=await import('playwright');
   const {build}=await import('../src/app.js');
   const origin='http://127.0.0.1:3596';
   const app=await build({pool:f.runtime,key:f.secret.key,origin,secureCookies:false,auth:f.auth,objects:f.objects,scan:async()=>'clean'});
   const browser=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE});
   const p=await browser.newPage();
   p.setDefaultTimeout(6500);
   p.on('pageerror',error=>console.error(error.message));
   try{
    await app.listen({host:'127.0.0.1',port:3596});
    await p.goto(origin);
    await p.fill('#username',f.username);await p.fill('#password',f.password);await p.click('#login-form [type=submit]');
    await p.click('[data-page=financialManagement]');
    await p.selectOption('#ld-company',f.co1);
    await p.click('[data-ld=tab][data-id=setup]');
    const reg=p.locator('.fp-item-register');
    await reg.waitFor();
    for(const [lang,width] of [['ar',1440],['en',390],['ar',390],['en',1440]] as const){
     await p.evaluate(l=>(globalThis as any).setLocale(l),lang);
     await p.setViewportSize({width,height:860});
     const grid=reg.locator('[data-ft-table="package:items"]');
     await grid.waitFor();
     assert(await grid.locator('.table-wrap').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
     assert.equal(await grid.locator('thead th').count(),5);
     assert.equal(await grid.locator('tbody tr').first().locator('td').count(),5);
     assert.equal(await grid.locator('tbody tr').first().locator('td').first().innerText(),'1');
     await grid.scrollIntoViewIfNeeded();
     await grid.evaluate(el=>el.scrollIntoView({block:'start'}));
     await p.waitForTimeout(200);
     await p.screenshot({path:'work/ui20/'+lang+width+'.png'});
    }
    await reg.locator('tbody tr').first().locator('td').nth(1).click();
    await p.waitForSelector('.fp-item-detail');
    await p.click('[data-fp=item-register]');
    await reg.waitFor();
    await p.click('[data-ld=tab][data-id=invoices]');
    const select=p.locator('[data-ld-form=invoice] [name=itemId]');
    await select.waitFor({state:'attached'});
    assert.equal(await select.locator('option[value="'+restricted.id+'"]').count(),0);
    assert.equal(await select.locator('option[value="'+ids.get(1)+'"]').count(),1);
   }finally{await browser.close();await app.close();}
  }
 }finally{await f.close();}
});
