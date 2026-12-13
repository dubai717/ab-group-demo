// Run against serve-investor-registry-fixture.ts only.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
(async()=>{
 const f=JSON.parse(fs.readFileSync('work/investor-registry-fixture.json'));
 const b=await chromium.launch({executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const p=await b.newPage(),errors=[];
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  p.setDefaultTimeout(12000);
  await p.goto('http://127.0.0.1:3627');
  await p.fill('#username',f.username);
  await p.fill('#password',f.password);
  await p.click('#login-form [type=submit]');
  await p.waitForSelector('[data-page=customers]',{state:'attached'});
  await p.click('[data-page=customers]');
  await p.waitForSelector('.customer-register-summaries .customer-matrix');
  assert.match(await p.locator('body').innerText(),/Fictional vehicle buyer/);
  let client;
  await p.route('**/api/customers/'+f.customerId,async r=>{
   const response=await r.fetch();
   client=await response.json();
   client.notes='STARTFILE\n'+'Synthetic notes with <input>\n'.repeat(130)+'ENDFILE';
   await r.fulfill({response,json:client});
  });
  await p.evaluate(id=>CustomerUI.open(id),f.customerId);
  for(const locale of ['ar','en']){
   await p.evaluate(l=>setLocale(l),locale);
   const [popup]=await Promise.all([p.waitForEvent('popup'),p.click('[data-cu=profile-print]')]);
   await popup.emulateMedia({media:'print'});
   const text=await popup.locator('body').innerText();
   assert(text.includes(client.fullName)&&text.includes(String(client.fileNumber)));
   assert.doesNotMatch(text,/Fictional vehicle buyer/);
   assert.equal(await popup.locator('button:visible, input, table').count(),0);
   const pdf=await popup.pdf({preferCSSPageSize:true});
   const printed=execFileSync('pdftotext',['-','-'],{input:pdf,encoding:'utf8'});
   assert(printed.includes('STARTFILE')&&printed.includes('ENDFILE'));
   assert.equal(printed.match(/Synthetic notes/g)?.length,130);
   assert.doesNotMatch(printed,/Fictional vehicle buyer/);
   assert(printed.split('\f').length>2);
   await popup.close();
   console.log('PASS isolated multipage customer PDF',locale);
  }
  // Exercise late and ambiguous responses independently of the database tests.
  await p.evaluate(id=>VehicleUI.startRequest(id,'Synthetic customer'),f.customerId);
  const form=p.locator('#ve-request'),investor=form.locator('[name=investorId]');
  await form.locator('[name=companyId]').selectOption(f.companyId);
  await form.locator('[name=financeType]').selectOption('investor');
  await investor.evaluate(select=>{
   for(const id of ['slow','current','none','multiple'])select.add(new Option(id,id));
  });
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await p.route('**/api/vehicles/investor-agreement?*',async route=>{
   const id=new URL(route.request().url()).searchParams.get('investorId');
   if(id==='slow')await gate;
   const agreement=['none','multiple'].includes(id)?null:{
    agreementId:id,versionId:id+'-v2',number:'INV-'+id,version:2,registrationShareAmount:'100',currency:'AED'
   };
   await route.fulfill({json:{agreement,ambiguous:id==='multiple'}});
  });
  const slow=p.waitForRequest(r=>r.url().includes('investorId=slow'));
  await investor.selectOption('slow');
  await slow;
  const preview=form.locator('[data-investor-request-preview] p');
  const submit=form.locator('[type=submit]');
  assert(await submit.isDisabled());
  await investor.selectOption('current');
  await preview.filter({hasText:'INV-current'}).waitFor();
  const completed=p.waitForResponse(r=>r.url().includes('investorId=slow'));
  release();
  await (await completed).finished();
  assert.equal(await form.locator('select[name=investorAgreementId]').count(),0);
  assert.equal(await form.locator('[name=investorAgreementVersionId]').inputValue(),'current-v2');
  assert(await submit.isEnabled());
  for(const [id,label] of [['none','No eligible'],['multiple','Multiple eligible']]){
   await investor.selectOption(id);
   await preview.filter({hasText:label}).waitFor();
   assert(await submit.isDisabled());
   assert.equal(await form.locator('[name=investorAgreementVersionId]').inputValue(),'');
  }
  console.log('PASS automatic agreement change, late response and blocked submission');
  assert.deepEqual(errors,[]);
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
