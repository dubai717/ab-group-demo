import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ledgerFixture} from './ledger-fixture.js';

test('Group cash setup is repeatable, preserves existing funds and tracks new companies without postings',async()=>{
 const f=await ledgerFixture();
 try{
  const endpoint='/api/ledger/funds/group-defaults';
  const existing=await f.req('POST','/api/ledger/funds',{companyId:f.co2,name:'Existing cash',kind:'cash',holderId:f.org.user,chartId:f.accounts.petty.charts[f.co2],currency:'AED',effectiveOn:'2026-01-05',openingBalance:'0'});
  const charts=()=>f.admin.query("select company_id,id,chart_id from ab.finance_funds where kind='cash' order by company_id");
  const journalCount=async()=>Number((await f.admin.query('select count(*) n from ab.finance_journals')).rows[0].n);
  const before=await journalCount();
  const input={name:'Cash fund',holderId:f.org.user,definitionId:f.accounts.cash.id,currency:'AED',ceiling:'20000',threshold:'500',companyIds:[f.co1,f.co2],autoApply:true};
  const applied=await f.req('POST',endpoint,input);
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
