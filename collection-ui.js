(function(root){'use strict';const t=(a,b)=>getLocale()==='ar'?a:b,e=v=>CenterForms.esc(v);
 const messages={invoiceNotDue:['لم يحل موعد استحقاق الفاتورة','Invoice is not due yet'],transferChanged:['تغيّر طلب النقل. حدّث القائمة.','The handoff request changed. Refresh the list.'],taskTerminal:['هذه المهمة مكتملة؛ افتح المهمة التالية.','This task is complete; open the successor task.'],invalidPhone:['اختر رقم تواصل صحيحاً من ملف العميل.','Choose a valid phone from the customer profile.'],invalid:['تحقق من الحقول المطلوبة وصحة البيانات.','Check required fields and valid values.'],unavailable:['تعذر حفظ المحاولة؛ احتُفظ بالمدخلات.','The attempt could not be saved; your input is retained.'],callNoteRequired:['أضف ملاحظات نتيجة المكالمة عند الرد.','Add the answered call notes.'],followupTypeRequired:['حدد نوع الموعد القادم.','Choose the next appointment type.'],followupRequired:['حدد تاريخ ووقت المتابعة.','Set the follow-up date and time.'],followupMustBeFuture:['يجب أن يكون موعد المتابعة في المستقبل.','The follow-up time must be in the future.'],outcomeScheduleFixed:['موعد إعادة الاتصال محدد وفق النتيجة.','The retry time is fixed by the outcome.'],paymentAppointmentNotDue:['يمكن تسجيل عدم الحضور بعد حلول موعد تسليم المبلغ فقط.','A missed payment appointment can be recorded only after it is due.'],approvedReceiptRequired:['اختر سند قبض معتمداً ومخصصاً لهذه المطالبة.','Choose an approved receipt allocated to this invoice.'],invoiceSettled:['تمت تسوية المطالبة؛ حدّث الملف.','The invoice is settled; refresh the record.'],taskClosed:['هذه المهمة مكتملة؛ افتح المهمة التالية.','This task is complete; open the successor task.'],denied:['لا تملك صلاحية تنفيذ هذا الإجراء ضمن النطاق المحدد.','You are not authorized for this action and scope.'],reportTooLarge:['ضيّق فترة التقرير لعرض النتائج كاملة.','Narrow the report period to show complete results.']};async function api(...args){try{return await CenterForms.api(...args);}catch(err){if(messages[err.message])err.message=t(...messages[err.message]);if(err.reference)err.message+=' — '+t('مرجع المتابعة: ','Reference: ')+err.reference;throw err;}}
 function invoiceName(b){
  const label=getLocale()==='ar'?b.itemNameAr:b.itemNameEn;
  return ({finance:t('قسط تمويل','Financing installment'),fine:t('مخالفة','Traffic fine'),salik:t('سالك','Salik')})[label]||label||'—';
 }
 function invoiceBreakdown(data){
  if(!data.invoiceBreakdown?.length)return '';
  return '<details><summary>'+t('الفواتير المستحقة','Due invoices')+'</summary>'+CenterForms.table('due-invoices:'+data.task.id,
    data.invoiceBreakdown.map(b=>({...b,item:invoiceName(b)})),[['number',t('الفاتورة','Invoice')],['item',t('البند','Item')],['dueOn',t('الاستحقاق','Due')],['outstanding',t('المستحق','Outstanding')]])+'</details>';
 }
 function balance(account,key){
  return `<p>${t('المستحق الفعلي','Actual outstanding')} ${e(WorkspaceUI.formatNumber(account.outstanding))} ${e(account.currency)} · ${t('عدد المركبات','Vehicles')} ${e(account.vehicleCount)}</p>`+
   CenterForms.table('collection-balances:'+key,account.vehicles.map(row=>({...row,name:row.id?[row.number,row.plate].filter(Boolean).join(' · ')||t('مركبة','Vehicle'):t('بدون مركبة','No vehicle')})),
    [['name',t('المركبة','Vehicle')],['outstanding',t('المستحق','Outstanding')]],'',()=>'',{outstanding:'number'});
 }
 async function openAssignment(row){
  const query={companyId:row.companyId,customerId:row.customerId,currency:row.currency};
  const account=await api('collections/account?'+new URLSearchParams(query));
  const dialog=document.createElement('dialog');dialog.dataset.centerOwned='1';dialog.className='record-form-dialog';
  dialog.innerHTML=`<h2>${e(account.customerNumber+' — '+account.customerName)}</h2><p>${row.reassign?t('نقل متابعة التحصيل','Reassign collection follow-up'):t('بانتظار التعيين','Awaiting assignment')}</p>
   ${balance(account,row.id)}${account.employees.length?'<button type="button" data-assign class="primary-btn">'+t('تعيين محصّل','Assign collector')+'</button>':
      '<p>'+t('لا يوجد محصّل مخوّل في هذه الشركة.','There is no eligible collector in this company.')+'</p>'}
   <button type="button" data-close class="secondary-btn">${t('إغلاق','Close')}</button>`;
  document.body.append(dialog);FloatingRecords.open(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.querySelector('[data-close]').onclick=()=>dialog.remove();
  const assign=dialog.querySelector('[data-assign]');
  if(assign)assign.onclick=()=>CenterForms.form(t('تعيين محصّل','Assign collector'),[{name:'employeeId',ar:'المحصّل',en:'Collector',
    options:account.employees.map(x=>({id:x.id,name:t(x.nameAr,x.nameEn)}))}],async(d,key)=>{
     await api('collections/account/assign','POST',{...query,employeeId:d.employeeId},key);
     dialog.remove();MyWorkUI.invalidate();await MyWorkUI.refresh();
    });
 }
 async function acceptTransfer(id,transferId){
  await api('collections/tasks/'+id+'/accept-transfer','POST',{transferId},crypto.randomUUID());
  MyWorkUI.invalidate();
  await MyWorkUI.refresh();
  await open(id);
 }
 async function open(id,{dueOnly=false,collaborate=false}={}){
  const actor=ABCentral.actor?.id,data=await api('collections/tasks/'+id+(collaborate?'?collaborate=true':''));
  if(actor!==ABCentral.actor?.id)throw Error('staleSession');
  if(dueOnly&&(ABCentral.viewAs||['Completed','Closed'].includes(data.task.state)||!(Number(data.invoice.outstanding)>0)))return false;
  const dialog=document.createElement('dialog');dialog.dataset.centerOwned='1';dialog.className='record-form-dialog';dialog.innerHTML=`<h2>${t('متابعة التحصيل','Collection follow-up')} — ${e(data.customer.number+' — '+data.customer.name)}</h2>${data.account?balance(data.account,id)+invoiceBreakdown(data):`<p>${t('الفاتورة','Invoice')} #${e(data.invoice.number)} ${data.invoice.labels?e(t(...data.invoice.labels)):''} · ${t('المستحق الفعلي','Actual outstanding')}: ${e(WorkspaceUI.formatNumber(data.invoice.outstanding))} ${e(data.invoice.currency)}</p><p>${t('تنفيذ الاتصال ينجز المهمة؛ لا يتغير الرصيد إلا بالسندات المالية المعتمدة.','A performed contact completes this task; only approved financial records change the balance.')}</p>`} ${data.account?'<p>'+t('تسجيل الاتصال يحفظ نتيجته. يتغير الرصيد عند ترحيل السداد من المالية.','Contact records the outcome. The balance changes when finance posts payment.')+'</p>':''}${CenterForms.table('collection-history:'+id,data.attempts.map(a=>({...a,color:({off:'closed',busy:'busy',no_answer:'unanswered',answered:'answered'})[a.outcome]||'',outcome:(getLocale()==='ar'?a.outcomeSnapshot?.nameAr:a.outcomeSnapshot?.nameEn)||data.configuration.outcomes.find(o=>o.id===a.outcome)?.[getLocale()==='ar'?'nameAr':'nameEn']||t('محاولة محفوظة','Saved attempt'),createdAt:WorkspaceUI.dateTime(a.createdAt),nextAt:WorkspaceUI.dateTime(a.nextAt),createdBy:(getLocale()==='ar'?a.author?.nameAr:a.author?.nameEn)||a.author?.nameAr||a.author?.nameEn||app.state.users.find(u=>u.id===a.createdBy)?.fullName||t('موظف مخول','Authorized employee')})),[['taskNumber',t('رقم المهمة','Task number')],['nextTaskNumber',t('المهمة التالية','Next task')],['actionKind',t('نوع الإجراء','Action'),r=>e(r.actionKind==='payment'?t('ربط تحصيل معتمد','Approved receipt link'):t('اتصال','Contact'))],['outcome',t('نتيجة المحاولة','Outcome'),r=>'<span class="contact-outcome '+e(r.color||'')+'">'+e(r.outcome)+'</span>'],['note',t('الملاحظة','Note')],['createdAt',t('التاريخ','Date')],['nextAt',t('المتابعة','Follow-up')],['createdBy',t('الموظف','Employee')]])}<button type="button" data-record class="primary-btn">${data.collaborative?t('تسجيل مكالمة','Record a call'):t('تسجيل محاولة جديدة','Record new attempt')}</button><button type="button" data-customer class="secondary-btn" ${data.canOpenCustomer===false?'hidden':''}>${t('ملف العميل','Customer profile')}</button>${data.transferId?`<button type="button" data-accept-transfer class="primary-btn">${t('استلام المتابعة','Accept follow-up')}</button>`:''}${data.canRequestTransfer?`<button type="button" data-request-transfer class="secondary-btn">${t('نقل المتابعة','Transfer follow-up')}</button>`:''}${data.canReassign&&!data.canRequestTransfer?`<button type="button" data-reassign class="secondary-btn">${t('نقل المتابعة','Reassign follow-up')}</button>`:''}${data.canRecordReceipt?`<button type="button" data-collection-receipt class="secondary-btn">${t('تسجيل قبض','Record receipt')}</button>`:''}<button type="button" data-close class="secondary-btn">${t('إغلاق','Close')}</button><p role="alert"></p>`;document.body.append(dialog);FloatingRecords.open(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});WorkspaceUI.displayDates();dialog.querySelector('[data-close]').onclick=()=>dialog.remove();dialog.querySelector('[data-customer]').onclick=async()=>{try{await CustomerUI.open(data.customer.id);dialog.remove();}catch(err){dialog.querySelector('[role=alert]').textContent=err.message;}};if(['Completed','Closed'].includes(data.task.state))dialog.querySelector('[data-record]').disabled=true;
 dialog.querySelector('[data-accept-transfer]')?.addEventListener('click',async event=>{
  const button=event.currentTarget;button.disabled=true;
  try{await acceptTransfer(id,data.transferId);dialog.remove();}
  catch(err){dialog.querySelector('[role=alert]').textContent=err.message;}
  finally{button.disabled=false;}
 });
 dialog.querySelector('[data-request-transfer]')?.addEventListener('click',async()=>{
  try{
   const {employees}=await api('collections/tasks/'+id+'/transfer-options');
   if(!employees.length){
    dialog.querySelector('[role=alert]').textContent=t('لا يوجد محصّل آخر مخوّل.','No other collector is authorized.');
    return;
   }
   CenterForms.form(t('نقل المتابعة','Transfer follow-up'),[
    {name:'employeeId',ar:'المحصّل',en:'Collector',options:employees.map(employee=>({id:employee.id,name:t(employee.nameAr,employee.nameEn)}))}
   ],async(d,key)=>{
    await api('collections/tasks/'+id+'/request-transfer','POST',d,key);
    dialog.querySelector('[role=alert]').textContent=t('أُرسل الطلب. المتابعة تبقى عندك حتى يقبل المحصّل.','Request sent. You remain responsible until the collector accepts.');
   });
  }catch(err){dialog.querySelector('[role=alert]').textContent=err.message;}
 });
 dialog.querySelector('[data-reassign]')?.addEventListener('click',async()=>{
  try{
   await openAssignment({id,companyId:data.companyId,customerId:data.customer.id,currency:data.account.currency,reassign:true});
   dialog.remove();
  }catch(err){dialog.querySelector('[role=alert]').textContent=err.message;}
 });
 dialog.querySelector('[data-collection-receipt]')?.addEventListener('click',()=>{
  const receipt=CenterForms.form(t('تسجيل قبض نقدي','Record cash receipt'),[
   {name:'invoiceId',ar:'الفاتورة',en:'Invoice',options:data.receiptInvoices.map(b=>({id:b.id,name:'#'+b.number+' — '+invoiceName(b)+' — '+WorkspaceUI.formatNumber(b.outstanding)+' '+data.account.currency}))},
   {name:'amount',ar:'المبلغ المقبوض فعليًا',en:'Actual amount received'},
   {name:'receivedOn',ar:'تاريخ القبض',en:'Receipt date',type:'date',value:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dubai'}).format(new Date())}
  ],async(d,key)=>{
   await api('ledger/collections/invoices','POST',{taskId:id,companyId:data.companyId,customerId:data.customer.id,
    currency:data.account.currency,siteId:d.siteId||undefined,receivedOn:d.receivedOn,actualCashReceived:true,invoices:[{invoiceId:d.invoiceId,amount:d.amount}]},key);
   dialog.remove();MyWorkUI.invalidate();await open(id);await MyWorkUI.refresh();
  });
  LedgerUI.bindCashSite(receipt,data.companyId);
 });
 if(data.collaborative)dialog.querySelector('[data-record]').onclick=()=>{
  const form=CenterForms.form(t('تسجيل مكالمة','Record a call'),[
   {name:'phoneId',ar:'رقم التواصل',en:'Contact phone',options:data.customer.phones.map(phone=>({id:phone.id,name:phone.number}))},
   {name:'outcome',ar:'النتيجة',en:'Outcome',options:data.configuration.chainOutcomes.map(outcome=>({id:outcome.id,name:t(outcome.nameAr,outcome.nameEn)}))},
   {name:'note',ar:'الملاحظة (مطلوبة عند الرد)',en:'Note (required when answered)',required:false}
  ],async(d,key)=>{
   if(actor!==ABCentral.actor?.id)throw Error('staleSession');
   await api('collections/tasks/'+id+'/attempts','POST',{chainVersion:2,collaborative:true,...d},key);
   dialog.remove();
   MyWorkUI.invalidate();
   await MyWorkUI.refresh();
  });
  const note=form.querySelector('[name=note]'),outcome=form.querySelector('[name=outcome]');
  outcome.onchange=()=>{note.required=outcome.value==='answered';};outcome.onchange();
 };
 else dialog.querySelector('[data-record]').onclick=()=>{const editor=CenterForms.form(t('تسجيل نتيجة التواصل','Record contact outcome'),[...(data.account?[]:[{name:'appointmentMissed',type:'checkbox',ar:'لم يحضر العميل لموعد التسليم المستحق',en:'Customer missed the due payment appointment'},...(data.receipts?.length?[{name:'receiptId',ar:'سند القبض المعتمد عند التسليم الفعلي',en:'Approved receipt for actual payment',required:false,options:data.receipts.map(r=>({id:r.id,name:'#'+r.receipt_number+' — '+WorkspaceUI.formatNumber(r.amount)}))}]:[])]),{name:'phoneId',ar:'رقم التواصل',en:'Contact phone',options:data.customer.phones.map(p=>({id:p.id,name:p.number}))},{name:'outcome',ar:'النتيجة',en:'Outcome',options:(data.configuration.chainOutcomes||data.configuration.outcomes).map(o=>({id:o.id,name:getLocale()==='ar'?o.nameAr:o.nameEn}))},{name:'note',ar:'الملاحظة (مطلوبة عند الرد)',en:'Note (required when answered)',required:false},{name:'followupType',ar:'نوع المتابعة عند الرد',en:'Follow-up after answering',required:false,options:[{id:'',name:t('لا توجد متابعة','No follow-up')},{id:'payment',name:t('تسليم المبلغ','Payment appointment')},{id:'call',name:t('إعادة اتصال','Call again')},{id:'visit',name:t('زيارة أو مقابلة','Visit/meeting')}]},{name:'nextAt',ar:'موعد وعد الدفع أو المتابعة (بتوقيت دبي)',en:'Promise or optional follow-up time (Dubai)',type:'datetime-local',required:false}],async(d,key)=>{if(actor!==ABCentral.actor?.id)throw Error('staleSession');const result=await api('collections/tasks/'+id+'/attempts','POST',{chainVersion:2,...(data.account?{}:{appointmentMissed:d.appointmentMissed}),...(d.receiptId?{receiptId:d.receiptId}:{}),...(d.outcome==='answered'&&d.followupType?{followupType:d.followupType}:{}),outcome:d.outcome,phoneId:d.phoneId,note:d.note,...(d.outcome==='answered'&&d.nextAt?{nextAt:new Date(d.nextAt+'+04:00').toISOString()}:{})},key);dialog.remove();MyWorkUI.invalidate();if(!data.account||result.nextTaskId)await open(data.account?result.nextTaskId:id);if(['tasks','dashboard'].includes(app.state.currentPage))await MyWorkUI.refresh();});const form=editor.querySelector('form'),update=()=>{const answered=form.elements.outcome.value==='answered',paid=!!form.elements.receiptId?.value&&Number(data.invoice.outstanding)<=0;form.elements.note.required=answered;for(const name of ['followupType','nextAt']){const n=form.elements[name];n.closest('label').hidden=!answered||paid;n.disabled=!answered||paid;}form.elements.nextAt.required=answered&&!paid&&!!form.elements.followupType.value;if(form.elements.appointmentMissed)form.elements.appointmentMissed.closest('label').hidden=!(data.task.followupType==='payment'&&new Date(data.task.dueAt)<=new Date());};form.elements.outcome.onchange=update;if(form.elements.receiptId)form.elements.receiptId.onchange=update;form.elements.followupType.onchange=update;update();};
  return true;
 }
 async function report(companies,employees=[],employeeId=''){const dialog=document.createElement('dialog');dialog.dataset.centerOwned='1';dialog.className='record-form-dialog';dialog.innerHTML=`<h2>${t('نتائج متابعة التحصيل','Collection follow-up results')}</h2><form class="form-grid"><label>${t('الشركة','Company')}<select class="input" name="companyId">${companies.map(c=>`<option value="${e(c.id)}">${e(c.name)}</option>`).join('')}</select></label><label>${t('الموظف','Employee')}<select class="input" name="employeeId" data-reference-search><option value="">${t('المسموح بعرضه','Authorized staff')}</option>${employees.map(x=>`<option value="${e(x.id)}" ${x.id===employeeId?'selected':''}>${e(x.name)}</option>`).join('')}</select></label><label>${t('من','From')}<input class="input" type="date" name="from"></label><label>${t('إلى','To')}<input class="input" type="date" name="to"></label><button class="primary-btn" type="submit">${t('عرض التقرير','Show report')}</button></form><div data-results></div><p role="alert"></p><button type="button" data-close>${t('إغلاق','Close')}</button>`;document.body.append(dialog);FloatingRecords.open(dialog);dialog.querySelector('[data-close]').onclick=()=>dialog.remove();const form=dialog.querySelector('form');form.onsubmit=async ev=>{ev.preventDefault();if(form._saving)return;form._saving=true;try{const q=new URLSearchParams([...new FormData(form)].filter(([,v])=>v));const r=await api('collections/report?'+q),names={attempts:t('محاولات الاتصال','Contact attempts'),off:t('مغلق','Switched off'),busy:t('مشغول','Busy'),no_answer:t('لا يرد','No answer'),answered:t('رد','Answered'),appointments:t('المواعيد المحددة','Appointments'),dueAppointments:t('المواعيد التي حان وقتها','Due appointments'),missedAppointments:t('مواعيد لم يلتزم بها العميل','Missed payment appointments')};dialog.querySelector('[data-results]').innerHTML=RecordLayout.values(Object.entries(names).map(([k,n])=>[n,r.counts[k]]))+`<h3>${t('الأرصدة الحالية المعتمدة للمطالبات المتابعة — منفصلة عن نتائج الاتصال','Current approved balances of followed-up invoices — separate from call results')}</h3>`+CenterForms.table('collection-report-balances',r.balances,[['currency',t('العملة','Currency')],['collected',t('المحصل المعتمد','Approved collected')],['outstanding',t('المتبقي','Remaining')],['overdue',t('المتأخر','Overdue')]])+CenterForms.table('collection-report-staff',r.employeePerformance,[['name',t('الموظف','Employee')],['attempts',t('الاتصالات المنفذة','Performed calls')],['answered',t('رد','Answered')],['off',t('مغلق','Off')],['busy',t('مشغول','Busy')],['no_answer',t('لا يرد','No answer')]])+CenterForms.table('collection-report-results',r.rows,[['taskNumber',t('رقم المهمة','Task number')],['employeeName',t('الموظف','Employee')],['actionKind',t('نوع الإجراء','Action'),a=>e(a.actionKind==='payment'?t('ربط تحصيل معتمد','Approved receipt link'):t('اتصال','Contact'))],['outcome',t('النتيجة','Outcome'),a=>'<span class="contact-outcome '+({off:'closed',busy:'busy',no_answer:'unanswered',answered:'answered'}[a.outcome]||'')+'">'+e(a.outcomeSnapshot?.[getLocale()==='ar'?'nameAr':'nameEn']||t('نتيجة تاريخية','Historical result'))+'</span>'],['note',t('الملاحظة','Note')],['createdAt',t('التنفيذ','Performed')],['nextAt',t('المتابعة','Follow-up')]]);WorkspaceUI.enhance();}catch(err){dialog.querySelector('[role=alert]').textContent=err.message;}finally{form._saving=false;}};await form.onsubmit({preventDefault(){}});}
 root.CollectionUI={open,openAssignment,report,acceptTransfer};
})(globalThis);
