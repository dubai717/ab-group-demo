import {test} from 'node:test';
import assert from 'node:assert/strict';
import {businessCentersFixture} from './business-centers-fixture.js';
import {activeSites} from '../src/collection-sites.js';
import {today} from '../src/vehicle-domain.js';

test('AB-019 work units, scoped cash, delegation, direct deposits and separate verification',async()=>{
 const f=await businessCentersFixture();
 try{
  const sites='/api/ledger/custody/sites', transfers='/api/ledger/custody/handovers';
  const view=async(co=f.co1)=>(await f.req('GET','/api/ledger/workbench?companyId='+co)).custodyRouting;
  const grant=async(user:any,...actions:string[])=>{
   for(const action of actions)await f.req('POST','/api/users/'+user.id+'/grants',{action:'ledger_'+action,scope:{type:'company',id:f.co1},delegable:false});
  };
  const unit=await f.req('POST','/api/personnel/departments',{companyId:f.co1,typeCode:'COL',scope:'group'});
  const primary=await f.employee(),backup=await f.employee();
  const a={name:'Site A',unitIds:[unit.id],companyIds:[f.co1],receiverId:primary.id,effectiveOn:today()};
  await f.req('POST',sites,a,403);
  await grant(primary,'receive','deposit','deposit_verify','view');
  await grant(backup,'receive','deposit','deposit_verify','view','collect','hand_over');
  for(const action of ['customer_view','bank_view','bank_view_documents'])
   await f.req('POST','/api/users/'+backup.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
  await f.req('POST',sites,{...a,companyIds:[f.co1,f.co2]},403);
  const first=await f.req('POST',sites,{...a,substituteId:backup.id,substituteUntil:today()});
  assert.equal(activeSites([first],today())[0].currentId,backup.id);
  assert.equal(activeSites([first],'2099-01-01')[0].currentId,primary.id);
  await f.req('POST',sites,a,409);
  await f.req('POST',sites,{...a,name:'Site B'},409);
  const second=await f.req('POST',sites,{...a,name:'Site B',unitIds:[],companyIds:[f.co1,f.co2],receiverId:f.org.user});
  const next=await f.req('POST',sites,{...a,effectiveOn:'2099-01-01',previousId:first.id});
  assert.equal(activeSites([first,next],'2099-01-01')[0].id,next.id);
  assert.deepEqual((await view(f.co2)).sites.map((r:any)=>r.id),[second.siteId]);
  const added=await f.req('POST','/api/companies',{arabicName:'شركة مواقع اختبار',englishName:'Synthetic sites',tradeLicenseNumber:'FR10-013',status:'Active'});
  assert.deepEqual(await f.req('GET',sites+'?companyId='+added.id),[]);
  const collector=await f.employee();
  const revision=(await f.admin.query('select revision from ab.users where id=$1',[collector.id])).rows[0].revision;
  await f.req('PATCH','/api/users/'+collector.id,{revision,companyIds:[f.co2],departmentIds:[unit.id]});
  await grant(collector,'view','collect','hand_over','deposit');
  for(const action of ['bank_view','bank_view_documents'])
   await f.req('POST','/api/users/'+collector.id+'/grants',{action,scope:{type:'company',id:f.co1},delegable:false});
  await f.req('POST','/api/users/'+collector.id+'/grants',{action:'customer_view',scope:{type:'company',id:f.co1},delegable:false});
  await f.bill('1000');
  const bank=await f.bank(),wrong=await f.bank(f.co2),proof=await f.proof(),proof2=await f.proof();
  await f.collection('20',{siteId:second.siteId});
  const hand={companyId:f.co1,currency:'AED',amount:'10',siteId:second.siteId};
  await f.req('POST',transfers,hand,422);
  const deposit={companyId:f.co1,bankAccountId:bank.id,currency:'AED',amount:'20',effectiveOn:f.date,documentVersionId:proof,reference:'Site deposit'};
  await f.req('POST','/api/ledger/deposits',{...deposit,bankAccountId:wrong.id},422);
  const ownerDeposit=await f.req('POST','/api/ledger/deposits',deposit);
  await f.req('POST','/api/ledger/deposits/'+ownerDeposit.id+'/confirm',{confirmedAmount:'20',bankConfirmation:'Self',accountAndDateVerified:true,effectiveOn:f.date},403);
  await f.login(collector.username,collector.password);
  const routing=await view();
  assert.equal(routing.setup,undefined);
  assert.deepEqual(routing.siteFunds,[]);
  assert.equal(routing.sites.find((x:any)=>x.home).receiverId,backup.id);
  await f.req('POST',sites,a,403);
  await f.collection('100');
  await f.req('POST','/api/ledger/deposits',{...deposit,reference:'Bypass'},409);
  await f.collection('30',{siteId:second.siteId});
  await f.collection('1',{siteId:added.id},422);
  await f.req('POST',transfers,{...hand,amount:'31'},409);
  await f.req('POST',transfers,{...hand,receiverId:primary.id},403);
  const h=await f.req('POST',transfers,{...hand,amount:'30'});
  await f.login();
  await f.req('POST',transfers+'/'+h.id+'/receive',{actual:'30',reason:'Synthetic B'});
  await f.login(collector.username,collector.password);
  const held=(await view()).balances;
  assert.deepEqual(held.map((x:any)=>[x.siteId,x.amount]),[[first.siteId,'100.000']]);
  const other=await f.req('POST',transfers,{companyId:f.co1,currency:'AED',amount:'100'});
  assert.equal(other.receiverId,backup.id);
  await f.login(backup.username,backup.password);
  await f.req('POST',transfers+'/'+other.id+'/receive',{actual:'100',reason:'Synthetic A'});
  assert.equal((await view()).balances[0].amount,'100.000');
  await f.collection('25',{siteId:first.siteId});
  await f.req('POST',transfers,{...hand,siteId:first.siteId},422);
  await f.req('POST','/api/ledger/deposits',{...deposit,documentVersionId:proof2,reference:'Before receipt of custody',amount:'125'},409);
  const filed=await f.req('POST','/api/ledger/deposits',{...deposit,effectiveOn:today(),documentVersionId:proof2,reference:'Receiver cash',amount:'125'});
  const confirm={confirmedAmount:'125',bankConfirmation:'Bank review',accountAndDateVerified:true,effectiveOn:today()};
  await f.req('POST','/api/ledger/deposits/'+filed.id+'/confirm',confirm,403);
  await f.login();
  const siteTotal=async()=> (await view()).siteFunds.find((x:any)=>x.siteId===first.siteId).total;
  assert.equal(await siteTotal(),'125.000');
  await f.req('POST','/api/ledger/deposits/'+filed.id+'/confirm',confirm);
  assert.equal(await siteTotal(),'0.000');
  assert.equal((await f.admin.query('select count(*) from ab.finance_custody_routes')).rows[0].count,'0');
  assert.equal((await f.admin.query('select count(*) from ab.finance_custody_moves where company_id=$1',[f.co2])).rows[0].count,'0');
 }finally{await f.close();}
});

test('AB-019 mixed FIFO freezes eligible lines only, retired company and expired substitute preserve pending handover',async()=>{
 const f=await businessCentersFixture();
 try{
  const {security}=await import('../src/core.js'),cipher=security(f.secret.key);
  const co=f.co1,sites='/api/ledger/custody/sites',deposits='/api/ledger/deposits',handovers='/api/ledger/custody/handovers';
  const primary=await f.employee(),sub=await f.employee();
  for(const user of [primary,sub])for(const action of ['ledger_receive','ledger_deposit','ledger_deposit_verify','ledger_view','bank_view','bank_view_documents'])
   await f.req('POST','/api/users/'+user.id+'/grants',{action,scope:{type:'company',id:co},delegable:false});
  await f.bill('500');
  const legacy=await f.collection('10');
  const direct=await f.req('POST',sites,{name:'Direct',companyIds:[co,f.co2],unitIds:[],effectiveOn:today(),receiverId:f.org.user});
  const delegated=await f.req('POST',sites,{name:'Delegated',companyIds:[co],unitIds:[],effectiveOn:today(),receiverId:primary.id,substituteId:sub.id,substituteUntil:today()});
  const other=await f.collection('30',{siteId:delegated.siteId});
  const own=await f.collection('40',{siteId:direct.siteId});
  const bank=await f.bank(),proof=async()=>(await f.req('POST','/api/documents',{bankAccountId:bank.id,category:'other',
   title:'Bank proof',description:'Synthetic',date:f.date,name:'test.pdf',mime:'application/pdf',
   base64:Buffer.from('%PDF-1.4 Synthetic fixture '+crypto.randomUUID()).toString('base64')})).versionId;
  const deposit=async(amount:string,reference:string)=>f.req('POST',deposits,{companyId:co,bankAccountId:bank.id,currency:'AED',amount,effectiveOn:f.date,documentVersionId:await proof(),reference});
  const confirm=(id:string,confirmedAmount:string,status=200)=>f.req('POST',deposits+'/'+id+'/confirm',{confirmedAmount,bankConfirmation:'bank review',accountAndDateVerified:true,effectiveOn:f.date},status);
  const old=await deposit('10','legacy');
  const current=await deposit('35','new cash');
  const lines=async(id:string)=>cipher.open((await f.admin.query('select payload_cipher from ab.finance_deposits where id=$1',[id])).rows[0].payload_cipher);
  assert.equal((await lines(old.id)).siteDeposit,false);
  assert.deepEqual((await lines(old.id)).receiptAllocations,[{id:legacy.receipts[0].id,amount:'10.000'}]);
  assert.deepEqual((await lines(current.id)).receiptAllocations,[{id:own.receipts[0].id,amount:'35.000'}]);
  // Simulate two UAE day boundaries only inside this disposable test database.
  const setHistory=async(list:any[])=>f.admin.query("update ab.settings set value=$1 where tenant_id=$2 and key='ledger:collection-sites'",[{cipher:cipher.seal(list)},f.org.tenant]);
  const removed={...direct,id:crypto.randomUUID(),companyIds:[f.co2]};
  const past={...direct,effectiveOn:'2020-01-01'};
  await setHistory([past,delegated,removed]);
  await f.collection('1',{siteId:direct.siteId},422);
  const view=async()=>(await f.req('GET','/api/ledger/workbench?companyId='+co)).custodyRouting;
  assert.deepEqual((await view()).sites.map((x:any)=>x.id),[delegated.siteId]);
  assert.ok((await view()).handoverSites.some((x:any)=>x.id===direct.siteId));
  await confirm(old.id,'10');
  await confirm(current.id,'35',403);
  await f.login(primary.username,primary.password);
  await confirm(current.id,'25');
  await f.login();
  const held=(await view()).balances;
  assert.equal(held.find((r:any)=>r.id===other.receipts[0].id).amount,'30.000');
  assert.equal(held.find((r:any)=>r.id===own.receipts[0].id).amount,'15.000');
  const request={companyId:co,siteId:delegated.siteId,currency:'AED',amount:'30'};
  const pending=await f.req('POST',handovers,request);
  assert.equal(pending.receiverId,sub.id);
  await setHistory([past,{...delegated,effectiveOn:'2020-01-01',substituteUntil:'2020-01-02'},removed]);
  assert.equal((await view()).sites[0].receiverId,primary.id);
  await f.login(primary.username,primary.password);
  await f.req('POST',handovers+'/'+pending.id+'/receive',{actual:'30',reason:'wrong receiver'},403);
  await f.login(sub.username,sub.password);
  await f.req('POST',handovers+'/'+pending.id+'/receive',{actual:'30',reason:'frozen receiver'});
  await f.login();
  await f.collection('30',{siteId:delegated.siteId});
  const next=await f.req('POST',handovers,request);
  assert.equal(next.receiverId,primary.id);
  await f.login(primary.username,primary.password);
  await f.req('POST',handovers+'/'+next.id+'/receive',{actual:'0',reason:'No cash delivered'});
  await f.login();
  assert.equal((await view()).balances.find((x:any)=>x.siteId===delegated.siteId).amount,'30.000');
  await f.admin.query("update ab.permission_grants set revoked_at=now() where user_id=$1 and permission_id='ledger_deposit'",[primary.id]);
  await f.collection('1',{siteId:delegated.siteId},403);
  await setHistory([past,removed]);
  await f.collection('1',{},422);
  assert.equal((await f.admin.query('select count(*) from ab.finance_custody_moves where company_id=$1',[f.co2])).rows[0].count,'0');
 }finally{await f.close();}
});

test('AB-019 concurrent historical deposits cannot borrow from tomorrow or reuse a pending reservation',async()=>{
 const f=await businessCentersFixture();
 try{
  const co=f.co1,bank=await f.bank(),path='/api/ledger/deposits';
  await f.bill('200');
  await f.collection('50');
  await f.collection('100',{receivedOn:'2026-01-06'});
  const request=async(reference:string)=>({companyId:co,bankAccountId:bank.id,currency:'AED',amount:'40',
   effectiveOn:f.date,documentVersionId:await f.proof(),reference});
  const a=await request('HISTORY-A'),b=await request('HISTORY-B');
  const totals=async()=> (await f.admin.query(`select count(*) entries,sum(debit-credit)::text net,
    (select sum(amount)::text from ab.finance_custody_moves where company_id=$1) held
    from ab.finance_entries where company_id=$1`,[co])).rows;
  const before=await totals();
  const results=await Promise.allSettled([f.req('POST',path,a),f.req('POST',path,b)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.match(String(results.find(r=>r.status==='rejected')?.reason),/insufficientReceiptCustody/);
  assert.equal((await f.admin.query("select * from ab.finance_deposits where status='Review'")).rowCount,1);
  await f.req('POST',path,{...await request('HISTORY-REST'),amount:'10'});
  await f.req('POST',path,{...await request('HISTORY-LATER'),effectiveOn:'2026-01-06',amount:'100'});
  assert.deepEqual(await totals(),before);
 }finally{await f.close();}
});
