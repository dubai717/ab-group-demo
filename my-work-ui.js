(function(root){'use strict';
 let noticeSession='',noticeChecked=false;
 function openCollections(){
  app.state.currentPage='tasks';
  PersonnelUI.enterTasks();
  bucket='collections';
  render();
 }
 async function checkCollectionNotice(){
  const current=globalThis.ABCentral;
  const identity=current?.enabled&&current.actor&&!current.viewAs&&current.actor.roleId!=='owner'
   ?[current.actor.id,current.csrf].join(':'):'';
  if(identity!==noticeSession){
   noticeSession=identity;noticeChecked=false;
   document.querySelector('#collection-due-notice')?.close();
  }
  if(!identity||noticeChecked)return;
  noticeChecked=true;
  try{
   const {dueCollectionCount}=await CenterForms.api('my-work?view=own');
   if(identity!==noticeSession||!dueCollectionCount)return;
   const dialog=document.createElement('dialog');
   dialog.id='collection-due-notice';
   dialog.className='record-form-dialog collection-due-notice';
   dialog.setAttribute('aria-labelledby','collection-due-notice-title');
   dialog.innerHTML=`<h2 id="collection-due-notice-title">${t('مهام التحصيل المستحقة','Due collection tasks')}</h2>
    <p>${t('عدد المتابعات المستحقة','Follow-ups due')} · ${new Intl.NumberFormat('en-US').format(dueCollectionCount)}</p>
    <div class="record-action-row">
     <button type="button" class="primary-btn" data-open-collection-work>${t('عرض المستحقات','View due accounts')}</button>
     <form method="dialog"><button type="submit" class="secondary-btn">${t('إغلاق','Close')}</button></form>
    </div>`;
   document.body.append(dialog);
   dialog.addEventListener('close',()=>dialog.remove(),{once:true});
   dialog.querySelector('[data-open-collection-work]').onclick=()=>{dialog.close();openCollections();};
   dialog.show();
  }catch{if(identity===noticeSession)noticeChecked=false;}
 }
 const t=(a,b)=>getLocale()==='ar'?a:b,e=v=>CenterForms.esc(v),labels={all:['المهام والقرارات','Tasks and decisions'],decisions:['بانتظار قراري','Awaiting my decision'],today:['مهام اليوم','Today’s tasks'],overdue:['المهام المتأخرة','Overdue tasks'],collections:['متابعات العملاء','Customer follow-ups'],delegated:['المهام المفوضة إليّ','Tasks delegated to me'],completed:['المهام المكتملة','Completed tasks'],completedCollections:['مهام التحصيل المكتملة','Completed collection follow-ups']};let lastPage='';let refreshTimer;let actor='',epoch=0,data=null,error='',bucket='',filters={},loading=false;
 function sync(){if(actor!==ABCentral.actor?.id){actor=ABCentral.actor?.id;clearTimeout(refreshTimer);epoch++;data=null;error='';bucket='';filters={};loading=false;lastPage='';}}
 async function load(scope){sync();syncPage();if(scope){filters={...filters,companyId:scope.companyId||'',departmentId:scope.departmentId||''};}const n=++epoch;loading=true;error='';try{const q=new URLSearchParams(Object.entries({...filters,bucket}).filter(([,v])=>v));const [result,notices]=await Promise.all([CenterForms.api('my-work?'+q),CenterForms.api('notifications').catch(err=>({error:err.message,rows:[]}))]);if(n===epoch)data={...result,notices:notices.rows.filter(r=>!filters.companyId||r.companyId===filters.companyId),noticeError:notices.error||''};}catch(err){if(n===epoch){data=null;error=err.message;}}finally{if(n===epoch)loading=false;}}
 function performanceCard(performance){
  if(!performance)return '';
  const format=new Intl.NumberFormat('en-US');
  return `<section class="record-section"><h4>${t('أداء التحصيل','Collection performance')}</h4>
   <p>${e(performance.from)} — ${e(performance.to)}</p>
   <p>${t('العملاء المختلفون الذين تمت متابعتهم','Distinct customers contacted')} · ${format.format(performance.customers)}</p>
   <p>${t('المواعيد المنفذة في وقتها','Appointments kept on time')} · ${performance.scheduled?format.format(performance.onTime)+' / '+format.format(performance.scheduled):'—'}</p>
   <p>${t('المواعيد الفائتة','Missed appointments')} · ${format.format(performance.missed)}</p>
   <small>${t('تُحتسب المواعيد المستحقة، مع مهلة 15 دقيقة لتسجيل المتابعة.','Includes due appointments, with a 15-minute grace period to record the follow-up.')}</small>
   <p>${t('المبالغ المحصّلة فعليًا','Confirmed collections')} · ${performance.collected.map(row=>e(WorkspaceUI.formatNumber(row.amount)+' '+row.currency)).join(' · ')||WorkspaceUI.formatNumber(0)}</p>
  </section>`;
 }
 function teamPerformanceCard(performance){
  if(!performance)return '';
  const rows=performance.rows.map(row=>({...row,
   name:(getLocale()==='ar'?row.nameAr:row.nameEn)||row.nameAr||row.nameEn,
   punctuality:row.scheduled?row.onTime+' / '+row.scheduled:'—',
   confirmed:row.collected.map(amount=>WorkspaceUI.formatNumber(amount.amount)+' '+amount.currency).join(' · ')||'0'}));
  return `<section class="record-section"><h4>${t('مقارنة أداء المحصّلين','Collector performance comparison')}</h4>
   <p>${e(performance.from)} — ${e(performance.to)}</p>
   ${rows.length?CenterForms.table('collection-team-performance',rows,[
    ['name',t('المحصّل','Collector')],['customers',t('العملاء المختلفون','Distinct customers')],
    ['punctuality',t('في الموعد / المستحقة','On time / due')],['missed',t('المواعيد الفائتة','Missed appointments')],
    ['confirmed',t('المبالغ المحصّلة فعليًا','Confirmed collections')]],'',undefined,{customers:'number',missed:'number'}):
    '<p>'+t('لا يوجد نشاط تحصيل في الفترة المختارة.','No collection activity for the selected period.')+'</p>'}
  </section>`;
 }
 function collectionTotals(rows){
  const totals=new Map();
  for(const row of rows.filter(r=>r.sourceType==='collection_account')){
   const [whole,fraction='']=row.outstanding.split('.'),amount=BigInt(whole)*1000n+BigInt(fraction.padEnd(3,'0'));
   totals.set(row.currency,(totals.get(row.currency)||0n)+amount);
  }
  return totals.size?'<p role="status">'+t('إجمالي المتابعات','Follow-up total')+' · '+[...totals].map(([currency,n])=>e(WorkspaceUI.formatNumber(n/1000n+'.'+String(n%1000n).padStart(3,'0'))+' '+currency)).join(' · ')+'</p>':'';
 }
 function workTables(){
  const collecting=['collections','completedCollections'].includes(bucket);
  const table=(rows,key='')=>CenterForms.table('my-work:'+actor+':'+bucket+key,rows.map(r=>({...r,priority:({high:t('عالية','High'),normal:t('عادية','Normal'),low:t('منخفضة','Low'),urgent:t('عاجلة','Urgent')})[r.priority]||'—',title:r.sourceType==='deposit_control'?(r.action==='ledger:deposit_exception'?t('مراجعة إيصال الإيداع','Review deposit slip'):t('متابعة إيداع متأخر','Follow up overdue cash')):r.sourceType==='collection_account'?t('متابعة تحصيل','Collection follow-up'):r.title||r.label,assigneeName:(getLocale()==='ar'?r.assignee?.nameAr||r.assignee?.nameEn:r.assignee?.nameEn||r.assignee?.nameAr)||r.assigneeName||data.filters.employees.find(employee=>employee.id===r.employeeId)?.name||(r.kind==='approval'&&r.own?ABCentral.actor?.username||'':''),requestType:({vehicle:t('مركبة','Vehicle'),residence:t('إقامة','Residence'),general:t('طلب عام','General request')})[r.requestType]||'',requestSubtype:({general:'','residence:new':t('إصدار إقامة','New residence permit'),'residence:renewal':t('تجديد إقامة','Residence renewal'),'residence:cancellation':t('إلغاء إقامة','Residence cancellation'),'residence:amendment':t('تعديل إقامة','Residence amendment'),cash:t('شراء نقداً','Cash purchase'),group:t('تمويل المجموعة','Group financing'),investor:t('تمويل مستثمر','Investor financing'),bank:t('تمويل بنكي','Bank financing')})[r.requestSubtype]||'',requestStage:({Open:t('جديد','New'),Submitted:t('مقدم','Submitted'),InProgress:t('قيد التنفيذ','In progress'),Waiting:t('بانتظار متابعة','Waiting'),Completed:t('مكتمل','Completed'),Closed:t('مغلق','Closed'),bank_arrangement:t('استكمال التمويل البنكي','Arrange bank financing'),funding_approval:t('بانتظار الموافقة','Awaiting approval'),returned:t('معاد للتعديل','Returned for changes'),disbursement:t('بانتظار تسليم المبلغ','Awaiting funds delivery'),funds_receipt:t('بانتظار تأكيد الاستلام','Awaiting receipt confirmation'),registration:t('قيد التسجيل','Registration in progress'),registration_activation:t('مراجعة التسجيل','Registration review'),installment_start:t('تفعيل العقد والفوترة','Activate agreement and billing'),closure_review:t('مراجعة الإغلاق','Final closure review'),completed:t('مكتمل','Completed'),rejected:t('مرفوض','Rejected'),terminated:t('منتهي','Terminated')})[r.requestStage]||'',lastAction:({collection_started:t('بدأت المتابعة','Follow-up started'),collection_contact:t('سُجّل تواصل','Contact recorded'),request_created:t('إنشاء الطلب','Request created'),funding_decision:t('قرار التمويل','Funding decision'),funds_disbursed:t('تسليم التمويل','Funds delivered'),funds_received:t('تأكيد الاستلام','Receipt confirmed'),registered:t('تسجيل المركبة','Vehicle registered'),registration_activated:t('اعتماد التسجيل','Registration approved'),contract_confirmed:t('تفعيل العقد والفوترة','Agreement and billing activated'),request_closed:t('إغلاق نهائي','Final closure')})[r.lastAction]||'',requestApproval:({Pending:t('بانتظار الموافقة','Pending'),Approved:t('معتمد','Approved'),Returned:t('معاد للتعديل','Returned'),Rejected:t('مرفوض','Rejected')})[r.requestApproval]||'',state:r.claimable?t('جاهزة للمتابعة','Ready for follow-up'):({Requested:t('بانتظار الموافقة','Awaiting approval'),AwaitingAssignment:t('بانتظار التعيين','Awaiting assignment'),Open:t('جديدة','Open'),InProgress:t('قيد التنفيذ','In progress'),Completed:r.taskCompletionOnly?t('قرار منفذ — لا يعني اكتمال الطلب','Decision completed — request may still be in progress'):t('مكتملة','Completed'),Closed:t('مغلقة','Closed'),Review:t('للمراجعة','Review')})[r.state]||t('غير محددة','Unspecified'),companyName:app.state.companies.find(c=>c.id===r.companyId)?.[getLocale()==='ar'?'arabicName':'englishName']||'',dueOn:r.dueAt||r.dueOn||r.createdAt})),[['title',t('المهمة أو الطلب','Task or request')],['requestNumber',t('رقم الطلب','Request number')],['requestAmount',t('المبلغ','Amount'),r=>r.requestAmount?e(WorkspaceUI.formatNumber(r.requestAmount)+' '+r.requestCurrency):'—'],['customerNumber',t('رقم العميل','Customer file')],['customerName',t('العميل','Customer')],...(bucket==='collections'?[['outstanding',t('المستحق','Outstanding'),r=>r.outstanding?e(WorkspaceUI.formatNumber(r.outstanding)+' '+r.currency):'—'],['vehicleCount',t('المركبات','Vehicles')]]:[]),['requestType',t('نوع الطلب الرئيسي','Main request type')],['requestSubtype',t('نوع الطلب الفرعي','Request subtype')],['requestStage',t('مرحلة الطلب','Request stage')],['requestApproval',t('حالة الموافقة','Approval state')],['assigneeName',t('المسؤول','Responsible')],['companyName',t('الشركة','Company')],['state',t('الحالة','State')],['lastOutcome',t('آخر نتيجة اتصال','Last contact result'),r=>r.lastOutcome?'<span class="contact-outcome '+({off:'closed',busy:'busy',no_answer:'unanswered',answered:'answered'}[r.lastOutcome]||'')+'">'+e(({off:t('مغلق','Off'),busy:t('مشغول','Busy'),no_answer:t('لا يرد','No answer'),answered:t('رد','Answered')})[r.lastOutcome]||t('نتيجة تاريخية','Historical result'))+'</span>':'—'],['dueOn',t('الموعد','Due'),r=>e(WorkspaceUI.dateTime(r.dueOn)||'—')],['priority',t('الأولوية','Priority')],['lastAction',t('آخر إجراء','Last action')]].filter(([k])=>!collecting||['customerNumber','customerName','outstanding','companyName','lastOutcome','dueOn','assigneeName'].includes(k)),'',r=>`<button type="button" class="secondary-btn ${collecting?'record-name-link':''}" data-work-open="${e(r.id)}" ${r.sourceType==='vehicle_receipt'?'data-work-receipt':''} ${(r.claimable||r.shared)&&ABCentral.viewAs?'disabled':''}>${r.sourceType==='vehicle_receipt'?t('تفاصيل الاستلام','Receipt details'):r.transferId?t('استلام المتابعة','Accept follow-up'):r.shared?t('تسجيل مكالمة','Record a call'):r.claimable?t('بدء المتابعة','Start follow-up'):r.sourceType==='collection_account'&&r.own?t('فتح المتابعة','Open follow-up'):t('فتح السجل الأصلي','Open original record')}</button>`,{dueOn:'date'});
  if(bucket!=='collections')return table(data.rows);
  const stages=[['ready',t('جاهزة للمتابعة','Ready for follow-up')],['active',t('متابعات قائمة','Active follow-ups')],['due',t('مواعيد المتابعة المستحقة','Due appointments')]];
  return '<div data-collection-sections>'+stages.map(([stage,label])=>{
   const rows=data.rows.filter(r=>r.collectionStage===stage);
   return '<h5>'+label+' ('+rows.length+')</h5>'+(rows.length?table(rows,':'+stage):'');
  }).join('')+'<button type="button" class="secondary-btn" data-work-bucket="completedCollections">'+t('المتابعات المنجزة','Completed follow-ups')+' ('+(data.counts.completedCollections??'—')+')</button></div>';
 }
 function html(){sync();syncPage();if(!data&&!loading&&!error)queueMicrotask(()=>refresh());return `<section id="my-work" class="record-section"><div class="section-head"><h3>${t('مهامي وقراراتي','My tasks and decisions')}</h3><button type="button" class="secondary-btn" data-work-refresh>${t('تحديث','Refresh')}</button></div>${error?`<p role="alert">${t('تعذر جلب المهام والقرارات؛ لم تُعرض أعداد بديلة.','Cannot load tasks and decisions; no substitute counts were displayed.')} ${e(error)}</p><button type="button" data-work-reset>${t('العودة إلى مهامي','Back to my tasks')}</button>`:!data?`<p role="status">${t('جارٍ تحميل السجلات','Loading records')}</p>`:`<p>${t('آخر تحديث','Updated')}: ${e(WorkspaceUI.dateTime(data.asOf))}</p>${app.state.currentPage==='tasks'?`${data.filters.collectionCompanies?.length?'<button type="button" class="secondary-btn" data-work-collection-report>'+t('تقرير متابعة التحصيل','Collection follow-up report')+'</button>':''}${bucket==='collections'&&data.filters.collectionCompanies?.some(c=>c.canAssign&&(!filters.companyId||filters.companyId===c.id))?`<button type="button" class="secondary-btn" data-work-collection-sync>${t('مطابقة المستحقات','Reconcile receivables')}</button><span role="alert" data-work-collection-sync-error></span>`:''}<div class="contract-picker-filters"><label>${t('نطاق العرض','View')}<select class="input" data-work-filter="view">${[['own',t('مهامي','My tasks')],['others',t('مهام الآخرين','Others’ tasks')],['all',t('الجميع','All authorized tasks')]].filter(([v])=>v==='own'||data.canInspectOthers).map(([v,n])=>`<option value="${v}" ${data.view===v?'selected':''}>${n}</option>`).join('')}</select></label><label>${t('الشركة','Company')}<select class="input" data-work-filter="companyId"><option value="">${t('الكل','All')}</option>${data.filters.companies.map(c=>`<option value="${e(c.id)}" ${filters.companyId===c.id?'selected':''}>${e(c.name)}</option>`).join('')}</select></label><label>${t('الوحدة الإدارية','Administrative unit')}<select class="input" data-work-filter="departmentId"><option value="">${t('الكل','All')}</option>${data.filters.departments.map(d=>`<option value="${e(d.id)}" ${filters.departmentId===d.id?'selected':''}>${e(getDepartmentName(d,'—'))}</option>`).join('')}</select></label><label>${t('من تاريخ الاستحقاق','Due from')}<input class="input" type="date" data-work-filter="from" value="${e(filters.from||'')}"></label><label>${t('إلى تاريخ الاستحقاق','Due to')}<input class="input" type="date" data-work-filter="to" value="${e(filters.to||'')}"></label><label>${t('نوع المهمة','Task type')}<select class="input" data-work-filter="type"><option value="">${t('الكل','All')}</option>${[['approval',t('قرار واعتماد','Approval')],['service_request_draft',t('مسودة طلب','Request draft')],['customer_service_request',t('تنفيذ خدمة أو تصحيح طلب','Service execution / corrections')],['vehicle_registration_assignment',t('إسناد التسجيل','Assign registration')],['collection_account',t('متابعة تحصيل العملاء','Customer collection follow-up')],['collection_invoice',t('تحصيل فاتورة','Invoice collection')],['vehicle_registration',t('تسجيل مركبة','Registration')],['vehicle_disbursement',t('صرف تمويل','Disbursement')],['manual',t('إدارية','Administrative')]].map(([v,n])=>`<option value="${v}" ${filters.type===v?'selected':''}>${n}</option>`).join('')}</select></label></div><details><summary>${t('إحصاءات المهام العامة','General task statistics')}</summary><div class="stats-grid">${Object.entries({total:t('الإجمالي','Total'),completed:t('المنجزة','Completed'),remaining:t('المتبقية المستحقة','Due remaining'),overdue:t('المتأخرة','Overdue'),future:t('المستقبلية','Future'),completedToday:t('المنجزة اليوم','Completed today'),completionRate:t('نسبة الإنجاز','Completion %'),atDayStart:t('عند بداية اليوم','At day start'),newToday:t('الجديدة اليوم','New today')}).map(([k,n])=>`<div class="stat-card">${n}<strong>${data.summary[k]}${k==='completionRate'?'%':''}</strong></div>`).join('')}</div></details>`:''}<div class="work-cards">${Object.entries(labels).filter(([k])=>!['completed','completedCollections'].includes(k)&&data.counts[k]!==null).map(([k,label])=>`<button type="button" class="stat-card" data-work-bucket="${k}" aria-pressed="${bucket===k}"><span>${e(t(...label))}</span><strong class="stat-value">${data.counts[k]}</strong></button>`).join('')}</div>${data.performance&&!['collections','completedCollections'].includes(bucket)?`<p class="record-action-row"><button type="button" class="secondary-btn" data-work-bucket="completed">${t('المهام المكتملة','Completed tasks')}: ${data.performance.completed}</button><button type="button" class="secondary-btn" data-work-collection-rate>${t('نسبة مهام التحصيل المكتملة','Completed collection follow-ups')}: ${data.performance.collectionTasks?Math.round(100*data.performance.completedCollectionTasks/data.performance.collectionTasks)+'%':'—'}</button></p>`:''}${!data.tasksReady?`<p>${t('مصدر المهام غير جاهز','Task source unavailable')}</p>`:''}${bucket?`${bucket==='collections'?'<details><summary>'+t('أداء التحصيل','Collection performance')+'</summary>'+performanceCard(data.collectorPerformance)+teamPerformanceCard(data.collectionTeamPerformance)+'</details>'+collectionTotals(data.rows):''}<h4>${e(t(...labels[bucket]))}</h4><div class="contract-picker-filters"><label>${t('الحالة','State')}<select class="input" data-work-filter="state"><option value="">${t('الكل','All')}</option>${(bucket==='decisions'?['Requested','Draft','Pending','Review']:['Open','AwaitingAssignment','InProgress','Review','Completed','Closed']).map(k=>`<option value="${k}" ${filters.state===k?'selected':''}>${({Requested:t('بانتظار الموافقة','Requested'),Draft:t('مسودة','Draft'),Pending:t('معلقة','Pending'),AwaitingAssignment:t('بانتظار التعيين','Awaiting assignment'),Open:t('جديدة','Open'),InProgress:t('قيد التنفيذ','In progress'),Completed:t('مكتملة','Completed'),Closed:t('مغلقة','Closed'),Review:t('للمراجعة','Review')})[k]||k}</option>`).join('')}</select></label><label>${t('الأولوية','Priority')}<select class="input" data-work-filter="priority" ${bucket==='decisions'?'disabled':''}><option value="">${t('الكل','All')}</option>${[['normal',t('عادية','Normal')],['high',t('عالية','High')]].map(([k,n])=>`<option value="${k}" ${filters.priority===k?'selected':''}>${n}</option>`).join('')}</select></label><label>${t('الموعد','Due date')}<input class="input" type="date" data-work-filter="dueOn" ${bucket==='decisions'?'disabled':''} value="${e(filters.dueOn||'')}"></label><label>${t('الموظف','Employee')}<select class="input" data-reference-search data-work-filter="employeeId"><option value="">${t('مهامي','My tasks')}</option>${data.filters.employees.map(x=>`<option value="${x.id}" ${filters.employeeId===x.id?'selected':''}>${e(x.name||app.state.users.find(u=>u.id===x.userId)?.fullName||t('موظف مخول','Authorized employee'))}</option>`).join('')}</select></label></div>${workTables()}`:''}`}${app.state.currentPage==='tasks'&&!['collections','completedCollections'].includes(bucket)&&data?.employeePerformance?.length?`<section class="record-section"><h3>${t('إنجاز الموظفين','Employee performance')}</h3>${CenterForms.table('task-performance:'+actor,data.employeePerformance,[['name',t('الموظف','Employee')],['today',t('مهام اليوم','Today')],['completed',t('المنجزة','Completed')],['remaining',t('المتبقية','Remaining')],['overdue',t('المتأخرة','Overdue')],['completionRate',t('نسبة الإنجاز','Completion %')]],'',r=>`<button type="button" data-work-employee="${e(r.id)}">${t('فتح مهام الموظف','Employee tasks')}</button>`)}</section>`:''}${data?`<details class="record-section"><summary>${t('الإشعارات الداخلية','Internal notifications')}</summary>${data.noticeError?`<p role="alert">${e(data.noticeError)}</p>`:CenterForms.table('work-notices:'+actor,(data.notices||[]).slice(0,20).map(n=>({...n,eventType:n.action,action:globalThis.CommunicationsUI?.eventLabel(n.action)||t('إشعار نظام','System notification'),read:n.readAt?t('مقروء','Read'):t('غير مقروء','Unread')})),[['action',t('الحدث','Event')],['createdAt',t('التاريخ','Date')],['read',t('الحالة','State')]],'',r=>`<button type="button" class="secondary-btn" data-work-notice="${e(r.id)}">${t('عرض الإشعار','View notification')}</button>`,{createdAt:'date'})}</details>`:''}</section>`;}
 function bind(host){
  host.querySelector('[data-work-collection-sync]')?.addEventListener('click',async event=>{
   const button=event.currentTarget;
   button.disabled=true;
   try{
    for(const company of data.filters.collectionCompanies.filter(c=>c.canAssign&&(!filters.companyId||filters.companyId===c.id)))
     await CenterForms.api('collections/accounts/sync','POST',{companyId:company.id},crypto.randomUUID());
    await refresh();
   }catch(err){host.querySelector('[data-work-collection-sync-error]').textContent=err.message;}
   finally{button.disabled=false;}
  });host.querySelector('[data-work-reset]')?.addEventListener('click',()=>{filters={view:'own'};bucket='all';return refresh();});clearTimeout(refreshTimer);const node=host.querySelector('#my-work');const schedule=()=>{refreshTimer=setTimeout(async()=>{if(!node?.isConnected||!['dashboard','tasks'].includes(app.state.currentPage))return;if(document.visibilityState==='visible'&&!loading&&!document.querySelector('dialog[open]:not([hidden])'))await refresh();else schedule();},60000);};if(node)schedule();host.querySelector('[data-work-collection-report]')?.addEventListener('click',()=>CollectionUI.report(data.filters.collectionCompanies,data.filters.employees,filters.employeeId||''));host.querySelectorAll('[data-work-employee]').forEach(n=>n.onclick=()=>{filters={...filters,employeeId:n.dataset.workEmployee,view:'all'};bucket='all';return refresh();});host.querySelectorAll('[data-work-notice]').forEach(n=>n.onclick=async()=>{n.disabled=true;try{const r=data.notices.find(r=>r.id===n.dataset.workNotice);await CenterForms.api('notifications/'+r.id+'/read','POST',{},crypto.randomUUID());if(r.source==='collection')await CollectionUI.open(r.entityId,{collaborate:r.action==='collection:transfer_requested'});else if(r.source==='vehicle')await VehicleUI.openNotification(r.entityId);else if(r.source==='customer')await CustomerUI.open(r.entityId);else if(r.source==='personnel')await PersonnelUI.openNotification(r.entityId);else{app.state.currentPage='notifications';render();}if(['dashboard','tasks'].includes(app.state.currentPage))await refresh();}catch(err){alert(err.message);}finally{n.disabled=false;}});host.querySelector('[data-work-collection-rate]')?.addEventListener('click',()=>{bucket='completedCollections';return refresh();});host.querySelector('[data-work-refresh]')?.addEventListener('click',()=>refresh());host.querySelectorAll('[data-work-bucket]').forEach(n=>n.onclick=()=>{bucket=n.dataset.workBucket;delete filters.state;delete filters.type;return refresh();});host.querySelectorAll('[data-work-filter]').forEach(n=>n.onchange=()=>{filters[n.dataset.workFilter]=n.value;
   if(n.dataset.workFilter==='type'&&n.value){
    const target=['collection_account','collection_invoice'].includes(n.value);
    if(target!==['collections','completedCollections'].includes(bucket)){
     bucket=target?'collections':'all';
     delete filters.state;
    }
   }
   if(n.dataset.workFilter==='employeeId'&&n.value)filters.view='all';return refresh();});host.querySelectorAll('[data-work-open]').forEach(n=>n.onclick=async()=>{if(loading)return;n.disabled=true;try{const r=data.rows.find(r=>r.id===n.dataset.workOpen);if(r.sourceType==='vehicle_receipt'||r.decision?.style==='fundsReceipt')return await receipt(r.sourceId);if(r.sourceType==='deposit_control')return await LedgerUI.openDeposit(r.companyId);if(r.sourceType==='service_request_draft'){const c=await CenterForms.api('customers/'+r.customerId),draft=(await CenterForms.api('customers/'+r.customerId+'/request-drafts')).rows.find(d=>d.id===r.sourceId);if(!draft)throw Error('notFound');await CustomerUI.open(c.id);await CustomerRequestsUI.choose(c,draft);}else if(r.sourceType==='customer_service_request'&&r.customerId){await CustomerUI.open(r.customerId);await CustomerRequestsUI.open(await CenterForms.api('customers/'+r.customerId),r.sourceId);}else if(r.decision?.style==='fundsReceipt')await VehicleUI.openNotification(r.sourceId);else if(r.kind==='approval'||bucket==='decisions')await BusinessCenters.openDecision(r.key);else if(r.sourceType==='vehicle_documents')await PersonnelUI.openTask(r.id);else if(r.sourceType?.startsWith('vehicle_'))await VehicleUI.openNotification(r.sourceId);else if(r.transferId){await CollectionUI.acceptTransfer(r.id,r.transferId);}
  else if(r.shared){await CollectionUI.open(r.id,{collaborate:true,dueOnly:true});}
  else if(r.claimable){
   const {companyId,customerId,currency}=r;
   const {taskId,assignedTo}=await CenterForms.api('collections/dispatch','POST',
    {account:{companyId,customerId,currency}},crypto.randomUUID());
   if(taskId&&await CollectionUI.open(taskId,{dueOnly:true})){await refresh();}
   else{
    await refresh();
    const assignee=getLocale()==='ar'?assignedTo?.nameAr||assignedTo?.nameEn:assignedTo?.nameEn||assignedTo?.nameAr;
    alert(assignee?t('المتابعة مسندة إلى ','Follow-up assigned to ')+assignee:
     t('هذه المتابعة لم تعد متاحة. تم تحديث القائمة.','This follow-up is no longer available. The list has been updated.'));
   }
  }else if(r.sourceType==='collection_account'&&r.state==='AwaitingAssignment')await CollectionUI.openAssignment(r);else if(['collection_account','collection_invoice'].includes(r.sourceType))await CollectionUI.open(r.id);else await PersonnelUI.openTask(r.id);}catch(err){alert(err.message);}finally{n.disabled=false;}});}
 async function refresh(){if(loading)return;document.querySelectorAll('#my-work button,#my-work input,#my-work select').forEach(n=>n.disabled=true);await load();if(['dashboard','tasks'].includes(app.state.currentPage))render();}
 function syncPage(){const page=app.state.currentPage;if(['tasks','dashboard'].includes(page)&&page!==lastPage){lastPage=page;epoch++;data=null;loading=false;error='';filters={view:'own'};bucket=page==='tasks'?'all':'';}}function centerHTML(){sync();syncPage();return html();}async function openSource(row){
  if(row.sourceType?.startsWith('vehicle_')&&row.sourceType!=='vehicle_documents')return VehicleUI.openNotification(row.sourceId);
  if(['collection_account','collection_invoice'].includes(row.sourceType))return CollectionUI.open(row.id);
  return PersonnelUI.openTask(row.id);
 }
 async function receipt(id,existing){
  const actorId=ABCentral.actor.id;
  const request=await CenterForms.api('vehicle-requests/'+encodeURIComponent(id));
  if(actorId!==ABCentral.actor?.id||existing&&!existing.isConnected)return;
  const company=app.state.companies.find(c=>c.id===request.companyId);
  const funds=request.funds.filter(f=>f.receiverId===actorId||ABCentral.actor.roleId==='owner');
  const panel=document.createElement('section');
  panel.className='funding-task';
  const pair=(key,value)=>'<div><strong>'+e(key)+'</strong><br>'+e(value||'—')+'</div>';
  const source={investor:t('المستثمر','Investor'),group:t('المجموعة','Group'),bank:t('البنك','Bank')};
  panel.innerHTML='<h3>'+t('استلام التمويل','Funding receipt')+' #'+e(request.requestNumber)+'</h3>'+
   '<div class="form-grid">'+pair(t('العميل','Customer'),request.customerNumber+' · '+request.customerName)+
   pair(t('الشركة','Company'),t(company?.arabicName,company?.englishName))+
   pair(t('مصدر التمويل','Funding source'),source[request.financeType])+
   pair(t('الغرض','Purpose'),t('تمويل وتسجيل المركبة','Vehicle funding and registration')+' · '+(request.vehicleType||''))+'</div>';
  const dialog=existing||document.createElement('dialog');
  if(existing)existing.querySelector('.ab-board-dialog-body').prepend(panel);
  else{
   dialog.className='record-form-dialog';dialog.dataset.centerOwned='1';dialog.append(panel);
   const close=document.createElement('button');close.className='ghost-btn';close.textContent=t('إغلاق','Close');
   close.onclick=()=>dialog.close();dialog.append(close);dialog.onclose=()=>dialog.remove();
   document.body.append(dialog);dialog.showModal();
  }
  if(!funds.length)panel.insertAdjacentHTML('beforeend','<p>'+t('لا توجد دفعة متاحة لهذا الحساب','No handover available to this account')+'</p>');
  for(const fund of funds){
   const block=document.createElement('div');
   block.innerHTML='<div class="form-grid">'+pair(t('المستلم','Recipient'),t(fund.receiverNameAr,fund.receiverNameEn))+
    pair(t('المبلغ','Amount'),WorkspaceUI.formatNumber(fund.amount)+' '+fund.currency)+
    pair(t('التسليم','Delivery'),({cash:t('نقدًا','Cash'),cheque:t('شيك','Cheque'),transfer:t('تحويل','Transfer')})[fund.method]||fund.method)+
    pair(t('التاريخ','Date'),WorkspaceUI.date(fund.handoverDate))+
    pair(t('مرجع الصرف','Payment reference'),fund.reference||fund.id)+
    pair(t('الحالة','State'),({AwaitingReceipt:t('بانتظار الاستلام','Awaiting receipt'),Held:t('تم الاستلام','Received'),Settled:t('تمت التسوية','Settled')})[fund.state]||fund.state)+'</div>';
   panel.append(block);
   if(!fund.canReceive||ABCentral.viewAs)continue;
   const form=document.createElement('form'),token=crypto.randomUUID();
   form.innerHTML='<label>'+t('أدخل المبلغ المستلم فعليًا','Enter the amount actually received')+'<input required type="number" class="input" min="0.001" step=".001" name="actual"></label><button class="primary-btn" type="submit" data-funding-confirm>'+t('تأكيد الاستلام','Confirm receipt')+'</button><p role="alert"></p>';
   block.append(form);
   form.onsubmit=async ev=>{
    ev.preventDefault();
    if(form.inert||actorId!==ABCentral.actor?.id||ABCentral.viewAs)return;
    const value=form.elements.actual.value;
    if(Number(value)!==Number(fund.amount)){form.querySelector('p').textContent=t('المبلغ لا يطابق التسليم','Amount does not match the handover');return;}
    form.inert=true;
    try{
     await CenterForms.api('vehicle-funds/'+fund.id+'/receive','POST',{confirm:true,receivedAmount:value},token);
     dialog.close();DashboardUI.invalidate();MyWorkUI.invalidate();BusinessCenters.invalidate();
     render();
    }catch(err){form.querySelector('p').textContent=t('تعذر التأكيد. راجع حالة الطلب والمبلغ والصلاحية.','Unable to confirm. Check status, amount and access.');form.inert=false;}
   };
  }
  const original=document.createElement('button');original.className='secondary-btn';original.textContent=t('فتح الطلب الأصلي','Open original request');
  original.onclick=()=>{dialog.close();VehicleUI.openNotification(id);};panel.append(original);
 }
 root.MyWorkUI={receipt,openSource,load,html,bind,centerHTML,checkCollectionNotice,openCollections,enter(){epoch++;data=null;loading=false;error='';filters={view:'own'};bucket='all';lastPage='tasks';},invalidate(){epoch++;data=null;loading=false;},refresh};
})(globalThis);
