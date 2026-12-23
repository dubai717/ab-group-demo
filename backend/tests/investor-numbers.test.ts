import test from 'node:test';
import assert from 'node:assert/strict';
import {investorLabels,investorNumbers,reservedInvestorCode} from '../src/investor-numbers.js';
import {businessCentersFixture} from './business-centers-fixture.js';
import {security} from '../src/core.js';

test('Investor serials survive account removal, reversed financing order, currency suffixes and replay',async()=>{
    const f=await businessCentersFixture();
    try{
        const cipher=security(f.secret.key);
        const person=await f.employee('investor');
        const first=await f.req('POST','/api/investors/profiles',{userId:person.id,nameAr:'أول',nameEn:'First',companyId:f.co1});
        const tenant=(await f.admin.query('select tenant_id from ab.investor_profiles where id=$1',[first.id])).rows[0].tenant_id;
        const one=first.id.replaceAll('-',''),two='b'.repeat(32),three='c'.repeat(32);
        const client=await f.admin.connect();
        try{
            await client.query('begin');
            const insert=async(ref:string)=>client.query(`insert into ab.finance_accounts
                (id,tenant_id,code,name_ar,name_en,kind,cash_flow,created_by)
                values(gen_random_uuid(),$1,$2,'تجربة','Synthetic','liability','financing',$3)`,[tenant,'INV-'+ref,person.id]);
            await insert(two);
            const index=await investorNumbers(client,cipher,tenant,true);
            assert.equal(index[one],1);
            assert.equal(index[two],2);
            const rows=['IF-'+two+'-AED','INV-'+one,'INV-'+two,'IF-'+one+':USD','2106'].map(code=>({code}));
            await investorLabels(client,cipher,tenant,rows);
            assert.deepEqual(rows.map(x=>x.code),['IF-002-AED','INV-001','INV-002','IF-001-USD','2106']);
            await client.query('delete from ab.finance_accounts where tenant_id=$1 and code=$2',[tenant,'INV-'+two]);
            await insert(three);
            const next=await investorNumbers(client,cipher,tenant,true);
            assert.equal(next[three],3);
            assert.deepEqual(await investorNumbers(client,cipher,tenant,true),next);
            assert.ok(reservedInvestorCode('if-002:AED')&&reservedInvestorCode('INV-001'));
            assert.ok(!reservedInvestorCode('2106'));
        }finally{await client.query('rollback');client.release();}
    }finally{await f.close();}
});
