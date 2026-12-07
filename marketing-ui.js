(function(root){'use strict';
 const t=(a,b)=>getLocale()==='ar'?a:b,e=v=>CenterForms.esc(v),b=(a,label,id='')=>`<button class="secondary-btn" type="button" data-marketing="${e(a)}" data-id="${e(id)}">${e(label)}</button>`,f=(name,ar,en,type='text',options,value)=>({name,ar,en,type,options,value});
 let actor='',epoch=0,cap=null,data=null,error='',section='prospects',lastTab='prospects',search={},busy=false,focusIds=null;
 function sync(){if(actor!==ABCentral.actor?.id){actor=ABCentral.actor?.id;epoch++;cap=data=null;error='';search={};section=lastTab='prospects';busy=false;focusIds=null;filters={};showFilters=false;agent=null;agentError='';}}
 async function load(){
  sync();const n=epoch;
  try{
   const c=await CenterForms.api('marketing/capabilities');if(n!==epoch)return;cap=c;
   if(c.enabled&&c.available){
    const records=await CenterForms.api('marketing/registers');
    const [fleet,followups]=await Promise.allSettled([CenterForms.api('marketing/work-vehicles'),CenterForms.api('marketing/followups')]);
    if(n!==epoch)return;
    data={...records,vehicles:fleet.value?.rows||[],followups:followups.value?.rows||[]};
    error=[fleet,followups].some(r=>r.status==='rejected')?t('تعذر تحميل بعض السجلات. حاول التحديث.','Some registers could not be loaded. Try refreshing.'):'';
   }
  }catch(err){if(n===epoch)error=err.message;}
  if(n===epoch&&app.state.currentPage==='marketing')render();
 }
 const tabs={prospects:['العملاء المحتملون','Prospects'],opportunities:['الفرص التجارية','Commercial opportunities'],
  followups:['متابعات اليوم','Today’s follow-ups'],vehicles:['المركبات المتاحة للعمل','Vehicles available for work']};
 const management={contracts:['إدارة العقود','Manage contracts'],allocations:['توزيع الموارد','Allocate resources'],targets:['إدارة الأهداف','Manage targets']};
 const vocabulary={Bus:['باص','Bus'],Truck:['شاحنة','Truck'],Sedan:['سيارة سيدان','Sedan'],Van:['فان','Van'],passenger:['نقل الركاب','Passenger transport'],furniture:['نقل الأثاث','Furniture transport'],freight:['نقل البضائع','Freight'],other:['خدمة أخرى','Other service'],
  seeking:['مشاركة وتبحث عن عقد','Participating and seeking work'],own_contract:['لديها عقدها الخاص','Own contract'],inactive:['غير مشاركة حاليًا','Not participating'],
  unknown:['لم يُسجّل التوفر','Availability not recorded'],now:['متاحة الآن','Available now'],from:['متاحة من تاريخ','Available from'],contracted:['مرتبطة بعقد سارٍ','Under active contract'],
  new:['جديدة','New'],contacted:['تم التواصل','Contacted'],qualified:['مؤهلة','Qualified'],proposal:['عرض','Proposal'],negotiation:['تفاوض','Negotiation'],lost:['مفقودة','Lost'],
  Active:['سارٍ','Active'],Draft:['مسودة','Draft'],Expired:['منقضٍ','Expired'],Terminated:['منتهٍ','Terminated']};
 const word=value=>vocabulary[value]?t(...vocabulary[value]):value||'—';
 const serviceOptions=()=>['passenger','furniture','freight','other'].map(id=>({id,name:word(id)}));
 const time=value=>value?WorkspaceUI.dateTime(value):'—';
 const frameKey=()=> 'marketing:'+actor+':'+section;
 const canWrite=row=>cap.writableCompanies?.includes(row.companyId||row.company_id);
 const canManageContracts=()=>cap.contractCompanies?.length>0;
 let filters={},showFilters=false,agent=null,agentError='';
 const timestamp=value=>value?new Date(value+'+04:00').toISOString():undefined;
 function registerData(){
  const rowColumns=[['title',t('الاسم / العنوان','Name / title')],['companyName',t('الشركة','Company')],['state',t('الحالة','State')],['date',t('التاريخ','Date')]];
  let rows=(data?.[section]||[]).filter(r=>!focusIds||focusIds.includes(r.id));
  if(section==='vehicles'){
   rows=rows.map(r=>({...r,type:word(r.type),serviceLabel:word(r.service),participationLabel:word(r.participation),availabilityLabel:word(r.availability),
    contactTime:time(r.lastContact),nextTime:time(r.nextAt)}));
   return {rows,columns:[['customerNumber',t('ملف العميل','Customer file'),r=>r.customerId?b('customer',r.customerNumber,r.customerId):'—'],
    ['customerName',t('اسم العميل','Customer name')],['number',t('رقم المركبة','Vehicle number'),r=>b('vehicle-open',r.number,r.id)],
    ['plate',t('اللوحة','Plate')],['type',t('النوع','Type')],['serviceLabel',t('الخدمة','Service')],
    ['participationLabel',t('المشاركة','Participation')],['availabilityLabel',t('التوفر','Availability')],['availableFrom',t('متاحة من','Available from')],
    ['contactTime',t('آخر تواصل','Last contact')],['nextTime',t('المتابعة التالية','Next follow-up')]],
    filterKeys:['type','serviceLabel','participationLabel','availabilityLabel'],
    actions:r=>r.canEdit?b('vehicle-config',t('تحديث المشاركة والتوفر','Update participation and availability'),r.id):''};
  }
  if(section==='followups'){
   rows=rows.map(r=>({...r,party:t(r.partyAr,r.partyEn),due:time(r.nextAt),reason:r.reason||(r.kind==='vehicle'?t('متابعة توفر المركبة','Vehicle availability follow-up'):t('متابعة الفرصة في الموعد المحدد','Opportunity follow-up due'))}));
   return {rows,columns:[['party',t('الجهة','Organization')],['title',t('الفرصة','Opportunity')],['reason',t('سبب المتابعة','Reason')],
    ['result',t('آخر نتيجة','Last outcome')],['due',t('موعد الإجراء','Action due')]],
    filterKeys:['party'],actions:r=>r.canEdit?b(r.kind==='vehicle'?'vehicle-config':'followup',t('تسجيل النتيجة','Record outcome'),r.id):''};
  }
  rows=rows.map(r=>({...r,title:section==='prospects'?t(r.payload?.nameAr,r.payload?.nameEn):r.payload?.title||r.id,
   companyName:app.state.companies.find(c=>c.id===r.company_id)?.[getLocale()==='ar'?'arabicName':'englishName']||r.company_id,
   state:word(r.stage||r.state),date:(r.starts_on||r.created_at||'').slice(0,10)}));
  return {rows,columns:rowColumns,filterKeys:['companyName','state'],actions:r=>{
   const history=b('history',t('السجل','History'),r.id);
   if(section==='prospects')return history+(canWrite(r)&&cap.contractCompanies?.includes(r.company_id)?b('link',t('ربط بشركة متعاقدة','Link contracting company'),r.id):'');
   if(section==='opportunities')return history+b('matches',t('المركبات المطابقة','Matching vehicles'),r.id)+(canWrite(r)?b('stage',t('تغيير المرحلة','Change stage'),r.id)+(!['lost','contracted'].includes(r.stage)?b('requirements',t('الخدمة وموعد الرد','Service and response due'),r.id):''):'');
   if(section==='contracts'&&cap.contractCompanies?.includes(r.company_id))return history+b('state',t('تغيير الحالة','Change state'),r.id)+b('allocate',t('تخصيص مورد','Allocate resource'),r.id)+b('review',t('تسجيل تقييم','Record review'),r.id)+b('amend',t('ملحق العمولة','Commission amendment'),r.id)+(r.kind!=='customer'?b('service',t('خدمة مورد وفاتورة','Supplier service & invoice'),r.id):'');
   if(section==='targets')return history+b('clock',t('ساعة الأهداف','Target clock'),r.id);
   return history;
  }};
 }
 const filtered=rows=>rows.filter(r=>Object.entries(filters[section]||{}).every(([key,value])=>!value||r[key]===value));
 function matchingRows(rows){
  return rows.length?'<ul>'+rows.map(r=>'<li>'+b('vehicle-open',[r.number,r.plate,word(r.type)].filter(Boolean).join(' · '),r.id)+'</li>').join('')+'</ul>':
   '<p>'+t('لا توجد مركبة مطابقة للخدمة والفترة. تبقى الفرصة للمتابعة.','No vehicle matches the service and dates. The opportunity remains available for follow-up.')+'</p>';
 }
 function agentPanel(){
  if(section!=='followups')return '';
  return `<section class="record-section"><h3>${t('وكيل التسويق الذكي','AI Marketing Agent')}</h3>
   <p>${t('الأولوية للرد المتأخر أو المستحق اليوم، ثم تُراعى المرحلة وآخر تواصل وتوفر مركبة مطابقة. يراجع الموظف المسودة ويرسلها بنفسه.','Overdue and same-day replies rank first, with adjustments for stage, last contact and matching vehicles. Staff review and send their own drafts.')}</p>
   ${b('agent',t('عرض الأولويات','Show priorities'))}<p role="status">${e(agentError)}</p>
   ${agent?.map(row=>`<details><summary>${e(row.title)} · ${e(t(row.partyAr,row.partyEn))}</summary>
    <ul><li>${e(t('موعد الرد','Response due')+' · '+time(row.nextAt)+(row.days===null?'':row.days<0?' · '+t('متأخر','Overdue'):row.days===0?' · '+t('مستحق اليوم','Due today'):''))}</li><li>${e(t('المرحلة','Stage')+' · '+word(row.stage))}</li>
    <li>${e(t('آخر تواصل','Last contact')+' · '+time(row.lastContact))}</li><li>${e(t('المركبات المطابقة','Matching vehicles')+' · '+row.matches.length)}</li></ul>
    ${matchingRows(row.matches)}${b('draft-message',t('مسودة بالعربية والإنجليزية','Arabic and English draft'),row.id)}</details>`).join('')||
    (agent?t('لا توجد فرص مفتوحة مكلّف بها.','No open opportunities are assigned to you.'):'')}</section>`;
 }
 function renderUI(){
  sync();
  if(!cap&&!busy){busy=true;load().finally(()=>{busy=false;});}
  const ar=getLocale()==='ar';
  const head=`<header class="section-head marketing-guide-link">
   <a href="/marketing-guide.html#${ar?'ar':'en'}" target="_blank" rel="noopener">${t('؟ دليل استخدام الصفحة','? Page guide')}</a></header>`;
  if(!cap?.available||!cap.enabled)return `<section class="content-panel" id="marketing-center">${head}<p role="alert">${e(error)}</p><p>${!cap?t('جار التحميل','Loading'):!cap.available?t('بانتظار تطبيق ترحيل التسويق','Marketing migration pending'):t('التسويق معطّل','Marketing is disabled')}</p>${cap?.available&&!cap.enabled&&cap.canEnable?b('enable',t('تفعيل التسويق','Enable marketing')):error?b('refresh',t('تحديث','Refresh')):''}</section>`;
  const {rows,columns,filterKeys,actions}=registerData(),q=search[section]||'';
  const create={prospects:['إضافة عميل محتمل','Add prospect'],opportunities:['إضافة فرصة','Add opportunity'],vehicles:['إضافة مركبة من السجل','Add vehicle from register'],contracts:['إضافة عقد','Add contract'],targets:['إضافة هدف','Add target']};
  const primary=section==='allocations'&&canManageContracts()?b('enroll',t('اشتراك السائق الطوعي','Driver opt-in')):
   create[section]&&(section==='contracts'?canManageContracts():cap.writableCompanies?.length)?
       b(section==='vehicles'?'vehicle-new':'new',t(...create[section])).replace('secondary-btn','primary-btn'):'';
  return `<section class="content-panel" id="marketing-center">${head}<p role="alert">${e(error)}</p>
   <nav class="marketing-tabs" aria-label="${t('تبويبات التسويق','Marketing tabs')}">${Object.entries(tabs).map(([key,labels])=>
    b('section',t(...labels),key).replace('type="button"',`type="button" aria-current="${(tabs[section]?section:lastTab)===key?'page':'false'}"`)).join('')}</nav>
   <div class="record-action-row marketing-work-actions">${primary}
    ${Object.entries(management).filter(([key])=>key==='targets'?cap.writableCompanies?.length:canManageContracts()).map(([key,labels])=>b('section',t(...labels),key)).join('')}</div>
   ${management[section]?'<h3>'+t(...management[section])+'</h3>':''}
   <div class="record-action-row marketing-table-tools"><label>${t('بحث في السجل','Search register')}<input id="marketing-search" class="input" type="search" value="${e(q)}"></label>
    ${b('filters',t('الفلاتر','Filters'))}${b('clear-filters',t('مسح الفلاتر','Clear filters'))}
    ${b('refresh',t('تحديث','Refresh'))}${cap.canExport?b('export',t('تصدير النتائج','Export results')):''}</div>
   ${showFilters?`<div class="record-action-row">${filterKeys.map(key=>`<label>${e(columns.find(c=>c[0]===key)?.[1]||key)}
    <select class="input" data-marketing-filter="${key}"><option value="">${t('الكل','All')}</option>${[...new Set(rows.map(r=>r[key]).filter(Boolean))].map(value=>`<option ${value===filters[section]?.[key]?'selected':''}>${e(value)}</option>`).join('')}</select></label>`).join('')}</div>`:''}
   ${focusIds?b('clear-focus',t('إظهار جميع السجلات','Show all records')):''}
   ${CenterForms.table(frameKey(),filtered(rows),columns,q,actions)}
   ${agentPanel()}</section>`;
 }
 const opts=rows=>rows.map(r=>({id:r.id,name:r.name||r.fullName||r.nameEn||r.payload?.nameAr||r.payload?.title||r.englishName||r.id}));
 async function act(a,key){const row=data?.[section]?.find(r=>r.id===key),post=async(path,body,token)=>{await CenterForms.api('marketing/'+path,'POST',body,token);agent=null;await load();},open=(title,fields,save)=>CenterForms.form(title,fields,save),company=()=>f('companyId','الشركة','Company','text',opts(cap.companies.filter(co=>cap.writableCompanies?.includes(co.id))));
  if(a==='clear-focus'){focusIds=null;render();return;}if(a==='section'){focusIds=null;section=key;if(tabs[key])lastTab=key;showFilters=false;render();return;}if(a==='refresh'){await load();return;}if(a==='enable'){await post('enable',{enabled:true},crypto.randomUUID());return;}
  if(a==='filters'){showFilters=!showFilters;render();return;}
  if(a==='clear-filters'){search[section]='';filters[section]={};RegisterView.reset(frameKey());render();return;}
  if(a==='export'&&cap.canExport){
   const spec=registerData(),keys=spec.columns.map(c=>c[0]);
   const rows=RegisterView.select(frameKey(),filtered(spec.rows),keys,{query:search[section]||'',search:r=>r}).allRows;
   const cell=value=>'"'+String(value??'').replace(/^\s*[=+\-@\t\r]/,"'$&").replaceAll('"','""')+'"';
   const text=[spec.columns.map(c=>c[1]),...rows.map(r=>keys.map(k=>r[k]))].map(line=>line.map(cell).join(',')).join('\r\n');
   const url=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');
   link.href=url;link.download='marketing-'+section+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;
  }
  if(a==='customer'){await CustomerUI.open(key);return;}
  if(a==='vehicle-open'){await VehicleUI.openRegisterRecord(key);return;}
  if(a==='vehicle-new'||a==='vehicle-config'){
   const writable=data.vehicles.filter(r=>r.canEdit);
   if(!writable.length)throw Error(t('لا توجد مركبات مخوّل بتحديثها.','There are no vehicles you may update.'));
   const vehicle=writable.find(r=>r.id===key);
   const values=(name,ar,en,options)=>f(name,ar,en,'text',options.map(id=>({id,name:word(id)})),vehicle?.[name]||options[0]);
   const optional=(name,ar,en,type,value)=>({...f(name,ar,en,type,null,value),required:false});
   const local=value=>value?new Date(new Date(value).getTime()+4*3600000).toISOString().slice(0,16):'';
   open(t('مشاركة المركبة وتوفرها','Vehicle participation and availability'),[
    ...(vehicle?[]:[f('vehicleId','المركبة من السجل','Vehicle from register','text',writable.map(r=>({id:r.id,name:[r.number,r.plate,r.customerName].filter(Boolean).join(' · ')})))]),
    f('service','الخدمة','Service','text',serviceOptions(),vehicle?.service),
    values('participation','المشاركة','Participation',['seeking','own_contract','inactive']),
    {...values('availability','التوفر المسجل','Recorded availability',['now','from','contracted']),value:vehicle?.recordedAvailability==='unknown'?'now':vehicle?.recordedAvailability||'now'},
    optional('availableFrom','متاحة من تاريخ','Available from','date',vehicle?.availableFrom),
    optional('lastContact','آخر تواصل بتوقيت الإمارات','Last contact (UAE time)','datetime-local',local(vehicle?.lastContact)),
    optional('nextAt','المتابعة التالية بتوقيت الإمارات','Next follow-up (UAE time)','datetime-local',local(vehicle?.nextAt)),
    optional('followupResult','نتيجة آخر تواصل','Last contact outcome','textarea',vehicle?.followupResult)
   ],(d,k)=>{
    const {vehicleId,availableFrom,lastContact,nextAt,...rest}=d;
    if(rest.availability==='from'&&!availableFrom)throw Error(t('أدخل تاريخ التوفر.','Enter the available-from date.'));
    return post('work-vehicles/'+(vehicle?.id||vehicleId),{...rest,availableFrom:availableFrom||undefined,lastContact:timestamp(lastContact),nextAt:timestamp(nextAt)},k);
   });return;
  }
  if(a==='requirements'){
   const value=row.payload||{};
   const local=value.nextAt?new Date(new Date(value.nextAt).getTime()+4*3600000).toISOString().slice(0,16):'';
   open(t('الخدمة والفترة وموعد الرد','Service, dates and response due'),[
    {...f('service','الخدمة','Service','text',serviceOptions(),value.service),required:false},
    {...f('serviceFrom','من تاريخ','Service from','date',null,value.serviceFrom),required:false},
    {...f('serviceTo','إلى تاريخ','Service to','date',null,value.serviceTo),required:false},
    {...f('nextAt','موعد الرد بتوقيت الإمارات','Response due (UAE time)','datetime-local',null,local),required:false}
   ],(d,k)=>post('opportunities/'+key+'/requirements',{revision:row.revision,service:d.service||undefined,
    serviceFrom:d.serviceFrom||undefined,serviceTo:d.serviceTo||undefined,nextAt:timestamp(d.nextAt)},k));return;
  }
  if(a==='followup'){
   open(t('تسجيل نتيجة المتابعة','Record follow-up outcome'),[
    f('result','النتيجة','Outcome','textarea'),
    {...f('reason','سبب المتابعة التالية','Reason for next follow-up'),required:false},
    f('nextAt','الموعد التالي بتوقيت الإمارات','Next action (UAE time)','datetime-local')
   ],(d,k)=>post('opportunities/'+key+'/followup',{...d,revision:row.revision,nextAt:timestamp(d.nextAt)},k));return;
  }
  if(a==='agent'){
   agentError='';
   try{agent=(await CenterForms.api('marketing/agent')).rows;}
   catch{agent=null;agentError=t('تعذّر تحميل الاقتراحات. يمكنك متابعة العمل من السجل.','Recommendations are unavailable. You can continue using the follow-up register.');}
   render();return;
  }
  if(a==='matches'||a==='draft-message'){
   const dialog=document.createElement('dialog');dialog.dataset.centerOwned='1';dialog.className='record-form-dialog';
   if(a==='matches'){
    const result=await CenterForms.api('marketing/opportunities/'+key+'/matches');
    dialog.innerHTML='<h3>'+t('المركبات المطابقة','Matching vehicles')+'</h3>'+matchingRows(result.matches);
   }else{
    const item=agent.find(r=>r.id===key);
    if(!item)return;
    dialog.innerHTML=`<h3>${t('مسودة للموظف للمراجعة','Draft for staff review')}</h3>
     <label>العربية<textarea class="input" rows="4" dir="rtl">${e('مرحباً '+item.partyAr+'، نتابع معكم بخصوص '+item.title+'. هل يناسبكم تأكيد المتطلبات والموعد المقترح؟ شكراً لكم.')}</textarea></label>
     <label>English<textarea class="input" rows="4" dir="ltr">${e('Hello '+item.partyEn+', I am following up on '+item.title+'. Could you confirm the requirements and proposed dates? Thank you.')}</textarea></label>`;
   }
   dialog.insertAdjacentHTML('beforeend','<button type="button" class="secondary-btn" data-close>'+t('إغلاق','Close')+'</button>');
   document.body.append(dialog);FloatingRecords.open(dialog);
   dialog.querySelector('[data-close]').onclick=()=>dialog.remove();
   for(const node of dialog.querySelectorAll('[data-marketing="vehicle-open"]'))node.onclick=async()=>{await VehicleUI.openRegisterRecord(node.dataset.id);dialog.remove();};
   return;
  }
  if(a==='history'){await history(key);return;}
  if(a==='link'){const external=(await CenterForms.api('contracting-companies')).rows.filter(r=>r.companyId===row.company_id&&r.status==='Active');open(t('ربط بالشركة المتعاقدة','Link contracting company'),[f('contractingCompanyId','الشركة المتعاقدة','Contracting company','text',external.map(r=>({id:r.id,name:r.nameAr||r.nameEn})))],(d,k)=>post('prospects/'+key+'/link',{...d,revision:row.revision},k));return;}
  if(a==='stage'){open(t('تغيير مرحلة الفرصة','Change opportunity stage'),[f('stage','المرحلة','Stage','text',['new','contacted','qualified','proposal','negotiation','contracted','lost'].map(id=>({id,name:id}))),f('reason','السبب','Reason')],(d,k)=>post('opportunities/'+key+'/stage',{...d,revision:row.revision},k));return;}
  if(a==='state'){open(t('حالة العقد','Contract state'),[f('state','الحالة','State','text',['Active','Terminated','Expired'].map(id=>({id,name:id}))),f('reason','السبب','Reason')],(d,k)=>post('contracts/'+key+'/state',{...d,revision:row.revision},k));return;}
  if(a==='allocate'){const resources=await CenterForms.api('marketing/resources?companyId='+row.company_id);open(t('تخصيص مورد مع فحص التوفر والإجازات','Allocate with availability and leave checks'),[f('resource','المورد المشترك طوعياً / المركبة','Opted-in resource / vehicle','text',[...resources.employees.map(r=>({id:'employee:'+r.id,name:r.name+' · '+r.workload.hours+' '+t('ساعة موزعة / ','allocated hours / ')+r.workload.calendarServiceDays+' '+t('يوم تقويمي','calendar days')})),...resources.vehicles.map(r=>({id:'vehicle:'+r.id,name:r.name+' · '+r.workload.hours+' '+t('ساعة موزعة / ','allocated hours / ')+r.workload.calendarServiceDays+' '+t('يوم تقويمي','calendar days')}))]),f('startsAt','البداية','Start','datetime-local'),f('endsAt','النهاية','End','datetime-local'),f('reason','سبب التخصيص','Allocation reason')],(d,k)=>{const [type,id]=d.resource.split(':');return post('contracts/'+key+'/allocations',{[type==='employee'?'employeeId':'vehicleId']:id,startsAt:new Date(d.startsAt).toISOString(),endsAt:new Date(d.endsAt).toISOString(),reason:d.reason},k);});return;}
  if(a==='clock'){const clock=await CenterForms.api('marketing/targets/'+key+'/clock'),dialog=document.createElement('dialog');dialog.dataset.centerOwned='1';dialog.className='record-form-dialog';dialog.innerHTML=`<h2>${t('ساعة الأهداف السنوية','Annual target clock')} ${e(clock.year)}</h2><svg viewBox="0 0 400 400" role="img" aria-label="${e(t('الأهداف عند 12 و3 و6 و9','Targets at 12, 3, 6 and 9'))}" style="max-width:360px;width:100%"><circle cx="200" cy="200" r="165" fill="none" stroke="currentColor" stroke-width="2"/>${[[12,200,45],[3,330,195],[6,200,335],[9,70,195]].map(([hour,x,y])=>`<text x="${x}" y="${y}" text-anchor="middle" fill="currentColor">${hour}<tspan x="${x}" dy="20" font-size="12">${e(clock.clock[hour].actual)} / ${e(clock.clock[hour].target)}</tspan></text>`).join('')}</svg><p>${e(clock.currency||clock.metric)} · ${t('الساعة 12 سنوي، 3 ربع أول، 6 نصف سنوي، 9 ربع ثالث','12 annual, 3 Q1, 6 half-year, 9 Q3')}</p>${CenterForms.table('marketing-clock:'+key,clock.months,[['month',t('الشهر','Month')],['target',t('الهدف','Target')],['actual',t('الفعلي','Actual')]],'',r=>`<button type="button" data-month="${r.month}">${t('فتح السجلات','Open records')}</button>`,{target:'number',actual:'number'})}<button type="button" data-close>${t('إغلاق','Close')}</button>`;document.body.append(dialog);FloatingRecords.open(dialog);dialog.querySelector('[data-close]').onclick=()=>dialog.remove();dialog.querySelectorAll('[data-month]').forEach(node=>node.onclick=()=>{focusIds=clock.months.find(r=>r.month===Number(node.dataset.month)).recordIds;section=clock.metric==='opportunities'?'opportunities':'contracts';dialog.remove();render();});return;}
  if(a==='review'){const drivers=(data.allocations||[]).filter(r=>r.contract_id===key&&r.employee_id);open(t('تقييم دوري بمعايير صريحة — دون أوزان مفترضة','Periodic explicit criteria — no inferred weights'),[{...f('employeeId','السائق المحدد (اختياري؛ وإلا تقييم العقد)','Specific driver (optional; otherwise contract review)','text',[...new Map(drivers.map(r=>[r.employee_id,{id:r.employee_id,name:r.employee_id}])).values()]),required:false},f('cycleOn','تاريخ التقييم','Review date','date'),...['timeliness','commitment','service','complaints'].map(name=>f(name,name,name,'number')),f('reason','ملاحظات التقييم','Review notes')],(d,k)=>{if(!d.employeeId)delete d.employeeId;return post('contracts/'+key+'/reviews',{...d,...Object.fromEntries(['timeliness','commitment','service','complaints'].map(n=>[n,Number(d[n])]))},k);});return;}
  if(a==='amend'){const files=(await CenterForms.api('document-center')).rows.filter(r=>r.source==='document'&&r.scanStatus==='clean'&&r.companyId===row.company_id);open(t('ملحق موثق لا يغير التخصيصات السابقة','Signed amendment preserves prior allocations'),[f('documentVersionId','المستند الموقع','Signed document','text',files.map(r=>({id:r.versionId,name:r.title||r.name}))),f('beneficiaryId','المستفيد','Beneficiary','text',opts(app.state.users.filter(u=>u.status==='Active'))),f('bps','الحصة من 10000','Share /10000','number'),f('basis','أساس العمولة','Commission basis','text',['contract_value','actual_collected'].map(id=>({id,name:id}))),f('reason','السبب','Reason')],(d,k)=>post('contracts/'+key+'/amend',{revision:row.revision,documentVersionId:d.documentVersionId,reason:d.reason,commission:{beneficiaryId:d.beneficiaryId,bps:Number(d.bps),basis:d.basis,reason:d.reason}},k));return;}
  if(a==='service'){const customers=(await CenterForms.api('central-dashboard?source=customers&companyId='+row.company_id)).sources.customers,book=await CenterForms.api('ledger/workbench?companyId='+row.company_id);open(t('سعر وتكلفة خدمة صريحان — دون دفع تلقائي','Explicit service price and cost — no automatic payment'),[f('customerId','العميل المستفيد','Customer','text',customers.map(r=>({id:r.id,name:r.name}))),f('supplierCost','تكلفة المورد','Supplier cost','number'),f('customerPrice','السعر للعميل','Customer price','number'),f('invoiceItemId','بند الفاتورة','Invoice item','text',book.finance_items.filter(x=>x.details.invoice).map(x=>({id:x.id,name:x.name_ar||x.name_en}))),f('paymentItemId','بند سند الصرف','Payment item','text',book.finance_items.filter(x=>x.details.payment).map(x=>({id:x.id,name:x.name_ar||x.name_en}))),f('issuedOn','الإصدار','Issue date','date'),f('dueOn','الاستحقاق','Due date','date'),f('description','الوصف','Description')],(d,k)=>post('contracts/'+key+'/services',{...d,sourceKey:'ui:'+k},k));return;}
  if(a==='enroll'){open(t('اشتراك سائق طوعي موثق','Documented voluntary driver opt-in'),[company(),f('employeeId','معرف الموظف من ملفه الأصلي','Employee ID from original profile'),f('active','موافقة الاشتراك','Opt in','checkbox'),{...f('consentVersionId','معرف مستند الموافقة عند التسجيل بالنيابة','Consent document ID when enrolling on behalf'),required:false}],(d,k)=>post('drivers/enroll',{...d,...(!d.consentVersionId?{consentVersionId:undefined}:{})},k));return;}
  if(a!=='new')return;
  if(section==='targets'){open(t('هدف موثق موزع على 12 شهراً','Explicit target across twelve months'),[company(),f('year','السنة','Year','number',null,String(new Date().getFullYear())),f('metric','المؤشر','Metric','text',['opportunities','contracts','contract_value'].map(id=>({id,name:id}))),{...f('currency','عملة قيمة العقود','Contract value currency','text',null,'AED'),required:false},...Array.from({length:12},(_,n)=>f('month'+(n+1),'الشهر '+(n+1),'Month '+(n+1),'number',null,'0')),f('reason','سبب اعتماد الهدف','Target reason')],(d,k)=>post('targets',{companyId:d.companyId,year:Number(d.year),metric:d.metric,...(d.metric==='contract_value'?{currency:d.currency}:{}),months:Array.from({length:12},(_,n)=>d['month'+(n+1)]),reason:d.reason},k));return;}
  if(section==='prospects')open(t('منشأة محتملة مستقلة عن الشركات الرسمية','Prospect separate from official companies'),[company(),f('nameAr','الاسم بالعربية','Arabic name'),f('nameEn','الاسم بالإنجليزية','English name'),{...f('license','رقم الرخصة إن توفر','License if known'),required:false},{...f('contactName','مسؤول التواصل','Contact name'),required:false},{...f('phone','الهاتف','Phone'),required:false},{...f('email','البريد','Email','email'),required:false},{...f('notes','ملاحظات','Notes'),required:false}],(d,k)=>post('prospects',d,k));
  if(section==='opportunities')open(t('إضافة فرصة','Create opportunity'),[f('prospectId','المنشأة المحتملة','Prospect','text',opts(data.prospects)),f('title','العنوان','Title'),f('assignedUserId','المسؤول','Assignee','text',opts(app.state.users.filter(u=>u.status==='Active'))),f('estimatedValue','القيمة التقديرية','Estimated value'),f('currency','العملة','Currency','text',null,'AED'),
  {...f('service','نوع الخدمة','Service','text',serviceOptions()),required:false},
  {...f('serviceFrom','من تاريخ','Service from','date'),required:false},
  {...f('serviceTo','إلى تاريخ','Service to','date'),required:false},
  {...f('nextAt','موعد الرد بتوقيت الإمارات','Response due (UAE time)','datetime-local'),required:false}
 ],(d,k)=>post('opportunities',{...d,service:d.service||undefined,serviceFrom:d.serviceFrom||undefined,serviceTo:d.serviceTo||undefined,nextAt:timestamp(d.nextAt)},k));
  if(section==='contracts'){const files=(await CenterForms.api('document-center')).rows.filter(r=>r.source==='document'&&r.scanStatus==='clean');open(t('عقد مع جدول دفع مستقل','Contract with independent payment schedule'),[f('prospectId','المنشأة','Prospect','text',opts(data.prospects)),f('title','العنوان','Title'),f('kind','نوع العقد','Contract kind','text',['customer','insurance','tyres','maintenance','other_supplier'].map(id=>({id,name:id}))),f('startsOn','بداية العقد','Start','date'),f('endsOn','نهاية العقد','End','date'),f('period','أساس الخدمة','Service period','text',['trip','day','month','quarter','year'].map(id=>({id,name:id}))),f('value','قيمة العقد','Contract value'),f('paymentDue','موعد الدفعة','Payment due','date'),f('currency','العملة','Currency','text',null,'AED'),f('driverService','يشمل خدمة السائق','Driver service','checkbox'),f('documentVersionId','المستند الموقع من المرفقات الحالية','Signed document from existing attachments','text',files.map(r=>({id:r.versionId,name:r.title||r.name})))],(d,k)=>{const {paymentDue,...rest}=d;return post('contracts',{...rest,paymentSchedule:[{dueOn:paymentDue,amount:d.value}],prices:[]},k);});}
 }
 const historyActions={contract_created:['إنشاء العقد','Contract created'],contract_fleet_saved:['حفظ مركبات العقد وشروط تشغيلها','Contract vehicles and operating terms saved'],contract_vehicles_added:['إضافة مركبات بملحق موقع','Vehicles added through signed amendment'],contract_vehicle_unlinked:['فك ارتباط المركبة مع حفظ تاريخها','Vehicle unlinked; history retained'],contract_document_linked:['ربط إصدار مستند موقع','Signed document version linked'],contract_state:['تغيير حالة العقد','Contract state changed'],contract_invoiced:['إصدار فاتورة مرتبطة بالعقد','Contract invoice issued'],supplier_service_created:['تسجيل خدمة مورد وفاتورتها','Supplier service and invoice recorded'],resource_allocated:['تخصيص مورد للعقد','Contract resource allocated'],commission_amended:['تعديل العمولة بملحق','Commission amended'],review_created:['تسجيل مراجعة','Review recorded'],contract_billing_prepared:['إعداد جدول فوترة للمراجعة','Billing schedule prepared for review'],contract_charge_reviewed:['مراجعة رسم إضافي','Additional charge reviewed']};
 const historyFields={state:['الحالة','State'],reason:['السبب','Reason'],title:['العنوان','Title'],value:['قيمة العقد','Contract total'],amount:['المبلغ','Amount'],currency:['العملة','Currency'],startsOn:['البداية','Start'],endsOn:['النهاية','End'],notes:['الملاحظات','Notes'],supplierCost:['تكلفة المورد','Supplier cost'],customerPrice:['سعر العميل','Customer price']};
 function historyValue(v){return ({Draft:t('مسودة','Draft'),Active:t('نشط','Active'),Terminated:t('منتهي','Terminated'),Expired:t('منقضي','Expired')})[v]||String(v??'—');}
 function historySummary(r){if(r.detailsRestricted)return t('تفاصيل مالية مقيدة بالصلاحية','Financial details restricted by permission');const parts=[];for(const [key,label] of Object.entries(historyFields)){if(r.after?.[key]===undefined)continue;const next=r.after[key],old=r.before?.[key];if(next!==null&&typeof next==='object'||/^[a-f0-9]{8}-[a-f0-9-]{27}$/i.test(String(next)))continue;parts.push(t(...label)+': '+(old!==undefined&&old!==next?historyValue(old)+' ← ':'')+historyValue(next));}if(Array.isArray(r.after?.fleetVehicles))parts.push(t('عدد المركبات: ','Vehicles: ')+r.after.fleetVehicles.length);if(Array.isArray(r.after?.vehicles))parts.push(t('المركبات المضافة: ','Vehicles added: ')+r.after.vehicles.length);if(r.after?.documentVersionId)parts.push(t('تم ربط مستند موقع مع حفظ الإصدارات السابقة','Signed document linked; previous versions retained'));if(r.after?.vehicle?.detachedAt)parts.push(t('حُفظ تاريخ الارتباط والفواتير السابقة','Assignment history and previous invoices retained'));return parts.join(' · ')||t('تم تسجيل الإجراء وحفظ تفاصيله الأصلية','Action recorded; original details retained');}
 async function history(id){const dialog=document.createElement('dialog');dialog.dataset.centerOwned='1';dialog.className='record-form-dialog contract-history-dialog';let page=0,loading=false;async function draw(){if(loading)return;loading=true;dialog.setAttribute('aria-busy','true');dialog.querySelectorAll('[data-prev],[data-next]').forEach(x=>x.disabled=true);try{const result=await CenterForms.api('marketing/history/'+id+'?page='+page),rows=result.rows.map(r=>({...r,action:historyActions[r.kind]?t(...historyActions[r.kind]):t('تحديث مسجل للعقد','Recorded contract update'),when:new Intl.DateTimeFormat(getLocale()==='ar'?'ar-AE':'en-GB',{timeZone:'Asia/Dubai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(r.createdAt)),employee:r.createdByName||t('مستخدم سابق / غير متاح','Former / unavailable user'),summary:historySummary(r)}));dialog.innerHTML=`<h2>${t('سجل إجراءات العقد','Contract activity history')}</h2><p>${t('التاريخ والوقت بتوقيت الإمارات (UTC+4). السجلات الأصلية محفوظة.','Dates and times are in UAE time (UTC+4). Original records are retained.')}</p>${CenterForms.table('marketing-history:'+id+':'+page,rows,[['action',t('الإجراء','Action')],['when',t('التاريخ والوقت','Date and time')],['employee',t('الموظف','Employee')],['summary',t('ملخص التغيير','Change summary')]])}<div class="record-action-row"><button class="secondary-btn" type="button" data-prev ${page===0?'disabled':''}>${t('السابق','Previous')}</button><button class="secondary-btn" type="button" data-next ${!result.hasMore?'disabled':''}>${t('التالي','Next')}</button><button class="secondary-btn" type="button" data-close>${t('إغلاق','Close')}</button></div><p role="alert"></p>`;RegisterView.bind(dialog,draw);dialog.querySelector('[data-prev]').onclick=async()=>{page--;await draw();};dialog.querySelector('[data-next]').onclick=async()=>{page++;await draw();};dialog.querySelector('[data-close]').onclick=()=>dialog.remove();}catch(err){let alert=dialog.querySelector('[role=alert]');if(!alert){alert=document.createElement('p');alert.setAttribute('role','alert');dialog.append(alert);}alert.textContent=err.message;dialog.querySelectorAll('[data-prev],[data-next]').forEach(x=>x.disabled=false);}finally{loading=false;dialog.removeAttribute('aria-busy');}}document.body.append(dialog);await draw();FloatingRecords.open(dialog);}

 function bind(){const host=document.getElementById('marketing-center');if(!host)return;RegisterView.bind(host,render);host.querySelector('#marketing-search')?.addEventListener('input',ev=>{search[section]=ev.target.value;const pos=ev.target.selectionStart;render();const next=document.getElementById('marketing-search');next?.focus();next?.setSelectionRange(pos,pos);});for(const filter of host.querySelectorAll('[data-marketing-filter]'))filter.onchange=()=>{(filters[section]??={})[filter.dataset.marketingFilter]=filter.value;render();};for(const node of host.querySelectorAll('[data-marketing]'))node.onclick=async()=>{node.disabled=true;try{await act(node.dataset.marketing,node.dataset.id);}catch(err){error=err.message;render();}finally{node.disabled=false;}};}
 root.MarketingUI={render:renderUI,bind,history,canEnter:()=>ABCentral?.enabled&&(getCurrentUser()?.roleId==='owner'||getCurrentUser()?.permissions?.includes('view_marketing'))};
})(globalThis);
