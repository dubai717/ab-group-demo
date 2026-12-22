(function(root){'use strict';
 const t=(a,b)=>getLocale()==='ar'?a:b,e=v=>CenterForms.esc(v),labels={contractingCompanies:['الشركات المتعاقدة','Contracting companies'],companies:['الشركات','Companies'],banks:['الحسابات البنكية','Bank accounts'],customers:['العملاء','Customers'],vehicles:['المركبات','Vehicles'],invoices:['الفواتير','Invoices'],employees:['الموظفون','Employees'],tasks:['المهام','Tasks'],marketing:['فرص التسويق','Marketing opportunities'],investments:['الاستثمارات','Investments']};
 let movementEpoch=0;let movementData=null,movementError='',userQuery='',previewUser='',previewOpen=false,previewError='';const searches={};
 let countsOpen=false,dynamicReport='',legacyMovementEpoch=0,legacyMovementData=null,legacyMovementError='',movementMonths=12,movementEmirate='',movementLicence='',movementFocus=null;
 let ownerPicker=null,centralPreviewChoice={};
 let targetCache=null;let actor='',epoch=0,data=null,error='',loading=false,company='',asUser='',source='',from='',to='',department='',widgets=Object.keys(labels),sections={charts:true,reports:true,tasks:true,shortcuts:true,alerts:true};
 function sync(){if(actor!==ABCentral.actor?.id){
 const next=ABCentral.actor?.id;
 if(ABCentral.viewAs?.ownerId===actor&&actor)ownerPicker={ownerId:actor,userQuery,previewUser,company,from,to,department};
 const restored=!ABCentral.viewAs&&ownerPicker?.ownerId===next?ownerPicker:null;
 if(!ABCentral.viewAs)ownerPicker=null;
 actor=next;targetCache=null;countsOpen=false;myWorkOpen=false;dynamicReport='';legacyMovementEpoch++;legacyMovementData=null;movementFocus=null;centralPreviewChoice={};sections={charts:true,reports:true,tasks:true,shortcuts:true,alerts:true};for(const key of Object.keys(searches))delete searches[key];epoch++;data=null;error='';loading=false;company=asUser=source=from=to=department='';widgets=Object.keys(labels);movementData=null;movementEpoch++;userQuery=restored?.userQuery||'';previewUser=restored?.previewUser||'';previewOpen=false;previewError='';if(restored)({company,from,to,department}=restored);}}
 async function load(){sync();loading=true;error='';const n=++epoch;const host=document.getElementById('central-dashboard');host?.querySelectorAll('button,input,select').forEach(b=>b.disabled=true);const spinner=setTimeout(()=>{if(n===epoch&&loading&&host?.isConnected)host.insertAdjacentHTML('afterbegin',`<p data-dashboard-loading role="status">${t('جارٍ تحميل السجلات المصرح بها…','Loading authorized records…')}</p>`);},180);try{const q=new URLSearchParams();for(const [k,v]of Object.entries({companyId:company,departmentId:department,asUserId:asUser,from,to}))if(v)q.set(k,v);if(source)q.set('source',source);const [result,targets,workPerformance]=await Promise.all([CenterForms.api('central-dashboard?'+q),(targetCache?Promise.resolve({rows:targetCache}):CenterForms.api('view-as/targets').catch(err=>{if(err.status===403||err.message==='denied')return {rows:[]};throw err;})),!asUser&&!ABCentral.viewAs?loadEmployeePerformance():null,!asUser?MyWorkUI.load({companyId:company,departmentId:department}):null]);if(n!==epoch)return;result.workPerformance=workPerformance;if(targets){targetCache=targets.rows;result.targets=targets.rows;}data=result;widgets=result.layout.widgets;sections=result.layout.sections||{charts:true,reports:true,tasks:true,shortcuts:true,alerts:true};}catch(err){if(n===epoch){error=t('تعذر تحميل لوحة التحكم. أعد المحاولة؛ لم تُعرض أعداد بديلة. ','Cannot load dashboard. Retry; no replacement counts were shown. ')+err.message;data=null;}}finally{clearTimeout(spinner);if(n===epoch){loading=false;if(app.state.currentPage==='dashboard')render();if(data?.layout.sections.charts&&data.layout.detailWidgets.includes('vehicles')&&data.counts.vehicles!=null&&!department){void loadMovements();if(dynamicReport==='movement')void loadLegacyMovements();}}}}
 const columnNames={nameAr:['الاسم بالعربية','Arabic name'],nameEn:['الاسم بالإنجليزية','English name'],companyName:['الشركة','Company'],tradeLicenseNumber:['رقم الرخصة','License number'],emirate:['الإمارة','Emirate'],status:['الحالة','Status'],number:['رقم الملف','File number'],name:['الاسم','Name'],accountName:['اسم الحساب','Account name'],bankName:['البنك','Bank'],currency:['العملة','Currency'],nationality:['الجنسية','Nationality'],type:['النوع','Type'],plate:['رقم اللوحة','Plate'],customerName:['العميل','Customer'],kind:['النوع','Kind'],dueOn:['تاريخ الاستحقاق','Due date'],amount:['المبلغ','Amount'],paid:['المحصل','Paid'],outstanding:['المتبقي','Outstanding'],title:['العنوان','Title'],jobTitle:['الوظيفة','Job title'],hiredOn:['تاريخ التعيين','Hire date'],stage:['المرحلة','Stage'],mode:['نوع الاستثمار','Investment type'],licenseNumber:['رقم الرخصة','License number'],relationship:['العلاقة التعاقدية','Relationship']};
 const fields={companies:['nameAr','nameEn','tradeLicenseNumber','emirate','status'],contractingCompanies:['nameAr','nameEn','licenseNumber','relationship','status'],banks:['companyName','bankName','accountName','currency','status'],customers:['number','name','nationality','companyName','status'],vehicles:['number','plate','type','customerName','companyName','status'],invoices:['number','companyName','dueOn','currency','amount','paid','outstanding','status'],employees:['number','name','jobTitle','companyName','hiredOn','status'],tasks:['number','title','companyName','dueOn','status'],marketing:['title','companyName','stage'],investments:['companyName','mode','currency','status']};
 function companyName(id){const co=(app.state.companies||[]).find(c=>c.id===id);return co?(getLocale()==='ar'?co.arabicName:co.englishName)||co.arabicName||co.englishName:t('شركة ضمن الصلاحيات','Authorized company');}
 function records(){return(data?.sources[source]||[]).map(row=>{const co=(app.state.companies||[]).find(c=>c.id===row.companyId),bank=source==='banks'?(app.state.bankReference||[]).find(b=>b.id===row.bankId):null;return{...row,companyName:row.companyName||(co?(getLocale()==='ar'?co.arabicName:co.englishName)||co.arabicName||co.englishName:''),...(source==='companies'?{tradeLicenseNumber:co?.tradeLicenseNumber||''}:{}),...(bank?{bankName:getLocale()==='ar'?bank.ar:bank.en}:{})};});}
 function details(){const columns=(fields[source]||[]).map(k=>[k,t(...columnNames[k])]);return `<section class="dashboard-details"><div class="section-head"><h3>${e(t(...labels[source]))}</h3><button class="secondary-btn" type="button" data-dashboard="back">${t('العودة إلى لوحة التحكم','Back to dashboard')}</button></div><form class="register-search" id="dashboard-search"><input class="input" type="search" name="q" value="${e(searches[source]||'')}" aria-label="${t('البحث المركزي','Central search')}"><button class="ghost-btn" type="submit">${t('بحث','Search')}</button></form>${CenterForms.table('dashboard-source:'+actor+':'+asUser+':'+source,records(),columns,searches[source]||'',r=>`<button type="button" class="ghost-btn" data-dashboard-record="${e(r.id)}">${t('فتح الملف','Open profile')}</button>`,{amount:'number',paid:'number',outstanding:'number',dueOn:'date',hiredOn:'date'})}</section>`;}
 function openRecord(id){
  const row=records().find(r=>r.id===id),kind=source;if(!row)throw Error('notFound');
  if(kind==='companies'||kind==='customers'||kind==='vehicles'){
   for(const entry of [...dialogs].reverse())entry.close();
   if(kind==='companies')return ABCentral.openCompany(id);
   if(kind==='customers')return CustomerUI.open(id);
   return VehicleUI.openNotification(id);
  }
  const fieldsHTML=(fields[kind]||[]).map(key=>'<dt>'+e(t(...columnNames[key]))+'</dt><dd>'+e(row[key]??'—')+'</dd>').join('');
  const d=overlay(t(...labels[kind]),'<dl>'+fieldsHTML+'</dl><button type="button" class="ghost-btn" data-original>'+t('فتح الملف في القسم الأصلي','Open profile in original module')+'</button>');
  d.querySelector('[data-original]').onclick=async()=>{
   try{
    if(kind==='companies')await ABCentral.openCompany(id);
    else if(kind==='customers')await CustomerUI.open(id);
    else if(kind==='vehicles')await VehicleUI.openNotification(id);
    else if(kind==='contractingCompanies'){app.state.currentPage='contractingCompanies';await ContractingCompaniesUI.open(id);}
    else if(kind==='banks')await ABCentral.openBank(id);
    else if(kind==='employees')await PersonnelUI.openProfile(id);
    else if(kind==='investments')await InvestorUI.open(id);
    else await RecordLinks.open(({tasks:'task',invoices:'invoice',marketing:'marketing'})[kind],id);
    for(const entry of [...dialogs].reverse())entry.close();
   }catch(err){const status=document.createElement('p');status.setAttribute('role','alert');status.textContent=err.message;d.querySelector('.ab-board-dialog-body').append(status);}
  };
 }
 async function loadMovements(){const n=++movementEpoch;movementError='';movementData=null;try{const q=new URLSearchParams({months:'36'});for(const[k,v]of Object.entries({companyId:company,from,to}))if(v)q.set(k,v);const result=await CenterForms.api('central-dashboard/vehicle-movements?'+q);if(n===movementEpoch)movementData=result;}catch(err){if(n===movementEpoch)movementError=err.message;}if(n===movementEpoch&&app.state.currentPage==='dashboard')render();}
 async function loadLegacyMovements(){const n=++legacyMovementEpoch;legacyMovementError='';legacyMovementData=null;try{const q=new URLSearchParams({months:String(movementMonths)});for(const[k,v]of Object.entries({companyId:company,licenseId:movementLicence,emirate:movementEmirate,from,to}))if(v)q.set(k,v);const result=await CenterForms.api('central-dashboard/vehicle-movements?'+q);if(n===legacyMovementEpoch)legacyMovementData=result;}catch(err){if(n===legacyMovementEpoch)legacyMovementError=err.message;}if(n===legacyMovementEpoch&&app.state.currentPage==='dashboard')render();}
 function dynamicHTML(){const options=[['',t('اختر تقريراً','Choose report')],['movement',t('دخول وخروج المركبات','Vehicle entries and exits')],...Object.entries(labels).map(([k,v])=>[k,t(...v)])].filter(([id])=>id===''||(id==='movement'?sections.charts&&data?.counts.vehicles!==null&&(!data?.layout?.detailWidgets||data.layout.detailWidgets.includes('vehicles')):widgets.includes(id)&&(!data?.layout?.detailWidgets||data.layout.detailWidgets.includes(id))&&data?.counts[id]!==null&&(id!=='tasks'||sections.tasks)));let chart='';if(dynamicReport==='movement'&&sections.charts){const r=legacyMovementData,largest=Math.max(1,...(r?.months||[]).flatMap(m=>[m.in,m.out]));chart=`<div class="register-actions"><label>${t('الفترة','Period')}<select id="movement-months" class="input"><option value="12" ${movementMonths===12?'selected':''}>12</option><option value="24" ${movementMonths===24?'selected':''}>24</option></select></label><label>${t('الإمارة','Emirate')}<select id="movement-emirate" class="input"><option value="">${t('الكل','All')}</option>${AreaReference.emirates.map(a=>`<option value="${e(a.id)}" ${movementEmirate===a.id?'selected':''}>${e(getLocale()==='ar'?a.ar:a.en)}</option>`).join('')}</select></label><label>${t('الرخصة الحالية','Current licence')}<select id="movement-licence" class="input"><option value="">${t('الكل','All')}</option>${(data?.companies||[]).map(co=>{const c=app.state.companies.find(c=>c.id===co.id);return c?.licenseId?`<option value="${e(c.licenseId)}" ${movementLicence===c.licenseId?'selected':''}>${e(co.name)} — ${e(c.tradeLicenseNumber||'')}</option>`:'';}).join('')}</select></label><button type="button" data-dashboard="movement-refresh">${t('تحديث الرسم','Refresh chart')}</button></div><p role="alert">${e(legacyMovementError)}</p>${r?.available===false?`<p>${t('مصدر أحداث المركبات غير جاهز. بقية التقارير متاحة.','Vehicle event source unavailable; other reports remain available.')}</p>`:r?`<p>${t('إجمالي الدخول','Entries')}: ${r.entered} · ${t('إجمالي الخروج','Exits')}: ${r.exited} · ${t('صافي الحركة','Net movement')}: ${r.net}</p><p>${t('الأخضر: تسجيل أو عودة إلى نشط؛ الأحمر: مغادرة نشط أو إغلاق بيع. التاريخ هو تاريخ السريان المسجل، وإلا وقت الحدث. الرخصة والإمارة حسب التسجيل الحالي.','Green: registration/reactivation; red: leaving Active or closing a sale. Recorded effective dates are used, otherwise event timestamps. Licence and emirate use current records.')}</p><div class="movement-chart" role="group" aria-label="${t('الحركة الشهرية للمركبات','Monthly vehicle movements')}">${r.months.map(m=>`<div class="movement-month"><div class="movement-bars">${['in','out'].map(d=>`<button type="button" class="movement-bar movement-${d}" data-movement="${d}" data-month="${m.month}" ${m[d]?'':'disabled'} style="--bar-height:${Math.max(3,m[d]/largest*150)}px" aria-label="${e(m.month+' '+(d==='in'?t('دخول','Entries'):t('خروج','Exits'))+' '+m[d])}"><span>${m[d]}</span></button>`).join('')}</div><small>${m.month}</small></div>`).join('')}</div>${movementFocus?CenterForms.table('movement:'+actor,r.rows.filter(x=>x.month===movementFocus.month&&x.direction===movementFocus.direction),[['fileNumber',t('رقم المركبة','Vehicle file')],['plate',t('اللوحة','Plate')],['date',t('التاريخ','Date')]],'',x=>`<button type="button" data-movement-vehicle="${e(x.vehicleId)}">${t('ملف المركبة','Vehicle profile')}</button>`,{date:'date'}):''}`:`<p>${t('جارٍ تحميل الأحداث الفعلية…','Loading recorded events…')}</p>`}`;}
 return `<section class="dashboard-dynamic record-section"><h3>${t('التقارير الديناميكية','Dynamic reports')}</h3><select id="dashboard-report" class="input">${options.map(([id,name])=>`<option value="${id}" ${dynamicReport===id?'selected':''}>${e(name)}</option>`).join('')}</select>${chart}</section>`;}
 function targetName(u){return (getLocale()==='ar'?u.nameAr||u.fullName||u.nameEn:u.nameEn||u.fullName||u.nameAr)||u.username;}
 function previewTargets(){return data.targets.filter(u=>RegisterTools.search([u.nameAr,u.nameEn,u.fullName,u.name,u.username,u.employeeNames,u.employeeNumber,u.roleId,getRoleName(u.roleId),u.departments?.map(d=>getDepartmentName(d))],userQuery));}
 function previewCount(){
  const formatter=new Intl.NumberFormat('en-US',{useGrouping:false});
  return formatter.format(previewTargets().length)+' / '+formatter.format(data.targets.length);
 }
 function previewOptions(){return previewTargets().map(u=>`<button type="button" role="option" data-preview-target="${e(u.id)}" aria-selected="${u.id===(previewUser||(ABCentral.viewAs?ABCentral.actor.id:''))}" ${u.previewable===false?'disabled':''}><strong>${e(targetName(u))}</strong><span>${e(u.employeeNumber||t('لا رقم وظيفي مرتبط','No linked employee number'))} · ${e(u.departments?.map(d=>getDepartmentName(d)).join('، ')||t('بلا قسم مرتبط','No linked department'))} · ${e(getRoleName(u.roleId))}</span></button>`).join('')||`<p role="status">${t('لا توجد أسماء مطابقة','No matching users')}</p>`;}
 function previewPicker(){const selected=data.targets.find(u=>u.id===(previewUser||(ABCentral.viewAs?ABCentral.actor.id:'')));return `<div class="preview-picker"><div id="preview-picker"><strong>${t('عرض شاشة المستخدم','View user screen')}</strong><label for="dashboard-user-search">${t('ابحث بأي جزء من الاسم أو الرقم أو القسم أو الدور','Search any part of name, number, department or role')}</label><input class="input" type="search" id="dashboard-user-search" value="${e(userQuery)}" autocomplete="off" aria-controls="dashboard-user-options"><button type="button" class="input preview-user-combobox" id="dashboard-as" role="combobox" aria-haspopup="listbox" aria-expanded="${previewOpen}" aria-controls="dashboard-user-options" title="${e(selected?targetName(selected):'')}"><span data-preview-selected>${e(selected?targetName(selected):t('اختر مستخدماً','Choose a user'))}</span><span aria-hidden="true">▾</span></button><div class="preview-user-popup" id="dashboard-user-options" role="listbox" aria-label="${t('المستخدمون المصرح بمعاينتهم','Authorized preview users')}" ${previewOpen?'':'hidden'}>${previewOptions()}</div><p data-preview-selected-details>${selected?e(targetName(selected)+' · '+(selected.employeeNumber||'—')+' · '+(selected.departments?.map(d=>getDepartmentName(d)).join('، ')||'—')+' · '+getRoleName(selected.roleId)):''}</p><p role="status" data-preview-count>${e(previewCount())}</p></div><button type="button" class="secondary-btn" data-dashboard="preview" ${!selected||selected.previewable===false?'disabled':''}>${t('معاينة شاشة الموظف','Preview employee screen')}</button><p role="alert">${e(previewError)}</p>${previewError?`<button class="secondary-btn" type="button" data-dashboard="preview-retry">${t('إعادة محاولة المعاينة','Retry preview')}</button>`:''}</div>`;}
 function bindPreview(host){const button=host.querySelector('#dashboard-as'),popup=host.querySelector('#dashboard-user-options'),input=host.querySelector('#dashboard-user-search');if(!button)return;
 const toggle=value=>{previewOpen=value;popup.hidden=!value;button.setAttribute('aria-expanded',String(value));};
 const choices=()=>[...popup.querySelectorAll('[data-preview-target]:not(:disabled)')];
 const bindChoices=()=>popup.querySelectorAll('[data-preview-target]').forEach(b=>b.onclick=()=>{previewUser=b.dataset.previewTarget;if(ABCentral.viewAs&&ownerPicker?.ownerId===ABCentral.viewAs.ownerId)Object.assign(ownerPicker,{userQuery,previewUser});previewError='';const u=data.targets.find(u=>u.id===previewUser);button.querySelector('[data-preview-selected]').textContent=targetName(u);button.title=targetName(u);host.querySelector('[data-preview-selected-details]').textContent=targetName(u)+' · '+(u.employeeNumber||'—')+' · '+(u.departments?.map(d=>getDepartmentName(d)).join('، ')||'—')+' · '+getRoleName(u.roleId);popup.querySelectorAll('[role=option]').forEach(n=>n.setAttribute('aria-selected',String(n===b)));host.querySelector('[data-dashboard=preview]').disabled=false;toggle(false);button.focus();host.querySelector('[data-dashboard=preview]').click();});
 button.onclick=()=>toggle(!previewOpen);button.onkeydown=event=>{if(['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();toggle(true);choices()[event.key==='ArrowUp'?choices().length-1:0]?.focus();}};
 popup.onkeydown=event=>{const rows=choices(),i=rows.indexOf(document.activeElement);if(event.key==='Escape'){event.preventDefault();event.stopPropagation();toggle(false);button.focus();}else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?rows.length-1:(i+(event.key==='ArrowDown'?1:-1)+rows.length)%rows.length;rows[next]?.focus();}};
 input.oninput=event=>{userQuery=event.target.value;previewUser='';popup.innerHTML=previewOptions();button.querySelector('[data-preview-selected]').textContent=t('اختر مستخدماً','Choose a user');host.querySelector('[data-preview-selected-details]').textContent='';host.querySelector('[data-preview-count]').textContent=previewCount();host.querySelector('[data-dashboard=preview]').disabled=true;toggle(true);bindChoices();};bindChoices();
 }
 document.addEventListener('pointerdown',event=>{if(previewOpen&&!event.target.closest('#preview-picker')){previewOpen=false;const p=document.getElementById('dashboard-user-options'),b=document.getElementById('dashboard-as');if(p)p.hidden=true;b?.setAttribute('aria-expanded','false');}});
 const moduleLabels={performance:['الأداء','Performance'],movement:['حركة المركبات الشهرية','Monthly vehicle movements'],financial:['الملخص المالي حسب الشركة','Financial summary by company'],debt:['أعلى الجهات مديونية','Largest debtors'],items:['أعلى البنود المستحقة','Largest outstanding items'],contracts:['العقود حسب الشركة','Contracts by company'],emirates:['الشركات حسب الإمارة','Companies by emirate'],investors:['ملخص المستثمرين حسب الشركة','Investors by company'],banks:['رصد البنوك','Bank monitoring'],summary:['ملخص السجلات','Register overview'],counts:['أعداد السجلات','Record counts'],tasks:['المهام','Tasks']};
 const moduleDefaults=Object.keys(moduleLabels).map(id=>({id,visible:id!=='counts',size:['debt','items','contracts','emirates'].includes(id)?'small':id==='banks'?'medium':'wide'}));
 const missing=()=>t('لا توجد بيانات','No data');
 const zeroPercent=()=>new Intl.NumberFormat('en-US',{style:'percent'}).format(0);
 const scoreHTML=value=>value==null?e(zeroPercent())+' <small>'+e(missing())+'</small>':e(new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:1}).format(value/10000));
 const number=value=>value==null?'—':WorkspaceUI.formatCount(value);
 const money=(value,currency)=>value==null?'—':WorkspaceUI.formatNumber(value)+(currency?' '+currency:'');
 const todayDubai=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date());
 const moduleTitle=id=>t(...moduleLabels[id]);
 const tableView=(headers,rows)=>rows.length?'<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th scope="col">'+e(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'<p>'+missing()+'</p>';
 const action=(label,id)=>'<button type="button" class="ghost-btn" data-board-action="'+e(id)+'">'+e(label)+'</button>';
 const dialogs=[];
 function overlay(title,body){
  const opener=document.activeElement,d=document.createElement('dialog');
  d.className='ab-board-dialog';d.dir=document.documentElement.dir|| (getLocale()==='ar'?'rtl':'ltr');
  const previous=dialogs.at(-1),scrollParent=previous?.querySelector('.ab-board-dialog-body');
  const scroll=scrollParent?{top:scrollParent.scrollTop,left:scrollParent.scrollLeft}:{top:window.scrollY,left:window.scrollX};
  if(previous)previous.classList.add('ab-board-underlay');
  d.innerHTML='<header><h2>'+e(title)+'</h2><button type="button" aria-label="'+t('إغلاق','Close')+'">×</button></header><div class="ab-board-dialog-body">'+body+'</div>';
  document.body.append(d);dialogs.push(d);d.querySelector('header button').onclick=()=>d.close();
  d.addEventListener('close',()=>{const index=dialogs.indexOf(d);if(index>=0)dialogs.splice(index,1);d.remove();previous?.classList.remove('ab-board-underlay');if(opener?.isConnected)opener.focus({preventScroll:true});if(scrollParent?.isConnected)scrollParent.scrollTo(scroll);else if(!previous)window.scrollTo(scroll);},{once:true});
  boardActions(d);d.showModal();return d;
 }
 function layoutFor(model){
  const saved=model.layout.modules||[];
  const layout=[...saved,...moduleDefaults.filter(item=>!saved.some(row=>row.id===item.id))];
  if(!saved.some(row=>row.id==='summary')){
   const index=layout.findIndex(row=>row.id==='summary'),[summary]=layout.splice(index,1);
   layout.splice(layout.findIndex(row=>row.id==='counts'),0,summary);
  }
  return layout;
 }
 function taskRows(model,filter){
  const rows=model.panels?.tasks||[],day=todayDubai();
  return rows.filter(row=>filter==='today'?row.dueOn===day:filter==='late'?row.dueOn&&row.dueOn<day&&!finishedTask(row):!finishedTask(row));
 }
 const finishedTask=row=>['Done','Completed','Cancelled','Closed'].includes(row.status);
 function taskTitle(title){
  const bilingual=/^(.+?)\s+\/\s+(.+?)(\s+#\d+)?$/.exec(title);
  if(!bilingual||!/[\u0600-\u06ff]/.test(bilingual[1])||!/[a-z]/i.test(bilingual[2]))return title;
  return t(bilingual[1],bilingual[2])+(bilingual[3]||'');
 }
 function actionTable(rows,readOnly){
  if(readOnly||data.actor?.roleId!=='owner')return taskTable(rows,readOnly);
  const labels=[t('رقم الطلب','Request'),t('رقم ملف العميل','Customer file'),t('الإجراء الحالي','Current action'),t('الشركة','Company'),t('تاريخ الإجراء','Action date'),t('المسؤول','Assignee'),t('السجل','History')];
  return WorkspaceUI.responsiveTable(labels,rows.map(row=>[
   e(row.requestNumber||'—'),e(row.customerFileNumber??'—'),action(taskTitle(row.title),row.requestId?'vehicle-request:'+row.requestId:'task:'+row.id),
   e(companyName(row.companyId)),e(row.actionAt?WorkspaceUI.dateTime(row.actionAt):WorkspaceUI.date(row.dueOn)),
   e((getLocale()==='en'&&row.assigneeEn)||row.assignee||'—'),row.requestId?action(t('سجل الطلب','Request history'),'request-history:'+row.requestId):'—'
  ]),'board-request-actions');
 }
 function taskTable(rows,readOnly){
  if(!rows.length)return '<p>'+missing()+'</p>';
  const labels=[t('المهمة','Task'),t('الشركة','Company'),t('رقم ملف العميل','Customer file number'),t('المسؤول','Assignee'),t('الاستحقاق','Due'),t('الحالة','Status')];
  const body=rows.map(row=>{
   const title=taskTitle(row.title);
   const cells=[readOnly?e(title):action(title,'task:'+row.id).replace('<button',row.fundingReceipt?'<button data-board-receipt':'<button'),e(companyName(row.companyId)),e(row.customerFileNumber??'—'),
    e((getLocale()==='en'&&row.assigneeEn)||row.assignee||'—'),e(WorkspaceUI.date(row.dueOn)||'—'),e(row.status==='Open'?t('مفتوحة','Open'):row.status)];
   return cells;
  });
  return WorkspaceUI.responsiveTable(labels,body,'board-task-list');
 }
 let taskFilter='today',myWorkOpen=false;
 function performance(model,readOnly){
  const scores=(model.overview?.evaluations||[]).filter(row=>row.score!==null);
  const companies=new Map();
  for(const row of scores){const list=companies.get(row.companyId)||[];list.push(row);companies.set(row.companyId,list);}
  const mean=rows=>rows.length?rows.reduce((sum,row)=>sum+row.score,0)/rows.length:null;
  const label=value=>value==null?missing():new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:1}).format(value/10000);
  const states=[...companies.values()].map(rows=>rows.every(row=>row.minimumScore!=null)?mean(rows)>=rows.reduce((sum,row)=>sum+row.minimumScore,0)/rows.length:null);
  const marketing=model.overview?.marketing;
  const completed=(model.panels?.tasks||[]).filter(r=>r.completedAt&&r.dueOn);
  const within=completed.filter(r=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date(r.completedAt))<=r.dueOn).length;
  const business=model.overview.marketingCompanies||[], hasTarget=business.length&&business.every(r=>r.target!=null), count=business.reduce((sum,r)=>sum+r.contracts.filter(c=>c.state!=='Draft').length,0),target=business.reduce((sum,r)=>sum+(r.target||0),0);
  const metrics=[
   [t('الأداء العام','Overall performance'),label(mean(scores)),'overall',t('متوسط التقييمات المسجّلة للشهر','Mean of recorded monthly reviews')],
   [t('التسويق وجلب الأعمال','Marketing and new business'),marketing?number(count)+' / '+(hasTarget?number(target):t('لا يوجد هدف محدد','No target configured')):missing(),'marketing',marketing?t('الفرص المفتوحة','Open opportunities')+' '+number(marketing.filter(r=>!['contracted','lost'].includes(r.stage)).length)+' · '+t('الهدف حسب الشركة','Target by company'):missing()],
   [t('أداء الإدارة','Management performance'),label(model.management?.eligible?model.management.onTime/model.management.eligible*10000:null),'management',t('الموافقات المتأخرة','Overdue approvals')+' '+number(model.management?.overdue)+' · '+t('المعاملات المعادة','Returned transactions')+' '+number(model.management?.returned)],
   [t('أداء الموظفين','Employee performance'),label(completed.length?within/completed.length*10000:null),'employees',t('المنجز في الموعد ÷ المنجز بمهلة مسجلة','On-time completions ÷ completions with a deadline')+' · '+t('المهام المتأخرة','Overdue tasks')+' '+number(taskRows(model,'late').length)]
  ];
  const scoresByMetric={overall:mean(scores),marketing:hasTarget&&target>0?count/target*10000:null,management:model.management?.eligible?model.management.onTime/model.management.eligible*10000:null,employees:completed.length?within/completed.length*10000:null};
  const companyStatus='<div class="ab-board-company-status"><span aria-label="'+t('الشركات الخضراء','Green companies')+'">'+number(states.filter(x=>x===true).length)+'</span><span aria-label="'+t('الشركات الحمراء','Red companies')+'">'+number(states.filter(x=>x===false).length)+'</span></div>';
  return '<div class="ab-board-metrics">'+metrics.map(([title,value,id,note])=>{
   const score=scoresByMetric[id],arc=score==null?0:Math.min(10000,Math.max(0,score))*180/10000;
   const gauge='<div class="ab-board-gauge'+(score==null?' is-empty':'')+'" style="--score:'+arc+'deg"><strong>'+e(score==null?zeroPercent():value)+'</strong></div>';
   return '<article><h3>'+(readOnly?e(title):action(title,id))+'</h3>'+gauge+(score==null?'<small class="ab-board-measure-empty">'+e(id==='marketing'&&count>0?t('لا يوجد هدف محدد','No target configured'):missing())+'</small>':'')+(id==='overall'?companyStatus:'')+'<small>'+e(note)+'</small></article>';
  }).join('')+'</div>';
 }
 const summarySections=['financial','debt','items','contracts','emirates','investors'];
 function rankedList(rows,title,nameLabel){
  if(!rows.length)return '<p>'+missing()+'</p>';
  const html=tableView([nameLabel,t('المستحق','Amount due')],rows.map(row=>{
   const name=getLocale()==='en'&&row.nameEn?row.nameEn:row.name;
   return ['<span title="'+e(name)+'">'+e(name)+'</span>',e(money(row.amount,row.currency))];
  }));
  return '<div class="ab-board-ranking" role="region" tabindex="0" aria-label="'+e(title)+'">'+html+'</div>';
 }
 async function loadEmployeePerformance(){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date());
  const period={from:from||today.slice(0,8)+'01',to:to||today};
  const params=new URLSearchParams({...period,includePerformance:'true',view:ABCentral.actor?.roleId==='owner'?'all':'own'});
  if(company)params.set('companyId',company);
  if(department)params.set('departmentId',department);
  try{
   const result=await CenterForms.api('my-work?'+params);
   return {...period,rows:result.dashboardPerformance||[],team:result.collectionTeamPerformance};
  }catch{return {...period,error:true};}
 }
 function employeeGauges(performance){
  if(!performance)return '';
  const count=new Intl.NumberFormat('en-US');
  const percent=new Intl.NumberFormat('en-US',{style:'percent'});
  const onTime=(done,total)=>t(`${count.format(done)} من ${count.format(total)} في الموعد`,`${count.format(done)} of ${count.format(total)} on time`);
  const gauge=(label,done,total,empty,detail='')=>{
   const value=total?done/total:0;
   return `<div><p>${e(label)}</p><div class="ab-board-gauge" style="--score:${Math.round(value*100)*1.8}deg">
    <strong>${total?e(percent.format(value)):'—'}</strong></div>
    ${total?(detail?`<small>${e(detail)}</small>`:''):`<small>${e(empty)}</small>`}</div>`;
  };
  const cards=(performance.rows||[]).map(row=>{
   const {tasks,collection}=row;
   const name=(getLocale()==='ar'?row.nameAr:row.nameEn)||row.nameAr||row.nameEn;
   return `<article><h3>${e(name)}</h3>
    <div>${gauge(t('إنجاز المهام المستحقة','Due tasks completed'),tasks.completed,tasks.completed+tasks.remaining,
      t('لا توجد مهام مستحقة خلال الفترة','No tasks due during the period'))}
    <small>${t('المنجزة','Completed')} ${e(number(tasks.completed))} · ${t('المتأخرة','Overdue')} ${e(number(tasks.overdue))}</small></div>
    ${collection?`<div>${gauge(t('متابعات التحصيل في الموعد','Collection appointments on time'),collection.onTime,collection.scheduled,
      t('لا توجد مواعيد متابعة خلال الفترة','No collection appointments during the period'),onTime(collection.onTime,collection.scheduled))}
     <small>${t('العملاء المستلمون','Customers received')} ${e(number(collection.received))} · ${t('محاولات التواصل','Contact attempts')} ${e(number(collection.attempts))} · ${t('ردّ العميل','Answered')} ${e(number(collection.answered))} · ${t('المواعيد الفائتة','Missed appointments')} ${e(number(collection.missed))}</small>
     <small>${t('المحصّل فعليًا','Confirmed collections')} ${collection.collected.map(amount=>e(WorkspaceUI.formatNumber(amount.amount)+' '+amount.currency)).join(' · ')||'—'}</small></div>`:''}
   </article>`;
  }).join('');
  const companies=performance.team?.companies||[];
  const names=new Map();
  for(const row of companies){
   const name=companyName(row.companyId);
   names.set(name,(names.get(name)||0)+1);
  }
  const team=companies.map(row=>{
   const name=companyName(row.companyId);
   const company=app.state.companies.find(item=>item.id===row.companyId);
   const reference=[company?.tradeLicenseNumber,row.companyId.slice(0,8)].filter(Boolean).join(' · ');
   return `<article><h3>${e(name)}${names.get(name)>1?`<small><bdi>${e(reference)}</bdi></small>`:''}</h3>
    ${gauge(t('بدء المتابعة في الموعد','Follow-ups started on time'),row.startedOnTime,row.eligible,
     t('لا توجد حالات مستحقة للمتابعة خلال الفترة','No follow-ups due during the period'),onTime(row.startedOnTime,row.eligible))}
    <small>${t('لم تبدأ المتابعة','Not started')} ${e(number(row.unstarted))} · ${t('تأخّر بدء المتابعة','Late starts pending')} ${e(number(row.lateUnstarted))}</small>
    <small>${t('المحصّل فعليًا','Confirmed collections')} ${row.collected.map(amount=>e(WorkspaceUI.formatNumber(amount.amount)+' '+amount.currency)).join(' · ')||'—'}</small>
   </article>`;
  }).join('');
  const title=ABCentral.actor?.roleId==='owner'?t('أداء الموظفين خلال الفترة','Employee performance for the period'):t('أدائي خلال الفترة','My performance for the period');
  return `<section class="ab-board-module ab-board-wide" data-employee-performance><h2>${title}</h2>
   <p>${e(performance.from)} — ${e(performance.to)}</p>
   ${performance.error?`<p role="status">${t('تعذّر تحميل مؤشرات الأداء.','Unable to load performance metrics.')}</p>`:
    cards||team?`${team?`<h3>${t('أداء فرق التحصيل','Collection team performance')}</h3><small>${t('نهاية يوم العمل المعتمدة مبدئيًا: 5 مساءً بتوقيت دبي','Provisional workday cutoff: 5 p.m. Dubai time')}</small><div class="ab-board-metrics ab-collection-companies">${team}</div>`:''}<div class="ab-board-metrics ab-collection-employees">${cards}</div>`:`<p>${t('لا توجد بيانات في هذا النطاق.','No data in this scope.')}</p>`}</section>`;
 }
 function custodyPanel(custody,individual=false){
  if(!custody)return '';
  const amount=(value,unit)=>'<bdi dir="ltr">'+e(WorkspaceUI.formatNumber(value)+' '+unit)+'</bdi>';
  const title=individual?t('عهد الموظف','Employee custody'):custody.owner?t('العهد القائمة حسب الموظف','Open custody by employee'):t('عهدتي المالية','My financial custody');
  const kind={vehicle:t('تمويل مركبة','Vehicle funding'),cash:t('تحصيل نقدي','Cash collection'),cheque:t('شيك','Cheque')};
  const actions={funding:t('استلام التمويل','Funding received'),settlement:t('تسوية جزئية','Partial settlement'),handover:t('تسليم بين موظفين','Handover'),deposit:t('إيداع مؤكّد','Confirmed deposit'),collect:t('تحصيل','Collection'),'physical-cheque':t('استلام شيك','Cheque received')};
  const groups=custody.groups.map(group=>{
   const money=value=>amount(value,group.currency);
   const name=t(group.holderAr,group.holderEn),company=t(group.companyAr,group.companyEn);
   const headers=[t('نوع العهدة','Type'),t('الشركة','Company'),t('ملف العميل / الطلب','Customer file / request'),t('الحركة الأصلية','Source'),t('المتبقي','Outstanding')];
   const rows=group.rows.map(row=>{
    const linked=row.requestNumber?t('طلب ','Request ')+row.requestNumber:row.customerFile?t('ملف ','File ')+row.customerFile:'—';
    const ref=(row.kind==='vehicle'?'':t('سند ','Receipt '))+row.reference;
    const history=(row.moves||[]).map(move=>'<li>'+e(WorkspaceUI.date(move.date))+' · '+e(actions[move.action]||t('حركة عهدة','Custody movement'))+' · '+money(move.amount)+'</li>').join('');
    const detail=(row.requestId?'<button class="ghost-btn" data-held-request="'+e(row.requestId)+'">'+t('فتح طلب التمويل','Open funding request')+'</button>':'')+'<details><summary><bdi>'+e(ref)+'</bdi></summary>'+
     '<p>'+(group.pending?t('المسلّم في انتظار التأكيد','Handed over, awaiting confirmation'):t('المستلم','Received'))+' '+money(row.original)+'<br>'+t('المسوّى','Settled')+' '+money(row.settled)+'</p>'+
     (history?'<ul>'+history+'</ul>':'')+'</details>';
    return [e(kind[row.kind]),e(company),e(linked),detail,'<strong>'+money(row.amount)+'</strong>'];
   });
   return '<details class="custody-group" '+(custody.owner?'':'open')+'><summary>'+e(name)+' · '+e(company)+' · '+(group.pending?t('بانتظار تأكيد الاستلام · خارج الإجمالي','Awaiting receipt · excluded from total'):t('عهدة مؤكدة','Confirmed custody'))+' <strong>'+money(group.amount)+'</strong></summary>'+
    WorkspaceUI.responsiveTable(headers,rows)+'</details>';
  }).join('');
  const companies=(custody.byCompany||[]).map(row=>'<div>'+e(t(row.ar,row.en))+' · '+amount(row.amount,row.currency)+'</div>').join('');
  const total=custody.totals.map(r=>'<strong>'+amount(r.amount,r.currency)+'</strong>').join('');
  return '<section class="ab-board-module custody-panel"><h2>'+title+'</h2>'+
   (groups?(individual?'':'<div class="custody-totals">'+t('الإجمالي حسب العملة','Total by currency')+total+'</div>'+companies)+'<h3>'+t('العهدة القائمة','Outstanding custody')+'</h3>'+groups:
    '<p role="status">'+t('لا توجد عهدة قائمة','No outstanding custody')+'</p>')+'</section>';
 }
 function dashboardModules(model,counts,readOnly=false){
  const overview=model.overview||{},reports=model.layout.sections.reports,charts=model.layout.sections.charts;
  const names=new Set([...model.companies.map(row=>row.id),...(overview.financial||[]).map(row=>row.companyId)].filter(id=>!model.selectedCompanyId||id===model.selectedCompanyId));
  const financial=(overview.financial||[]),byCompany=[...names].flatMap(id=>financial.some(r=>r.companyId===id)?financial.filter(r=>r.companyId===id):[{companyId:id}]);
  const columns=['amount','due','paid','overdue','outstanding'];
  const financialAmount=(row,key)=>money(row[key]??(row.companyId?overview.financialCompanies?.includes(row.companyId)?0:null:model.counts.invoices===0?0:null),row.currency);
  const companyCount=(data,id)=>number(data?(data[id]||0):null);
  const financialTotals=overview.totals?.length?overview.totals:[{}];
  const financialHTML=()=>tableView([t('الشركة','Company'),t('الحسابات البنكية','Bank accounts'),t('الموظفون','Employees'),t('إجمالي الفواتير','Invoiced'),t('المستحق للدفع','Due'),t('المحصّل','Collected'),t('المتأخرات','Overdue'),t('إجمالي المتبقي','Outstanding')],[...byCompany.map(r=>[e(companyName(r.companyId)),companyCount(overview.bankCounts,r.companyId),companyCount(overview.employeeCounts,r.companyId),...columns.map(key=>e(financialAmount(r,key)))]),...financialTotals.map((r,index)=>[e(t('إجمالي المجموعة','Group total')),index?'—':number(model.counts.banks),index?'—':number(model.counts.employees),...columns.map(key=>e(financialAmount(r,key)))])]);
  const banks=model.postedFinancial?.banks||[];
  const metricAllowed=charts;
  const bodies={performance:metricAllowed?()=>performance(model,readOnly):null,movement:charts&&model.layout.detailWidgets.includes('vehicles')&&model.counts.vehicles!=null?()=>movementPanel(readOnly?model.previewMovement:movementData,readOnly):null,
   financial:reports&&(model.counts.invoices!=null||overview.bankCounts||overview.employeeCounts)?financialHTML:null,
   debt:reports&&model.counts.invoices!=null?()=>rankedList(overview.debt||[],moduleTitle('debt'),t('الجهة','Debtor')):null,
   items:reports&&model.counts.invoices!=null?()=>rankedList(overview.items||[],moduleTitle('items'),t('البند','Item')):null,
   contracts:reports&&overview.marketing?()=>tableView([t('الشركة','Company'),t('العقود','Contracts')],(overview.marketingCompanies||[]).map(r=>[e(companyName(r.companyId)),number(r.contracts?.length)])):null,
   emirates:reports&&overview.companies?()=>{const groups={};for(const r of overview.companies)if(r.emirate)groups[r.emirate]=(groups[r.emirate]||0)+1;return tableView([t('الإمارة','Emirate'),t('الشركات','Companies')],Object.entries(groups).map(([id,n])=>{const area=AreaReference.emirates.find(a=>[a.id,a.ar,a.en,a.legacy].includes(id));return [e(area?t(area.ar,area.en):id),number(n)];}));}:null,
   investors:reports&&overview.investments?()=>tableView([t('الشركة','Company'),t('المستثمرون','Investors'),t('المبلغ المستثمر','Invested amount'),t('المركبات','Vehicles'),t('محصّل الأقساط','Installments collected'),t('محصّل الرسوم الإدارية الشهرية','Monthly Administrative Fees collected'),t('المتبقي من الأصل','Principal remaining')],[...(overview.investorCompanies||[]),...(overview.investorTotals?.length?overview.investorTotals:[{}])].map(r=>[e(r.companyId?companyName(r.companyId):t('إجمالي المجموعة','Group total')),number(r.investors),e(money(r.invested,r.currency)),number(r.vehicles),e(money(r.installments,r.currency)),e(money(r.plateFees,r.currency)),e(money(r.principal,r.currency))])):null,
   banks:banks.length?()=>readOnly?bankTable(banks,true):action(t('فتح رصد البنوك','Open bank monitoring'),'banks'):null,
   counts:()=>counts,tasks:model.layout.sections.tasks?()=>'<div class="ab-board-filters">'+(readOnly?'':[['today',t('اليوم','Today')],['late',t('متأخرة','Overdue')],['pending',t('بانتظار إجراء','Awaiting action')]].map(([id,label])=>'<button type="button" data-task-filter="'+id+'" aria-pressed="'+(id===taskFilter)+'">'+label+'</button>').join(''))+'</div><div data-board-tasks>'+taskTable(taskRows(model,taskFilter),readOnly)+'</div>'+(!readOnly&&!model.layout.securityConfigured?'<details '+(myWorkOpen?'open':'')+'><summary>'+t('مهامي وقراراتي','My tasks and decisions')+'</summary>'+MyWorkUI.html()+'</details>':''):null};
  const urgent=model.layout.sections.alerts&&(model.panels?.alerts||[]).length?'<aside class="ab-board-urgent"><h2>'+t('يتطلب إجراءً','Requires action')+'</h2>'+actionTable(model.panels.alerts,readOnly)+'</aside>':'';
  const layout=layoutFor(model),visible=id=>layout.some(row=>row.id===id&&row.visible)&&bodies[id];
  const panel=(id,content)=>'<section class="ab-board-module ab-board-summary-'+id+'" data-summary-panel="'+id+'"><h2>'+moduleTitle(id)+'</h2><div>'+content+'</div></section>';
  const summary=()=>'<div class="ab-board-summary" data-board-summary>'+
   (visible('financial')?panel('financial',bodies.financial()):'')+
   '<div class="ab-board-summary-middle">'+summarySections.slice(1,-1).filter(visible).map(id=>panel(id,bodies[id]())).join('')+'</div>'+
   (visible('investors')?panel('investors',bodies.investors()):'')+'</div>';
  const currentKeys=['companies','customers','vehicles','invoices','tasks'].filter(key=>model.layout.widgets.includes(key)&&model.counts[key]!=null);
  const current=currentKeys.length?'<section class="ab-board-module ab-board-current"><h2>'+t('الوضع الحالي','Current status')+'</h2><dl>'+currentKeys.map(key=>'<div><dt>'+e(t(...labels[key]))+'</dt><dd>'+e(number(model.counts[key]))+'</dd></div>').join('')+'</dl></section>':'';
  return urgent+current+custodyPanel(model.custody)+'<div class="ab-board-grid">'+(!readOnly&&charts?employeeGauges(model.workPerformance):'')+layout.filter(row=>row.visible&&!summarySections.includes(row.id)).map(row=>{
   if(row.id==='summary')return summarySections.some(visible)?'<div class="ab-board-wide">'+summary()+'</div>':'';
   return bodies[row.id]?'<section class="ab-board-module ab-board-'+row.size+'" data-board-module="'+row.id+'"><h2>'+moduleTitle(row.id)+'</h2><div>'+bodies[row.id]()+'</div></section>':'';
  }).join('')+'</div>';
 }
 function movementPanel(report,readOnly){
  if(!report?.available)return '<p>'+e((!readOnly&&movementError)||missing())+'</p>';
  const years=[...new Set(report.months.map(row=>row.month.slice(0,4)))].slice(-3).reverse();
  const palette=['#146447','#487a65','#976170'],colors=years.map(year=>palette[(Number(year)%palette.length+palette.length)%palette.length]),scale=Math.max(1,...report.months.flatMap(r=>[r.in,r.out]));
  return '<div class="ab-board-year">'+years.map((year,i)=>'<span style="--year:'+colors[i]+'">'+year+'</span>').join('')+'</div><div class="ab-board-chart">'+Array.from({length:12},(_,i)=>{
   const mm=String(i+1).padStart(2,'0'),label=new Intl.DateTimeFormat(getLocale(),{month:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2020,i,1)));
   return '<div class="ab-board-month"><div class="ab-board-bars">'+years.map((year,index)=>{
    const row=report.months.find(r=>r.month===year+'-'+mm);
    return '<div style="--year:'+colors[index]+'">'+['in','out'].map(dir=>row?.[dir]?'<button type="button" class="ab-board-bar '+dir+'" style="--height:'+Math.max(15,row[dir]/scale*56)+'px" aria-label="'+e(row.month+' '+(dir==='in'?t('إضافات','Additions'):t('خروج','Exits'))+' '+row[dir])+'" data-board-action="movement:'+row.month+':'+dir+'" '+(readOnly?'disabled':'')+'>'+e(number(row[dir]))+'</button>':'<span class="ab-board-bar '+dir+'"></span>').join('')+'</div>';
   }).join('')+'</div><small>'+e(label)+'</small></div>';
  }).join('')+'</div>';
 }
 const bankLabel=row=>{const bank=(app.state.bankReference||[]).find(b=>b.id===row.bankId);return bank?t(bank.ar,bank.en):row.bankName||row.name;};
 function bankTable(rows,readOnly){
  return tableView([t('الشركة','Company'),t('البنك','Bank'),t('آخر أربعة أرقام','Last four'),t('الرصيد المسجل','Recorded balance'),t('إيداعات قيد التحقق','Deposits in review'),t('المطابقة','Reconciliation'),t('آخر مطابقة','Last reconciliation')],rows.map(r=>[e(companyName(r.companyId)),readOnly?e(bankLabel(r)):action(bankLabel(r),'bank:'+r.id),e(r.lastFour||'—'),e(money(r.balance,r.currency)),((r.deposits||[]).some(item=>item.date<todayDubai())?'<strong class="ab-board-warning">':'<strong>')+e(money(r.pending,r.currency))+'</strong>',r.reconciliation?'<strong class="'+(r.reconciliation==='Approved'&&!r.unmatched?'':'ab-board-warning')+'">'+e(r.unmatched?t('بنود غير مطابقة','Unmatched lines'):r.reconciliation)+'</strong>':'—',e(r.reconciledOn||'—')]));
 }
 function boardActions(host){
  host.addEventListener('click',async event=>{
   const button=event.target.closest('[data-board-action]')||(!event.target.closest('button,input,select,a')&&event.target.closest('tr,.ab-board-metrics article')?.querySelector('[data-board-action]'));if(!button||button.disabled)return;
   button.focus({preventScroll:true});
   const [kind,id,direction]=button.dataset.boardAction.split(':');
   try {
    if(kind==='vehicle-request'){await VehicleUI.openNotification(id);return;}
    if(kind==='request-history'){
     const row=data.panels.alerts.find(r=>r.requestId===id);if(!row)return;
     const history=await CenterForms.api('vehicle-requests/'+encodeURIComponent(id)+'/action-history');
     const labels={registered:t('حفظ تسجيل المركبة','Vehicle registration saved'),registration_activated:t('اعتماد التسجيل','Registration approved'),contract_confirmed:t('إصدار الفواتير','Invoices issued')};
     overlay(t('سجل الطلب','Request history')+' #'+row.requestNumber,tableView([t('الإجراء','Action'),t('التاريخ والوقت','Date and time'),t('المنفّذ','Performed by')],history.rows.map(r=>[
      e(labels[r.kind]||WorkspaceUI.eventName(r.kind)),e(WorkspaceUI.dateTime(r.at)),e(t(r.nameAr,r.nameEn)+(r.owner?t(' (المالك)',' (Owner)'):''))
     ])));return;
    }
    if(kind==='task'){
     const row=(data.panels?.tasks||[]).find(x=>x.id===id)||(data.panels?.alerts||[]).find(x=>x.id===id);
     if(!row)return;
     const d=overlay(taskTitle(row.title),taskTable([row],true)+'<h3>'+t('سجل المهمة','Task history')+'</h3><p role="status">'+t('جار التحميل','Loading')+'</p>');
     try{const history=await CenterForms.api('personnel/tasks/'+encodeURIComponent(id)+'/history');if(!d.isConnected)return;if(history.sourceType==='vehicle_receipt'){
       await MyWorkUI.receipt(history.sourceId,d);
      }else if(history.sourceType){
       const button=document.createElement('button');
       button.className='primary-btn';
       button.textContent=t('فتح الإجراء الأصلي','Open original action');
       button.onclick=async()=>{d.close();try{await MyWorkUI.openSource({...history,id});}catch{alert(missing());}};
       d.querySelector('[role=status]').before(button);
      }
      d.querySelector('[role=status]').outerHTML=tableView([t('الحدث','Event'),t('التاريخ','Date')],(history.rows||[]).map(r=>[e(r.kind==='created'?t('إنشاء المهمة','Task created'):r.kind||r.action||r.event_type||r.event||'—'),e(WorkspaceUI.dateTime(r.createdAt||r.created_at)||'—')]));}catch{d.querySelector('[role=status]').textContent=missing();}
    }else if(kind==='overall'||kind==='employees'){
     const rows=data.overview.evaluations,ids=[...new Set([...data.companies.map(r=>r.id),...rows.map(r=>r.companyId)])].filter(id=>!company||id===company);
     overlay(t('تقييم الشركات','Company evaluations'),tableView([t('الشركة','Company'),t('التقييم','Evaluation')],ids.map(companyId=>{
      const scores=rows.filter(r=>r.companyId===companyId&&r.score!=null),score=scores.length?scores.reduce((sum,r)=>sum+r.score,0)/scores.length:null;
      return [action(companyName(companyId),'company-performance:'+companyId),scoreHTML(score)];
     })));
    }else if(kind==='company-performance'){
     overlay(t('العاملون في ','Employees at ')+companyName(id),tableView([t('الموظف','Employee'),t('الوظيفة','Job'),t('التقييم','Evaluation'),t('المستهدف / المحصّل / المتبقي','Target / collected / remaining')],data.overview.evaluations.filter(r=>r.companyId===id).map(r=>[e(r.name),e(r.jobTitle||'—'),scoreHTML(r.score),e((r.collections||[]).map(c=>[money(c.target,c.currency),money(c.actual,c.currency),money(c.remaining,c.currency)].join(' / ')).join(' · ')||'—')])));
    }else if(kind==='marketing'){
     overlay(moduleTitle('contracts'),tableView([t('الشركة','Company'),t('مؤكد','Confirmed'),t('الهدف','Target'),t('الفرص المفتوحة','Open opportunities')],(data.overview.marketingCompanies||[]).map(r=>[action(companyName(r.companyId),'marketing-company:'+r.companyId),number(r.contracts.length),r.target==null?t('لا يوجد هدف محدد','No target configured'):number(r.target),number(r.open)])));
    }else if(kind==='marketing-company'){
     const row=data.overview.marketingCompanies.find(r=>r.companyId===id);
     overlay(companyName(id),tableView([t('الفرصة','Opportunity'),t('المرحلة','Stage')],data.overview.marketing.filter(r=>r.companyId===id).map(r=>[e(r.title),e(r.stage)]))+'<h3>'+t('العقود','Contracts')+'</h3>'+tableView([t('العقد','Contract'),t('الحالة','Status')],row.contracts.map(r=>[e(r.title),e(r.state)])));
    }else if(kind==='management')overlay(t('أداء الإدارة','Management performance'),'<p>'+t('المعاملات المنجزة في الموعد ÷ المعاملات المنجزة التي لها مهلة مسجلة.','On-time transactions ÷ completed transactions with a recorded deadline.')+'</p><p>'+e(data.management?.eligible?number(data.management.onTime)+' / '+number(data.management.eligible):missing())+'</p>');
    else if(kind==='movement'){
     const rows=movementData.rows.filter(r=>r.month===id&&r.direction===direction),ids=[...new Set(rows.map(r=>r.companyId))];
     overlay(id+' · '+(direction==='in'?t('إضافات','Additions'):t('خروج','Exits')),'<div class="ab-board-company-chart">'+ids.map(companyId=>'<div style="--height:'+Math.max(18,rows.filter(r=>r.companyId===companyId).length/rows.length*140)+'px">'+action(companyName(companyId)+' · '+number(rows.filter(r=>r.companyId===companyId).length),'movement-company:'+id+':'+direction+':'+companyId)+'</div>').join('')+'</div>');
    }else if(kind==='movement-company'){
     const companyId=button.dataset.boardAction.split(':')[3];
     overlay(companyName(companyId),tableView([t('المركبة','Vehicle'),t('اللوحة','Plate'),t('التاريخ','Date')],movementData.rows.filter(r=>r.month===id&&r.direction===direction&&r.companyId===companyId).map(r=>[e(r.fileNumber),e(r.plate),e(r.date)])));
    }else if(kind==='banks'){
     const rows=data.postedFinancial.banks;
     const filter=(id,label,choices)=>'<label>'+label+'<select data-bank-filter="'+id+'"><option value="">'+t('الكل','All')+'</option>'+choices.map(([key,name])=>'<option value="'+e(key)+'">'+e(name)+'</option>').join('')+'</select></label>';
     const unique=(key,label)=>[...new Map(rows.map(row=>[key(row),label(row)]))];
     const d=overlay(moduleTitle('banks'),'<div class="ab-board-filters">'+filter('companyId',t('الشركة','Company'),unique(r=>r.companyId,r=>companyName(r.companyId)))+filter('bankId',t('البنك','Bank'),unique(r=>r.bankId,bankLabel))+filter('id',t('الحساب','Account'),unique(r=>r.id,r=>r.name))+'</div><div data-bank-table>'+bankTable(rows)+'</div>');
     d.querySelectorAll('select').forEach(sel=>sel.onchange=()=>{const filters=[...d.querySelectorAll('select')];d.querySelector('[data-bank-table]').innerHTML=bankTable(rows.filter(r=>filters.every(f=>!f.value||r[f.dataset.bankFilter]===f.value)));});
    }else if(kind==='deposit'){
     button.disabled=true;
     let deposit;
     try{deposit=await CenterForms.api('ledger/deposits/'+encodeURIComponent(id));}
     catch(error){if(host.open)throw error;return;}
     finally{button.disabled=false;}
     if(!host.open||dialogs.at(-1)!==host)return;
     overlay(t('سجل الإيداع','Deposit record'),RecordLayout.values([
      [t('مرجع الإيداع','Deposit reference'),deposit.reference||deposit.id],
      [t('تاريخ الإيداع','Deposit date'),deposit.date],
      [t('المبلغ','Amount'),money(deposit.amount,deposit.currency)],
      [t('الحالة','Status'),deposit.status==='Review'?t('قيد التحقق','Pending verification'):deposit.status],
     ]));
    }else if(kind==='bank'){
     const row=data.postedFinancial.banks.find(r=>r.id===id);
     const d=overlay(row.name,bankTable([row],true)+'<p>'+t('آخر كشف مسجّل','Latest recorded statement')+': '+e(row.statementPeriod||'—')+'</p>'+'<h3>'+t('الإيداعات قيد التحقق','Deposits pending verification')+'</h3>'+tableView([t('مرجع الإيداع','Deposit reference'),t('تاريخ الإيداع','Deposit date'),t('المبلغ','Amount')],(row.deposits||[]).map(item=>[action(item.reference||item.id,'deposit:'+item.id),e(item.date),e(money(item.amount,row.currency))]))+'<button type="button" class="ghost-btn" data-bank-original>'+t('فتح ملف الحساب','Open account record')+'</button>');
     d.querySelector('[data-bank-original]').onclick=()=>ABCentral.openBank(id);
     if(row.statementId){
      const b=document.createElement('button');b.type='button';b.className='ghost-btn';b.textContent=t('فتح كشف المطابقة','Open reconciliation statement');
      d.querySelector('.ab-board-dialog-body').append(b);
      b.onclick=async()=>{try{
       const record=await CenterForms.api('finance/statements/'+encodeURIComponent(row.statementId));
       overlay(b.textContent,tableView([t('التاريخ','Date'),t('المرجع','Reference'),t('المبلغ','Amount'),t('المطابقة','Match')],record.lines.map(line=>[e(String(line.effective_on).slice(0,10)),e(line.reference),e(money(line.amount,row.currency)),e(line.entry_id?t('مطابق','Matched'):line.explanation||t('غير مطابق','Unmatched'))])));
      }catch(error){overlay(b.textContent,'<p>'+e(error.message)+'</p>');}};
     }

    }
   }catch(error){overlay(t('تعذر فتح السجل','Could not open record'),'<p>'+e(error.message)+'</p>');}
  });
 }
 function openBoardSettings(){
  const current=layoutFor(data),items=[...current.filter(row=>!summarySections.includes(row.id)),...current.filter(row=>summarySections.includes(row.id))].map(row=>({...row}));
  const d=overlay(t('تخصيص','Customize'),'<div data-board-settings></div><footer><button type="button" data-board-save>'+t('حفظ','Save')+'</button>'+(data.canPreview?'<button type="button" data-board-preview>'+t('لوحة التحكم المركزية','Central dashboard')+'</button>':'')+'</footer><p role="alert"></p>');
  const host=d.querySelector('[data-board-settings]');
  const refresh=()=>{
   host.innerHTML=items.map((row,i)=>'<div class="ab-board-setting"><label><input type="checkbox" data-visible '+(row.visible?'checked':'')+'> '+moduleTitle(row.id)+'</label><select '+(summarySections.includes(row.id)||row.id==='summary'?'disabled ':'')+'aria-label="'+t('الحجم','Size')+'">'+[['small',t('صغير','Small')],['medium',t('متوسط','Medium')],['wide',t('كامل','Wide')]].map(([id,name])=>'<option value="'+id+'" '+(row.size===id?'selected':'')+'>'+name+'</option>').join('')+'</select><button type="button" aria-label="'+t('تحريك لأعلى','Move up')+'" '+(i===0||summarySections.includes(row.id)?'disabled':'')+'>↑</button><button type="button" aria-label="'+t('تحريك لأسفل','Move down')+'" '+(i===items.length-1||summarySections.includes(items[i+1]?.id)||summarySections.includes(row.id)?'disabled':'')+'>↓</button></div>').join('');
   [...host.children].forEach((el,i)=>{el.querySelector('input').onchange=ev=>items[i].visible=ev.target.checked;el.querySelector('select').onchange=ev=>items[i].size=ev.target.value;[...el.querySelectorAll('button')].forEach((b,n)=>b.onclick=()=>{const next=i+(n?1:-1);[items[i],items[next]]=[items[next],items[i]];refresh();});});
  };
  refresh();
  d.querySelector('[data-board-save]').onclick=async event=>{
   event.target.disabled=true;
   try{await CenterForms.api('central-dashboard/preferences','POST',{widgets,sections,modules:items},crypto.randomUUID());d.close();await load();}
   catch(error){d.querySelector('[role=alert]').textContent=error.message;event.target.disabled=false;}
  };
  d.querySelector('[data-board-preview]')?.addEventListener('click',async event=>{
   const button=event.currentTarget;
   if(button.hasAttribute('aria-busy'))return;
   button.setAttribute('aria-busy','true');
   try{const {rows}=await CenterForms.api('central-dashboard/preview-targets');if(d.open)openCentralPreview(rows);}
   catch(error){d.querySelector('[role=alert]').textContent=error.message;}
   finally{button.removeAttribute('aria-busy');}
  });
 }
 function openCentralPreview(targets){
  const options=(rows)=>rows.map(([id,label])=>'<option value="'+e(id)+'">'+e(label)+'</option>').join('');
  const d=overlay(t('لوحة التحكم المركزية','Central dashboard'),'<p class="ab-board-preview-label">'+t('وضع المعاينة','Preview mode')+'</p><div class="ab-board-filters"><label>'+t('الدور','Role')+'<select data-role>'+options([...new Set(targets.map(u=>u.roleId))].map(id=>[id,getRoleName(id)]))+'</select></label><label>'+t('بحث عن مستخدم','Search users')+'<input type="search" data-preview-search></label><label>'+t('المستخدم','User')+'<select data-user></select></label><label>'+t('الشركة','Company')+'<select data-company></select></label><label>'+t('الجهاز','Device')+'<select data-device>'+options([['desktop',t('كمبيوتر','Desktop')],['tablet',t('تابلت','Tablet')],['phone',t('هاتف','Phone')]])+'</select></label></div><div class="ab-board-preview" data-preview-board></div>');
  const role=d.querySelector('[data-role]'),user=d.querySelector('[data-user]'),co=d.querySelector('[data-company]'),screen=d.querySelector('[data-preview-board]'),device=d.querySelector('[data-device]');
  const search=d.querySelector('[data-preview-search]');
  const choice=centralPreviewChoice;
  search.value=choice.query||'';
  if([...role.options].some(option=>option.value===choice.role))role.value=choice.role;
  if(choice.device)device.value=choice.device;
  let request=0;
  device.onchange=()=>{screen.dataset.device=device.value;choice.device=device.value;};
  async function refresh(resetCompanies){
   const id=++request;screen.textContent=t('جار التحميل','Loading');
   if(!user.value){screen.textContent=missing();return;}
   const query=new URLSearchParams({asUserId:user.value});if(!resetCompanies&&co.value)query.set('companyId',co.value);
   try {
    const model=await CenterForms.api('central-dashboard?'+query);if(id!==request)return;
    if(resetCompanies){
     co.innerHTML='<option value="">'+t('الكل','All')+'</option>'+options(model.companies.map(r=>[r.id,r.name]));
     if(choice.company&&[...co.options].some(option=>option.value===choice.company)){
      co.value=choice.company;
      return refresh(false);
     }
    }
    if(model.layout.sections.charts&&model.layout.detailWidgets.includes('vehicles')&&model.counts.vehicles!=null){
     try{model.previewMovement=await CenterForms.api('central-dashboard/vehicle-movements?'+query+'&months=36');}catch{model.previewMovement=null;}
    }
    if(id===request)screen.innerHTML=dashboardModules(model,renderCounts(model,true),true);
   }catch{if(id===request)screen.textContent=t('المعاينة غير متاحة لهذا الدور أو النطاق','Preview unavailable for this role or scope');}
  }
  function filterUsers(){
   const matches=targets.filter(u=>u.roleId===role.value&&RegisterTools.search([targetName(u),u.nameAr,u.nameEn,u.username,getRoleName(u.roleId)],search.value));
   user.innerHTML=options(matches.map(u=>[u.id,targetName(u)]));
   if(matches.some(u=>u.id===choice.user))user.value=choice.user;
   else if(user.value){choice.user=user.value;choice.company='';}
   void refresh(true);
  }
  role.onchange=()=>{choice.role=role.value;filterUsers();};
  search.oninput=()=>{choice.query=search.value;filterUsers();};
  user.onchange=()=>{choice.user=user.value;choice.company='';void refresh(true);};
  co.onchange=()=>{choice.company=co.value;void refresh(false);};
  filterUsers();device.onchange();
 }
 function renderCounts(model,readOnly=false,gridClass='stats-grid'){
  return '<div class="'+gridClass+'">'+Object.entries(model.counts).filter(([key,value])=>model.layout.widgets.includes(key)&&value!==null&&(key!=='tasks'||model.layout.sections.tasks)).map(([key,value])=>'<button type="button" class="stat-card" data-dashboard="source" data-id="'+e(key)+'" '+(readOnly||!model.layout.detailWidgets.includes(key)?'disabled':'')+'><strong class="stat-label">'+e(t(...labels[key]))+'</strong><span class="stat-value">'+e(number(value))+'</span></button>').join('')+'</div>';
 }
 const assistantCommands=[
  {id:'unstarted',label:['العملاء اللي ما بدأت متابعتهم','Customers not yet followed up'],match:/ما بدأت|لم تبدأ|ما حد بدأ|not (yet )?started|not yet followed|unstarted/i},
  {id:'collections',label:['عرض المستحقات','Show outstanding collections'],match:/مستحقات|المستحقين|متابعات التحصيل|outstanding|collections due/i},
  {id:'performance',label:['عرض أداء الموظفين','Show employee performance'],match:/أداء|اداء|إنجاز|انجاز|تقييم|performance/i},
  {id:'grant',label:['تجهيز صلاحية متابعة التحصيل','Prepare collection follow-up access'],match:/(?=.*(?:صلاحي|access|permission))(?=.*(?:منح|عط|أضف|اضف|تجهيز|grant|prepare|give))(?=.*(?:تحصيل|collection))/i}
 ];
 const canUseAssistant=()=>ABCentral.actor?.roleId==='owner'&&!ABCentral.viewAs;
 function bindAssistantDictation(dialog,form,isCurrent,inputName='command'){
  const button=form.querySelector('[data-assistant-mic]');
  const status=form.querySelector('[data-assistant-voice-status]');
  const input=form.elements[inputName];
  const Recognition=root.SpeechRecognition||root.webkitSpeechRecognition;
  const startLabel=t('الإملاء الصوتي','Voice dictation');
  const unavailable=t('الإملاء الصوتي غير متاح في هذا المتصفح. يمكنك الكتابة أو استخدام ميكروفون لوحة المفاتيح.','Voice dictation is unavailable in this browser. Type your command or use your keyboard microphone.');
  let recognition=null;
  const reset=()=>{
   recognition=null;
   button.setAttribute('aria-pressed','false');
   button.querySelector('span').textContent=startLabel;
  };
  button.onclick=()=>{
   if(!isCurrent())return;
   if(!Recognition){status.textContent=unavailable;return;}
   if(recognition){
    recognition.stop();
    return;
   }
   let speech;
   try{
    speech=new Recognition();
    speech.lang=getLocale()==='ar'?'ar-AE':'en-US';
    recognition=speech;
    button.setAttribute('aria-pressed','true');
    button.querySelector('span').textContent=t('إيقاف الإملاء','Stop dictation');
    status.textContent=t('جارٍ تشغيل الميكروفون…','Starting microphone…');
    speech.onstart=()=>{
     if(isCurrent()&&recognition===speech)status.textContent=t('أسمعك الآن…','Listening…');
    };
    speech.onresult=event=>{
     if(!isCurrent()||recognition!==speech)return;
     const words=Array.from(event.results).filter(result=>result.isFinal)
      .map(result=>result[0].transcript.trim()).filter(Boolean).join(' ');
     if(!words)return;
     const original=input.value.trimEnd();
     input.value=[original,words].filter(Boolean).join(' ').slice(0,input.maxLength);
     status.textContent=t('راجع النص ثم اضغط إرسال.','Review the text, then press Send.');
    };
    speech.onerror=event=>{
     if(!isCurrent()||recognition!==speech)return;
     status.textContent=['not-allowed','service-not-allowed'].includes(event.error)
      ?t('اسمح للمتصفح باستخدام الميكروفون ثم حاول مجددًا.','Allow microphone access in your browser and try again.')
      :event.error==='no-speech'
       ?t('ما التقطت كلامًا. اضغط الميكروفون وحاول مرة ثانية.','No speech detected. Press the microphone to try again.')
       :t('تعذّر الإملاء الصوتي. جرّب مرة ثانية أو اكتب الأمر.','Voice dictation failed. Try again or type your command.');
     reset();
    };
    const initialStatus=status.textContent;
    speech.onend=()=>{
     if(recognition!==speech)return;
     if(isCurrent()&&(status.textContent===initialStatus||status.textContent===t('أسمعك الآن…','Listening…')))
      status.textContent=t('انتهى الاستماع.','Listening ended.');
     reset();
    };
    speech.start();
   }catch{
    reset();
    status.textContent=unavailable;
   }
  };
  const cancel=()=>{
   const speech=recognition;
   if(!speech)return;
   reset();
   speech.abort();
   status.textContent='';
  };
  dialog.addEventListener('close',cancel,{once:true});
  form.addEventListener('submit',cancel);
 }
 function openAssistant(){
  if(!canUseAssistant())return;
  const owner=ABCentral.actor.id,session=ABCentral.csrf;
  const dialog=overlay(t('مساعد AB','AB Assistant'),`
   <form data-assistant-command>
    <label>${t('شو تبغي تسوي؟','What would you like to do?')}
     <input class="input" name="command" maxlength="240" required>
    </label>
    <div class="record-action-row">
     <button class="secondary-btn" type="button" data-assistant-mic aria-pressed="false">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
       <rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>
      </svg>
      <span>${t('الإملاء الصوتي','Voice dictation')}</span>
     </button>
     <button class="primary-btn" type="submit">${t('إرسال','Send')}</button>
    </div>
    <p data-assistant-voice-status role="status"></p>
   </form>
   <div class="record-action-row">${assistantCommands.map(action=>`<button class="secondary-btn" type="button" data-assistant-action="${action.id}">${t(...action.label)}</button>`).join('')}</div>
   <p data-assistant-status role="status"></p><div data-assistant-result></div>`);
  const result=dialog.querySelector('[data-assistant-result]'),status=dialog.querySelector('[data-assistant-status]');
  const current=()=>dialog.open&&canUseAssistant()&&ABCentral.actor.id===owner&&ABCentral.csrf===session;
  let request=0;
  const options=(rows,name)=>'<option value="">—</option>'+rows.map(row=>'<option value="'+e(row.id)+'">'+e(name(row))+'</option>').join('');
  const employeeName=row=>(getLocale()==='ar'?row.nameAr||row.nameEn:row.nameEn||row.nameAr)||row.fullName||row.username;
  function prepareGrant(){
   const users=app.state.users.filter(user=>user.id!==owner&&user.roleId!=='owner'&&user.status==='Active');
   result.innerHTML=`<form>
    <label>${t('الموظف','Employee')}<select class="input" name="employee" required>${options(users,employeeName)}</select></label>
    <label>${t('الشركة','Company')}<select class="input" name="company" required></select></label>
    <button class="primary-btn" type="submit">${t('مراجعة صلاحية متابعة التحصيل','Review collection follow-up access')}</button>
   </form>`;
   const form=result.querySelector('form'),employee=form.elements.employee,companyField=form.elements.company;
   const updateCompanies=()=>{
    const user=users.find(row=>row.id===employee.value);
    const companies=app.state.companies.filter(row=>user?.companyIds?.includes(row.id)&&row.status==='Active');
    companyField.innerHTML=options(companies,row=>companyName(row.id));
   };
   employee.onchange=updateCompanies;
   updateCompanies();
   form.onsubmit=event=>{
    event.preventDefault();
    if(!current())return;
    if(PermissionUI.prepareCollector(employee.value,companyField.value))dialog.close();
   };
  }
  async function run(action){
   if(!current())return;
   const id=++request;
   result.replaceChildren();
   status.textContent='';
   if(action==='grant'){prepareGrant();return;}
   if(!action){status.textContent=t('اختر أحد الأوامر المتاحة أعلاه.','Choose one of the supported commands above.');return;}
   status.textContent=t('جارٍ تحميل البيانات…','Loading data…');
   try{
    if(action==='performance'){
     const performance=await loadEmployeePerformance();
     if(current()&&id===request)result.innerHTML=employeeGauges(performance);
    }else{
     const params=new URLSearchParams({bucket:'collections',view:'all'});
     if(company)params.set('companyId',company);
     if(department)params.set('departmentId',department);
     const work=await CenterForms.api('my-work?'+params);
     if(!current()||id!==request)return;
     if(!work.tasksReady)throw Error('tasksUnavailable');
     const rows=work.rows.filter(row=>row.sourceType==='collection_account'&&(action!=='unstarted'||row.state==='AwaitingAssignment'));
     result.innerHTML=rows.length?tableView([t('العميل','Customer'),t('الشركة','Company'),t('المستحق','Outstanding'),t('المسؤول','Assignee')],
      rows.map(row=>[e(row.customerName),e(companyName(row.companyId)),e(money(row.outstanding,row.currency)),
       e(row.assignee?employeeName(row.assignee):t('لم تبدأ المتابعة','Not started'))])):
      '<p>'+t('لا توجد مستحقات مطابقة.','No matching outstanding balances.')+'</p>';
    }
    if(current()&&id===request)status.textContent='';
   }catch{
    if(current()&&id===request)status.textContent=t('تعذّر تحميل البيانات. أعد المحاولة.','Could not load the data. Try again.');
   }
  }
  const commandForm=dialog.querySelector('[data-assistant-command]');
  bindAssistantDictation(dialog,commandForm,current);
  commandForm.onsubmit=event=>{
   event.preventDefault();
   const command=event.currentTarget.elements.command.value.trim();
   // Permission requests take priority over collection terms in the same sentence.
   const action=assistantCommands.find(item=>item.id==='grant'&&item.match.test(command))||assistantCommands.find(item=>item.match.test(command));
   void run(action?.id);
  };
  for(const button of dialog.querySelectorAll('[data-assistant-action]'))button.onclick=()=>void run(button.dataset.assistantAction);
 }
 function renderUI(){
  sync();if(!data&&!loading&&!error)void load();
  const select=(id,options,value)=>'<select class="input" id="'+id+'"><option value="">'+t('الكل','All')+'</option>'+options.map(o=>'<option value="'+e(o.id)+'" '+(o.id===value?'selected':'')+'>'+e(o.name)+'</option>').join('')+'</select>';
  return `<section id="central-dashboard" class="ab-board"><p role="alert">${e(error)}</p><div class="ab-board-toolbar"><label>${t('الشركة','Company')}${select('dashboard-company',data?.companies||[],company)}</label><label>${t('من','From')}<input class="input" id="dashboard-from" type="date" value="${e(from)}"></label><label>${t('إلى','To')}<input class="input" id="dashboard-to" type="date" value="${e(to)}"></label><label>${t('الإدارة','Department')}${select('dashboard-department',(data?.departments||[]).map(d=>({id:d.id,name:getDepartmentName(d)})),department)}</label><button class="secondary-btn" data-dashboard="refresh">${t('تحديث','Refresh')}</button>${data&&!ABCentral.viewAs?'<button type="button" class="primary-btn" data-dashboard="board-settings">'+t('تخصيص','Customize')+'</button>':''}</div>${loading?'<p role="status">'+t('جار التحميل','Loading')+'</p>':''}${data?.targets.length?previewPicker():''}${ABCentral.actor&&!ABCentral.viewAs&&(ABCentral.actor.roleId==='owner'||ABCentral.actor.permissions?.includes('view_reports'))?'<button type="button" class="secondary-btn" data-received-agent-reports>'+t('التقارير الدورية المستلمة','Received recurring reports')+'</button>':''}${GroupAgentsUI.available()?'<button type="button" class="primary-btn" data-group-directives>'+t('وكلاء المجموعة — التوجيهات','Group agents — Directives')+'</button><section data-group-agent-alerts></section>':''}${canUseAssistant()?'<div class="record-action-row"><button type="button" class="primary-btn" data-open-ab-assistant>'+t('مساعد AB','AB Assistant')+'</button></div>':''}${data?`${dashboardModules(data,renderCounts(data))}${layoutFor(data).some(row=>row.id==='counts'&&row.visible)?'':`<details class="stats-grid dashboard-record-counts" ${countsOpen?'open':''}><summary>${t('أعداد السجلات','Record counts')}</summary>${renderCounts(data,false,'dashboard-count-grid')}</details>`}${sections.reports?dynamicHTML():''}`:''}${data?.targets.length&&!ABCentral.viewAs?`<details class="ab-board-legacy"><summary>${t('إدارة تفضيلات العرض للمستخدمين','Manage appearance for users')}</summary><button type="button" data-dashboard="preferences">${t('إعدادات الظهور','Appearance settings')}</button>${ABCentral.actor?.roleId==='owner'?'<button type="button" data-dashboard="preview-grants">'+t('صلاحية عرض شاشة المستخدم','User-screen preview access')+'</button>':''}</details>`:''}</section>`;
 }
 function bind(){const host=document.getElementById('central-dashboard');if(!host)return;
  for(const b of host.querySelectorAll('[data-held-request]'))b.onclick=()=>VehicleUI.openNotification(b.dataset.heldRequest).catch(()=>alert(missing()));
 GroupAgentsUI.alerts();
 boardActions(host);
 host.querySelector('[data-open-ab-assistant]')?.addEventListener('click',openAssistant);
 const myWork=host.querySelector('#my-work')?.closest('details');
 myWork?.querySelector('summary')?.addEventListener('click',()=>{myWorkOpen=!myWork.open;});
 const counts=host.querySelector('.dashboard-record-counts');
 counts?.querySelector('summary')?.addEventListener('click',()=>{countsOpen=!counts.open;});
 host.querySelector('#dashboard-report')?.addEventListener('change',ev=>{
  dynamicReport=ev.target.value;movementFocus=null;
  if(dynamicReport==='movement'){void loadLegacyMovements();return;}
  if(dynamicReport)host.querySelector('[data-dashboard=source][data-id="'+dynamicReport+'"]')?.click();
  else render();
 });
 for(const [id,set] of [['movement-months',v=>movementMonths=Number(v)],['movement-emirate',v=>movementEmirate=v],['movement-licence',v=>movementLicence=v]])
  host.querySelector('#'+id)?.addEventListener('change',ev=>{set(ev.target.value);movementFocus=null;void loadLegacyMovements();});
 host.querySelectorAll('[data-movement]').forEach(button=>button.onclick=()=>{movementFocus={month:button.dataset.month,direction:button.dataset.movement};render();});
 host.querySelectorAll('[data-movement-vehicle]').forEach(button=>button.onclick=()=>VehicleUI.openNotification(button.dataset.movementVehicle));
 host.querySelectorAll('[data-task-filter]').forEach(b=>b.onclick=()=>{taskFilter=b.dataset.taskFilter;host.querySelectorAll('[data-task-filter]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));host.querySelector('[data-board-tasks]').innerHTML=taskTable(taskRows(data,taskFilter));});
 MyWorkUI.bind(host);RegisterView.bind(host,render);bindPreview(host);host.querySelector('#dashboard-search')?.addEventListener('submit',ev=>{ev.preventDefault();searches[source]=ev.target.elements.q.value;render();});for(const b of host.querySelectorAll('[data-dashboard-record]')){b.onclick=()=>openRecord(b.dataset.dashboardRecord);const row=b.closest('tr');row.tabIndex=0;row.onclick=ev=>{if(!ev.target.closest('button,a,input,select,summary,details'))b.click();};row.onkeydown=ev=>{if(ev.target===row&&['Enter',' '].includes(ev.key)){ev.preventDefault();b.click();}};}for(const [id,set]of [['dashboard-company',v=>company=v],['dashboard-department',v=>department=v],['dashboard-from',v=>from=v],['dashboard-to',v=>to=v]])host.querySelector('#'+id)?.addEventListener('change',async ev=>{set(ev.target.value);await load();});for(const b of host.querySelectorAll('[data-dashboard]'))b.onclick=async()=>{const a=b.dataset.dashboard;if(a==='preview'||a==='preview-retry'){const target=previewUser||(ABCentral.viewAs?ABCentral.actor.id:'');if(!target)return;b.disabled=true;ViewAsUI.capturePicker();await ViewAsUI.start(target,{onError:message=>{previewError=message;render();}});return;}if(a==='back'){source='';render();}else if(a==='owner'){asUser='';source='';await load();}else if(a==='source'||a==='shortcut'){source=b.dataset.id;
 try {
  const q=new URLSearchParams({source});for(const [k,v]of Object.entries({companyId:company,departmentId:department,from,to}))if(v)q.set(k,v);
  const snapshot=data,result=await CenterForms.api('central-dashboard?'+q);if(data!==snapshot||app.state.currentPage!=='dashboard')return;data.sources[source]=result.sources[source];
  const d=overlay(t(...labels[source]),details()),body=d.querySelector('.ab-board-dialog-body');
  const bindDetails=()=>{body.querySelector('[data-dashboard=back]').onclick=()=>d.close();body.querySelector('form').onsubmit=ev=>{ev.preventDefault();searches[source]=ev.target.elements.q.value;body.innerHTML=details();bindDetails();};body.querySelectorAll('[data-dashboard-record]').forEach(el=>{
  el.onclick=()=>openRecord(el.dataset.dashboardRecord);
  const row=el.closest('tr');if(!row)return;
  row.tabIndex=0;
  row.onclick=event=>{if(!event.target.closest('button,a,input,select'))el.click();};
  row.onkeydown=event=>{if(event.target===row&&['Enter',' '].includes(event.key)){event.preventDefault();el.click();}};
 });};
  bindDetails();
 }catch(err){overlay(t('تعذر تحميل السجل','Could not load register'),'<p>'+e(err.message)+'</p>');}}else if(a==='refresh')await load();else if(a==='board-settings'){openBoardSettings();}else if(a==='preferences'){await customize();}else if(a==='preview-grants'){editPreviewGrant();}else if(a==='movement-refresh'){await loadLegacyMovements();}};}

 function editPreviewGrant(){
  const options=data.targets.filter(u=>u.previewable).map(u=>({id:u.id,name:targetName(u)+' · '+u.username}));
  CenterForms.form(t('صلاحية عرض شاشة المستخدم','User-screen preview access'),[
   {name:'viewerId',ar:'المستخدم المخوّل',en:'Reviewer',options,required:true},
   {name:'targetId',ar:'الشاشة المسموح بمعاينتها',en:'User screen allowed',options,required:true},
   {name:'allowed',ar:'منح صلاحية معاينة هذه الشاشة للقراءة فقط',en:'Grant read-only access to this user screen',type:'checkbox'}
  ],async values=>{
   const allowed=values.allowed===true;
   if(!confirm(allowed?t('سيتمكن المراجع من قراءة بيانات هذه الشاشة وفق صلاحيات المستخدم المختار. تأكيد المنح؟','The reviewer will be able to read this screen with the selected user’s permissions. Confirm grant?'):t('تأكيد سحب صلاحية معاينة هذه الشاشة؟','Confirm removal of this screen preview grant?')))throw Error(t('أُلغي الحفظ','Save cancelled'));
   await CenterForms.api('view-as/grants','POST',{viewerId:values.viewerId,targetId:values.targetId,allowed});
  });
 }
 async function customize(){
  const options=[{id:'self',name:t('لوحتي','My dashboard')}];if(ABCentral.actor?.roleId==='owner'){const targets=await CenterForms.api('central-dashboard/layout-targets');for(const u of targets.users)options.push({id:'user:'+u.id,name:t('موظف: ','Employee: ')+(getLocale()==='ar'?u.nameAr||u.nameEn:u.nameEn||u.nameAr)+' · '+getRoleName(u.roleId)});for(const r of targets.roles)options.push({id:'role:'+r.id,name:t('دور: ','Role: ')+getRoleName(r.id)});for(const d of targets.departments)options.push({id:'department:'+d.id,name:t('قسم: ','Department: ')+getDepartmentName(d)});}
  CenterForms.form(t('تخصيص ظهور لوحة التحكم — لا يغير الصلاحيات','Dashboard appearance — does not change access'),[{name:'target',ar:'الموظف أو الدور أو القسم',en:'Employee, role or department',options}],async d=>{
   const [type,id]=d.target.split(':'),scope=type==='self'?{}:{[type+'Id']:id},current=await CenterForms.api('central-dashboard/preferences?'+new URLSearchParams(scope));
   setTimeout(()=>CenterForms.form(t('العناصر المعروضة','Visible elements'),[...Object.entries(labels).map(([name,label])=>({name,ar:label[0],en:label[1],type:'checkbox',value:current.widgets.includes(name)})),...Object.entries({charts:['الرسوم البيانية','Charts'],reports:['التقارير','Reports'],tasks:['لوحة المهام','Task panel'],alerts:['تنبيهات المهام','Task alerts']}).map(([name,label])=>({name:'section_'+name,ar:label[0],en:label[1],type:'checkbox',value:current.sections?.[name]!==false}))],async(values,key)=>{
    const chosen=Object.keys(labels).filter(k=>values[k]===true),sectionValues=Object.fromEntries(['charts','reports','tasks','alerts'].map(k=>[k,values['section_'+k]===true]).concat([['shortcuts',current.sections?.shortcuts!==false]]));
    if(!confirm(t('تأكيد حفظ إعدادات الظهور للهدف المختار؟ لا تمنح هذه الإعدادات صلاحيات بيانات.','Confirm appearance for the selected target? These settings grant no data access.')))throw Error(t('لم يتم الحفظ','Not saved'));
    await CenterForms.api('central-dashboard/preferences','POST',{widgets:chosen,sections:sectionValues,...scope,...(type==='self'?{}:{confirm:true,version:current.version})},key);await load();
   }),0);
  });
 }
 root.DashboardUI={custodyPanel,render:renderUI,bind,bindAssistantDictation,invalidate(){epoch++;targetCache=null;data=null;loading=false;error='';}};
})(globalThis);
