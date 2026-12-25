// Map source-only attributes without inventing defaults, verification, or payments.
export function operationalProfile(p:any,companies:any[]){
 const raw=p.legacy.raw;
 const value=(key:string,max=100)=>{
  const v=raw[key],s=String(v?.$accessBigInt??(['string','number'].includes(typeof v)?v:'')).trim();
  return !/^(none|nil|null|n\/a)$/i.test(s)&&s.length<=max?s:'';
 };
 const day=(key:string)=>{
  const v=raw[key],d=String(v?.$accessDate??v??'').split('T')[0];
  return /^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)?d:'';
 };
 const docs=p.identityDocuments;
 function add(kind:string,fields:any){
  if(!Object.values(fields).some(Boolean)||docs.some((x:any)=>x.kind===kind))return;
  docs.push({kind,number:'',issuedOn:'',expiresOn:'',...fields});
 }
 const national=value('Natonal ID NO');
 if(/^784-?\d{4}-?\d{7}-?\d$/.test(national))add('emiratesId',{number:national,expiresOn:day('Natonal ID Ex Date')});
 add('passport',{number:value('Passport No'),expiresOn:day('Passport Ex Date')});
 add('driving',{number:value('Driving LIC NO'),issuer:value('ISSUED PLACE',240)});
 if(!p.workPermitNumber&&value('Labour Card NO'))p.workPermitNumber=value('Labour Card NO');
 const issuedOn=day('Visa Issued Date'),expiresOn=day('Visa Ex Date');
 if(!issuedOn||!expiresOn||issuedOn<=expiresOn)add('residence',{category:value('Kind of Visa'),issuedOn,expiresOn});
 const norm=(v:unknown)=>String(v??'').normalize('NFKC').toLowerCase().replace(/[\s.,\-،]+/g,'');
 const label=norm(value('Visa Branch',240));
 const matches=companies.filter(c=>label&&[c.arabicName,c.englishName,c.shortName,c.tradeLicenseNumber].some(x=>norm(x)===label));
 const co=matches.length===1?matches[0]:null;
 if(co&&(!p.residencyCompanyId||p.residencyCompanyId===co.id)){
  p.residencyCompanyId=co.id;
  if(co.tradeLicenseNumber&&!p.residencyTradeLicense)p.residencyTradeLicense=co.tradeLicenseNumber;
  add('residence',{residenceCompanyId:co.id});
  for(const doc of docs)if(doc.kind==='residence'&&!doc.residenceCompanyId)doc.residenceCompanyId=co.id;
 }
 return p;
}
