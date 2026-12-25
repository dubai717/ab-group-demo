// Registration and sponsorship are separate facts. Resolve only explicit names
// or licence numbers. Never choose between the two 77 entities by number alone.
function label(v:unknown){
 return String(v??'').normalize('NFKC').toLowerCase()
  .replace(/[٠-٩]/g,x=>String(x.charCodeAt(0)-1632)).replace(/[أإآ]/g,'ا')
  .replace(/[\u064B-\u065Fـ]/g,'').replace(/[^\p{L}\p{N}]/gu,'')
  .replace(/(?:llc|ذمم)$/,'');
}
const companyNames:Record<string,string[]>={
 '580217':['دار بار','دار بار للنقل العام','Darbar','Darbar Transport','Dar Bar General Transport','Darbar Transport Transport'],
 '537194':[],
 '579355':[]
};
for(const prefix of ['77','Seventy Seven','Saba Wasabein','Saba Wasabeein','Saba Wasabin','سبعة وسبعين','سبعه وسبعين','سبهة وسبعين']){
 for(const suffix of ['General Land Transport','Gen Land Transport','Land Transport','General Transport','Transport','للنقل البري العام','للنقل البري','نقل بري عام','للنقل العام'])companyNames['537194'].push(prefix+suffix);
 for(const suffix of ['Bus','Buses','Bus Rental','Buses Rental','Bus Rentals','Rent a Bus','لتأجير الحافلات','تأجير الحافلات','للحافلات','للباصات','باصات'])companyNames['579355'].push(prefix+suffix);
}
const aliases=new Map(Object.entries(companyNames).map(([n,values])=>[n,new Set(values.map(label))]));
export function legacyCompany(value:unknown,companies:any[]){
 const key=label(value);
 if(!key||key==='77')return null;
 const matches=companies.filter(c=>[c.id,c.arabicName,c.englishName,c.shortName,c.tradeLicenseNumber].some(x=>label(x)===key)||
   aliases.get(String(c.tradeLicenseNumber))?.has(key));
 return matches.length===1?matches[0]:null;
}
export function applyVisa(p:any,type:string|null,companies:any[]){
 const raw=p.legacy.raw;
 const branch=raw['Visa Branch'];
 const co=legacyCompany(branch,companies);
 const day=(key:string)=>{
  const v=raw[key],s=String(v?.$accessDate??v??'').trim();
  const match=/^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/.exec(s);
  let d=match?.[1]||'';
  // A short local date is accepted only if its order is unambiguous.
  const local=/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/.exec(s);
  if(local){
   const a=+local[1],b=+local[2];
   if(a>12||b>12||a===b)d=[local[3],String(b>12?a:b).padStart(2,'0'),String(b>12?b:a).padStart(2,'0')].join('-');
  }
  return d&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)?d:'';
 };
 const required=['owner_driver','driver'].includes(type||'');
 const issued=day('Visa Issued Date'),expires=day('Visa Ex Date');
 const docs=p.identityDocuments;
 let doc=docs.find((x:any)=>x.kind==='residence');
 if(!doc&&(required||co||issued||expires)){
  doc={kind:'residence',number:'',issuedOn:'',expiresOn:''};docs.push(doc);
 }
 if(doc){
  const start=doc.issuedOn||issued,end=doc.expiresOn||expires;
  if(!start||!end||start<=end){doc.issuedOn=start;doc.expiresOn=end;}
 }
 if(co&&(!p.residencyCompanyId||p.residencyCompanyId===co.id)&&(!doc.residenceCompanyId||doc.residenceCompanyId===co.id)&&
   (!p.residencyTradeLicense||p.residencyTradeLicense===co.tradeLicenseNumber)){
  p.residencyCompanyId=doc.residenceCompanyId=co.id;
  if(co.tradeLicenseNumber)p.residencyTradeLicense=co.tradeLicenseNumber;
 }
 return p;
}
