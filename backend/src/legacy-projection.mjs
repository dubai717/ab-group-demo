// Candidate projection for the known Access customer table. Never assigns a
// legal entity, starts a contract, creates a ledger row or replaces raw values.
export const attachmentFields = ['Costomer PIC','Passport Copy','Driving LIC Copy','Labour Card Copy','Labor Contract','Natonal ID','Terminated Doc'];
export const scalarFields = ['Costomer ID','Costomer Stute','Kind of Costomer','Granteuar ID','Costomer Name','Costomer Mobil NO','1st Nominee','1st NomineeMobil NO','Passport No','Nationality','Date of birth','Passport Ex Date','Visa Issued Date','Driving LIC NO','ISSUED PLACE','Kind of Visa','Visa Branch','Visa Ex Date','Accomandation','Work place','Labour Card NO','Labour Card Ex Date','Salary Amount','Salary Paid','Salary RV','Salary PV','BANK NAME','BRANCH','Costomer Termenated Date','Natonal ID NO','Open File Date','Natonal ID Ex Date','Nots','Traffic Number','Recmodation Name','Recmodation Contact','Helper ID','Driver ID'];


export function mapLegacyCustomer(raw){
 if(!raw||Object.keys(raw).length!==scalarFields.length||scalarFields.some(f=>!Object.hasOwn(raw,f)))throw Error('Incomplete customer source');
 const number=raw['Costomer ID'];
 if(!Number.isSafeInteger(number)||number<=0)throw Error('Invalid source file number');
 const value=k=>raw[k],issues=[];
 const text=k=>{const v=value(k);return typeof v==='string'?v:v==null?'':typeof v==='number'||typeof v==='bigint'?String(v):v?.$accessBigInt??null;};
 const normalized=k=>text(k)?.trim().toLowerCase()??'';
 const date=k=>{
  const v=value(k),s=v?.$accessDate??(typeof v==='string'?v:null);
  if(v===null||v==='')return '';
  if(typeof s==='string'&&/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(s)){
   const d=s.slice(0,10),parsed=new Date(d+'T00:00:00Z');
   if(Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===d)return d;
  }
  issues.push({field:k,code:'dateNeedsReview'});return null;
 };
 const type=({owner:'owner',ownar:'owner',driver:'driver','owner and driver':'owner_driver','ownar and driver':'owner_driver'})[normalized('Kind of Costomer')]??null;
 const status=({ok:'Active',terminated:'Ended'})[normalized('Costomer Stute')]??null;
 if(!type)issues.push({field:'Kind of Costomer',code:'unmappedType'});
 if(!status)issues.push({field:'Costomer Stute',code:'unmappedStatus'});
 const fullName=text('Costomer Name');
 if(!fullName?.trim())issues.push({field:'Costomer Name',code:'missingName'});
 const phone=text('Costomer Mobil NO');
 if(phone&&(!/^\+[1-9]\d{6,14}$/.test(phone)))issues.push({field:'Costomer Mobil NO',code:'legacyPhoneUnverified'});
 const residencyEmployer=['','nil','none'].includes(normalized('Visa Branch'))?null:text('Visa Branch');
 if(residencyEmployer?.trim())issues.push({field:'Visa Branch',code:'legacyResidencyNameUnresolved'});
 const docs=[
  {kind:'passport',sourceNumber:text('Passport No'),expiresOn:date('Passport Ex Date')},
  {kind:'driving',sourceNumber:text('Driving LIC NO'),issuer:text('ISSUED PLACE')},
  {kind:'visa',sourceCategory:text('Kind of Visa'),issuedOn:date('Visa Issued Date'),expiresOn:date('Visa Ex Date')},
  // National ID is not automatically identified as an Emirates ID.
  {kind:'legacyNationalId',sourceNumber:text('Natonal ID NO'),expiresOn:date('Natonal ID Ex Date')},
  {kind:'legacyLabourCard',sourceNumber:text('Labour Card NO'),expiresOn:date('Labour Card Ex Date')}
 ].filter(d=>Object.entries(d).some(([k,v])=>k!=='kind'&&v!==null&&v!==''));
 return {originalFileNumber:number,raw,
  candidate:{fullName,companyId:null,residencyCompanyId:null,sponsorCompanyId:null,residencyEmployer,
   type,status,nationality:text('Nationality'),birthDate:date('Date of birth'),openedOn:date('Open File Date'),
   endedOn:date('Costomer Termenated Date'),phone:phone?{number:phone,status:'unverified',marketingConsent:'unknown'}:null,
   notes:text('Nots'),addressText:text('Accomandation'),workplaceText:text('Work place'),
   nominee:{name:text('1st Nominee'),phone:text('1st NomineeMobil NO')},
   recommendation:{name:text('Recmodation Name'),phone:text('Recmodation Contact')},documents:docs,
   sourceLinks:{guarantor:value('Granteuar ID'),helper:value('Helper ID'),driver:value('Driver ID'),trafficNumber:value('Traffic Number')},
   // Remain source-only: no assumed currency, balance, bank account or posting.
   financialSource:{salaryAmount:value('Salary Amount'),salaryPaid:value('Salary Paid'),salaryRV:value('Salary RV'),salaryPV:value('Salary PV'),bankName:value('BANK NAME'),branch:value('BRANCH')}},
  issues,readyForCanonicalCommit:false};
}
export function summarizeLegacyCustomerMapping(rows){
 const seen=new Set(),issueCounts={};
 let count=0,ended=0,active=0,unknown=0,withResidency=0,withoutResidency=0;
 for(const raw of rows){
  const p=mapLegacyCustomer(raw);
  if(seen.has(p.originalFileNumber))throw Error('Duplicate original file number');
  seen.add(p.originalFileNumber);count++;
  if(p.candidate.status==='Ended')ended++;else if(p.candidate.status==='Active')active++;else unknown++;
  if(p.candidate.residencyEmployer?.trim())withResidency++;else withoutResidency++;
  for(const issue of p.issues)issueCounts[issue.code]=(issueCounts[issue.code]??0)+1;
 }
 return {count,active,ended,unknown,withResidency,withoutResidency,issueCounts,imported:false};
}
