const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.AB_BROWSER_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  for(const locale of ['ar','en'])for(const width of [390,1440]){
   const p=await browser.newPage({viewport:{width,height:850}});
   const errors=[];
   p.on('pageerror',e=>errors.push(e.message));
   await p.setContent(`<!doctype html><html dir="${locale==='ar'?'rtl':'ltr'}"><body><main class="main"></main></body></html>`);
   await p.evaluate(lang=>{window.getLocale=()=>lang},locale);
   await p.addStyleTag({path:'styles.css'});
   for(const path of ['workspace-ui.js','register-tools.js'])await p.addScriptTag({path});
   await p.locator('main').evaluate((node,lang)=>{
    node.innerHTML=`<form><label>Amount<input class="input" name="receivedAmount" type="number" step="0.001" value="10000.000"></label>
     <label>Year<input name="year" value="2000"></label></form>
     <table><thead><tr><th>${lang==='ar'?'مبلغ الصرف':'Disbursement amount'}</th><th>File number</th></tr></thead>
     <tbody><tr><td>200000.550</td><td>123456</td></tr></tbody></table>`;
   },locale);
   const control=p.locator('[name=receivedAmount]'),display=p.locator('.numeric-display > span');
   await display.waitFor({timeout:3000});
   assert.equal(await display.innerText(),'10,000.00');
   assert.deepEqual(await p.locator('td').allTextContents(),['200,000.55','123456']);
   assert.equal(await p.locator('[name=year]').inputValue(),'2000');
   assert.equal(await control.evaluate(c=>new FormData(c.form).get(c.name)),'10000.000');
   await control.focus();
   assert.equal(await display.isVisible(),false);
   await control.fill('123456.789');
   await control.blur();
   assert.equal(await display.innerText(),'123,456.79');
   assert.equal(await control.evaluate(c=>new FormData(c.form).get(c.name)),'123456.789');
   await p.evaluate(()=>RegisterExport.run({
    columns:['amount','balance','count','fileNumber','plate','dueOn','rate'],
    rows:[['10000.000','0.000','5','0005','0007 ABC','15/12/2026','50%']]
   },'print'));
   const printed=p.frameLocator('iframe[title=Report]').locator('td');
   assert.deepEqual(await printed.allTextContents(),['10,000.00','0.00','5','0005','0007 ABC','15/12/2026','50%']);
   assert.deepEqual(errors,[]);
   await p.close();
  }
  console.log('PASS grouped display, editable decimals, original submission and identifiers, AR/EN desktop/phone');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
