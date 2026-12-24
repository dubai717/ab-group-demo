import test from 'node:test';
import assert from 'node:assert/strict';
import {scalarFields} from './prepare.mjs';
import {mapLegacyCustomer,summarizeLegacyCustomerMapping} from './customer-field-map.mjs';

const row=(id=1)=>({...Object.fromEntries(scalarFields.map(k=>[k,null])),
 'Costomer ID':id,'Costomer Stute':'Terminated','Costomer Name':'',
 'Kind of Costomer':'Helper','Date of birth':{$accessDate:'1977-10-27T00:00:00.000Z'},
 'Costomer Mobil NO':'050 malformed','Visa Branch':'OLD Exact Name','Salary Amount':100,
 'Natonal ID NO':'001234','Open File Date':{$accessDate:'2000-01-01T00:00:00.000Z'}});
test('maps recognized data without replacing original values, company or financial assumptions',()=>{
 const raw=row(),p=mapLegacyCustomer(raw);
 assert.equal(p.originalFileNumber,1);assert.deepEqual(p.raw,raw);
 assert.equal(p.candidate.companyId,null);assert.equal(p.candidate.residencyCompanyId,null);
 assert.equal(p.candidate.residencyEmployer,'OLD Exact Name');assert.equal(p.candidate.status,'Ended');
 assert.equal(p.candidate.type,null);assert.equal(p.candidate.fullName,'');assert.equal(p.candidate.birthDate,'1977-10-27');
 assert.equal(p.candidate.phone.number,'050 malformed');assert.equal(p.candidate.phone.status,'unverified');
 assert.equal(p.candidate.financialSource.salaryAmount,100);assert.equal(p.candidate.documents[0].kind,'legacyNationalId');
 assert.equal(p.readyForCanonicalCommit,false);
});
test('pending/unknown remains unclassified, no-company retained and duplicate number fails',()=>{
 const r={...row(2),'Costomer Stute':'Panding','Kind of Costomer':'Ownar And Driver','Visa Branch':'Nil'};
 assert.equal(mapLegacyCustomer(r).candidate.status,null);assert.equal(mapLegacyCustomer(r).candidate.type,'owner_driver');
 const summary=summarizeLegacyCustomerMapping([row(),r]);assert.equal(summary.count,2);assert.equal(summary.ended,1);
 assert.equal(summary.unknown,1);assert.equal(summary.withoutResidency,1);assert.equal(mapLegacyCustomer(r).raw['Visa Branch'],'Nil');assert.equal(mapLegacyCustomer(r).candidate.residencyEmployer,null);assert.equal(summary.imported,false);
 assert.throws(()=>summarizeLegacyCustomerMapping([r,r]),/Duplicate/);
});
