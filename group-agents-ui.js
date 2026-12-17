(function(root){
 'use strict';
 const t=(ar,en)=>getLocale()==='ar'?ar:en;
 const e=value=>CenterForms.esc(value??'');
 const api=(path='',...args)=>CenterForms.api('group-agents'+path,...args);
 const available=()=>ABCentral.actor?.roleId==='owner'&&!ABCentral.viewAs;
 const labels={active:['مفعّل','Active'],paused:['متوقف','Paused'],expired:['منتهٍ','Expired'],'waiting-employee':['بانتظار الموظف','Waiting for employee'],queued:['في قائمة الانتظار','Queued'],running:['قيد التنفيذ','Running'],cancelled:['ملغى','Cancelled'],waiting:['بانتظار قرارك','Waiting for your decision'],review:['بانتظار المراجعة','Ready for review'],completed:['مكتمل','Completed'],
  'provider-unavailable':['تعذّر الاتصال بمزوّد الذكاء الاصطناعي','AI provider unavailable'],
  'provider-unconfigured':['إعداد مزوّد الذكاء الاصطناعي مطلوب','AI provider configuration required']};
 const status=key=>labels[key]?t(...labels[key]):key;
 let bootKey='',alertCache;
 function link(id){return '/?group-directives='+encodeURIComponent(id||'all');}
 function button(type,id){
  return available()?'<button type="button" class="secondary-btn" data-agent-record="'+e(type)+'" data-agent-id="'+e(id)+'">'+t('وجّه المدير','Direct the manager')+'</button>':'';
 }
 function companyOptions(data){
  return '<option value="">'+t('اختر الشركة','Select a company')+'</option>'+data.companies.map(co=>'<option value="'+e(co.id)+'">'+e(co.name)+'</option>').join('');
 }
 async function open(id,context){
  if(!available())return;
  document.getElementById('group-directives-dialog')?.close();
  const dialog=document.createElement('dialog');
  dialog.id='group-directives-dialog';
  dialog.className='record-form-dialog';
  dialog.innerHTML='<form method="dialog"><button aria-label="'+t('إغلاق','Close')+'">×</button></form><h2>'+t('وكلاء المجموعة — التوجيهات','Group agents — Directives')+'</h2><p role="alert"></p><div data-directives-content></div>';
  document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  const content=dialog.querySelector('[data-directives-content]'),notice=dialog.querySelector('[role=alert]');
  dialog.showModal();
  async function run(job){
   notice.textContent='';
   try{await job();}catch(error){notice.textContent=status(error.message);}
  }
  async function show(selected){
   const data=await api();
   const active=selected?await api('/'+selected):null;
   const companyName=d=>d.companyIds.map(id=>data.companies.find(co=>co.id===id)?.name).filter(Boolean).join('، ')||'—';
   content.innerHTML='<button class="secondary-btn" data-agent-list type="button">'+t('كل التوجيهات','All directives')+'</button> '+
    '<button class="secondary-btn" data-agent-new type="button">'+t('مدير ← توجيه جديد','Manager ← New directive')+'</button> '+
    '<button class="secondary-btn" data-agent-policies type="button">'+t('تفويض الوكلاء','Agent delegation')+'</button>'+
    (!active&&!context?'<ul>'+data.directives.map(d=>'<li><a href="'+e(link(d.id))+'" data-directive="'+e(d.id)+'">'+
     e(new Date(d.createdAt).toLocaleDateString('en-GB'))+' · '+e(companyName(d))+' · '+e(d.reference?.number||'—')+' · '+t('مدير','Manager')+' · '+e(status(d.status))+
     ' · '+e(new Date(d.updatedAt).toLocaleString('en-GB'))+'</a></li>').join('')+'</ul>':'');
   content.querySelector('[data-agent-list]').onclick=()=>{context=null;void run(()=>show());};
   content.querySelector('[data-agent-new]').onclick=()=>form(data,null);
   content.querySelector('[data-agent-policies]').onclick=()=>void run(async()=>{
    const section=document.createElement('section');
    const states=data.directives.reduce((counts,directive)=>{
     counts[directive.status]=(counts[directive.status]||0)+1;
     return counts;
    },{});
    section.innerHTML='<h3>'+t('حالات التوجيهات المعروضة','Displayed directive states')+'</h3><ul>'+
     Object.entries(states).map(([state,count])=>'<li>'+e(status(state))+' · '+e(count)+'</li>').join('')+'</ul>';
    const policies=await api('/policies');
    content.querySelector('[data-policy-section]')?.remove();
    section.dataset.policySection='';
    for(const agent of policies){
     const settings=document.createElement('form');
     const actions={
      manager:{research_review:t('مراجعة البحث','Review research'),plan_directive:t('تحليل التوجيه','Plan directive'),manage_manual_task:t('تعديل مهمة يدوية مفتوحة','Update open manual task'),create_manual_task:t('إنشاء مهمة يدوية وإسنادها','Create and assign manual task')},
      marketer:{research_draft:t('إعداد البحث','Draft research'),marketing_opportunity:t('تسجيل فرصة','Record opportunity'),preview_assignment:t('معاينة التكليف','Preview assignment')},
      collector:{collection_followup:t('متابعة التحصيل','Collection follow-up'),preview_assignment:t('معاينة التكليف','Preview assignment'),collection_report:t('تقرير التحصيل','Collection report')},
      auditor:{audit_review:t('مراجعة التدقيق','Audit review'),preview_assignment:t('معاينة التكليف','Preview assignment')}
     }[agent.role];
     settings.innerHTML='<h4>'+e(agent.name)+'</h4>'+
      '<p>'+e(agent.id)+' · '+e(agent.month)+' · '+t('المبلغ المحجوز بالدولار','Reserved USD')+' '+e(agent.usage.reservedMicros/1e6)+' · '+t('التكلفة المقدّرة من الطلبات المقاسة','Estimated cost from metered calls')+' '+
      e(agent.usage.estimatedMicros===undefined?'—':agent.usage.estimatedMicros/1e6)+'</p>'+
      '<label><input type="checkbox" name="enabled" '+(agent.policy.enabled?'checked':'')+'>'+t('مفعّل','Enabled')+'</label>'+
      '<label>'+t('الشركات المفوضة','Delegated companies')+'<select name="companies" multiple>'+
      data.companies.map(co=>'<option value="'+e(co.id)+'" '+(agent.policy.companyIds.includes(co.id)?'selected':'')+'>'+e(co.name)+'</option>').join('')+'</select></label>'+
      Object.entries(actions).map(([action,label])=>'<label><input type="checkbox" name="action" value="'+e(action)+'" '+
       (agent.policy.actions.includes(action)?'checked':'')+'>'+e(label)+'</label>').join('')+
      '<label>'+t('الميزانية الشهرية بالدولار','Monthly budget in USD')+
      '<input name="budget" type="number" min="0" max="1000" step="0.000001" value="'+e(agent.policy.monthlyBudgetMicros/1e6)+'" required></label>'+
      '<button class="secondary-btn">'+t('حفظ التفويض','Save delegation')+'</button>';
     settings.onsubmit=event=>{
      event.preventDefault();
      const input=new FormData(settings);
      const button=settings.querySelector('button');
      button.disabled=true;
      void run(async()=>{
       await api('/policies/'+agent.role,'POST',{enabled:input.has('enabled'),companyIds:input.getAll('companies'),
        actions:input.getAll('action'),monthlyBudgetMicros:Math.round(Number(input.get('budget'))*1e6)});
       notice.textContent=t('حُفظ التفويض.','Delegation saved.');
      }).finally(()=>{button.disabled=false;});
     };
     section.append(settings);
    }
    const schedule=document.createElement('form');
    const newScheduleId=crypto.randomUUID();
    const saved=await api('/research-schedules');
    schedule.innerHTML='<h4>'+t('التوجيهات والتقارير الدورية','Recurring directives and reports')+'</h4>'+
     '<label>'+t('الجدول المراد تعديله','Schedule to edit')+'<select name="editSchedule"><option value="">'+t('جدول جديد','New schedule')+'</option>'+
     saved.filter(item=>item.scheduleId).map(item=>'<option value="'+e(item.scheduleId)+'">'+e(item.text)+'</option>').join('')+'</select></label>'+
     '<ul>'+saved.map(item=>'<li>'+e((item.companyIds||[item.companyId]).map(id=>data.companies.find(co=>co.id===id)?.name).filter(Boolean).join('، '))+' · '+
      e(item.frequency)+' · '+e(!item.enabled?'—':item.nextAt?new Date(item.nextAt).toLocaleString(undefined,{timeZone:'Asia/Dubai'}):item.nextOn)+(item.lastRun?.id?' · <a href="'+e(link(item.lastRun.id))+'">'+t('آخر تشغيل','Last run')+' · '+e(status(item.lastRun.status))+'</a>':'')+(item.lastRun?.failure?' · '+e(item.lastRun.failure):'')+' · '+
      e(status(item.state||(item.enabled?'active':'paused')))+'</li>').join('')+'</ul>'+
     '<label>'+t('الشركة','Company')+'<select name="companies" multiple required>'+companyOptions(data)+'</select></label>'+
     '<label>'+t('نوع التقرير','Report type')+'<select name="kind"><option value="research">'+t('تطوير الأعمال','Business development')+
     '</option><option value="collection">'+t('التحصيل','Collections')+'</option><option value="oversight">'+t('الرقابة','Oversight')+'</option></select></label>'+
     '<label>'+t('الدورية','Cadence')+'<select name="frequency"><option value="daily">'+t('يومي','Daily')+
     '</option><option value="weekly">'+t('أسبوعي','Weekly')+'</option><option value="monthly">'+t('شهري','Monthly')+
     '</option><option value="custom">'+t('كل عدد محدد من الأيام','Custom days')+'</option></select></label>'+
     '<label>'+t('عدد الأيام للدورية المخصصة','Custom interval days')+'<input name="intervalDays" type="number" min="1" max="365"></label>'+
     '<label>'+t('تاريخ أول تنفيذ','First run date')+'<input name="firstOn" type="date" required></label>'+
     '<label>'+t('الوقت بتوقيت الإمارات','Time in UAE')+'<input name="at" type="time" value="00:00" required></label>'+
     '<label>'+t('تاريخ الانتهاء','End date')+'<input name="endOn" type="date"></label>'+
     '<label><input name="enabled" type="checkbox">'+t('تفعيل الجدول','Enable schedule')+'</label>'+
     '<label><input name="cancelled" type="checkbox">'+t('إلغاء الجدول نهائياً','Cancel schedule permanently')+'</label>'+
     '<label>'+t('مستلمو التقرير','Report recipients')+'<select name="recipientIds" multiple required></select></label>'+
     '<label>'+t('المسؤول عن متابعة النتائج','Human follow-up owner')+'<select name="responsibleUserId"><option value="">'+t('بدون مسؤول','No assignee')+'</option></select></label>'+
     '<label><input name="channels" value="internal" type="checkbox" checked>'+t('الإشعار الداخلي','Internal notification')+'</label>'+
     '<label><input name="channels" value="whatsapp" type="checkbox">'+t('واتساب — يتطلب اعتماد القناة','WhatsApp — requires approved channel')+'</label>'+
     '<label>'+t('موضوع البحث','Research topic')+'<textarea name="text" required maxlength="4000"></textarea></label>'+
     '<p>'+t('تُراجع صلاحيات المستلمين عند التنفيذ والقراءة. واتساب غير مفعّل حالياً.','Recipient permissions are checked at delivery and reading. WhatsApp is not activated.')+'</p>'+
     '<button type="button" class="secondary-btn" data-assistant-mic aria-pressed="false"><span>'+t('إملاء موضوع التقرير','Dictate report topic')+'</span></button>'+
     '<p role="status" data-assistant-voice-status></p><button class="secondary-btn">'+t('حفظ الجدول','Save schedule')+'</button>';
    const selectedCompanies=()=>[...schedule.elements.companies.selectedOptions].map(option=>option.value).filter(Boolean).sort();
    const matchingSchedule=()=>saved.find(row=>row.scheduleId===schedule.elements.editSchedule.value);
    let recipientEpoch=0;
    async function recipients(item){
     const epoch=++recipientEpoch,ids=selectedCompanies(),kind=schedule.elements.kind.value;
     const chosen=item?.recipientIds||[...schedule.elements.recipientIds.selectedOptions].map(o=>o.value);
     const responsible=item?.responsibleUserId||schedule.elements.responsibleUserId.value;
     const rows=ids.length?await api('/report-recipients?'+new URLSearchParams({companies:ids.join(','),kind})):[];
     if(epoch!==recipientEpoch)return;
     const select=schedule.elements.recipientIds;
     select.replaceChildren(...rows.map(u=>new Option(u.name+' · '+u.role,u.id,false,chosen.includes(u.id)||(!chosen.length&&u.id===ABCentral.actor.id))));
     schedule.elements.responsibleUserId.replaceChildren(new Option(t('بدون مسؤول','No assignee'),''),...rows.map(u=>new Option(u.name,u.id,false,u.id===responsible)));
    }
    schedule.elements.companies.onchange=()=>void run(()=>recipients());
    schedule.elements.kind.onchange=()=>void run(()=>recipients());
    const loadSchedule=()=>{
     const item=matchingSchedule();
     for(const name of ['firstOn','text','endOn','intervalDays','at'])schedule.elements[name].value=item?.[name]||(name==='at'?'00:00':'');
     schedule.elements.enabled.checked=Boolean(item?.enabled);schedule.elements.cancelled.checked=item?.state==='cancelled';
     for(const channel of schedule.querySelectorAll('[name=channels]'))channel.checked=(item?.channels||['internal']).includes(channel.value);
     void run(()=>recipients(item));
    };
    schedule.elements.editSchedule.onchange=()=>{
     const loaded=saved.find(row=>row.scheduleId===schedule.elements.editSchedule.value);
     if(loaded){
      for(const item of schedule.elements.companies.options)item.selected=(loaded.companyIds||[loaded.companyId]).includes(item.value);
      schedule.elements.kind.value=loaded.kind||'research';
      schedule.elements.frequency.value=loaded.frequency;
     }
     loadSchedule();
    };
    schedule.onsubmit=event=>{
     event.preventDefault();
     const form=new FormData(schedule),button=schedule.querySelector('button[type=submit]')||schedule.querySelector('button:not([type])'),companyIds=selectedCompanies();
     if(!companyIds.length)return;
     const old=matchingSchedule();
     const scheduleId=old?.scheduleId||(old?undefined:newScheduleId);
     button.disabled=true;
     void run(async()=>{
      await api('/research-schedules','POST',{...(scheduleId?{scheduleId}:{}),companyIds,kind:form.get('kind'),frequency:form.get('frequency'),firstOn:form.get('firstOn'),at:form.get('at'),
       ...(form.get('endOn')?{endOn:form.get('endOn')}:{}),...(form.get('intervalDays')?{intervalDays:Number(form.get('intervalDays'))}:{}),
       text:form.get('text'),enabled:form.has('enabled')&&!form.has('cancelled'),state:form.has('cancelled')?'cancelled':form.has('enabled')?'active':'paused',recipientIds:form.getAll('recipientIds'),responsibleUserId:form.get('responsibleUserId')||null,channels:form.getAll('channels'),sources:old?.sources||[]});
      content.querySelector('[data-agent-policies]').click();
     }).finally(()=>{button.disabled=false;});
    };
    section.append(schedule);
    root.DashboardUI?.bindAssistantDictation(dialog,schedule,()=>dialog.open&&schedule.isConnected,'text');
    content.append(section);
   });
   for(const item of content.querySelectorAll('[data-directive]'))item.onclick=event=>{event.preventDefault();void run(()=>show(item.dataset.directive));};
   if(context&&!active)form(data,null);
   if(active){
    const view=document.createElement('section');
    view.innerHTML='<h3>'+e(status(active.status))+'</h3><p>'+e(companyName(active))+'</p>'+
     (active.reference?'<a href="'+e(active.reference.url)+'">'+e(active.reference.number)+'</a>':'')+
     '<ol>'+active.messages.map(m=>'<li><strong>'+e(m.author==='owner'?t('المالك','Owner'):t('مدير','Manager'))+'</strong><p>'+e(m.text)+'</p></li>').join('')+'</ol>'+
     '<p>'+e(active.understanding)+'</p><ul>'+active.tasks.map(task=>'<li>'+e(task.agent)+' · '+e(companyName({companyIds:[task.companyId]}))+' · '+e(task.description)+' · '+e(task.dueOn||'—')+' · '+e(task.result?.text||task.status)+'</li>').join('')+'</ul><p>'+e(active.result)+'</p>';
    if(active.reportDelivery){
     const detail=document.createElement('section');
     const d=active.reportDelivery;
     detail.innerHTML='<h4>'+t('توزيع التقرير والمتابعة','Report delivery and follow-up')+'</h4><p>'+e(d.state)+' · '+e(d.responsibleUserId||'—')+'</p>'+
      '<ul>'+(d.recipients||[]).map(r=>'<li>'+e(r.userId)+' · '+e(r.internal)+' · '+e(r.whatsapp)+'</li>').join('')+'</ul>'+
      (d.followup?'<p>'+e(d.followup.state)+' · '+e(d.followup.note)+'</p>':'');
     view.append(detail);
    }
    if(active.scheduleCommand){
     const proposal=active.scheduleProposal;
     if(proposal){
      const detail=document.createElement('pre');
      detail.style.whiteSpace='pre-wrap';detail.style.overflowWrap='anywhere';
      const display=(key,value)=>Array.isArray(value)?value.map(id=>active.scheduleContext.users.find(u=>u.id===id)?.name||active.scheduleContext.companies.find(c=>c.id===id)?.name||id).join('، '):active.scheduleContext.users.find(u=>u.id===value)?.name||value;
      detail.textContent=[proposal.action,active.scheduleContext.schedules.find(s=>s.scheduleId===proposal.targetId)?.text||'',...Object.entries(proposal.changes).map(([k,v])=>k+': '+display(k,v))].join('\n');
      view.append(detail);
     }
     if(active.status==='review'&&proposal&&!proposal.question&&!active.scheduleSaved){
      const confirm=document.createElement('button');confirm.type='button';confirm.className='primary-btn';
      confirm.textContent=t('اعتماد وحفظ الجدول','Confirm and save schedule');
      confirm.onclick=()=>{confirm.disabled=true;void run(async()=>{await api('/'+active.id+'/schedule-confirm','POST',{confirm:true});await show(active.id);}).finally(()=>confirm.disabled=false);};
      view.append(confirm);
     }
     if(active.scheduleSaved){const p=document.createElement('p');p.textContent=t('تم حفظ الجدول','Schedule saved')+' · '+status(active.scheduleSaved.state);view.append(p);}
    }
    if(active.providerFailure){
     const error=document.createElement('p');
     const reasons={
      manualTaskChangedOrOutsideScope:['تغيرت المهمة أو خرجت عن نطاق التفويض','Task changed or fell outside delegation'],
      agentBudgetExceeded:['بلغ الوكيل حد الميزانية','Agent budget exceeded'],
      agentDelegationRequired:['تفويض البحث مسحوب أو غير مفعّل','Research delegation disabled or revoked'],
      agentScopeRevoked:['لم يعد نطاق البحث متاحًا','Research scope is no longer active'],
      agentPricingRequired:['إعداد تسعير النموذج مطلوب','Model pricing configuration required'],
      timeout:['انتهت مهلة المزوّد','Provider timed out'],network:['تعذّر الاتصال الشبكي','Provider network error'],
      http_rejected:['رفض المزوّد الطلب','Provider rejected the request'],response_json:['استجابة المزوّد ليست JSON صالحًا','Invalid provider response JSON'],
      completion_missing:['لم يصل محتوى قابل للمعالجة','No usable completion'],completion_incomplete:['استجابة المزوّد غير مكتملة','Incomplete completion'],
      plan_json:['محتوى الخطة ليس JSON صالحًا','Invalid plan JSON'],plan_schema:['الخطة تخالف المخطط المطلوب','Plan schema mismatch']};
     error.textContent=reasons[active.providerFailure]?t(...reasons[active.providerFailure]):status(active.status);
     view.append(error);
    }
    for(const task of active.tasks.filter(row=>Array.isArray(row.result?.balances))){
     const report=document.createElement('p');
     report.textContent=task.result.balances.map(row=>row.currency+' '+t('المستحق','Outstanding')+' '+row.outstanding+
      ' · '+t('المتأخر','Overdue')+' '+row.overdue).join('، ');
     view.append(report);
    }
    if(root.CommunicationUI?.enabled()&&active.result){
     const translation=document.createElement('form');
     translation.innerHTML='<label>'+t('معرّف محادثة التواصل','Communication thread ID')+'<input name="thread" required></label>'+
      '<label>'+t('لغة معاينة الملخص','Summary preview language')+'<select name="locale">'+
      '<option value="ar">العربية</option><option value="en">English</option><option value="ur">اردو</option>'+
      '<option value="ml">മലയാളം</option></select></label>'+
      '<button class="secondary-btn">'+t('معاينة الترجمة عبر مركز التواصل','Preview translation in Communication Center')+'</button><p aria-live="polite"></p>';
     translation.onsubmit=event=>{
      event.preventDefault();
      const input=new FormData(translation),thread=String(input.get('thread')).trim();
      if(!/^[a-f0-9-]{36}$/i.test(thread))return;
      const button=translation.querySelector('button');
      button.disabled=true;
      void run(async()=>{
       const result=await CenterForms.api('communication/'+encodeURIComponent(thread)+'/translate','POST',
        {locale:input.get('locale'),text:active.result.slice(0,4096)},crypto.randomUUID());
       translation.querySelector('p').textContent=result.translated;
      }).finally(()=>{button.disabled=false;});
     };
     view.append(translation);
    }
    if(active.manualTaskResult){
     const result=document.createElement('p');
     result.textContent=(active.manualTaskResult.created?t('موعد المهمة الجديدة','New task due date'):t('موعد المهمة بعد التصحيح','Corrected task due date'))+' · '+active.manualTaskResult.dueOn;
     view.append(result);
    }
    if(active.execution?.length||active.attachments?.length){
     const details=document.createElement('section');
     details.innerHTML=(active.execution?.length?'<h4>'+t('متابعة تنفيذ الموظف','Employee execution')+'</h4><ul>'+
      active.execution.map(task=>'<li>#'+e(task.number)+' · '+e(task.state)+' · '+e(task.completedAt||task.dueOn||'—')+' · '+e(task.lastOutcome||'—')+'</li>').join('')+'</ul>':'')+
      (active.attachments?.length?'<h4>'+t('المستندات المرتبطة','Linked documents')+'</h4><ul>'+
       active.attachments.map(document=>'<li>'+e(document.id)+'</li>').join('')+'</ul>':'');
     if(root.CommunicationUI?.enabled()&&active.execution?.length){
      const connect=document.createElement('form');
      connect.innerHTML='<label>'+t('معرّف محادثة مركز التواصل','Communication thread ID')+'<input name="thread" required></label>'+
       '<label>'+t('مهمة التنفيذ','Execution task')+'<select name="number">'+active.execution.map(task=>
        '<option value="'+e(task.number)+'">#'+e(task.number)+'</option>').join('')+'</select></label>'+
       '<button class="secondary-btn">'+t('ربط المهمة بالمحادثة','Link task to thread')+'</button>';
      const operations=new Map();
      connect.onsubmit=event=>{
       event.preventDefault();
       const values=new FormData(connect),thread=String(values.get('thread')).trim();
       if(!/^[a-f0-9-]{36}$/i.test(thread))return;
       const submit=connect.querySelector('button');
       submit.disabled=true;
       void run(async()=>{
        const number=values.get('number'),key=thread+':'+number;
        if(!operations.has(key))operations.set(key,crypto.randomUUID());
        await CenterForms.api('communication/'+encodeURIComponent(thread)+'/link','POST',{number},operations.get(key));
        notice.textContent=t('رُبطت المهمة في مركز التواصل.','Task linked in Communication Center.');
       }).finally(()=>{submit.disabled=false;});
      };
      details.append(connect);
     }
     view.append(details);
    }
    if(active.research){
     const section=document.createElement('section');
     const study=active.research;
     const sources=study.sourceSnapshots||active.researchSources||[];
     const refs=indexes=>indexes.map(index=>sources[index]?.title).filter(Boolean).join('، ');
     section.innerHTML='<h4>'+t('دراسة مسوق','Marketer research')+'</h4><p>'+e(study.summary)+'</p>'+
      '<ul>'+sources.map(source=>'<li>'+e(source.title)+' · '+e(source.observedOn)+' · '+e(source.url||'')+(source.refreshStatus?' · '+e(source.refreshStatus)+' '+e(source.checkedAt||''):'')+'</li>').join('')+'</ul>'+
      '<ul>'+study.findings.map(finding=>'<li>'+e(finding.finding)+' · '+e(refs(finding.sourceIndexes))+'</li>').join('')+'</ul>';
     if(study.managerReview)section.insertAdjacentHTML('beforeend','<h5>'+t('مراجعة المدير','Manager review')+'</h5><p>'+e(study.managerReview.summary)+'</p>');
     for(const [index,opportunity] of study.opportunities.entries()){
      const card=document.createElement('article');
      const info=[
       [t('الملاءمة','Fit'),opportunity.fit],[t('رأس المال','Capital'),opportunity.capital],
       [t('الإيرادات','Revenue'),opportunity.revenue],[t('الأرباح','Profit'),opportunity.profit],
       [t('التكاليف','Costs'),opportunity.cost],[t('العملة','Currency'),opportunity.currency],
       [t('المخاطر','Risks'),opportunity.risks],[t('المدة','Duration'),opportunity.duration],
       [t('الجدوى','Feasibility'),opportunity.feasibility],[t('الأولوية','Priority'),opportunity.priority],
       [t('الثقة','Confidence'),opportunity.confidence],[t('المصادر','Sources'),refs(opportunity.sourceIndexes)],
       [t('الافتراضات','Assumptions'),opportunity.assumptions],[t('رأي المدير','Manager opinion'),study.managerReview?.opinions[index]],[t('توصية مسوق','Marketer recommendation'),opportunity.recommendation]
      ];
      card.innerHTML='<h5>'+e(opportunity.name)+'</h5><p>'+e(opportunity.description)+'</p><dl>'+
       info.map(([label,value])=>'<dt>'+e(label)+'</dt><dd>'+e(value??'—')+'</dd>').join('')+'</dl>';
      const decisions=study.reviews[index]||[];
      for(const decision of decisions){
       const line=document.createElement('p');
       line.textContent=[decision.decision,decision.decisionReason].join(' · ');
       card.append(line);
      }
      for(const outcome of study.outcomes[index]||[]){
       const line=document.createElement('p');
       line.textContent=[outcome.measuredOn,t('الإيراد','Revenue')+' '+(outcome.actualRevenue??'—'),
        t('الربح','Profit')+' '+(outcome.actualProfit??'—'),t('التكلفة','Cost')+' '+(outcome.actualCost??'—'),outcome.lessons].join(' · ');
       card.append(line);
       if(outcome.comparison){
        const delta=document.createElement('p');
        const labels={revenue:t('الإيراد','Revenue'),profit:t('الربح','Profit'),cost:t('التكلفة','Cost')};
        const differences=Object.entries(outcome.comparison).filter(([,value])=>value!==null);
        if(differences.length){
         delta.textContent=t('الفرق عن التوقع','Difference from forecast')+' · '+
          differences.map(([key,value])=>labels[key]+' '+value+' '+opportunity.currency).join(' · ');
         card.append(delta);
        }
       }
      }
      const appendForm=(kind,fields,button)=>{
       const entry=document.createElement('form');
       entry.innerHTML=fields+'<button class="secondary-btn">'+button+'</button>';
       const operationId=crypto.randomUUID();
       entry.onsubmit=event=>{
        event.preventDefault();
        const submit=entry.querySelector('button');
        submit.disabled=true;
        const input=Object.fromEntries(new FormData(entry));
        if(kind==='outcome')for(const key of ['actualRevenue','actualProfit','actualCost'])input[key]=input[key]||null;
        void run(async()=>{await api('/'+active.id+'/research/'+kind,'POST',{operationId,opportunityIndex:index,...input});await show(active.id);})
         .finally(()=>{submit.disabled=false;});
       };
       card.append(entry);
      };
      const field=(name,label)=>'<label>'+label+'<textarea name="'+name+'" required maxlength="4000"></textarea></label>';
      if(study.managerReview)appendForm('review',
       '<label>'+t('قرار المالك','Owner decision')+'<select name="decision"><option value="study">'+t('مزيد من الدراسة','Study further')+
       '</option><option value="approved">'+t('معتمد','Approved')+'</option><option value="rejected">'+t('مرفوض','Rejected')+'</option></select></label>'+
       field('decisionReason',t('سبب القرار','Decision reason')),t('حفظ القرار','Save decision'));
      if(decisions.at(-1)?.decision==='approved'){
       appendForm('outcome','<label>'+t('تاريخ القياس','Measurement date')+'<input type="date" name="measuredOn" required></label>'+
        [['actualRevenue',t('الإيراد الفعلي','Actual revenue')],['actualProfit',t('الربح الفعلي','Actual profit')],['actualCost',t('التكلفة الفعلية','Actual cost')]]
         .map(([name,label])=>'<label>'+label+'<input name="'+name+'" inputmode="decimal"></label>').join('')+
        field('lessons',t('النتيجة والدروس','Outcome and lessons')),t('حفظ النتيجة','Save outcome'));
      }
      section.append(card);
     }
     view.append(section);
    }
    if(active.report){
     const report=document.createElement('section');
     report.innerHTML='<h4>'+t('تقرير السجلات','Records report')+' · '+e(active.report.asOf)+'</h4>'+
      active.report.companies.map(co=>'<h5>'+e(co.name)+'</h5><p>'+
       t('المهام المفتوحة والمتأخرة','Open and overdue tasks')+' · '+e(co.openTasks)+' / '+e(co.overdueTasks)+'</p>'+
       co.receivables.map(row=>'<p>'+e(row.currency)+' · '+t('المستحق والمتأخر','Outstanding and overdue')+
        ' · '+e(WorkspaceUI.formatNumber(row.outstanding))+' / '+e(WorkspaceUI.formatNumber(row.overdue))+'</p>').join('')).join('');
     view.append(report);
    }
    if(active.mode!=='report'&&!['queued','running','cancelled'].includes(active.status)&&active.tasks.some(task=>task.status==='proposed')){
     const preview=document.createElement('button');
     preview.type='button';
     preview.className='secondary-btn';
     preview.textContent=t('معاينة تكليفات الوكلاء','Preview agent assignments');
     const operationId=crypto.randomUUID();
     preview.onclick=()=>{
      preview.disabled=true;
      void run(async()=>{
       await api('/'+active.id+'/preview','POST',{operationId});
       await show(active.id);
      }).finally(()=>{preview.disabled=false;});
     };
     view.append(preview);
    }
    if(active.preview){
     const preview=document.createElement('section');
     preview.innerHTML='<h4>'+t('نتائج معاينة تكليفات الوكلاء','Agent assignment preview results')+'</h4>'+
      active.preview.results.map(result=>'<article><h5>'+e(result.agent)+' · '+e(companyName({companyIds:[result.companyId]}))+
       '</h5><p>'+e(result.text||status(result.status))+'</p></article>').join('');
     view.append(preview);
    }
    for(const task of active.tasks){
     if(task.status==='completed'&&task.result?.findings?.length){
      const findings=document.createElement('ul');
      findings.innerHTML=task.result.findings.map(row=>'<li>'+e(row.reference)+' · '+e(row.kind)+' · '+e(row.reasons.join('، '))+' · '+e(row.recommendation)+'</li>').join('');
      view.append(findings);
     }
     if(task.result?.recommendation){
      const measurement=document.createElement('p');
      measurement.textContent=task.result.recommendation+(task.result.comparison||[]).map(row=>' '+row.month+' · '+row.average_hours+' h ('+row.samples+')').join('');
      view.append(measurement);
     }
     if(task.status!=='proposed'||active.mode==='report'||['queued','running','cancelled'].includes(active.status))continue;
     const execution=document.createElement('form');
     execution.innerHTML='<strong>'+e(task.agent)+'</strong> '+
      (task.role==='collector'&&active.reference?.type==='invoice'?'<label>'+t('معرّف المحصّل المخوّل','Authorized collector ID')+'<input name="employeeId" required></label>':'')+
      (task.role==='marketer'?'<label>'+t('معرّف جهة التواصل','Prospect ID')+'<input name="prospectId"></label><label>'+t('العنوان','Title')+
       '<input name="title" required></label><label>'+t('المصدر','Source')+'<input name="source"></label>'+
       '<label>'+t('اسم جهة جديدة بالعربية','New prospect name in Arabic')+'<input name="nameAr"></label>'+
       '<label>'+t('اسم جهة جديدة بالإنجليزية','New prospect name in English')+'<input name="nameEn"></label>'+
       '<label>'+t('مسودة العرض، للمراجعة','Proposal draft for review')+'<textarea name="draft">'+e(task.draft||'')+'</textarea></label>':'')+
      '<button type="submit" class="secondary-btn">'+t('تنفيذ التكليف','Run task')+'</button>';
     execution.onsubmit=event=>{
      event.preventDefault();
      const send=execution.querySelector('button');send.disabled=true;
      const {nameAr,nameEn,...input}=Object.fromEntries([...new FormData(execution)].filter(([,value])=>value));
      if(nameAr||nameEn)input.prospect={nameAr,nameEn};
      void run(async()=>{await api('/'+active.id+'/tasks/'+task.id,'POST',input);alertCache=null;alerts();await show(active.id);}).finally(()=>{send.disabled=false;});
     };
     view.append(execution);
    }
    content.append(view);
    if(['queued','running'].includes(active.status)){
     const refresh=document.createElement('button');
     refresh.type='button';
     refresh.className='secondary-btn';
     refresh.textContent=t('تحديث حالة التوجيه','Refresh directive status');
     refresh.onclick=()=>void run(()=>show(active.id));
     const cancel=document.createElement('button');
     cancel.type='button';
     cancel.className='secondary-btn';
     cancel.textContent=t('إلغاء التوجيه','Cancel directive');
     cancel.onclick=()=>void run(async()=>{await api('/'+active.id+'/research/cancel','POST',{confirm:true});await show(active.id);});
     view.append(refresh,cancel);
    }else if(active.status!=='cancelled'&&!active.research?.managerReview&&(!active.scheduleCommand||['waiting','provider-unavailable','provider-unconfigured'].includes(active.status)))form(data,active);
   }
  }
  function form(data,directive){
   content.querySelector('[data-agent-form]')?.remove();
   const form=document.createElement('form');form.dataset.agentForm='';
   const optional=Boolean(directive);
   form.innerHTML=(context&&!directive?'<p>'+e(context.type==='invoice'?t('فاتورة','Invoice'):context.type==='customer'?t('ملف عميل','Customer file'):context.type==='vehicle'?t('ملف مركبة','Vehicle file'):t('طلب مركبة','Vehicle request'))+
    ' · <a href="'+e(context.url)+'">'+e(context.number)+'</a> · '+e(context.company.name)+'</p>':'')+
    (!context&&!directive?.companyIds.length?'<label>'+t('الشركة','Company')+'<select name="companyIds" multiple size="3">'+companyOptions(data)+'</select></label>':'')+
    (!directive?'<label>'+t('نوع التوجيه','Directive type')+'<select name="mode"><option value="plan">'+t('توجيه عام','General directive')+
    '</option><option value="executive">'+t('توجيه تنفيذي مفوّض','Delegated executive directive')+'</option><option value="report">'+t('تقرير فقط','Report only')+'</option>'+
    (!context?'<option value="schedule">'+t('إدارة تقرير دوري عبر مدير','Manage recurring report with Manager')+'</option><option value="research">'+t('بحث تطوير الأعمال','Business development research')+'</option><option value="strategy">'+t('دراسة استراتيجية للشركات','Company strategy study')+'</option>':'')+'</select></label>':'')+
    (!directive&&!context?'<fieldset data-research-source hidden><legend>'+t('مصدر البحث','Research source')+'</legend>'+
     '<label>'+t('عنوان المصدر','Source title')+'<input name="sourceTitle" maxlength="200"></label>'+
     '<label>'+t('رابط المصدر','Source URL')+'<input name="sourceUrl" type="url"></label>'+
     '<label><input type="checkbox" name="refreshSource">'+t('تحديث المصدر العام المعتمد','Refresh approved public source')+'</label>'+
     '<label>'+t('تاريخ المصدر','Source date')+'<input name="sourceDate" type="date"></label>'+
     '<label>'+t('مقتطف المصدر','Source excerpt')+'<textarea name="sourceEvidence" maxlength="4000"></textarea></label></fieldset>':'')+
    '<label>'+t('التوجيه أو التوضيح','Directive or clarification')+'<textarea name="text" maxlength="4000" '+(optional?'':'required')+'></textarea></label>'+
    (!directive&&context?.type==='invoice'?'<label>'+t('موظف التحصيل المفوّض للتنفيذ التلقائي','Collector for delegated automatic follow-up')+'<input name="autoEmployeeId"></label>':'')+
    (!directive?'<label>'+t('معرّفات نسخ المستندات المرتبطة','Linked document version IDs')+
     '<input name="attachments" maxlength="310"></label>'+
     '<label>'+t('مرفق جديد','New attachment')+'<input name="attachmentFile" type="file" accept=".pdf,.png,.jpg,.jpeg"></label>'+
     '<button type="button" class="secondary-btn" data-agent-upload>'+t('رفع المرفق','Upload attachment')+'</button>':'')+
    (!directive&&!context?'<fieldset data-manual-task hidden><legend>'+t('تعديل مهمة يدوية بتفويض قائم','Update a delegated manual task')+'</legend>'+
     '<label>'+t('معرّف المهمة','Task ID')+'<input name="manualTaskId"></label>'+
     '<label>'+t('الإصدار الحالي','Current revision')+'<input name="taskRevision" type="number" min="1" step="1"></label>'+
     '<label>'+t('معرّف الموظف الجديد','New employee ID')+'<input name="taskEmployeeId"></label>'+
     '<label>'+t('الموعد الجديد','New due date')+'<input type="date" name="taskDueOn"></label>'+
    '<label>'+t('عنوان مهمة جديدة','New task title')+'<input name="newTaskTitle" maxlength="200"></label>'+
    '<label>'+t('النتيجة المطلوبة للمهمة الجديدة','Expected result for new task')+'<textarea name="newTaskExpected" maxlength="2000"></textarea></label></fieldset>':'')+
    '<button type="button" class="secondary-btn" data-assistant-mic aria-pressed="false"><span>'+t('الإملاء الصوتي','Voice dictation')+
    '</span></button><p data-assistant-voice-status role="status"></p>'+
    '<button type="submit" class="primary-btn">'+(directive?.status.startsWith('provider-')?t('إعادة المحاولة','Retry'):t('إرسال','Send'))+'</button>'+
    (directive&&directive.mode!=='research'&&!directive.scheduleCommand?'<button type="submit" name="report" value="1" class="secondary-btn">'+t('قراءة تقرير فقط','Read report only')+'</button>':'');
   const source=form.querySelector('[data-research-source]');
   if(source)form.elements.mode.onchange=()=>{
    source.hidden=!['research','strategy'].includes(form.elements.mode.value);
    form.querySelector('[data-manual-task]').hidden=form.elements.mode.value!=='executive';
   };
   const upload=form.querySelector('[data-agent-upload]');
   if(upload)upload.onclick=()=>{
    const selected=context?[context.company.id]:[...form.elements.companyIds.selectedOptions].map(item=>item.value).filter(Boolean);
    const file=form.elements.attachmentFile.files[0];
    if(selected.length!==1||!file||file.size>5*1024*1024||!['application/pdf','image/png','image/jpeg'].includes(file.type)){
     notice.textContent=t('اختر شركة واحدة وملف PDF أو صورة بحجم 5 ميغابايت أو أقل.','Choose one company and a PDF or image no larger than 5 MB.');
     return;
    }
    upload.disabled=true;
    void run(async()=>{
     const linked=form.elements.attachments;
     const ids=linked.value.split(/[\\s,،]+/).filter(Boolean);
     if(ids.length>=8)throw Error(t('الحد الأقصى ثمانية مرفقات.','Up to eight attachments are allowed.'));
     const encoded=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onerror=()=>reject(Error(t('تعذرت قراءة الملف.','Could not read the file.')));
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);
      reader.readAsDataURL(file);
     });
     const uploaded=await CenterForms.api('documents','POST',{companyId:selected[0],category:'other',
      title:file.name.slice(0,200),date:new Date().toISOString().slice(0,10),name:file.name.slice(0,200),mime:file.type,base64:encoded},crypto.randomUUID());
     linked.value=[...ids,uploaded.versionId].join(' ');
     form.elements.attachmentFile.value='';
     notice.textContent=uploaded.scanStatus==='clean'?t('المرفق جاهز.','Attachment ready.'):
      t('حُفظ المرفق. انتظر اكتمال فحص المستند قبل إرسال التوجيه.','Attachment saved. Wait for document screening before submitting.');
    }).finally(()=>{upload.disabled=false;});
   };
   content.append(form);
   root.DashboardUI?.bindAssistantDictation(dialog,form,()=>dialog.open&&form.isConnected,'text');
   const operationId=crypto.randomUUID();
   form.onsubmit=event=>{
    event.preventDefault();
    const input=new FormData(form,event.submitter),text=String(input.get('text')||'').trim(),companyIds=input.getAll('companyIds').filter(Boolean);
    const researchMode=input.get('mode');
    const research=['research','strategy'].includes(researchMode);
    const correction=input.get('mode')==='executive'&&String(input.get('manualTaskId')||'').trim();
    const manualTask=correction?{taskId:correction,revision:Number(input.get('taskRevision')),
     ...(input.get('taskEmployeeId')?{employeeId:String(input.get('taskEmployeeId')).trim()}:{}),
     ...(input.get('taskDueOn')?{dueOn:input.get('taskDueOn')}:{})}:null;
    const taskTitle=input.get('mode')==='executive'&&String(input.get('newTaskTitle')||'').trim();
    const manualCreation=taskTitle?{title:taskTitle,employeeId:String(input.get('taskEmployeeId')||'').trim(),
     dueOn:String(input.get('taskDueOn')||''),expectedResult:String(input.get('newTaskExpected')||'').trim()}:null;
    const attachments=String(input.get('attachments')||'').split(/[\s,،]+/).filter(Boolean);
    const [title,url,observedOn,evidence]=['sourceTitle','sourceUrl','sourceDate','sourceEvidence'].map(name=>String(input.get(name)||'').trim());
    const refreshSource=input.has('refreshSource');
    const hasSource=title||url||observedOn||evidence||refreshSource;
    if(research&&((researchMode==='strategy'?companyIds.length<2:companyIds.length!==1)||(hasSource&&!(title&&observedOn&&evidence&&(!refreshSource||url))))){
     notice.textContent=t('اختر الشركات المطلوبة وأكمل بيانات المصدر إن أضفته.','Select the required companies and complete any supplied source details.');
     return;
    }
    const buttons=[...form.querySelectorAll('button')];
    buttons.forEach(button=>button.disabled=true);
    void run(async()=>{
     const d=await api(directive?'/'+directive.id+'/reply':'','POST',{operationId,...((input.has('report')||input.get('mode')==='report'||directive?.mode==='report')?{mode:'report'}:research?{mode:researchMode,...(hasSource?{sources:[{title,...(url?{url}:{}),observedOn,evidence,...(refreshSource?{refreshFromUrl:true}:{})}]}:{})}:['executive','schedule'].includes(input.get('mode'))?{mode:input.get('mode')}:{}),...(text?{text}:{}),...(companyIds.length?{companyIds}:{}),
      ...(!directive&&context?{reference:{type:context.type,id:context.id}}:{}),...(attachments.length?{attachments}:{}),...(manualTask?{manualTask}:{}),...(manualCreation?{manualCreation}:{}),...(input.get('mode')==='executive'&&String(input.get('autoEmployeeId')||'').trim()?{autoEmployeeId:String(input.get('autoEmployeeId')).trim()}:{})});
     context=null;
     await show(d.id);
    }).finally(()=>buttons.forEach(button=>button.disabled=false));
   };
  }
  await run(()=>show(id));
 }
 function alerts(){
  const panel=document.querySelector('[data-group-agent-alerts]');
  if(!available()||!panel||panel.dataset.loaded)return;
  panel.dataset.loaded='1';
  const actor=ABCentral.actor.id,session=ABCentral.csrf;
  if(alertCache?.actor!==actor||alertCache?.session!==session){
   const current={actor,session,promise:api()};
   alertCache=current;
   void current.promise.catch(()=>{if(alertCache===current)alertCache=null;});
  }
  void alertCache.promise.then(data=>{
   if(!panel.isConnected||!available()||ABCentral.actor.id!==actor||ABCentral.csrf!==session)return;
   const notable=data.directives.filter(d=>d.tasks.some(task=>task.result?.material));
   panel.innerHTML=notable.length?'<h3>'+t('ملاحظات تدقيق جوهرية','Material audit findings')+'</h3><ul>'+
    notable.map(d=>'<li><a href="'+e(link(d.id))+'">'+e(d.understanding||d.id)+'</a></li>').join('')+'</ul>':'';
  }).catch(()=>{delete panel.dataset.loaded;});
 }
 async function openReport(id){
  const dialog=document.createElement('dialog');dialog.className='record-form-dialog';
  dialog.innerHTML='<form method="dialog"><button aria-label="'+t('إغلاق','Close')+'">×</button></form><h2>'+t('التقارير الدورية المستلمة','Received recurring reports')+'</h2><p role="alert"></p><section></section>';
  document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
  const host=dialog.querySelector('section'),error=dialog.querySelector('[role=alert]');
  async function showReport(key){
   const report=await api('/received-reports/'+key);
   host.replaceChildren();
   const heading=document.createElement('h3');heading.textContent=report.companyScope.map(co=>co.name).join('، ')+' · '+report.scheduledFor;host.append(heading);
   const result=document.createElement('section');
   const para=value=>{if(value===null||value===undefined||value==='')return;const p=document.createElement('p');p.textContent=value;result.append(p);};
   if(report.kind==='research'){
    para(report.report.summary);para(report.report.managerReview?.summary);
    for(const finding of report.report.findings||[])para(finding.finding);
    for(const opportunity of report.report.opportunities||[]){const h=document.createElement('h4');h.textContent=opportunity.name;result.append(h);para(opportunity.description);para(opportunity.recommendation);para(opportunity.risks);}
    for(const opinion of report.report.managerReview?.opinions||[])para(opinion);
   }else for(const task of report.report.tasks||[]){
    const h=document.createElement('h4');h.textContent=report.companyScope.find(co=>co.id===task.companyId)?.name+' · '+task.agent;result.append(h);
    for(const balance of task.result?.balances||[])para(balance.currency+' · '+t('المستحق','Outstanding')+' '+balance.outstanding+' · '+t('المتأخر','Overdue')+' '+balance.overdue);
    for(const finding of task.result?.findings||[])para(finding.id+' · '+[finding.missingEvidence?t('دليل ناقص','Missing evidence'):'',finding.possibleDuplicate?t('تكرار محتمل','Possible duplicate'):'',finding.ledgerDifference?t('فرق في القيد','Ledger difference'):''].filter(Boolean).join('، '));
    para(task.result?.text);
   }
   host.append(result);
   if(report.responsible){
    const form=document.createElement('form');
    form.innerHTML='<h3>'+t('مسؤولية متابعة التقرير','Report follow-up responsibility')+'</h3><label>'+t('الحالة','Status')+'<select name="state"><option value="in-progress">'+t('قيد المتابعة','In progress')+'</option><option value="completed">'+t('تم التنفيذ','Completed')+'</option></select></label><textarea name="note" required maxlength="4000"></textarea><button>'+t('حفظ المتابعة','Save follow-up')+'</button>';
    if(report.followup){form.elements.state.value=report.followup.state;form.elements.note.value=report.followup.note;}
    if(report.followup?.state==='completed')for(const field of form.elements)field.disabled=true;
    const operationId=crypto.randomUUID();
    form.onsubmit=async event=>{event.preventDefault();try{await api('/received-reports/'+key+'/followup','POST',{operationId,state:form.elements.state.value,note:form.elements.note.value});await showReport(key);}catch(err){error.textContent=err.message;}};
    host.append(form);
   }
  }
  try{if(id)await showReport(id);else{const {reports}=await api('/received-reports');for(const r of reports){const btn=document.createElement('button');btn.type='button';btn.className='secondary-btn';btn.textContent=r.companyScope.map(co=>co.name).join('، ')+' · '+r.scheduledFor;btn.onclick=()=>void showReport(r.id).catch(err=>error.textContent=err.message);host.append(btn);}if(!reports.length)host.textContent=t('لا توجد تقارير مستلمة','No received reports');}}
  catch(err){error.textContent=err.message;}
 }
 function boot(){
  if(!ABCentral.actor||ABCentral.viewAs)return;
  const report=new URLSearchParams(location.search).get('agent-report');
  if(report&&bootKey!==ABCentral.actor.id+location.search){bootKey=ABCentral.actor.id+location.search;void openReport(report==='all'?null:report);return;}
  if(!available())return;
  const query=new URLSearchParams(location.search),directive=query.get('group-directives'),type=query.get('agent-record'),id=query.get('id');
  const key=ABCentral.actor.id+location.search;
  if(bootKey===key||(!directive&&!type))return;
  bootKey=key;
  if(directive){void open(directive==='all'?null:directive);return;}
  void api('/context?'+new URLSearchParams({type,id})).then(context=>type==='vehicle-request'
   ?VehicleUI.openNotification(context.id):type==='invoice'?LedgerUI.openAgentInvoice(context):RecordLinks.open(type,context.id)).catch(error=>{
    bootKey='';alert(error.message);
   });
 }
 document.addEventListener('click',event=>{
  const trigger=event.target.closest?.('[data-agent-record], [data-group-directives], [data-received-agent-reports]');
  if(trigger?.hasAttribute('data-received-agent-reports')&&ABCentral.actor&&!ABCentral.viewAs){void openReport();return;}
  if(!trigger||!available())return;
  if(trigger.hasAttribute('data-group-directives')){void open();return;}
  const params=new URLSearchParams({type:trigger.dataset.agentRecord,id:trigger.dataset.agentId});
  void api('/context?'+params).then(context=>open(null,context)).catch(error=>alert(error.message));
 });
 root.GroupAgentsUI={available,button,boot,alerts,openReport};
})(globalThis);
