// Presentation only. Input, audit snapshots and API dates remain ISO.
export function reportDate(value:any){
 if(value instanceof Date)value=value.toISOString();
 if(typeof value!=='string')return value;
 if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value)&&Number.isFinite(Date.parse(value)))
  return new Intl.DateTimeFormat('en-GB',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Dubai'}).format(new Date(value));
 return value.replace(/^(\d{4})-(\d{2})-(\d{2})$/,'$3/$2/$1');
}
export function unitDisplay(d:any){
 const names=[d.name,d.nameAr,d.nameEn].map(n=>String(n||'').normalize('NFKC').replace(/[\u200e\u200f]/g,'').trim().toLowerCase());
 if(!names.some(n=>['العلاقات الحكومية','العلاقات العامة','government relations','governmental relations','public relations'].includes(n)))return d;
 return {...d,name:'العلاقات العامة',nameAr:'العلاقات العامة',nameEn:'Public Relations'};
}
export function feeLabel(kind:string,key:string){
 if(kind==='finance')return ['قسط تمويل','Finance instalment'];
 if(kind==='service')return ['الرسوم الإدارية الشهرية','Monthly Administrative Fees'];
 if(kind==='admin'&&key?.startsWith('investor-registration:'))return ['رسوم تسجيل المركبة','Vehicle registration fee'];
 return null;
}
