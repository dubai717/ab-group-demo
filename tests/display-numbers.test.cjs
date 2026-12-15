const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
for(const locale of ['ar','en']){
 const c=vm.createContext({addEventListener(){},getLocale:()=>locale});
 vm.runInContext(fs.readFileSync('workspace-ui.js','utf8'),c);
 const {formatNumber,displayMeasure}=c.WorkspaceUI;
 test(locale+' amounts use grouped digits and fils without floating point loss',()=>{
  for(const [input,display] of [
   ['0.000','0.00'],['١٢٣٤٫٥','1,234.50'],['200000.000','200,000.00'],['1234567.500','1,234,567.50'],
   ['-1000.010','-1,000.01'],['+100000.005','+100,000.01'],
   ['999999999999999999.995','1,000,000,000,000,000,000.00'],
   ['1000.004','1,000.00'],['10,000.05','10,000.05']
  ]){
   assert.equal(formatNumber(input),display);
   assert.equal(formatNumber(display),display);
  }
  assert.equal(c.RecordFields.withUnit('10000.000','AED'),'10,000.00 AED');
  assert.equal(displayMeasure('200000.000','openingBalance'),'200,000.00');
  assert.equal(displayMeasure('10000.500','',locale==='ar'?'مبلغ الصرف':'Disbursement amount'),'10,000.50');
 });
 test(locale+' references and years stay intact',()=>{
  for(const key of ['year','vin','plate','fileNumber','requestNumber','accountNumber','iban','phone','journal','reference','notes'])
   assert.equal(displayMeasure('123456',key),'123456');
  assert.equal(displayMeasure('1000','employeeCount'),'1,000');
  assert.equal(displayMeasure('00001234','fileNumber'),'00001234');
  assert.equal(displayMeasure('5.000','count'),'5');
  assert.equal(displayMeasure('5000 AED','amount'),'5,000.00 AED');
  assert.equal(displayMeasure('0005','plate'),'0005');
  assert.equal(displayMeasure('2026','','سنة الصنع'),'2026');
  assert.equal(displayMeasure('10000','','رقم طلب التمويل'),'10000');
  assert.equal(displayMeasure('001234','','Account number'),'001234');
 });
}
