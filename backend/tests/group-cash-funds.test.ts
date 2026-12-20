import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ledgerFixture} from './ledger-fixture.js';

test('Group cash setup is repeatable, preserves existing funds and tracks new companies without postings',async()=>{
 const f=await ledgerFixture(false,{optionalFundLimits:false});
 try{
  const endpoint='/api/ledger/funds/group-defaults';
  const existing=await f.req('POST','/api/ledger/funds',{companyId:f.co2,name:'Existing cash',kind:'cash',holderId:f.org.user,chartId:f.accounts.petty.charts[f.co2],currency:'AED',effectiveOn:'2026-01-05',openingBalance:'0',ceiling:'345',threshold:'12'});
  const charts=()=>f.admin.query("select company_id,id,chart_id from ab.finance_funds where kind='cash' order by company_id");
  const journalCount=async()=>Number((await f.admin.query('select count(*) n from ab.finance_journals')).rows[0].n);
  const before=await journalCount();
  const input={name:'Cash fund',holderId:f.org.user,definitionId:f.accounts.cash.id,currency:'AED',ceiling:'20000',threshold:'500',companyIds:[f.co1,f.co2],autoApply:true};
  const existingRow=async()=> (await f.admin.query('select * from ab.finance_funds where id=$1',[existing.id])).rows[0];
  const snapshot=await existingRow();
  const partial=[{ceiling:'',threshold:'50'},{ceiling:'500',threshold:''},{ceiling:'',threshold:''}];
  for(const limits of partial){
   await f.req('POST',endpoint,{...input,...limits},503);
   assert.deepEqual(await existingRow(),snapshot);
   assert.equal((await charts()).rowCount,1);
   assert.equal(await journalCount(),before);
  }
  assert.equal((await f.req('GET',endpoint)).defaults,null);
  await f.req('POST',endpoint,input);
  const old=(await charts()).rows;
  assert.equal(old.length,2);
  assert.equal((await f.req('GET',endpoint)).defaults.ceiling,input.ceiling);
  await f.req('POST',endpoint,{...input,threshold:''},503);
  assert.equal((await f.req('GET',endpoint)).defaults.threshold,input.threshold);
  const sql=await readFile('backend/review/optional-fund-limits.sql','utf8');
  assert.equal(createHash('sha256').update(sql).digest('hex'),'cd0df8e3441c5961c5184067771030aacd438cc22adb754811e390c973f40488');
  const migration=await f.admin.connect();
  try{
   const columns=async()=> (await migration.query(`select column_name,is_nullable,column_default
    from information_schema.columns where table_schema='ab' and table_name='finance_funds'
    and column_name in ('ceiling','threshold') order by column_name`)).rows;
   const initial=await columns();
   assert.equal(initial.length,2);
   await migration.query('BEGIN');
   await migration.query(sql);
   assert.ok((await columns()).every(r=>r.is_nullable==='YES'&&r.column_default===null));
   await migration.query('ROLLBACK');
   assert.deepEqual(await columns(),initial);
   await migration.query(sql);
   await migration.query(sql);
   assert.deepEqual((await columns()).map(r=>r.is_nullable),['YES','YES']);
  }finally{migration.release();}
  for(const limits of partial){
   await f.req('POST',endpoint,{...input,...limits});
   const saved=(await f.req('GET',endpoint)).defaults;
   assert.deepEqual([saved.ceiling,saved.threshold],[limits.ceiling||null,limits.threshold||null]);
   assert.deepEqual((await charts()).rows,old);
   assert.deepEqual(await existingRow(),snapshot);
   assert.equal(await journalCount(),before);
  }
  assert.deepEqual(await existingRow(),snapshot);
  const applied=await f.req('POST',endpoint,input);
  assert.deepEqual(await existingRow(),snapshot);
  assert.equal(applied.readiness.find((row:any)=>row.companyId===f.co2).fundId,existing.id);
  assert.equal((await charts()).rows.find((row:any)=>row.company_id===f.co1).chart_id,f.accounts.cash.charts[f.co1]);
  await f.req('POST',endpoint,input);
  assert.equal((await charts()).rowCount,2);
  const added=await f.req('POST','/api/companies',{arabicName:'شركة تجريبية جديدة',englishName:'New synthetic cash company',tradeLicenseNumber:'CASH-NEW',status:'Active'});
  let view=await f.req('GET',endpoint);
  assert(view.defaults.companyIds.includes(added.id));
  assert(view.readiness.find((row:any)=>row.companyId===added.id).missing.includes('custodyAccount'));
  assert.equal((await charts()).rowCount,2);
  const account=async (definition:string)=>(await f.admin.query('select id from ab.finance_chart where company_id=$1 and definition_id=$2',[added.id,definition])).rows[0].id;
  await f.req('POST','/api/ledger/configuration',{companyId:added.id,currency:'AED',custodyAccountId:await account(f.accounts.custody.id),chequeTransitAccountId:await account(f.accounts.cheques.id),customerCreditAccountId:await account(f.accounts.credit.id)});
  view=await f.req('GET',endpoint);
  assert.deepEqual(view.readiness.find((row:any)=>row.companyId===added.id).missing,[]);
  assert.equal((await charts()).rowCount,3);
  assert.equal(await journalCount(),before);
  const limited=await f.employee();
  await f.login(limited.username,limited.password);
  await f.req('POST',endpoint,input,403);
 }finally{await f.close();}
});

test('AB-018: blank targets stay null, activation and central cash preserve independent company ledgers',async()=>{
 const f=await ledgerFixture();
 try{
  const funds='/api/ledger/funds',group=funds+'/group-defaults';
  const input={name:'Collections',holderId:f.org.user,definitionId:f.accounts.cash.id,currency:'AED',
   ceiling:'  ',threshold:'',companyIds:[f.co1,f.co2],autoApply:true};
  const journals=async()=>Number((await f.admin.query('select count(*) from ab.finance_journals')).rows[0].count);
  const before=await journals();
  const read=async(co:string)=>(await f.req('GET','/api/ledger/workbench?companyId='+co)).finance_funds;
  const invalid=[{ceiling:'0'},{threshold:'-1'},{ceiling:'1',threshold:'2'},{ceiling:'0.0001'}];
  for(const changes of invalid)await f.req('POST',group,{...input,...changes},422);
  await f.req('POST',group,input);
  await f.req('POST',group,input);
  const defaults=(await f.req('GET',group)).defaults;
  assert.deepEqual([defaults.ceiling,defaults.threshold],[null,null]);
  const added=await f.req('POST','/api/companies',{arabicName:'شركة اختبار',englishName:'Test activation',tradeLicenseNumber:'FR10-012',status:'Active'});
  const chart=async(key:string)=>(await f.admin.query('select id from ab.finance_chart where company_id=$1 and definition_id=$2',[added.id,f.accounts[key].id])).rows[0].id;
  await f.req('POST','/api/ledger/configuration',{companyId:added.id,currency:'AED',custodyAccountId:await chart('custody'),chequeTransitAccountId:await chart('cheques'),customerCreditAccountId:await chart('credit')});
  assert.equal(await journals(),before);
  const rows=(await f.admin.query('select * from ab.finance_funds')).rows;
  assert.equal(rows.length,3);
  assert.equal(new Set(rows.map(r=>r.chart_id)).size,3);
  assert.ok(rows.every(r=>r.ceiling===null&&r.threshold===null));
  const [fund]=await read(f.co1);
  assert.deepEqual([fund.refill,fund.needsRefill],[null,false]);
  await f.req('POST',funds+'/central',{companyId:f.co1,fundId:fund.id});
  const draft=await f.req('POST',funds+'/central/deposit',{fundId:fund.id,amount:'1000000.125',sourceId:f.accounts.equity.charts[f.co1],
   effectiveOn:f.date,reason:'Synthetic cash',documentVersionId:await f.proof()});
  await f.req('POST','/api/ledger/journals/'+draft.id+'/post',{});
  assert.equal((await read(f.co1))[0].balance,'1000000.125');
  assert.equal((await read(f.co2))[0].balance,'0.000');
  const entries=await f.admin.query('select company_id,sum(debit-credit) net from ab.finance_entries where journal_id=$1 group by company_id',[draft.id]);
  assert.equal(entries.rowCount,1);
  assert.equal(entries.rows[0].company_id,f.co1);
  assert.equal(Number(entries.rows[0].net),0);
  const local={companyId:f.co1,name:'Local petty',kind:'petty',holderId:f.org.user,chartId:f.accounts.petty.charts[f.co1],currency:'AED',effectiveOn:f.date};
  const petty=await f.req('POST',funds,{...local,threshold:'0'});
  const row=(await read(f.co1)).find((r:any)=>r.id===petty.id);
  assert.deepEqual([row.ceiling,row.threshold,row.refill],[null,'0.000',null]);
  await f.req('POST',funds+'/'+petty.id+'/refill',{sourceFundId:fund.id,amount:'10',reason:'No target',effectiveOn:f.date},422);
  await f.req('POST',funds,{...local,kind:'cash',companyId:f.co2,chartId:f.accounts.petty.charts[f.co2],ceiling:'500',threshold:null});
  const other=(await read(f.co2)).find((r:any)=>r.name===local.name);
  assert.deepEqual([other.refill,other.needsRefill],['500.000',false]);
  const spent=await f.req('POST',funds+'/'+fund.id+'/spend',{amount:'1',itemId:f.items.expense,reason:'Synthetic expense',effectiveOn:f.date});
  assert.equal(spent.refill,null);
  assert.equal(await journals(),before+2);
 }finally{await f.close();}
});
