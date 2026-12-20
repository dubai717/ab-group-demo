/* Official document bytes are session-only until a protected backend is available. */
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.CompanyDocuments=api;})(typeof window!=='undefined'?window:globalThis,function(){
'use strict';
const types=[{id:'tradeLicense',date:'expiryDate'},{id:'establishmentCard',date:'establishmentCardExpiryDate'},{id:'labourCard',date:'labourCardExpiryDate'}];
const codeKeys=['trafficCode','salikAccountNumber'];
const profileTextKeys=['companyCode','arabicName','englishName','shortName','tradeLicenseNumber','issuingAuthority','legalType','businessActivities','address','street','phone','email','website','taxNumber','entityNumber','responsiblePerson','notes','issuingEmirate','licenseStatus'];
const profileDateKeys=['issueDate','establishmentDate','licenseCancelledOn'];
function profileData(input){const result={};for(const key of [...profileTextKeys,...profileDateKeys,'status','emirate','emirateId','areaId','region','logo']){if(!Object.hasOwn(input,key))continue;const value=input[key];if(key==='areaId'&&value===null){result[key]=null;continue;}if(typeof value!=='string')throw new Error('invalidMetadata');if(key==='licenseStatus'&&!['','Active','Cancelled'].includes(value))throw new Error('invalidMetadata');if(key==='issuingEmirate'&&value&&!['dubai','abu-dhabi','sharjah','ajman','umm-al-quwain','ras-al-khaimah','fujairah'].includes(value))throw new Error('invalidEmirate');if(key==='email'&&value&&!/^[^\s@]+@[^\s@]+$/.test(value))throw new Error('invalidMetadata');if(profileDateKeys.includes(key)&&!validDate(value))throw new Error('invalidDate');if(key==='status'&&!['Active','Inactive','Suspended'].includes(value))throw new Error('invalidMetadata');result[key]=value.trim();}return result;}

const clone=value=>JSON.parse(JSON.stringify(value));
function validDate(value){if(!value)return true;if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const ms=Date.parse(value+'T00:00:00Z');return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value;}
function dubaiToday(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
function daysUntil(date,today=dubaiToday()){if(!date||!today||!validDate(date)||!validDate(today))return null;return Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);}
function alertDays(value){const digits=v=>String(v).replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776));const raw=Array.isArray(value)?value.map(digits):digits(value).split(/[,،;\s]+/).filter(Boolean);if(!raw.length||raw.length>10||raw.some(v=>!/^\d+$/.test(String(v))||Number(v)<1||Number(v)>3650))throw new Error('invalidThresholds');return [...new Set(raw.map(Number))].sort((a,b)=>b-a);}
function normalizeCode(value){return String(value||'').normalize('NFKC').replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).toLowerCase().replace(/[\s-]/g,'');}
function codeSearch(company,query){const key=normalizeCode(query);return !!key&&[company.trafficCode,company.salikAccountNumber].some(value=>normalizeCode(value).includes(key));}
function matches(company,traffic='',salik=''){return normalizeCode(company.trafficCode).includes(normalizeCode(traffic))&&normalizeCode(company.salikAccountNumber).includes(normalizeCode(salik));}
function validateFiles(files){if(files.some(({type,file})=>!types.some(t=>t.id===type)||!file||file.size>10*1024*1024||file.size===0||!['image/png','image/jpeg','image/webp','application/pdf'].includes(file.type))||new Set(files.map(f=>f.type)).size!==files.length)throw new Error('invalidFile');}
function metadata(input,partial=false){const result={};for(const key of [...types.map(t=>t.date),...codeKeys]){if(partial&&!Object.hasOwn(input,key))continue;const value=input[key]??'';if(typeof value!=='string')throw new Error('invalidMetadata');result[key]=value.trim();if(types.some(t=>t.date===key)&&!validDate(result[key]))throw new Error('invalidDate');if(codeKeys.includes(key)&&(result[key].length>64||/[<>\u0000-\u001f]/.test(result[key])))throw new Error('invalidMetadata');}return result;}
function createService({state,actor,persist=()=>true,today=dubaiToday,now=()=>new Date().toISOString(),validateLocation=()=>{throw new Error('invalidMetadata');}}){
 const files=new Map(),events=[];
 const current=()=>actor?.();
 const commit=()=>{try{return persist()===true;}catch{return false;}};
 function has(permission){const u=current();return u?.status==='Active'&&(u.roleId==='owner'||u.permissions?.includes(permission));}
 // Legacy role rights are bounded by membership. Explicit work grants are
 // evaluated only for their named company, never as global role permissions.
 function member(id){
  const u=current();
  return u?.status==='Active'&&(u.roleId==='owner'||!u.companyGrants||u.companyIds?.includes(id));
 }
 function granted(id,action){
  const u=current();
  return u?.status==='Active'&&!!id&&u.companyGrants?.some(g=>g.companyId===id&&g.action===action);
 }
 function canRead(id){
  if(!id){
   if(hasOwner())return true;
   if(!current()?.companyGrants)return ['view_company','edit_company','create_company'].some(has);
   return state().companies.some(c=>canRead(c.id));
  }
  return (member(id)&&['view_company','edit_company','create_company'].some(has))||granted(id,'view_company');
 }
 function hasOwner(){const u=current();return u?.status==='Active'&&u.roleId==='owner';}
 function capability(action,id){
  const u=current();
  if(u?.status!=='Active')return false;
  if(hasOwner())return true;
  if(!id&&u.companyGrants)return state().companies.some(c=>capability(action,c.id));
  if(id&&!canRead(id))return false;
  const effect=u.companyPermissions?.[action];
  if(effect==='deny')return false;
  return (member(id)&&(effect==='allow'||has('edit_company')))||granted(id,action+'_company');
 }
 function canEdit(id){return capability('edit',id);}
 function canActivate(id){return capability('activate',id);}
 function canDeactivate(id){return capability('deactivate',id);}
 function canCreate(){
  const u=current();
  return has('create_company')||has('edit_company')||
    (u?.status==='Active'&&!!u.companyGrants?.some(g=>g.action==='create_company'));
 }
 function canManageFiles(id){
  return (member(id)&&has('edit_company')&&current()?.companyPermissions?.edit!=='deny')||
    (canRead(id)&&granted(id,'manage_company_documents'));
 }
 function canFiles(id){
  return (member(id)&&(has('edit_company')||has('view_company_documents')))||
    (canRead(id)&&(granted(id,'view_company_documents')||granted(id,'manage_company_documents')));
 }
 function company(id){const row=state().companies.find(c=>c.id===id);if(!row)throw new Error('notFound');return row;}
 function audit(action,id,fields){events.push({at:now(),actorId:current()?.id,companyId:id,action,fields:[...fields]});}
 function thresholds(){try{return alertDays(state().companyDocumentAlertDays||[60,30,7]);}catch{return [60,30,7];}}
 function attach(id,uploads){const map=files.get(id)||new Map();uploads.forEach(({type,file})=>map.set(type,file));files.set(id,map);if(uploads.length)audit('filesUpdated',id,uploads.map(f=>f.type));}
 return {
  canRead,canEdit,canActivate,canDeactivate,canCreate,canFiles,canManageFiles,canConfigure:()=>has('manage_company_document_alerts'),thresholds,
  prepare(input,uploads=[]){if(!canCreate())throw new Error('denied');const data=metadata(input);validateFiles(uploads);return {data,uploads};},
  captureNew(id,uploads){if(!canCreate())throw new Error('denied');company(id);validateFiles(uploads);attach(id,uploads);},
  update(id,input,uploads=[]){const statusOnly=Object.keys(input).every(k=>['revision','status'].includes(k))&&Object.hasOwn(input,'status')&&!uploads.length;if(!canRead(id)||(uploads.length&&!canManageFiles(id))||(!statusOnly&&!canEdit(id))||Object.hasOwn(input,'status')&&!(input.status==='Active'?canActivate(id):canDeactivate(id)))throw new Error('denied');const row=company(id),data={...metadata(input,true),...profileData(input)};if(['emirate','emirateId','areaId','region'].some(k=>Object.hasOwn(data,k))){Object.assign(data,validateLocation(data,row));}validateFiles(uploads);const original=clone(row);Object.assign(row,data);if(!commit()){Object.keys(row).forEach(k=>delete row[k]);Object.assign(row,original);throw new Error('storageFailed');}attach(id,uploads);audit('metadataUpdated',id,Object.keys(data));},
  get(id){if(!canRead(id))throw new Error('denied');return clone(company(id));},
  fileInfo(id,type){if(!canFiles(id))return null;company(id);const f=files.get(id)?.get(type);return f?{name:f.name,type:f.type,size:f.size}:null;},
  file(id,type){if(!canFiles(id))throw new Error('denied');company(id);const f=files.get(id)?.get(type);if(!f)throw new Error('noFile');audit('fileViewed',id,[type]);return f;},
  configure(value){if(!has('manage_company_document_alerts'))throw new Error('denied');const next=alertDays(value),had=Object.hasOwn(state(),'companyDocumentAlertDays'),before=state().companyDocumentAlertDays;state().companyDocumentAlertDays=next;if(!commit()){if(had)state().companyDocumentAlertDays=before;else delete state().companyDocumentAlertDays;throw new Error('storageFailed');}audit('thresholdsUpdated',null,['companyDocumentAlertDays']);},
  rows(){if(!canRead())return [];return state().companies.filter(c=>canRead(c.id)).flatMap(c=>types.map(type=>({companyId:c.id,companyName:c.englishName||c.name||c.arabicName||c.id,companyArabic:c.arabicName,type:type.id,expiry:c[type.date]||'',days:daysUntil(c[type.date],today()),trafficCode:c.trafficCode||'',salikAccountNumber:c.salikAccountNumber||''})));},
  alerts(){return this.rows().filter(r=>r.days!==null&&r.days<=thresholds()[0]).map(r=>({...r,threshold:r.days<0?'expired':r.days===0?'dueToday':[...thresholds()].sort((a,b)=>a-b).find(v=>r.days<=v)}));},
  audit(){return canRead()?events.map(clone):[];},
  clearFiles(){files.clear();}
 };
}
const words={ar:{title:'ملف الشركة والوثائق الرسمية',profile:'ملف الشركة',tradeLicense:'الرخصة التجارية',establishmentCard:'بطاقة المنشأة',labourCard:'بطاقة العمل',expiryDate:'تاريخ انتهاء الرخصة التجارية',establishmentCardExpiryDate:'تاريخ انتهاء بطاقة المنشأة',labourCardExpiryDate:'تاريخ انتهاء بطاقة العمل',trafficCode:'رقم الملف / الرمز المروري للشركة',salikAccountNumber:'رقم حساب سالك',upload:'رفع / استبدال',view:'عرض الملف',noFile:'لا يوجد ملف في هذه الجلسة',filesRestricted:'ليست لديك صلاحية عرض الوثائق',save:'حفظ التعديلات',saveData:'حفظ البيانات',created:'حُفظت بيانات الشركة في هذا المتصفح وأُضيفت إلى سجل الشركات.',general:'بيانات الشركة',profileContact:'بيانات التواصل',location:'الموقع',invalidSelection:'اختر منطقة تتبع الإمارة المختارة.',invalidEmirate:'اختر إمارة صحيحة.',storageInvalid:'تعذر قراءة مرجع المناطق المحلي؛ لم يُعتمد التغيير.',currentLocation:'الموقع المسجل حاليًا',legacyDocuments:'المستندات المسجلة سابقًا',close:'إغلاق',demo:'النسخة الحالية لا توفر تخزين ملفات محميًا: الملفات الجديدة للمعاينة في ذاكرة الجلسة فقط، وتُمسح عند الخروج أو إعادة التحميل. لا تستخدم وثائق حقيقية. التواريخ والرموز تُحفظ محليًا ضمن بيانات الشركة؛ الإشعارات الخارجية والحفظ المركزي الآمن تحتاج Backend.',optional:'جميع الوثائق الجديدة اختيارية. PNG أو JPEG أو WebP أو PDF، حتى 10 MB للملف. رفع ملف جديد يستبدل ملف الجلسة فقط؛ لا تتغير المستندات القديمة.',saved:'حُفظت بيانات الشركة محليًا. الملفات المرفقة للمعاينة في هذه الجلسة فقط.',invalidDate:'تاريخ انتهاء غير صحيح.',invalidMetadata:'تحقق من الرموز (حتى 64 حرفًا) وبيانات الوثائق.',invalidFile:'ملف غير مسموح: اختر صورة مدعومة أو PDF غير فارغ حتى 10 MB.',denied:'ليس لديك صلاحية لهذا الإجراء.',notFound:'لم تُعثر على الشركة.',storageFailed:'تعذر إتمام الحفظ والتحقق منه؛ لم نؤكد نجاح التغييرات.',filters:'تصفية الرموز الحكومية',filterTraffic:'بحث بالرمز المروري',filterSalik:'بحث برقم حساب سالك',apply:'بحث / تصفية',alerts:'تنبيهات انتهاء وثائق الشركات',alertNote:'تنبيهات محسوبة عند فتح الصفحة فقط، وليست رسائل مجدولة أو إشعارات مُرسلة. لا تظهر تنبيهات للحقول الفارغة.',thresholds:'مدد التنبيه بالأيام قبل الانتهاء',thresholdHelp:'أرقام موجبة مفصولة بفاصلة؛ مثال: 60، 30، 7. الإعداد يشمل وثائق الشركات كلها في هذا المتصفح.',saveThresholds:'حفظ المدد',invalidThresholds:'أدخل من 1 إلى 10 مدد صحيحة بين يوم و3650 يومًا.',thresholdsSaved:'حُفظت مدد التنبيه محليًا.',company:'الشركة',document:'الوثيقة',expiry:'الانتهاء',remaining:'الأيام المتبقية',threshold:'نطاق التنبيه',expired:'منتهية',dueToday:'تنتهي اليوم',none:'لا توجد تنبيهات حالية.',report:'تقرير وثائق الشركات والرموز الحكومية',empty:'غير محدد / لا ينطبق',unknownDate:'تاريخ قديم غير صالح',settingsNote:'إعداد المدد متاح للمالك أو للمخوّل بإدارة تنبيهات الوثائق.',audit:'سجل إجراءات الوثائق لهذه الجلسة',filesUpdated:'تحديث ملفات الجلسة',fileViewed:'عرض ملف',metadataUpdated:'تحديث بيانات الوثائق',thresholdsUpdated:'تعديل مدد التنبيه',actor:'المستخدم',time:'الوقت (دبي)'},en:{title:'Company file & official documents',profile:'Company file',tradeLicense:'Trade licence',establishmentCard:'Establishment card',labourCard:'Labour card',expiryDate:'Trade licence expiry date',establishmentCardExpiryDate:'Establishment card expiry date',labourCardExpiryDate:'Labour card expiry date',trafficCode:'Company traffic code',salikAccountNumber:'Salik account number',upload:'Upload / replace',view:'View file',noFile:'No file in this session',filesRestricted:'You are not authorized to view documents',save:'Save changes',saveData:'Save data',created:'Company data saved in this browser and added to the company register.',general:'Company details',profileContact:'Contact details',location:'Location',invalidSelection:'Select an area belonging to the selected emirate.',invalidEmirate:'Select a valid emirate.',storageInvalid:'Local area reference cannot be read; changes were not committed.',currentLocation:'Currently recorded location',legacyDocuments:'Previously recorded documents',close:'Close',demo:'Protected file storage is unavailable: new files are previews held in page memory only and cleared on logout or reload. Do not use real documents. Dates/codes are stored locally with the company; external notifications and secure central storage require a backend.',optional:'All new documents are optional. PNG, JPEG, WebP or PDF, up to 10 MB per file. A new file replaces only the session preview; existing documents remain unchanged.',saved:'Company metadata saved locally. Attached files are previews for this session only.',invalidDate:'Invalid expiry date.',invalidMetadata:'Check codes (up to 64 characters) and document details.',invalidFile:'Unsupported file: choose a non-empty supported image or PDF up to 10 MB.',denied:'You are not authorized for this action.',notFound:'Company not found.',storageFailed:'Could not complete and verify saving; changes were not confirmed.',filters:'Government code filters',filterTraffic:'Search traffic code',filterSalik:'Search Salik account number',apply:'Search / filter',alerts:'Company document expiry alerts',alertNote:'Calculated when the page is opened; these are not scheduled or delivered messages. Empty dates generate no alert.',thresholds:'Alert days before expiry',thresholdHelp:'Positive days separated by commas, e.g. 60, 30, 7. Settings apply to all company documents in this browser.',saveThresholds:'Save alert days',invalidThresholds:'Enter 1–10 whole-number thresholds from 1 to 3650 days.',thresholdsSaved:'Alert days saved locally.',company:'Company',document:'Document',expiry:'Expiry',remaining:'Days remaining',threshold:'Alert band',expired:'Expired',dueToday:'Expires today',none:'No current alerts.',report:'Company documents and government codes report',empty:'Not specified / not applicable',unknownDate:'Invalid legacy date',settingsNote:'Alert settings are available to the owner or an operator authorized to manage document alerts.',audit:'Document actions in this session',filesUpdated:'Session files updated',fileViewed:'File viewed',metadataUpdated:'Document metadata updated',thresholdsUpdated:'Alert thresholds updated',actor:'Actor',time:'Time (Dubai)'}};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const t=k=>words[getLocale()==='ar'?'ar':'en'][k]||k;
let service,selectedId=null,notice='',listNotice='',previewUrl,editing=false;
function getService(){if(!service)service=createService({state:()=>app.state,actor:()=>getCanonicalActor(),persist:()=>saveState(),validateLocation:(data)=>AreaReference.selected({elements:{emirate:{value:data.emirate},areaId:{value:data.areaId||''}}})});return service;}
function input(key,value='',disabled=false,prefix='profile'){return `<div><label for="cd-${prefix}-${key}">${t(key)}</label><input class="input" id="cd-${prefix}-${key}" name="${key}" type="${codeKeys.includes(key)?'text':'date'}" ${codeKeys.includes(key)?'maxlength="64"':''} value="${esc(value)}" ${disabled?'disabled':''} /></div>`;}
function fileField(type,enabled,prefix='profile'){return `<div><label for="cd-${prefix}-file-${type}">${t(type)} — ${t('upload')}</label><input id="cd-${prefix}-file-${type}" name="cd-file-${type}" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" ${enabled?'':'disabled'} /></div>`;}
// A scoped grant on an existing company never covers a newly allocated ID.
function canCreateFiles(){
 return !globalThis.ABCentral?.enabled || (getCanonicalActor()?.roleId==='owner'&&getService().canManageFiles());
}
function creationFields(){
 const allowUpload=canCreateFiles();
 return `<div class="full company-document-note"><p class="company-desc">${t('demo')}</p><p>${t('optional')}</p><div class="form-grid">${allowUpload?fileField('tradeLicense',true,'new'):''}${allowUpload?fileField('establishmentCard',true,'new'):''}${input('establishmentCardExpiryDate','',false,'new')}${allowUpload?fileField('labourCard',true,'new'):''}${input('labourCardExpiryDate','',false,'new')}${codeKeys.map(k=>input(k,'',false,'new')).join('')}</div><p id="company-doc-message" role="status" aria-live="polite"></p></div>`;}
function readFiles(form){return types.map(type=>({type:type.id,file:form.querySelector(`[name="cd-file-${type.id}"]`)?.files[0]})).filter(item=>item.file);}
function readMeta(form){return Object.fromEntries([...types.map(t=>t.date),...codeKeys].map(k=>[k,form.elements[k]?.value||'']));}
function prepareCreation(form){const result=getService().prepare(readMeta(form),readFiles(form));const {expiryDate,...data}=result.data;return {data,files:result.uploads};}
function matchesFilters(company,filters){return matches(company,filters.trafficCode||'',filters.salikAccountNumber||'');}
function filterFields(filters){return `<form class="cd-code-filters" id="cd-code-filters" aria-label="${t('filters')}"><label>${getLocale()==='ar'?'حالة الرخصة':'Licence status'}<select class="input" name="licenseStatus"><option value="all">${getLocale()==='ar'?'الكل':'All'}</option><option value="Active" ${filters.licenseStatus==='Active'?'selected':''}>${getLocale()==='ar'?'نشطة':'Active'}</option><option value="Cancelled" ${filters.licenseStatus==='Cancelled'?'selected':''}>${getLocale()==='ar'?'ملغاة':'Cancelled'}</option></select></label><div><label for="cd-filter-traffic">${t('filterTraffic')}</label><input class="input" id="cd-filter-traffic" name="trafficCode" value="${esc(filters.trafficCode||'')}" /></div><div><label for="cd-filter-salik">${t('filterSalik')}</label><input class="input" id="cd-filter-salik" name="salikAccountNumber" value="${esc(filters.salikAccountNumber||'')}" /></div><button class="ghost-btn" type="submit">${t('apply')}</button></form>`;}
function profileButton(id){return getService().canRead(id)?`<button class="ghost-btn" type="button" data-cd="profile" data-company="${esc(id)}">${t('profile')}</button>`:'';}
function licenseData(input){const d={};for(const k of ['issuingEmirate','licenseStatus','licenseCancelledOn'])if(Object.hasOwn(input,k))d[k]=String(input[k]||'');return profileData(d);}
// Only translate controlled fields. Names, identifiers and editable text stay verbatim.
function category(key,value){
 const ar=getLocale()==='ar';
 if(!value)return value;
 if(['emirate','emirateId','issuingEmirate','region'].includes(key)){
  const item=AreaReference.emirates.find(x=>[x.id,x.legacy,x.en,x.ar].includes(value));
  return item?(ar?item.ar:item.en):value;
 }
 if(key==='licenseStatus'&&ar)return value==='Active'?'نشطة':value==='Cancelled'?'ملغاة':value;
 if(key==='status' && ['Active','Inactive','Suspended'].includes(value))return localeText(value.toLowerCase());
 if(ar&&(key==='relationship'||key==='status'))return ({__proto__:null,Prospect:'محتمل',Contracted:'متعاقد',Ended:'منتهية',Suspended:'معلّقة'})[value]||value;
 if(ar&&['legalType','legalForm'].includes(key))return ({__proto__:null,'Holding Company':'شركة قابضة',LLC:'شركة ذات مسؤولية محدودة','Limited Liability Company':'شركة ذات مسؤولية محدودة'})[value]||value;
 if(['issuingAuthority','licenseAuthority'].includes(key)&&value==='Department of Economic Development'&&ar)return 'دائرة التنمية الاقتصادية';
 return value;
}
function textField(key,company,editable,label){
 const value=company[key]??'';
 return `<div><label for="cd-profile-${key}">${label}</label><input class="input" id="cd-profile-${key}" name="${key}" value="${esc(editable?value:category(key,value))}" ${editable?'':'disabled'} /></div>`;
}
function locationFields(company,editable,creating=false){
 const prefix=creating?'':'edit-',id=creating?'company-emirate':'cd-profile-emirate';
 const items=AreaReference.emirates;
 const current=items.find(x=>x.id===company.emirateId)||items.find(x=>[x.id,x.legacy,x.ar,x.en].includes(company.emirate));
 const place=category('emirate',current?.id||company.emirate);
 const area=editable?'':category('region',AreaReference.companyAreaName(company));
 const summary=[...new Set([place,area].filter(Boolean))].map(esc).join(' · ');
 const options=creating?AreaReference.emirateOptions():items.map(x=>`<option value="${esc(x.legacy)}" ${x===current?'selected':''}>${esc(category('emirate',x.id))}</option>`).join('');
 const legacy=!creating&&!current?`<option value="${esc(company.emirate)}" selected>${esc(company.emirate)}</option>`:'';
 const picker=editable?`<div><label for="${id}">${getLocale()==='ar'?'إمارة مقر الشركة':'Company location emirate'}</label><select class="input" id="${id}" name="emirate">${legacy}${options}</select></div>${AreaReference.renderFields(prefix,creating?'':AreaReference.referenceForCompany(company))}`:`<p class="full">${t('currentLocation')}: ${summary||'—'}</p>`;
 return picker+textField('street',company,editable,localeText('street'))+
  textField('address',company,editable,getLocale()==='ar'?'تفاصيل العنوان الإضافية':'Additional address details');
}
function licenseFields(company,editable){const ar=getLocale()==='ar',disabled=editable?'':'disabled';return textField('issuingAuthority',company,editable,localeText('issuingAuthority'))+`<div><label>${ar?'إمارة إصدار الرخصة':'Licence issuing emirate'}<select class="input" name="issuingEmirate" ${disabled}><option value="">—</option>${AreaReference.emirates.map(x=>`<option value="${x.id}" ${company.issuingEmirate===x.id?'selected':''}>${esc(ar?x.ar:x.en)}</option>`).join('')}</select></label></div><div><label>${ar?'حالة الرخصة':'Licence status'}<select class="input" name="licenseStatus" ${disabled}><option value="Active">${category('licenseStatus','Active')}</option><option value="Cancelled" ${company.licenseStatus==='Cancelled'?'selected':''}>${category('licenseStatus','Cancelled')}</option></select></label></div>`;}

function generalFields(company,editable){
 const groups=[['general',['arabicName','englishName','shortName']],['legalLicense',['tradeLicenseNumber','issueDate','legalType','businessActivities']],['profileContact',['phone','email','website']],['documents',['taxNumber','entityNumber','establishmentDate','responsiblePerson','notes']]];
 const labelKeys={arabicName:'companyArabicName',englishName:'companyEnglishName'};

 const fields=groups.map(([title,keys])=>`<div class="full split-title">${['general','profileContact'].includes(title)?t(title):localeText(title)}</div>${title==='legalLicense'?licenseFields(company,editable):''}${keys.map(key=>{
  const value=key==='englishName'?(company.englishName??company.name??''):(company[key]??''),id='cd-profile-'+key,disabled=editable?'':'disabled',label=localeText(labelKeys[key]||key);
  if(key==='legalType')return textField(key,company,editable,label);
  if(['notes','businessActivities'].includes(key))return `<div class="full"><label for="${id}">${label}</label><textarea class="input" id="${id}" name="${key}" ${disabled}>${esc(value)}</textarea></div>`;
  return `<div><label for="${id}">${label}</label><input class="input" id="${id}" name="${key}" type="${profileDateKeys.includes(key)?'date':'text'}" value="${esc(value)}" ${disabled} /></div>`;
 }).join('')}`).join('');
 return `<div class="form-grid">${fields}<div class="full split-title">${t('location')}</div>${locationFields(company,editable)}${company.documents?.length?`<div class="full"><h3>${t('legacyDocuments')}</h3><p>${company.documents.map(esc).join(', ')}</p></div>`:''}</div>`;
}
function auditDetails(detail){return `<p>${esc(({activated:localeText('enable'),deactivated:localeText('disable'),updated:t('metadataUpdated'),created:t('created')})[detail.operation]||detail.operation)}</p>${Object.entries(detail.changes).map(([key,change])=>`<div><strong>${esc(localeText(key)||t(key)||key)}</strong>: ${change.redacted?(getLocale()==='ar'?'قيمة محمية — لم تُسجل':'Protected value — not recorded'):(getLocale()==='ar'?'قبل: ':'Before: ')+esc(category(key,change.before??'—'))+(getLocale()==='ar'?'؛ بعد: ':'; After: ')+esc(category(key,change.after??'—'))}</div>`).join('')}`;}
function renderProfile(){if(!selectedId)return '';const s=getService();let company;try{company=s.get(selectedId);}catch{return '';}const editable=editing&&s.canEdit(selectedId);return `<dialog id="company-profile-drawer" class="content-panel cd-profile record-drawer" aria-labelledby="company-profile-title"><div class="section-head"><h2 id="company-profile-title">${t('title')}: ${esc(getLocale()==='ar'?(company.arabicName||company.englishName):(company.englishName||company.name))}</h2><button type="button" class="ghost-btn" data-cd="close">${t('close')}</button></div><p class="company-desc">${t('demo')}</p><div class="register-actions">${!editing&&s.canEdit(selectedId)?`<button type="button" class="secondary-btn" data-cd="edit">${getLocale()==='ar'?'تعديل':'Edit'}</button>`:''}${(company.status==='Active'?s.canDeactivate(selectedId):s.canActivate(selectedId))?`<button type="button" class="ghost-btn" data-action="toggle-company-status" data-company-id="${esc(company.id)}" data-next-status="${company.status==='Active'?'Inactive':'Active'}" ${editing?'disabled':''}>${localeText(company.status==='Active'?'disable':'enable')}</button>`:''}<span class="badge" data-company-profile-status>${esc(category('status',company.status))}</span></div><form id="cd-profile-form" data-company-revision="${company.revision||''}" data-profile-editing="${editable}">${generalFields(company,editable)}<div class="form-grid">${types.map(type=>{const file=s.fileInfo(company.id,type.id);return `<div class="cd-document"><h3>${t(type.id)}</h3>${input(type.date,company[type.date]||'',!editable)}${editable&&s.canManageFiles(selectedId)?fileField(type.id,true):''}<p>${file?esc(file.name):t(s.canFiles(selectedId)?'noFile':'filesRestricted')}</p>${file?`<button class="secondary-btn" type="button" data-cd="view" data-type="${type.id}">${t('view')}</button>`:''}</div>`;}).join('')}${codeKeys.map(k=>input(k,company[k]||'',!editable)).join('')}</div>${editable?`<div class="register-actions"><button type="submit" class="primary-btn">${t('save')}</button><button type="button" class="ghost-btn" data-cd="cancel-edit">${getLocale()==='ar'?'إلغاء':'Cancel'}</button></div>`:''}</form><p id="cd-message" role="status" aria-live="polite">${notice?esc(t(notice)):''}</p></dialog>`;}
function leave(){const form=document.getElementById('cd-profile-form');if(form?.dataset.centralBusy){const node=document.getElementById('cd-message');if(node)node.textContent=getLocale()==='ar'?'جارٍ إتمام الحفظ؛ انتظر النتيجة قبل الإغلاق أو الإلغاء.':'Saving is in progress; wait for the result before closing or cancelling.';return false;}return !editing||RecordProfile.confirmLeave(form);}
function cancelEdit(redraw=true){if(redraw&&document.getElementById('cd-profile-form')?.dataset.centralBusy){leave();return;}editing=false;notice='';if(redraw)render();}
function closeProfile(){if(!leave())return;selectedId=null;editing=false;globalThis.ABCentral?.companyClosed?.();cleanupPreview();render();}

function table(rows,report=false){return `<div class="table-wrap"><table><thead><tr>${['company','document','expiry','remaining',...(report?codeKeys:['threshold'])].map(k=>`<th>${t(k)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr><td>${esc(getLocale()==='ar'?(row.companyArabic||row.companyName):row.companyName)}</td><td>${t(row.type)}</td><td>${esc(row.expiry||t('empty'))}</td><td>${row.days===null?t(row.expiry?'unknownDate':'empty'):row.days}</td>${report?codeKeys.map(k=>`<td>${esc(row[k]||t('empty'))}</td>`).join(''):`<td>${typeof row.threshold==='number'?row.threshold:t(row.threshold)}</td>`}</tr>`).join('')||`<tr><td colspan="${report?6:5}">${t('none')}</td></tr>`}</tbody></table></div>`;}
function renderAlerts(){const s=getService();if(!s.canRead())return '';return `<div class="cd-alerts"><h2>${t('alerts')}</h2><p class="muted">${t('alertNote')}</p>${table(s.alerts())}<p>${t('settingsNote')}</p>${s.canConfigure()?`<form id="cd-thresholds"><label for="cd-days">${t('thresholds')}</label><input class="input" id="cd-days" name="days" value="${s.thresholds().join(', ')}" aria-describedby="cd-days-help" /><p id="cd-days-help">${t('thresholdHelp')}</p><button class="secondary-btn" type="submit">${t('saveThresholds')}</button><p id="cd-threshold-message" role="status"></p></form>`:`<p>${t('thresholds')}: ${s.thresholds().join(', ')}</p>`}</div>`;}
function renderReport(){const s=getService();return s.canRead()?`<div class="cd-report"><h2>${t('report')}</h2>${table(s.rows(),true)}</div>`:'';}
function cleanupPreview(){if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;}
function bind(){const s=getService();const drawer=document.getElementById('company-profile-drawer');if(drawer&&!drawer.open){FloatingRecords.open(drawer,{close:closeProfile});void FloatingRecords.related(drawer,'company',selectedId,selectedId);drawer.addEventListener('cancel',event=>{event.preventDefault();closeProfile();});} if(document.getElementById('cd-profile-form')?.elements.emirate)AreaReference.bind('cd-profile-form','edit-');const profileForm=document.getElementById('cd-profile-form');const originalValues=profileForm?Object.fromEntries([...profileForm.elements].filter(e=>e.name&&!['file','hidden'].includes(e.type)).map(e=>[e.name,e.value])):{};if(profileForm){RecordProfile.capture(profileForm);profileForm.addEventListener('input',()=>{notice='';const node=document.getElementById('cd-message');if(node)node.textContent='';});profileForm.dataset.locationDirty='';['emirate','areaId'].forEach(key=>profileForm.elements[key]?.addEventListener('change',()=>{profileForm.dataset.locationDirty='true';}));}const run=fn=>{try{fn();}catch(error){const node=document.getElementById('cd-message');if(node)node.textContent=t(error.message);}};
 document.querySelectorAll('[data-cd]').forEach(button=>button.addEventListener('click',()=>run(()=>{const action=button.dataset.cd;if(action==='profile'){s.get(button.dataset.company);selectedId=button.dataset.company;editing=false;notice='';cleanupPreview();render();document.querySelector('.cd-profile')?.scrollIntoView({block:'start'});}if(action==='close')closeProfile();if(action==='edit'&&s.canEdit(selectedId)){editing=true;notice='';render();WorkspaceUI.revealEditor('#cd-profile-form');}if(action==='cancel-edit')cancelEdit();if(action==='view'){AttachmentViewer.show([{name:button.dataset.type,load:async()=>s.file(selectedId,button.dataset.type)}]);}if(action==='close-preview'){document.getElementById('cd-preview').close();cleanupPreview();}})));
 document.getElementById('cd-preview')?.addEventListener('close',cleanupPreview);
 document.getElementById('cd-profile-form')?.addEventListener('submit',async event=>{event.preventDefault();const form=event.target,button=form.querySelector('button[type=submit]');if(button.disabled)return;button.disabled=true;notice='';document.getElementById('cd-message').textContent='';try{
 const patch={};for(const key of [...types.map(t=>t.date),...codeKeys,...profileTextKeys,...profileDateKeys,'status']){const field=form.elements[key];if(field&&field.value!==originalValues[key])patch[key]=field.value;}
 if(form.dataset.locationDirty==='true')Object.assign(patch,AreaReference.selected(form));
 const logo=form.elements.profileLogo?.files[0];if(logo){if(!logo.type.startsWith('image/')||!logo.size||logo.size>10*1024*1024)throw new Error('invalidFile');patch.logo=await readFileAsDataUrl(logo);}
 s.update(selectedId,patch,readFiles(form));editing=false;notice='saved';render();
 }catch(error){notice=error.message;const node=document.getElementById('cd-message');if(node)node.textContent=t(error.message);button.disabled=false;}});
 document.getElementById('cd-code-filters')?.addEventListener('submit',event=>{event.preventDefault();const data=new FormData(event.target);app.state.companyFilters={...app.state.companyFilters,trafficCode:String(data.get('trafficCode')||''),salikAccountNumber:String(data.get('salikAccountNumber')||''),licenseStatus:String(data.get('licenseStatus')||'all')};saveState();render();});
 document.getElementById('cd-thresholds')?.addEventListener('submit',event=>{event.preventDefault();try{s.configure(event.target.elements.days.value);render();document.getElementById('cd-threshold-message').textContent=t('thresholdsSaved');}catch(error){document.getElementById('cd-threshold-message').textContent=t(error.message);}});
}
function beginCreate(){listNotice='';document.getElementById('company-save-confirmation')?.remove();const node=document.getElementById('company-doc-message');if(node)node.textContent='';}
function renderSaveNotice(){return listNotice?`<p class="company-desc" id="company-save-confirmation" role="status" aria-live="polite">${t(listNotice)}</p>`:'';}
function logout(){selectedId=null;editing=false;notice='';listNotice='';cleanupPreview();getService().clearFiles();}
if(typeof addEventListener==='function')addEventListener('beforeunload',event=>{if(globalThis.RecordProfile?.dirty(document.getElementById('cd-profile-form'))){event.preventDefault();event.returnValue='';}});
return {canAction(action,id){
 const s=getService();
 switch(action){
  case 'view':return s.canRead(id);
  case 'create':return s.canCreate();
  case 'createFiles':return canCreateFiles();
  case 'edit':return s.canEdit(id);
  case 'activate':return s.canActivate(id);
  case 'deactivate':return s.canDeactivate(id);
  case 'files':return s.canFiles(id);
  case 'manageFiles':return s.canManageFiles(id);
  default:return false;
 }
},leave,cancelEdit,isEditing:()=>editing,updateStatus(id,status){getService().update(id,{status});},category,locationFields,licenseData,licenseFields,centralSelect(id){selectedId=id;editing=false;service=undefined;},beginCreate,escape:esc,markCreated:()=>{listNotice='created';},renderSaveNotice,types,validDate,daysUntil,alertDays,matches,codeSearch,normalizeCode,createService,creationFields,prepareCreation,captureNew:(id,files)=>getService().captureNew(id,files),filterFields,matchesFilters,profileButton,renderProfile,renderAlerts,renderReport,bind,logout,cleanupPreview,text:t};
});
