// S01-020 isolated journal proposal only. No runtime mapping or posting hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import {security} from '../src/core.js';
import {journal,line} from '../src/ledger-domain.js';
import {splitInvestorCollections} from '../src/investment-policy.js';
import {ledgerFixture} from './ledger-fixture.js';

test('S01-020 isolated installment allocation, recovery cap, owner review and rollback',async()=>{
 const f=await ledgerFixture();
 try{
  for(const [code,kind] of Object.entries({'1101':'asset','1105':'asset','2105':'liability','4105':'income','1102':'asset','2104':'liability'}))
   await f.req('POST','/api/ledger/accounts',{code,kind,nameAr:'تجربة '+code,nameEn:'Fixture '+code,companyIds:[f.co1,f.co2],currency:'AED'});
  const accounts=(await f.req('GET','/api/ledger/workbench?companyId='+f.co1)).finance_accounts;
  assert.ok(accounts.every((x:any)=>/^\d+$/.test(x.code)));
  assert.equal(new Set(accounts.map((x:any)=>x.code)).size,accounts.length);
  const testTerms=Object.freeze({funded:8000000n,scheduledInstallments:10000000n,method:'principal_first',yieldBps:2500});
  const allocate=(collectedInstallments:bigint)=>splitInvestorCollections({...testTerms,collectedInstallments});
  assert.equal(splitInvestorCollections({...testTerms,collectedInstallments:1n,method:undefined}).available,false);
  const first=allocate(6000000n),whole=allocate(10000000n);
  assert.equal(first.principal,6000000n);
  assert.equal(first.returns,0n);
  assert.equal(whole.principal-first.principal,2000000n);
  assert.equal(whole.principal,testTerms.funded);
  assert.equal(whole.returns,500000n);
  const income=testTerms.scheduledInstallments-whole.principal-whole.returns;
  assert.equal(income,1500000n);
  const client=await f.admin.connect();
  try{
   await client.query('begin');
   const session={tenant_id:f.org.tenant,user_id:f.org.user};
   const chart=(await client.query('select h.*,a.code base from ab.finance_chart h join ab.finance_accounts a on h.definition_id=a.id where h.company_id=$1',[f.co1])).rows;
   const entry=(code:string,n:bigint)=>line(chart.find(x=>x.base===code),n);
   const post=(key:string,lines:any[])=>journal(client,security(f.secret.key),session,f.co1,f.date,'AED','review-only:'+key,lines,{synthetic:true});
   await post('prior-principal',[entry('1105',whole.principal),entry('2104',-whole.principal)]);
   const split=[entry('1101',testTerms.scheduledInstallments),entry('1105',-whole.principal),entry('4105',-income),entry('2105',-whole.returns)];
   await post('installment',split);
   await assert.rejects(post('installment',split),(e:any)=>e.code==='duplicate');
   await post('receipt',[entry('1102',10000000n),entry('1101',-10000000n)]);
   const net=await client.query(`select a.code,sum(e.debit-e.credit)::int n from ab.finance_entries e join ab.finance_chart h on h.id=e.chart_id
    join ab.finance_accounts a on a.id=h.definition_id join ab.finance_journals j on j.id=e.journal_id
    where j.status='Posted' and j.source_key like 'review-only:%' group by a.code`);
   assert.deepEqual(Object.fromEntries(net.rows.map(r=>[r.code,r.n])),{'1101':0,'1105':0,'1102':10000,'2104':-8000,'4105':-1500,'2105':-500});
   assert.equal((await client.query('select 1 from ab.finance_vouchers')).rowCount,0);
  }finally{await client.query('rollback');client.release();}
  assert.equal((await f.admin.query("select 1 from ab.finance_journals where source_key like 'review-only:%'")).rowCount,0);
 }finally{await f.close();}
});
