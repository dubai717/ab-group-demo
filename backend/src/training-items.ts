// S01-020. Source spelling is immutable for legacy imports. Document
// eligibility is a ceiling, never a grant or a posting instruction.
type Entry=[number,string,string,string,boolean,boolean,boolean];
const source:Entry[]=[
 [1, "Installment", "القسط", "Installment", true, true, true],
 [2, "Number Charge", "رسوم الأرقام", "Number Charge", true, true, false],
 [3, "Salik", "سالك", "Salik", true, true, true],
 [4, "RTA Fine", "مخالفات هيئة الطرق", "RTA Fine", true, true, true],
 [5, "Collecting", "التحصيل", "Collecting", false, false, false],
 [6, "TAX", "الضريبة", "Tax", true, true, true],
 [7, "Downpayment", "الدفعة المقدمة", "Down Payment", true, true, true],
 [8, "Visa Amount", "مبلغ التأشيرة", "Visa Amount", true, true, true],
 [9, "Delivery Book", "دفتر التسليم", "Delivery Book", true, true, true],
 [10, "Work Amount", "مستحقات العمل", "Work Amount", true, true, true],
 [11, "Helper Charge", "رسوم المساعد", "Helper Charge", true, true, false],
 [12, "Loan Amount", "مبلغ القرض", "Loan Amount", true, true, true],
 [13, "Bank Processing Fee", "رسوم المعالجة البنكية", "Bank Processing Fee", true, true, true],
 [14, "Customer Salary", "راتب العميل", "Customer Salary", true, true, true],
 [15, "Insurance", "التأمين", "Insurance", true, true, true],
 [16, "Payment Clear", "تصفية الدفعة", "Payment Clearance", true, true, true],
 [17, "Registration", "التسجيل", "Registration", true, true, true],
 [18, "Security Amount", "مبلغ الضمان", "Security Amount", true, true, true],
 [20, "WPS Charge", "رسوم نظام حماية الأجور", "WPS Charge", true, true, true],
 [21, "Sponsership Amount", "مبلغ الكفالة", "Sponsorship Amount", true, true, true],
 [22, "Sponsership Service fee", "رسوم خدمة الكفالة", "Sponsorship Service Fee", true, true, true],
 [23, "Labour Fine", "مخالفات العمل", "Labour Fine", true, true, false],
 [24, "Speed Limit", "حد السرعة", "Speed Limit", false, false, false],
 [25, "Health Insurance", "التأمين الصحي", "Health Insurance", true, true, true],
 [26, "Bank Gurantee Charge", "رسوم الضمان البنكي", "Bank Guarantee Charge", false, false, false],
 [27, "Office Installment", "قسط المكتب", "Office Installment", false, false, false],
 [28, "Refund amount", "مبلغ الاسترداد", "Refund Amount", false, false, false],
 [29, "Office Rent", "إيجار المكتب", "Office Rent", false, false, true],
 [30, "Office Help", "مساعدة المكتب", "Office Help", false, false, false],
 [31, "Late Fine", "غرامة التأخير", "Late Fine", false, false, true],
 [32, "Ali", "علي", "Ali", true, true, true],
 [33, "Maintance Fee", "رسوم الصيانة", "Maintenance Fee", true, true, true],
 [34, "Petty Cash", "العهدة النثرية", "Petty Cash", false, false, true],
 [35, "License Renewal", "تجديد الرخصة", "License Renewal", false, false, true],
 [36, "Salary", "الرواتب", "Salary", false, false, true],
 [37, "office expense", "مصروفات المكتب", "Office Expense", false, false, true],
 [38, "Rent", "الإيجار", "Rent", false, false, true],
 [39, "Auditing Fee", "رسوم التدقيق", "Auditing Fee", false, false, false],
 [40, "Office fine", "مخالفة المكتب", "Office Fine", false, false, false],
 [41, "Donation", "تبرع", "Donation", false, false, false],
 [42, "Operating card", "بطاقة التشغيل", "Operating Card", true, true, true],
 [43, "Opening File", "فتح ملف", "File Opening", true, true, true],
 [44, "Opening File investor Ali", "فتح ملف المستثمر علي", "File Opening – Investor Ali", true, true, true],
 [45, "Number Charge Investor Ali", "رسوم الأرقام للمستثمر علي", "Number Charge – Investor Ali", true, true, false],
 [46, "Office Installment Investor Ali", "قسط المكتب للمستثمر علي", "Office Installment – Investor Ali", true, true, false],
 [48, "Darb", "درب", "Darb", true, true, true],
 [49, "Bank Manitence Fee", "رسوم صيانة الحساب البنكي", "Bank Maintenance Fee", false, false, true],
 [50, "Cheque Book Charge", "رسوم دفتر الشيكات", "Cheque Book Charge", false, false, true],
 [51, "Statement Charge", "رسوم كشف الحساب", "Statement Charge", false, false, true],
 [52, "Office Fine", "مخالفة المكتب", "Office Fine", true, true, true],
 [53, "RTA Vhicel Statement", "كشف مركبة هيئة الطرق", "RTA Vehicle Statement", false, false, true],
 [54, "Promotion", "الترويج", "Promotion", false, false, true],
 [55, "Karrim Baksh Installment", "قسط كريم بخش", "Karrim Baksh Installment", true, true, false],
 [56, "Vehicle Inspection Ali", "فحص مركبة علي", "Vehicle Inspection – Ali", true, true, false],
 [57, "General Service", "خدمة عامة", "General Service", true, true, true],
 [58, "Smart Token Renewal", "تجديد الرمز الذكي", "Smart Token Renewal", true, true, true],
 [59, "Maintanence", "الصيانة", "Maintenance", false, false, false],
 [60, "Rta Processing Charge", "رسوم معالجة هيئة الطرق", "RTA Processing Charge", true, true, false],
 [61, "Salik Processing Charge", "رسوم معالجة سالك", "Salik Processing Charge", true, true, false],
 [62, "DU", "دو", "DU", false, false, true],
 [63, "wasta amount", "مبلغ الواسطة", "Wasta Amount", true, true, true],
 [64, "Job Lost Insurance", "تأمين فقدان الوظيفة", "Job Loss Insurance", true, true, true],
 [65, "GPS Charge", "رسوم التتبع GPS", "GPS Charge", true, true, true],
];
export const trainingItems=source.map(([number,original,ar,en,invoice,receipt,payment])=>({
 number,original,ar,en,invoice,receipt,payment
}));
export const referenceCode=(number:number)=>number===17?'VEHICLE-REGISTRATION':
 number===10?'FI-000003':number===1||number===2?'FI-'+String(number).padStart(6,'0'):'AB-REF-'+number;
export function referenceFor(code:string,definition:any){
 const ref=trainingItems.find(x=>x.number===definition.trainingNumber);
 return ref&&referenceCode(ref.number)===code?ref:undefined;
}
export function itemNumber(code:string,definition:any){
 const match=/^FI-(\d{1,15})$/.exec(code);
 return referenceFor(code,definition)?.number??(match&&Number(match[1])>=66?Number(match[1]):null);
}
export function restrictDocuments(data:any,ref:typeof trainingItems[number]|undefined){
 if(!ref||!data)return data;
 return {...data,invoice:!!data.invoice&&ref.invoice,receipt:!!data.receipt&&ref.receipt,payment:!!data.payment&&ref.payment};
}
// Resolve only installed references. Never interpret a numeric import as a
// row offset, or confuse the internal work code FI-000003 with Salik.
export async function importItem(c:any,cipher:any,value:string):Promise<{id:string}|undefined>{
 const key=String(value??'').trim();
 if(!/^\d+$/.test(key)){
  const exact=(await c.query('select id from ab.finance_items where code=$1 and active',[key])).rows[0];
  const names=trainingItems.filter(x=>x.original===key);
  if(names.length!==1)return exact;
  const ref=await importItem(c,cipher,String(names[0].number));
  if(ref&&exact&&ref.id!==exact.id)return;
  return ref||exact;
 }
 const n=Number(key);
 const legacy=(await c.query('select id from ab.finance_items where code=$1 and active',[key])).rows[0];
 if(legacy)return legacy;
 if(!Number.isSafeInteger(n)||n<1||n===19||n===47)return;
 const code=n<66?referenceCode(n):'FI-'+String(n).padStart(6,'0');
 const row=(await c.query('select id,code,payload_cipher from ab.finance_items where code=$1 and active',[code])).rows[0];
 if(row&&itemNumber(code,cipher.open(row.payload_cipher))===n)return {id:row.id};
}
