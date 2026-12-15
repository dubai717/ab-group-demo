/* One investor profile; original financial engine remains authoritative. Enabled only after reviewed schema. */
(function(root){'use strict';
 const t=(ar,en)=>getLocale()==='ar'?ar:en,e=v=>CenterForms.esc(v),today=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Dubai'});
 let actor='',rows=null,selected=null,profileDrafts=[],error='',loading=false,cap=null;
 let stopThumbnails=()=>{};let thumbnailUrls=[],showArchived=false,actionBusy=false;
 const classes=()=>[['idFront','هوية أمامية','Identity front'],['idBack','هوية خلفية','Identity back'],['tradeLicense','رخصة تجارية','Trade licence'],['passport','جواز سفر','Passport'],['other','مستندات أخرى','Other documents']];
 const className=k=>{const v=classes().find(x=>x[0]===k);return v?t(v[1],v[2]):k==='identity'?t('هوية','Identity'):k==='license'?t('رخصة','Licence'):k==='bank'?t('مستند بنكي','Bank document'):k;};
 const legacyKind=k=>['idFront','idBack'].includes(k)?'identity':k==='tradeLicense'?'license':'other';
 function clearThumbnails(){stopThumbnails();stopThumbnails=()=>{};for(const u of thumbnailUrls)URL.revokeObjectURL(u);thumbnailUrls=[];}
 const btn=(a,label,id='')=>`<button type="button" class="${a==='open'?'record-name-link':'secondary-btn'}" data-investor-registry="${a}" data-id="${e(id)}" ${actionBusy?'disabled data-profile-busy="1"':''}>${e(label)}</button>`;
 const field=(name,ar,en,value='',type='text',required=true,options)=>({name,ar,en,value,type,required,options});
 const stateName=s=>({Active:t('نشط','Active'),Suspended:t('موقوف','Suspended'),Inactive:t('موقوف','Inactive'),Terminated:t('منتهٍ','Terminated'),Draft:t('مسودة','Draft'),Approved:t('معتمد','Approved')})[s]||s;
 function sync(){if(actor!==ABCentral.actor?.id){actor=ABCentral.actor?.id;clearThumbnails();rows=selected=null;profileDrafts=[];error='';loading=false;actionBusy=false;showArchived=false;}}
 function financialError(error){const words={
 settlementBankRequired:['اختر حساب الشركة الذي استلم التحصيل الفعلي.','Choose the company account that received the cleared payment.'],
 historicalAccountingReviewRequired:['راجع ربط قيد التمويل الأصلي قبل التسوية.','Review the original funding entry before settlement.'],
 linkedFundingCorrectionRequired:['تتطلب الحركة المرتبطة تصحيحًا محاسبيًا موثّقًا.','A linked transaction needs a documented accounting correction.'],
 investorBankIncomplete:['أكمل بيانات البنك وصاحب الحساب ورقم الحساب وIBAN قبل الاعتماد والصرف.','Complete bank, account holder, account number and IBAN before approval and payout.'],investorBankApprovalRequired:['يجب اعتماد بيانات البنك من ملف المستثمر قبل الصرف.','Approve bank details in the investor profile before payout.'],investorPayoutBankChanged:['تغيرت بيانات البنك بعد إعداد السند؛ ألغ السند وأعد إعداده بعد الاعتماد.','Bank details changed after voucher preparation; cancel and recreate it after approval.'],duplicateInvestorDocument:['هذا المستند موجود مسبقاً في ملف المستثمر.','This document is already in the investor profile.'],investorActualFundsRequired:['الرصيد الفعلي المتاح لا يكفي لهذا التخصيص. لا يُعتبر التعهد أو إثبات التحويل إيداعاً.','Actual available capital is insufficient. A commitment or transfer proof is not a deposit.'],investorInsufficientEligibleBalance:['المبلغ يتجاوز الرصيد المتاح المستحق للسحب.','Amount exceeds the available eligible withdrawal balance.'],ownerConfirmationRequired:['لم يؤكد المالك هذا التخصيص؛ لم تُسجل حركة مالية.','Owner confirmation is required; no financial movement was saved.'],signedInvestorVersionUnavailable:['مستند الإصدار الساري غير متاح للتمويلات الجديدة. تبقى التمويلات السابقة محفوظة.','The current signed version is unavailable for new funding; prior financing is retained.'],approvedInvestorVersionRequired:['اعتمد إصداراً سارياً قبل التمويل الجديد.','Approve an effective version before new funding.'],releasedPrincipalAlreadyReserved:['لا يمكن عكس الحركة لأن المبلغ أعيد تخصيصه أو حجزه؛ يلزم استكمال تسوية مصادره أولاً.','This amount has been reallocated or reserved; settle those sources before reversal.'],collectedPrincipalInsufficient:['المبلغ يتجاوز الأصل المحصل غير المصروف وغير المعاد تخصيصه.','Amount exceeds recovered principal not already paid or released.'],registrationFeeInvoiceRequired:['اختر فاتورة التسجيل لهذا التمويل بالمبلغ الأساسي والعملة الصحيحين.','Choose this financing registration invoice with the correct base amount and currency.'],unrecoveredPrincipal:['لم يُسترد أصل التمويل بالكامل؛ لا يمكن إغلاقه بهذه التسوية.','Principal is not fully recovered; this financing cannot be settled yet.'],currentDateRequired:['اختر تاريخ اليوم للحركة الجديدة؛ السجلات السابقة لا تتغير.','Use today for the new movement; prior records stay unchanged.'],investorInactive:['ملف المستثمر موقوف أو منتهٍ؛ التمويل الجديد غير متاح.','The investor is suspended or terminated; new funding is unavailable.']};return words[error.message]?Error(t(...words[error.message])):error;}
 function investorSaveError(error,step){
  const details={
   csrfRequired:['تعذّر التحقق من جلسة الحفظ. سجّل الدخول مجددًا وراجع السجل قبل إعادة الحفظ.','Could not verify your save session. Sign in again and check the register before retrying.'],
   loginRequired:['انتهت جلسة الدخول. سجّل الدخول مجددًا وراجع السجل قبل إعادة الحفظ.','Your session ended. Sign in again and check the register before retrying.']
  };
  return details[error.message]?Error(step+' — '+t(...details[error.message])):error;
 }
 async function api(path,method='GET',body,key){try{return await CenterForms.api('investor-registry/'+path,method,body,key);}catch(err){const words={draftDocumentChanged:['تغيّر المرفق أو اعتُمد الإصدار. حدّث الملف وحاول مجددًا.','The attachment changed or the edition was approved. Refresh the profile and try again.'],registrationShareExceedsBase:['حصة المستثمر لا تتجاوز رسوم التسجيل الأساسية.','Investor share cannot exceed the base registration fee.'],versionEffectiveConflict:['تاريخ السريان يتعارض مع إصدار معتمد؛ أنشئ إصداراً جديداً بتاريخ لاحق؛ تبقى هذه المسودة محفوظة.','Effective date conflicts with an approved version; create a new version with a later date; this draft is retained.'],cleanInvestorDocumentRequired:['الاتفاقية تحتاج مرفقًا اجتاز الفحص. إذا رفعت الملف، تحقّق من حالة الفحص قبل المحاولة مجددًا.','The agreement needs a file that passed scanning. If you uploaded the file, check its scan status before retrying.'],approvedInvestorVersionRequired:['لا يوجد إصدار معتمد ساري للتمويلات الجديدة.','No approved version is currently effective for new funding.'],investorExists:['يوجد ملف لهذا المستثمر؛ افتح الملف الموجود.','This investor already has a profile; open it.'],investorRegistryReviewPending:['التفعيل بانتظار موافقة المالك على تغيير قاعدة البيانات.','Activation awaits owner database-change approval.']};if(words[err.message]){err.code=err.message;err.message=t(...words[err.message]);throw err;}throw investorSaveError(financialError(err),t('تعذّر حفظ سجل المستثمر','Investor record save failed'));}}
 let groupAgreementsAvailable=false;
 async function load(refreshSelected=true){if(loading)return;loading=true;try{const [profiles,drafts]=await Promise.all([api('profiles'),ABCentral.actor.roleId==='owner'&&!ABCentral.viewAs?api('drafts').catch(()=>({rows:[]})):null]);rows=profiles.rows;groupAgreementsAvailable=!!profiles.groupAgreementsAvailable;profileDrafts=drafts?.rows||[];if(selected&&refreshSelected)selected=await api('profiles/'+selected.id);error='';}catch(err){error=err.message;}finally{loading=false;if(app.state.currentPage==='investors')render();}}
 function profileFields(p={}){return [field('nameAr','الاسم بالعربية','Arabic name',p.nameAr),field('nameEn','الاسم بالإنجليزية','English name',p.nameEn),field('type','نوع المستثمر','Investor type',p.type||'individual','text',true,[{id:'individual',name:t('فرد','Individual')},{id:'company',name:t('شركة','Company')}]),field('identityNumber','رقم الهوية / الرخصة التجارية','Identity / trade licence number',p.identityNumber),field('identityAuthority','جهة إصدار الهوية / الرخصة','Identity / licence authority',p.identityAuthority),field('nationality','الجنسية','Nationality',p.nationality),field('phone','الهاتف','Phone',p.phone,'tel'),field('email','البريد الإلكتروني','Email',p.email,'email',false),field('address','العنوان','Address',p.address),field('bankName','البنك','Bank',p.bankName,'text',false),field('accountHolder','اسم صاحب الحساب','Account holder',p.accountHolder,'text',false),field('accountNumber','رقم الحساب','Account number',p.accountNumber,'text',false),field('iban','IBAN','IBAN',p.iban,'text',false),field('notes','ملاحظات','Notes',p.notes,'textarea',false)];}
 async function upload(file,context,key){if(context.userId&&file?.type==='image/webp')throw Error(t('مستندات الهوية والملف تقبل PDF أو PNG أو JPEG.','Profile documents accept PDF, PNG or JPEG.'));if(!file||!file.size||file.size>5*1024*1024||!['application/pdf','image/png','image/jpeg','image/webp'].includes(file.type))throw Error(t('اختر PDF أو صورة حتى 5 MB.','Choose PDF or an image up to 5 MB.'));const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});try{return await CenterForms.api('documents','POST',{...context,category:context.userId?'contract':'other',title:file.name,date:today(),name:file.name,mime:file.type,base64},key);}catch(error){throw investorSaveError(error,t('تعذّر رفع مستند المستثمر','Investor document upload failed'));}}
 function fileAccept(dialog,personal=false){dialog.querySelectorAll('[type=file]').forEach(n=>n.accept=personal?'application/pdf,image/png,image/jpeg':'application/pdf,image/png,image/jpeg,image/webp');}
 function investorForm(...args){const dialog=CenterForms.form(...args);dialog.classList.add('investor-profile-form');return dialog;}
 function uploadQueue(dialog,name,existing=[],defaultClass='idFront'){
 const input=dialog.querySelector('[name="'+name+'"]');input.multiple=true;input.accept='application/pdf,image/png,image/jpeg';input.required=false;
 const host=document.createElement('div');host.className='investor-document-cards full';input.closest('label').after(host);const items=[];let busy=false,selecting=false;const queueState=document.createElement('input');queueState.type='hidden';queueState.name='_documentQueue';queueState.value='[]';input.after(queueState);
 const alert=dialog.querySelector('[role=alert]'),say=message=>{alert.textContent=message;};
 let stopQueuePreviews=()=>{};dialog.addEventListener('close',()=>stopQueuePreviews());function draw(){queueState.value=JSON.stringify(items.map(i=>[i.hash,i.classification,!!i.linked]));const structure=items.map(i=>i.hash).join(':');if(host.dataset.structure===structure&&host.childElementCount===items.length){for(const [index,card]of [...host.children].entries()){const item=items[index];card.dataset.busy=String(busy);card.dataset.uploadState=item.linked?'saved':item.uploaded?'uploaded':'pending';card.querySelector('select').disabled=busy||!!item.uploaded;card.querySelector('[role=status]').textContent=item.linked?t('تم الحفظ في التخزين الدائم','Saved in permanent storage'):item.uploaded?t('تم الرفع؛ جارٍ إكمال الربط','Uploaded; completing profile link'):busy?t('جارٍ رفع المستندات...','Uploading documents...'):t('جاهز للرفع عند الحفظ','Ready to upload on save');card.querySelectorAll('button').forEach((b,i)=>b.disabled=busy||i===1&&!!item.uploaded);}return;}host.dataset.structure=structure;stopQueuePreviews();queueState.value=JSON.stringify(items.map(i=>[i.hash,i.classification,!!i.linked]));host.replaceChildren();for(const item of items){const card=document.createElement('article');card.className='investor-document-card';card.dataset.busy=String(busy);card.dataset.uploadState=item.linked?'saved':item.uploaded?'uploaded':'pending';if(item.file.type.startsWith('image/')){const img=document.createElement('img');img.src=item.url;img.alt=item.file.name;card.append(img);}else{const icon=document.createElement('span');icon.className='investor-document-thumbnail';icon.textContent='PDF';icon.dataset.queuePdf=String(items.indexOf(item));card.append(icon);}const title=document.createElement('strong');title.textContent=item.file.name;const select=document.createElement('select');select.className='input';select.setAttribute('aria-label',t('تصنيف المستند','Document classification'));for(const [id,ar,en]of classes()){const o=document.createElement('option');o.value=id;o.textContent=t(ar,en);select.append(o);}select.value=item.classification;select.disabled=busy||!!item.uploaded;select.onchange=()=>{item.classification=select.value;queueState.value=JSON.stringify(items.map(i=>[i.hash,i.classification,!!i.linked]));};const status=document.createElement('p');status.setAttribute('role','status');status.textContent=item.linked?t('تم الحفظ في التخزين الدائم','Saved in permanent storage'):item.uploaded?t('تم الرفع؛ جارٍ إكمال الربط','Uploaded; completing profile link'):busy?t('جارٍ رفع المستندات...','Uploading documents...'):t('جاهز للرفع عند الحفظ','Ready to upload on save');card.append(title,select,status);for(const [label,fn]of [[t('عرض','View'),()=>AttachmentViewer.show([{name:item.file.name,load:async()=>item.file}])],[t('إزالة من الاختيار','Remove selection'),()=>{items.splice(items.indexOf(item),1);if(item.url)URL.revokeObjectURL(item.url);draw();}]]){const button=document.createElement('button');button.type='button';button.className='secondary-btn';button.textContent=label;button.disabled=busy||(label===t('إزالة من الاختيار','Remove selection')&&!!item.uploaded);button.onclick=fn;card.append(button);}host.append(card);}stopQueuePreviews=AttachmentViewer.thumbnails(host,items.filter(i=>i.file.type==='application/pdf').map(i=>({host:host.querySelector('[data-queue-pdf="'+items.indexOf(i)+'"]'),file:i.file,name:i.file.name,mime:i.file.type})));}
 input.addEventListener('change',async()=>{if(busy||selecting)return;selecting=true;input.disabled=true;try{for(const file of [...input.files]){if(!file.size||file.size>5*1024*1024||!['application/pdf','image/png','image/jpeg'].includes(file.type))throw Error(t('اختر JPG أو PNG أو PDF بحجم لا يتجاوز 5 MB لكل ملف.','Choose JPG, PNG or PDF up to 5 MB per file.'));const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))).map(x=>x.toString(16).padStart(2,'0')).join('');if(items.some(x=>x.hash===hash)||existing.some(x=>x.sha256===hash))throw Error(t('الملف مكرر ضمن الاختيار أو محفوظ مسبقاً.','Duplicate selection or already saved document.'));items.push({file,hash,classification:typeof defaultClass==='function'?defaultClass():defaultClass,url:file.type.startsWith('image/')?URL.createObjectURL(file):null});}say('');}catch(err){say(err.message);}finally{input.value='';input.disabled=false;selecting=false;draw();}});
 dialog.addEventListener('close',()=>items.forEach(i=>{if(i.url)URL.revokeObjectURL(i.url);}));
 return {items,setClassification(value){for(const item of items)if(!item.uploaded)item.classification=value;delete host.dataset.structure;draw();},async save(profileId,key,required=false){if(required&&!items.length)throw Error(t('اختر مستند هوية أو رخصة واحداً على الأقل وفق نوع المستثمر.','Choose at least one identity/licence document for this investor.'));busy=true;input.disabled=true;draw();try{for(const item of items){if(item.linked)continue;if(!item.uploaded)item.uploaded=await upload(item.file,{userId:ABCentral.actor.id,investorProfileId:profileId},key+':file:'+item.hash);draw();await api('profiles/'+profileId+'/documents','POST',{versionId:item.uploaded.versionId,kind:legacyKind(item.classification),classification:item.classification},key+':link:'+item.hash);item.linked=true;draw();}}finally{busy=false;input.disabled=false;draw();}},validate(required){if(selecting)throw Error(t('انتظر تجهيز الملفات.','Wait for files to be prepared.'));if(required&&!items.length)throw Error(t('اختر مستنداً واحداً على الأقل.','Select at least one document.'));}};
 }
 async function createProfile(edit=false,resume=null){const p=edit?selected:resume?.fields||{},fields=profileFields(p);if(edit)fields.push(field('status','الحالة','Status',p.status,'text',true,['Active','Suspended','Terminated'].map(id=>({id,name:stateName(id)}))));else fields.push(field('identityFile','مستندات المستثمر — يمكن اختيار عدة ملفات','Investor documents — select multiple files','','file',false));let savedId=null,committedValues=null,queue,draftId=resume?.id;
 const dialog=investorForm(edit?t('تعديل ملف المستثمر مع حفظ الإصدار السابق','Revise investor profile; prior revision retained'):t('ملف مستثمر مستقل — البنك اختياري عند الإنشاء','Independent investor profile — bank details optional at creation'),fields,async(d,key)=>{if(committedValues)d={...committedValues};if(d.iban&&!BankAccounts.validIban(d.iban)){const input=dialog.querySelector('[name=iban]');input.setAttribute('aria-invalid','true');input.focus();throw Error(t('راجع صيغة IBAN ورقم التحقق.','Check IBAN format and checksum.'));}const {identityFile,_documentQueue,...values}=d;
 if(edit){if(!savedId){if(!confirm(t('حفظ التعديل؟ تغيير البنك يلغي اعتماده للصرف دون تغيير الأرصدة.','Save revision? A bank change invalidates payout approval without changing balances.')))throw Error(t('لم تُحفظ تغييرات.','No changes saved.'));await api('profiles/'+p.id+'/details','POST',{...values,revision:p.revision,confirm:true},key);savedId=p.id;}selected=await api('profiles/'+savedId);RecordProfile.capture(dialog.querySelector('form'));await load(false);}
 else{queue.validate(true);if(!savedId){try{savedId=(await api('profiles','POST',{...values,...(draftId?{draftId}:{})},key)).id;}catch(error){
  const existingId=error.existingInvestorId;
  if(existingId){
   dialog.querySelector('[data-existing-investor]')?.remove();
   const link=document.createElement('button');
   link.type='button';link.className='secondary-btn';link.dataset.existingInvestor='';
   link.textContent=t('فتح الملف الموجود','Open existing profile');
   dialog.querySelector('[role=alert]').after(link);
   link.onclick=async()=>{
    link.disabled=true;
    try{
     const existing=await api('profiles/'+existingId);
     if(!dialog.open)return;
     dialog.close();selected=existing;render();
    }catch(err){dialog.querySelector('[role=alert]').textContent=err.message;link.disabled=false;}
   };
  }
  throw error;
 }committedValues={...d};dialog.querySelectorAll('input:not([type=file]),select,textarea').forEach(n=>{if(!n.closest('.investor-document-cards'))n.disabled=true;});}await queue.save(savedId,key,true);await api('profiles/'+savedId);RecordProfile.capture(dialog.querySelector('form'));selected=null;await load();}});
 if(!edit){
  queue=uploadQueue(dialog,'identityFile',[],()=>dialog.querySelector('[name=type]').value==='company'?'tradeLicense':'idFront');
  const form=dialog.querySelector('form'),saveDraft=document.createElement('button');
  saveDraft.type='button';saveDraft.className='secondary-btn';
  saveDraft.textContent=t('حفظ مسودة الملف','Save profile draft');
  form.querySelector('[type=submit]').before(saveDraft);
  saveDraft.onclick=async()=>{
   if(savedId||form.dataset.centralBusy)return;
   const values=Object.fromEntries([...new FormData(form)].filter(([name,value])=>name!=='_documentQueue'&&typeof value==='string'));
   form.dataset.centralBusy='1';form.inert=true;
   const alert=form.querySelector('[role=alert]');
   try{
    draftId||=crypto.randomUUID();
    await api('drafts/'+draftId,'POST',values,crypto.randomUUID());
    await load(false);
    alert.textContent=t('حُفظت بيانات المسودة. اختر المرفقات مجددًا عند استئنافها.','Draft details saved. Select attachments again when resuming.');
    if(!queue.items.length)RecordProfile.capture(form);
   }catch(error){alert.textContent=error.message;}
   finally{form.inert=false;delete form.dataset.centralBusy;}
  };
 }
dialog.querySelector('[name=type]')?.addEventListener('change',ev=>{if(queue)queue.setClassification(ev.target.value==='company'?'tradeLicense':'idFront');});
 }
 async function addDocuments(){const p=selected;let queue;const dialog=investorForm(t('إضافة مستندات إلى ملف المستثمر','Add investor documents'),[field('files','اختر JPG أو PNG أو PDF — اختيار متعدد','Choose JPG, PNG or PDF — multiple files','','file',false)],async(_d,key)=>{queue.validate(true);await queue.save(p.id,key,true);selected=await api('profiles/'+p.id);RecordProfile.capture(dialog.querySelector('form'));await load(false);});queue=uploadQueue(dialog,'files',p.documents,p.type==='company'?'tradeLicense':'idFront');}
 async function blobFile(id){const actor=ABCentral.actor?.id;const response=await fetch('/api/documents/'+id+'/file',{credentials:'same-origin',headers:{'X-AB-Request':'1'}});if(actor!==ABCentral.actor?.id)throw Error('staleSession');if(!response.ok)throw Object.assign(Error(t('الملف غير متاح ضمن الصلاحيات أو حالة الفحص.','File unavailable under permissions or scan status.')),{status:response.status});return response.blob();}
 function fundingOverview(rows=[],totals=[]){
 return rows.map(row=>`<dl class="investor-funding-overview">
  ${totals.filter(x=>x.currency===row.currency).map(x=>`
   <dt>${t('رأس المال المودع','Capital deposited')}</dt><dd>${e(RecordFields.withUnit(x.capitalReceived,row.currency))}</dd>
   <dt>${t('المصروف','Disbursed')}</dt><dd>${e(RecordFields.withUnit(x.actualSpent,row.currency))}</dd>
   <dt>${t('المتاح للتمويل','Available for financing')}</dt><dd>${e(RecordFields.withUnit(x.availableFunding,row.currency))}</dd>`).join('')}
  <dt>${t('رصيد المستثمر','Investor balance')}</dt>
  <dd>${e(RecordFields.withUnit(row.balance,row.currency))}</dd>
  <dt>${t('تمويل مرتبط لم يُصرف','Linked financing awaiting disbursement')}</dt>
  <dd class="investor-unpaid-funding">${e(RecordFields.withUnit(row.unpaid,row.currency))}</dd>
 </dl>`).join('');
 }
 function documentCards(p){return `<div class="investor-document-cards">${p.documents.filter(d=>showArchived||!d.withdrawn).map(d=>`<article class="investor-document-card"><div class="investor-document-thumbnail" data-investor-thumb="${e(d.version_id)}">${d.mime==='application/pdf'?'PDF':'▧'}</div><strong>${e(d.original_name)}</strong><span>${e(className(d.classification))}</span><p>${d.withdrawn?t('مؤرشف — الأصل محفوظ','Archived — original retained'):e(d.scan_status)}</p>${!d.withdrawn?btn('document',t('عرض وتكبير','View / enlarge'),d.version_id)+btn('download',t('تنزيل','Download'),d.version_id)+(d.canRemove?btn('withdraw',t('أرشفة من القائمة','Archive from list'),d.version_id):''):''}</article>`).join('')}</div>`;}
 async function versionForm(agreementId,adopt=false){const profile=selected;if(!profile)throw Error('Select investor profile');let existing=null;if(agreementId&&!adopt)existing=await api('agreements/'+agreementId+'/versions');const current=existing?.rows?.filter(v=>v.status==='Approved'&&v.effectiveOn<=today()).sort((a,b)=>b.effectiveOn.localeCompare(a.effectiveOn)||b.version-a.version)[0];const fields=[...(!agreementId?[...(groupAgreementsAvailable?[]:[field('companyId','الشركة / الرخصة المسؤولة عن الاتفاقية','Responsible company / licence','','text',true,cap.companies.filter(c=>c.canManage).map(c=>({id:c.id,name:c.name+(c.licenseNumber?' — '+c.licenseNumber:'')})))]),field('mode','أسلوب التمويل','Funding mode','prefunded','text',true,[{id:'prefunded',name:t('رأس مال مودع','Deposited capital')},{id:'committed',name:t('تعهد — لا يخصص قبل إيداع فعلي','Commitment — allocation requires actual deposit')}]),field('currency','العملة','Currency','AED'),(groupAgreementsAvailable?field('openingBalance','الرصيد الافتتاحي للاتفاقية','Agreement opening balance','0','number'):field('pledged','التعهد المتفق عليه (ليس إيداعاً)','Agreed commitment (not a deposit)','0','number'))]:[]),field('scope','النطاق التعاقدي / نوع الخدمة','Contractual scope / service type',existing?.series.scope||'vehicle_financing'),field('versionNumber','رقم الإصدار — يولد تلقائياً','Version number — generated',String((existing?.rows?.at(-1)?.version||0)+1)),field('versionState','حالة الإصدار','Version state',stateName('Draft')),field('effectiveOn','تاريخ السريان للتمويلات الجديدة','Effective date for new financing',today(),'date'),field('registrationBaseFee','رسوم تسجيل المركبة الأساسية','Base vehicle registration fee',current?.registrationBaseFee??'300','number'),field('registrationShareAmount','حصة المستثمر من التسجيل — مبلغ ثابت','Investor registration share — fixed amount',current?.registrationShareAmount??'','number'),field('documentFile','الاتفاقية الموقعة — PDF أو صورة مستقلة لهذا الإصدار','Signed agreement — separate PDF/image for this version','','file'),field('notes','ملاحظات','Notes',current?.notes??'','textarea',false)];let uploaded=null,saved=null,uploadFingerprint='';const dialog=investorForm(t('إصدار اتفاقية جديد — لا يغير التمويلات السابقة','New agreement version — existing financing stays unchanged'),fields,async(d,key)=>{if(saved){selected=await api('profiles/'+profile.id);await load(false);return;}const {documentFile,scope,versionNumber,versionState,...values}=d;if(Number(d.registrationShareAmount)>Number(d.registrationBaseFee)){const n=dialog.querySelector('[name=registrationShareAmount]');n.setAttribute('aria-invalid','true');n.focus();throw Error(t('الحصة لا تتجاوز الرسوم الأساسية.','Share cannot exceed the base fee.'));}const companyId=agreementId?profile.agreements.find(a=>a.id===agreementId).companyId:d.companyId;const fingerprint=[companyId,documentFile.name,documentFile.size,documentFile.lastModified].join(':');if(!uploaded||uploadFingerprint!==fingerprint){uploaded=await upload(documentFile,companyId?{companyId}:{userId:ABCentral.actor.id},key+':signed:'+crypto.randomUUID());uploadFingerprint=fingerprint;}try{if(!saved)saved=await api(agreementId?'agreements/'+agreementId+(adopt?'/adopt':'/versions'):'agreements','POST',{...values,documentVersionId:uploaded.versionId,yieldBps:current?.yieldBps??0,...(current?.principalRecoveryMethod?{principalRecoveryMethod:current.principalRecoveryMethod,...(current.capitalReturnFrom?{capitalReturnFrom:current.capitalReturnFrom}:{}),...(current.returnsDueFrom?{returnsDueFrom:current.returnsDueFrom}:{})}:{}),...(!agreementId?{investorId:profile.id,scope}:adopt?{scope,confirm:true}:{})},key);}catch(error){if(error.code==='cleanInvestorDocumentRequired'&&uploaded.scanStatus==='pending')throw Error(t('رُفع المرفق ولم يؤكّد النظام اجتياز الفحص. أعد محاولة الحفظ بعد اكتمال الفحص؛ سيستخدم النظام نفس المرفق.','The attachment was uploaded but a passing scan has not been confirmed. Retry after scanning; the same attachment will be used.'));throw error;}dialog.querySelectorAll('input,select,textarea').forEach(n=>n.disabled=true);selected=await api('profiles/'+profile.id);await load(false);});fileAccept(dialog);for(const name of ['versionNumber','versionState'])dialog.querySelector('[name='+name+']').readOnly=true;const input=dialog.querySelector('[name=companyId]'),scopeInput=dialog.querySelector('[name=scope]');if(existing)scopeInput.readOnly=true;let defaultsRequest=0;
 const applyDefaults=async()=>{
  if(agreementId)return;
  const companyId=input?.value;
  if(input&&!companyId)return;
  const request=++defaultsRequest,form=dialog.querySelector('form');
  const fee=form.elements.registrationBaseFee,currency=form.elements.currency,originalFee=fee.value,originalCurrency=currency?.value;
  const original=RecordProfile.snapshot(form),pristine=!RecordProfile.dirty(form);
  try{
   const d=await api('fee-defaults?'+new URLSearchParams({scope:scopeInput.value,...(companyId?{companyId}:{})}));
   if(request!==defaultsRequest||!dialog.isConnected||fee.value!==originalFee||currency?.value!==originalCurrency)return;
   const recapture=pristine&&RecordProfile.snapshot(form)===original;
   fee.value=d.baseFee;
   if(currency)currency.value=d.currency;
   if(recapture)RecordProfile.capture(form);
  }catch{}
 };
 input?.addEventListener('change',applyDefaults);
 scopeInput.addEventListener('change',applyDefaults);
 if(!input)void applyDefaults();
 const hint=document.createElement('p');hint.textContent=t('يُحفظ الإصدار كمسودة، ثم يعتمده المالك. حصة التسجيل تستحق بقدر المحصل من فاتورة التسجيل الموثقة، حتى المبلغ الثابت. النموذج المبسط يحدد حصة التسجيل فقط، دون حصة خدمة أو عائد إضافي. لا يُفترض توزيع الأقساط أو تاريخ سداد؛ يلزم توثيق التوزيع قبل الصرف من التحصيلات. لا تُعدّل التمويلات السابقة.','Saved as draft, then approved by the owner. Registration share follows actual linked fee collections up to the fixed amount; this simplified version records registration share only, with no additional service/yield share. No installment allocation or repayment date is assumed; collection distributions require documented instructions before payout. Prior financing stays unchanged.');dialog.insertBefore(hint,dialog.querySelector('form'));}
 let showRegisterFinancialDetails=false;
 function renderUI(c){sync();clearThumbnails();cap=c;if(!rows&&!loading&&!error)queueMicrotask(()=>{if(!rows&&!loading&&!error)void load();});const list=`<section class="content-panel" id="investor-registry"><h2>${t('سجل المستثمرين','Investor register')}</h2><p role="alert">${e(error)}</p><p>${t('اتفاقيات المستثمرين على مستوى المجموعة، وتُحدد الشركة في طلب التمويل.','Investor agreements are group-wide. The company is selected on each financing request.')}</p>${ABCentral.actor.roleId==='owner'?btn('new',t('مستثمر جديد','New investor')):''}${btn('refresh',t('تحديث','Refresh'))}${btn('register-details',showRegisterFinancialDetails?t('عرض مختصر','Compact view'):t('التفاصيل المالية','Financial details'))}${profileDrafts.length?`<section><h3>${t('مسودات ملفات المستثمرين','Investor profile drafts')}</h3>${profileDrafts.map(d=>btn('resume-draft',d.name||t('مسودة غير مكتملة','Incomplete draft'),d.id)).join('')}</section>`:''}${loading?'<p role="status">'+t('جارٍ تحميل السجل…','Loading register…')+'</p>':''}${CenterForms.table('investor-registry:'+actor+(showRegisterFinancialDetails?':detailed':''),InvestorUI.financialRows(rows||[]),[['nameAr',t('المستثمر','Investor'),r=>btn('open',r.nameAr||r.nameEn||t('ملف المستثمر','Investor profile'),r.id)],['nameEn',t('الاسم بالإنجليزية','English name')],['type',t('النوع','Type')],['status',t('الحالة','Status')],...InvestorUI.financialColumns().filter(([key])=>showRegisterFinancialDetails||['capitalReceived','actualSpent','availableFunding'].includes(key))],'',r=>btn('vehicles',t('المركبات المموّلة','Funded vehicles')+' · '+r.vehicleCount,r.id))}</section>`;if(!selected)return list;
 function scanRejectionLabel(code){
  if(code==='integrity_mismatch')return t('الملف المخزّن لا يطابق الملف المرفوع. ارفع نسخة سليمة.','The stored file did not match the upload. Upload a fresh copy.');
  if(code==='scanner_rejected')return t('خدمة الفحص رفضت الملف ولم تذكر سببًا تفصيليًا.','The scanning service rejected the file without providing a detailed reason.');
  return t('لم يُسجل سبب الرفض لهذا الملف.','No rejection reason was recorded for this file.');
 }
 const p=selected;return list+`<dialog id="investor-profile-window" class="investor-profile-window"><section class="content-panel" data-investor-profile><h2>${e(p.nameAr)} — ${e(p.nameEn)}</h2><p role="alert">${e(error)}</p>${btn('refresh',t('تحديث الملف','Refresh profile'))}${ABCentral.actor.roleId==='owner'&&!ABCentral.viewAs?btn('cash',t('استلام رأس مال نقدًا','Receive capital in cash'))+btn('cash-return',t('رد رأس المال نقدًا','Return capital in cash'))+btn('cash-history',t('كشف حساب المستثمر','Investor statement')):''}${p.canEdit?btn('edit',t('تعديل البيانات / الحالة','Edit details / status'))+btn('attach',t('إضافة مستند','Add document'))+btn('agreement',t('اتفاقية استثمار جديدة','New investment agreement'))+btn('defaults',t('تهيئة رسوم التسجيل المرجعية','Configure registration fee defaults')):''}<dl class="record-details">${profileFields(p).map(f=>`<div class="record-detail-field"><dt>${e(t(f.ar,f.en))}</dt><dd>${e(f.value||'—')}</dd></div>`).join('')}<dt>${t('الحالة','Status')}</dt><dd>${e(stateName(p.status))}</dd></dl>${p.canEdit?`<section class="record-section"><h3>${t('اعتماد البنك للصرف','Payout bank approval')}</h3><p>${p.bankApproval?t('معتمد؛ يعاد التحقق عند الصرف','Approved; rechecked at payout'):t('غير معتمد؛ أكمل البيانات ثم اعتمدها قبل الصرف','Unapproved; complete and approve before payout')}</p>${!p.bankApproval?btn('bank-approve',t('اعتماد بيانات البنك','Approve bank details')):''}</section><section class="record-section"><h3>${t('الوصول الإلكتروني','Electronic access')}</h3><p>${p.userId?e(p.loginOptions?.find(u=>u.id===p.userId)?.name||p.userId):t('لا يوجد حساب دخول مرتبط','No linked login')}</p>${!p.userId&&p.electronicAccessAvailable?btn('link-login',t('ربط حساب مستثمر قائم','Link existing investor login')):''}<p>${t('الربط إجراء صريح للمالك؛ لا ينشئ حساباً أو يغير صلاحياته.','Owner-confirmed link only; no account creation or permission changes.')}</p></section>`:''}<h3>${t('الهوية والمستندات','Identity and documents')}</h3>${btn('history',showArchived?t('إخفاء المؤرشف','Hide archived'):t('عرض المؤرشف','Show archived'))}${documentCards(p)}<h3>${t('الاتفاقيات وإصداراتها','Agreements and versions')}</h3>${p.agreements.map(a=>`<section class="record-section"><h4>${e(a.series?.number||a.id)} — ${e(cap.companies.find(c=>c.id===a.companyId)?.name||'')} — ${e(a.currency)} — ${e(stateName(a.series&&!a.versions.some(v=>v.status==='Approved')?'Draft':a.state))}</h4>${btn('financial',t('التمويلات ورأس المال والسحب','Funding, capital and withdrawals'),a.id)}${p.canEdit?btn(a.series?'version':'adopt',a.series?t('إصدار معدل جديد','New amended version'):t('إصدارات مستقبلية للاتفاقية القديمة','Future versions for legacy agreement'),a.id):''}${CenterForms.table('investor-versions:'+a.id,a.versions.map(v=>({...v,status:v.manualApproval?t('معتمد يدويًا','Manually approved'):v.status==='Withdrawn'?t('مستبعد','Withdrawn'):v.status,scanAllowsApproval:v.documentScanStatus==='clean',canReplaceDraft:v.canReplaceDraft,canReplace:v.canReplaceDraft||v.status==='Draft'&&v.documentScanStatus==='rejected'&&v.id===a.versions.at(-1)?.id,scanReason:v.documentScanStatus==='rejected'?scanRejectionLabel(v.documentScanRejectionReason):'',documentScanStatus:({pending:t('قيد الفحص','Pending scan'),clean:t('اجتاز الفحص','Passed scan'),rejected:t('مرفوض','Rejected')})[v.documentScanStatus]||'—'})),[['version',t('الإصدار','Version')],['effectiveOn',t('السريان','Effective')],['status',t('الحالة','State')],['documentScanStatus',t('فحص المرفق','Attachment scan')],['scanReason',t('سبب الرفض','Rejection reason')],['registrationBaseFee',t('رسوم التسجيل','Registration fee')],['registrationShareAmount',t('حصة المستثمر','Investor share')]],'',v=>btn('document',t('مستند الإصدار','Version document'),v.documentVersionId)+(p.canEdit&&v.status==='Draft'&&v.scanAllowsApproval?btn('approve',t('اعتماد الإصدار','Approve version'),v.id):'')+(p.canEdit&&v.canApproveManually?btn('approve-manual',t('اعتماد يدوي دون فحص','Approve manually without scan'),v.id):'')+(p.canEdit&&v.canReplace?btn('replace-rejected',(v.canReplaceDraft?t('رفع المرفق','Upload attachment'):t('رفع نسخة مصححة','Upload corrected copy')),v.id):'')+(p.canEdit&&v.status==='Draft'?btn('withdraw-draft',t('استبعاد المسودة','Withdraw draft'),v.id):''),{effectiveOn:'date',registrationBaseFee:'number',registrationShareAmount:'number'})}${RecordLayout.values([...[['received','رأس المال المودع','Deposited capital'],['activeAllocated','رأس المال المخصص حالياً','Currently allocated principal'],['activeFinancings','التمويلات النشطة','Active financings'],['closedFinancings','التمويلات المنتهية','Closed financings'],['recoveredFromInstallments','الأصل المسترد','Recovered principal'],['unusedAfterReservations','المتاح غير المخصص','Available unallocated'],['refunded','رأس المال المصروف','Principal paid']].map(([key,ar,en])=>[t(ar,en),['activeFinancings','closedFinancings'].includes(key)?a.statement.capital[key]:RecordFields.withUnit(a.statement.capital[key],a.currency)]),[t('العوائد المستحقة','Returns due'),RecordFields.withUnit(a.statement.entitlement.available,a.currency)],[t('العوائد المصروفة','Returns paid'),RecordFields.withUnit(a.statement.entitlement.paid,a.currency)]])}<p>${t('الأرصدة منفصلة حسب الشركة والعملة؛ لا تُجمع العملات المختلفة.','Balances stay separate by company and currency; currencies are not combined.')}</p></section>`).join('')}${p.fundingOverview?.length?`<section class="record-section"><h3>${t('الملخص المالي للمستثمر','Investor financial summary')}</h3>${fundingOverview(p.fundingOverview,p.financialTotals)}</section>`:''}<h3>${t('سجل الحركات والاعتمادات','Activity and approvals')}</h3>${CenterForms.table('investor-events:'+p.id,p.history||[],[['kind',t('الحركة','Event')],['created_at',t('التاريخ','Date')]],'',()=>'',{created_at:'date'})}</section></dialog>`;}
 async function documentFile(id){
  const doc=selected?.documents.find(d=>d.version_id===id);
  const version=selected?.agreements.flatMap(agreement=>agreement.versions||[]).find(row=>row.documentVersionId===id);
  const scan=version?.documentScanStatus||doc?.scan_status;
  const unavailable=scan==='pending'
   ?t('هذا المرفق قيد الفحص. المعاينة والتنزيل والطباعة متاحة بعد اجتياز الفحص.','This attachment is awaiting screening. Preview, download and print are available after it passes.')
   :scan==='rejected'
    ?t('رُفض المرفق في الفحص. راجع سبب الرفض في سجل الإصدار.','The attachment failed screening. See the reason in the version register.')
    :null;
  return AttachmentViewer.show([{name:doc?.original_name||t('مستند المستثمر','Investor document'),load:()=>blobFile(id),quarantineMessage:unavailable}]);
 }
 const groupCashLabel=currency=>t('صندوق المستثمرين المركزي — ','Central investor fund — ')+currency;
 const cashPath=id=>'ledger/investors/'+id+'/cash-receipts';
 const cashName=u=>t(u.nameAr,u.nameEn)||u.nameAr||u.nameEn||'—';
 function receiptBody(r){
  const lines=[
   [t('المستثمر','Investor'),cashName(r.investor)],[t('المبلغ','Amount'),WorkspaceUI.formatNumber(r.amount)+' '+r.currency],
   [t('تاريخ الاستلام','Received on'),r.date],[t('المرجع','Reference'),r.reference],
   ...(r.company?[[t('الجهة المسجّل لديها الصندوق','Fund ledger entity'),cashName(r.company)]]:[]),[t('الصندوق','Cash fund'),r.groupFund?groupCashLabel(r.currency):r.fund],
   [t('صاحب العهدة','Custodian'),cashName(r.holder)],[t('تأكيد الاستلام','Confirmed by'),cashName(r.confirmedBy)],
   [t('وقت التأكيد','Confirmed at'),WorkspaceUI.dateTime(r.createdAt)],
   [t('الاتفاقية / الإصدار','Agreement / version'),r.agreement+' / '+r.version],
   ...(r.journal?[[t('رقم القيد','Journal'),r.journal]]:[]),[t('ملاحظة','Note'),r.note||'—']
  ];
  return '<h2>'+t('إيصال استلام أموال مستثمر','Investor funds receipt')+' · '+e(r.receipt)+'</h2><dl>'+
   lines.map(([label,value])=>'<dt>'+e(label)+'</dt><dd><strong>'+e(value)+'</strong></dd>').join('')+'</dl>';
 }
 function showCashStatement(profile,{receipts,statement,funds},focus){
  const posted=focus&&statement.rows.find(r=>r.id===focus);
  const success=posted?'<p role="status"><strong>'+e(posted.kind==='receipt'
   ?t('تم استلام رأس المال وتسجيل الحركة بنجاح','Capital received and recorded')
   :t('تم رد رأس المال وتسجيل الحركة بنجاح','Capital returned and recorded'))+' · '+e(posted.reference)+'</strong></p>':'';
  const balance=funds.map(f=>'<p>'+t('رصيد صندوق المستثمرين المركزي','Central investor fund balance')+' <bdi>'+e(f.posted+' '+f.currency)+'</bdi></p>').join('');
  const dialog=document.createElement('dialog');
  dialog.dataset.centerOwned='1';
  dialog.className='record-form-dialog investor-profile-form';
  dialog.style.width='min(94vw,960px)';
  const labels={testVoid:t('ملغاة — اختبار','Cancelled — test'),cancelled:t('ملغاة','Cancelled'),receipt:t('استلام رأس مال نقدًا','Cash capital received'),deposit:t('إيداع بنكي','Bank deposit'),
   direct:t('رأس مال مباشر','Direct capital'),refund:t('رد رأس المال','Capital returned'),
   funding:t('صرف تمويل مركبة','Vehicle financing'),collection:t('تحصيل مرتبط بالمركبة','Vehicle collection'),
   delivery:t('تسوية عهدة التمويل','Funding custody settled'),expense:t('صرف للعميل أو نيابة عنه','Paid to or for customer'),
   cheque:t('استلام شيك','Cheque received'),release:t('أصل مسترد إلى العهدة','Principal restored to custody')};
  const position=(statement.principal||[]).map(p=>{
   const metrics=[
    [t('المبلغ بعهدة المالك','In owner custody'),p.custody],
    ...(p.companies.length?p.companies.map(c=>[t('التزام شركة','Company liability')+' · '+cashName(c),c.amount]):[[t('التزامات الشركات','Company liabilities'),'0.000']]),
    [t('إجمالي أصل المال المتبقي للمستثمر','Total remaining investor principal'),p.remaining]
   ];
   return '<section class="record-section"><dl class="investor-funding-overview">'+metrics.map(([label,value])=>
    '<dt>'+e(label)+'</dt><dd><strong><bdi>'+e(WorkspaceUI.formatNumber(value)+' '+p.currency)+'</bdi></strong></dd>').join('')+'</dl></section>';
  }).join('');
  const summary=statement.totals.map(x=>`<section><h3>${e(x.currency)}</h3><dl class="investor-funding-overview">${[
   [t('رأس المال المستلم','Capital received'),x.received],[t('المردود','Returned'),x.returned],
   [t('المصروف للتمويل','Financed'),x.spent],[t('المحجوز للتمويل','Reserved'),x.reserved],
   [t('المتاح للتمويل','Available for financing'),x.available],[t('المتاح للرد النقدي','Available for cash return'),x.refundable]
  ].map(([key,value])=>'<dt>'+key+'</dt><dd><bdi>'+e(WorkspaceUI.formatNumber(value))+'</bdi></dd>').join('')}</dl></section>`).join('');
  const entries=statement.rows.map(r=>{
   const index=r.kind==='receipt'?receipts.findIndex(x=>x.id===r.id):-1;
   const split=r.kind==='funding'&&statement.splits?.find(x=>x.requestId===r.requestId);
   const status=r.status==='Returned'?t('مرتجع','Returned'):r.status==='Collected'?t('محصّل','Cleared'):t('بانتظار التحصيل','Pending clearance');
   const linked=r.request?[t('الطلب','Request')+' '+r.request,t('ملف العميل','Customer file')+' '+r.customerFile,
    r.vehicleType,r.vehicleFile,r.plate,r.financingReference!==r.reference?r.financingReference:''].filter(Boolean).join(' · '):'';
   const effect=r.effect==='0'?t('دون تغيير','No change'):(r.effect.startsWith('-')?'':'+')+WorkspaceUI.formatNumber(r.effect);
   return `<article class="record-section"><strong>${e(r.date)} · ${e(r.directPayment?t('رد مباشر من الشركة للمستثمر','Direct company payment to investor'):labels[r.kind])} · <bdi>${e(WorkspaceUI.formatNumber(r.amount)+' '+r.currency)}</bdi></strong>
    ${r.kind==='cheque'?'<p>'+e(status)+'</p>':''}
    ${split?'<p>'+e(t('الأصل المحصّل','Principal collected')+' '+WorkspaceUI.formatNumber(split.principal)+' · '+t('حصة الرسوم','Fee share')+' '+WorkspaceUI.formatNumber(split.fees)+' · '+t('حصة العوائد','Yield share')+' '+WorkspaceUI.formatNumber(split.yield))+'</p>':''}
    ${r.collectionReferences?.length?'<p>'+t('مراجع التحصيل المرتبطة','Linked collections')+' '+e(r.collectionReferences.join(' · '))+'</p>':''}
    ${r.directPayment?'<p>'+t('خفض التزام الشركة وأصل المستثمر دون تغيير العهدة','Reduces company liability and principal, leaving custody unchanged')+'</p>':''}
    <p>${t('الأثر على العهدة','Custody impact')} <bdi>${e(effect)}</bdi> · ${e(r.reference||'—')}</p>
    ${r.kind==='receipt'?'<p>'+(r.journal?t('رقم القيد','Journal number')+' '+e(r.journal)+' · ':'')+t('نفّذ القبض','Received by')+' '+e(r.confirmedBy?cashName(r.confirmedBy):r.createdBy)+' · '+e(WorkspaceUI.dateTime(r.createdAt))+'</p>':''}
    ${linked?'<p>'+e(linked)+'</p>':''}
    ${r.investor?'<p>'+e(cashName(r.investor))+'</p>':''}
    ${index<0?'':`<details ${focus===r.id?'open':''}><summary>${t('إيصال الاستلام','Receipt')}</summary>
     ${receiptBody(receipts[index])}<button type="button" class="secondary-btn" data-print="${index}">${t('طباعة الإيصال','Print receipt')}</button></details>`}
   </article>`;
  }).join('');
  dialog.innerHTML='<h2>'+t('كشف حساب المستثمر','Investor statement')+' · '+e(cashName(profile))+'</h2>'+success+position+balance+summary+
   '<p>'+t('استلام الشيك وتحصيله لا يغيّران العهدة. تزيد العهدة عند تنفيذ تحويل الأصل من الشركة.','Custody settlement does not debit financing again. Collections increase available funds only when principal is released.')+'</p>'+
   (entries||'<p>'+t('لا توجد حركات.','No movements.')+'</p>')+
   '<button type="button" class="secondary-btn" data-dismiss>'+t('إغلاق','Close')+'</button>';
  dialog.querySelector('[data-dismiss]').onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  for(const button of dialog.querySelectorAll('[data-print]'))button.onclick=()=>{
   const win=window.open('','_blank');
   if(!win)return;
   win.opener=null;
   win.document.documentElement.dir=t('rtl','ltr');
   win.document.title=receipts[button.dataset.print].receipt;
   win.document.body.innerHTML=receiptBody(receipts[button.dataset.print]);
   win.focus();win.print();
  };
  document.body.append(dialog);
  FloatingRecords.open(dialog);
 }
 async function cashReceipt(action){
  const profile=selected,path=cashPath(profile.id),refund=action==='cash-return';
  const data=await CenterForms.api(path);
  const {funds,enabled,groupConfigured,refundsEnabled,statement}=data;
  if(!enabled)throw Error(t('لم يُفعّل سجل القبض النقدي بعد.','Cash receipt register is not enabled yet.'));
  if(action==='cash-history')return showCashStatement(profile,data);
  if(refund&&!refundsEnabled)throw Error(t('يتطلب الرد تفعيل سجل الرد النقدي.','Cash returns require the cash refund migration.'));
  if(!groupConfigured)throw Error(t('عيّن صندوق المجموعة أولًا من الصناديق والنثريات ← تعيين صندوق المجموعة.','Open Funds & petty cash and choose Set as group fund first.'));
  if(!funds.length)throw Error(t('تحقق من وجود صندوق نشط بعهدة واتفاقية مجموعة سارية واحدة بالعملة نفسها.','Check for an active cash fund with a custodian and one effective group agreement in the same currency.'));
  let saved;
  const fund=funds[0],limit=statement.totals.find(x=>x.currency===fund.currency)?.refundable||'0';
  const dialog=investorForm((refund?t('رد رأس المال نقدًا','Return capital in cash'):t('استلام رأس مال نقدًا','Receive capital in cash'))+' · '+cashName(profile),[
   field('amount','المبلغ','Amount','','number'),
   field('date',refund?'تاريخ التسليم الفعلي':'تاريخ الاستلام الفعلي',refund?'Actual handover date':'Actual receipt date',today(),'date'),
   ...(refund?[]:[field('note','ملاحظة (اختياري)','Note (optional)','','textarea',false)])
  ],async(d,key)=>{
   try{
    const endpoint=refund?path.replace(/cash-receipts$/,'cash-refunds'):path;
    saved=await CenterForms.api(endpoint,'POST',{...d,actionId:key,confirm:true},key);
   }catch(err){
    const messages={
     unusedCapitalInsufficient:t('المبلغ يتجاوز رأس المال غير المستخدم وغير المحجوز في تاريخ التسليم.','Amount exceeds eligible unused capital at handover.'),
     insufficientFund:t('رصيد صندوق المجموعة غير كافٍ.','Insufficient group cash balance.'),
     cashFundChanged:t('تحقق من الصندوق والاتفاقية وأعد فتح النموذج.','Check fund and agreement and reopen the form.'),
     periodClosed:t('الفترة المحاسبية مغلقة في التاريخ المحدد.','The selected accounting period is closed.'),
     accountMappingRequired:t('تحقق من ربط حساب الصندوق وحساب رأس مال المستثمر.','Check the fund and investor capital account mappings.'),
     investorCapitalAccountMismatch:t('حساب رأس مال المستثمر غير متوافق مع الشركة أو العملة.','The capital account does not match the company or currency.'),
     receiptReferenceUsed:t('سُجّلت العملية ببيانات مختلفة. راجع كشف الحساب قبل المحاولة مجددًا.','Already posted with different details. Check the statement before retrying.'),
     denied:t('لا تملك صلاحية ترحيل هذه الحركة.','You do not have permission to post this transaction.'),
     invalidReference:t('تعذّر ترحيل القيد. تحقق من بيانات الحركة والحسابات المرتبطة.','Posting failed. Check the transaction and linked accounts.'),
     unavailable:t('تعذّر تأكيد النتيجة. راجع كشف الحساب قبل بدء عملية جديدة.','Unable to confirm posting. Check the statement before starting a new transaction.'),
     futureReceipt:t('لا يمكن تسجيل تاريخ مستقبلي.','Future dates are not allowed.')
    };
    throw Error(messages[err.code]||messages[err.message]||err.message);
   }
  });
  const form=dialog.querySelector('form'),fields=form.elements;
  fields.date.max=today();fields.amount.min='0.001';
  if(refund)fields.amount.max=limit;
  else fields.note.maxLength=2000;
  const info=document.createElement('p');
  info.className='full';
  info.textContent=[refund?t('المتاح للرد','Available for return')+' '+WorkspaceUI.formatNumber(limit)+' '+fund.currency:'',
   t('رصيد صندوق المستثمرين المركزي','Central investor fund balance')+' '+WorkspaceUI.formatNumber(fund.posted)+' '+fund.currency,
   t('صاحب العهدة','Custodian')+' '+cashName(fund.holder)].filter(Boolean).join(' · ');
  form.prepend(info);
  form.querySelector('[type=submit]').textContent=refund?t('تأكيد رد رأس المال','Confirm capital return'):t('تأكيد الاستلام','Confirm receipt');
  dialog.addEventListener('close',async()=>{
   if(!saved)return;
   await load();
   try{showCashStatement(profile,await CenterForms.api(path),saved.id);}
   catch{error=t('سُجلت الحركة بنجاح. تعذّر تحديث الكشف، افتحه مجددًا.','Posted successfully. Reopen the statement to refresh it.')+' '+saved.reference;render();}
  },{once:true});
 }
 async function handle(a,id){if(['cash','cash-history','cash-return'].includes(a))return cashReceipt(a);if(a==='register-details'){showRegisterFinancialDetails=!showRegisterFinancialDetails;render();return;}if(a==='refresh')return load();if(a==='new')return createProfile();if(a==='resume-draft')return createProfile(false,await api('drafts/'+id));if(a==='open'||a==='vehicles'){
 selected=await api('profiles/'+id);render();
 if(a==='vehicles'){
  const vehicles=selected.agreements.flatMap(agreement=>agreement.statement.financings.filter(row=>row.vehicle&&LedgerPolicy.units(row.actualSpent)>0n)
   .map(row=>({...row,plate:row.vehicle.plate,vehicleNumber:row.vehicle.number,company:(()=>{const company=cap.companies.find(row=>row.id===agreement.companyId);return company?t(company.nameAr||company.name,company.nameEn||company.name):'';})(),agreementId:agreement.id})));
  const dialog=document.createElement('dialog');dialog.className='record-form-dialog';
  dialog.innerHTML='<form method="dialog"><button type="submit">×</button></form><h3>'+t('المركبات المموّلة','Funded vehicles')+'</h3>'+
   CenterForms.table('investor-vehicles',vehicles,[['vehicleNumber',t('رقم المركبة','Vehicle number')],['plate',t('رقم اللوحة','Plate')],['company',t('الشركة','Company')],['actualSpent',t('المصروف فعليًا','Actually disbursed')]],'',row=>btn('financial',t('عرض الحركات والاتفاقية','View movements and agreement'),row.agreementId));
  dialog.querySelectorAll('[data-investor-registry="financial"]').forEach(button=>button.onclick=()=>{dialog.close();void InvestorUI.open(button.dataset.id);});
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
 }
 return;
}if(a==='back'){selected=null;render();return;}if(a==='edit')return createProfile(true);if(a==='attach')return addDocuments();if(a==='history'){showArchived=!showArchived;render();return;}if(a==='download'){const d=selected.documents.find(d=>d.version_id===id),blob=await blobFile(id),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=d.original_name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;}if(a==='withdraw'){if(!confirm(t('أرشفة المرفق من القائمة مع حفظ الأصل والسجل؟','Archive attachment from the list, retaining original and history?')))return;await api('profiles/'+selected.id+'/documents/'+id+'/withdraw','POST',{reason:'Owner-confirmed profile attachment archive; retain original',confirm:true},crypto.randomUUID());return load();}if(a==='bank-approve'){if(!confirm(t('تأكيد مراجعة بيانات البنك واعتمادها للصرف؟','Confirm bank details reviewed and approved for payout?')))return;await api('profiles/'+selected.id+'/bank-approve','POST',{revision:selected.revision,confirm:true},crypto.randomUUID());return load();}if(a==='link-login'){const p=selected;investorForm(t('الوصول الإلكتروني — ربط صريح دون إنشاء حساب','Electronic access — explicit link, no account creation'),[field('userId','حساب دخول مستثمر قائم','Existing investor login','','text',true,p.loginOptions||[])],async(d,key)=>{if(!confirm(t('ربط هذا الحساب القائم بالملف؟ لن تتغير أدواره أو صلاحياته.','Link this existing account? Its roles and grants remain unchanged.')))throw Error(t('لم يحفظ.','Not saved.'));await api('profiles/'+p.id+'/electronic-access','POST',{userId:d.userId,confirm:true},key);await load();});return;}if(a==='agreement')return versionForm();if(a==='version'||a==='adopt')return versionForm(id,a==='adopt');if(a==='financial')return InvestorUI.open(id);if(a==='document')return documentFile(id);if(a==='withdraw-draft'){
 if(!confirm(t('استبعاد هذه المسودة من الاعتماد مع حفظها في سجل الإصدارات؟','Withdraw this draft from approval and keep it in version history?')))return;
 await api('versions/'+id+'/withdraw','POST',{confirm:true},crypto.randomUUID());
 await load();return;
}if(a==='replace-rejected'){
 const agreement=selected.agreements.find(row=>row.versions?.some(v=>v.id===id));
 if(!agreement)throw Error('notFound');
 const version=agreement.versions.find(v=>v.id===id);
 let uploaded,uploadedFile;
 const dialog=investorForm(t('رفع المرفق','Upload attachment'),[
  field('documentFile','الاتفاقية الموقعة المصححة','Corrected signed agreement','','file')
 ],async(d,key)=>{
  if(uploadedFile!==d.documentFile){
   uploaded=await upload(d.documentFile,agreement.companyId?{companyId:agreement.companyId}:{userId:ABCentral.actor.id},key+':signed:'+crypto.randomUUID());
   uploadedFile=d.documentFile;
  }
  if(version.canReplaceDraft)await api('versions/'+id+'/document','PATCH',{previousDocumentVersionId:version.documentVersionId,documentVersionId:uploaded.versionId},key);
  else await api('agreements/'+agreement.id+'/replace-rejected-document','POST',{rejectedVersionId:id,documentVersionId:uploaded.versionId},key);
  await load();
 });
 fileAccept(dialog);return;
}if(a==='approve-manual'){
 if(!confirm(t('اعتماد الإصدار يدويًا في بيئة التجربة مع تسجيل أن المرفق غير مفحوص؟','Approve this edition manually in staging and record that its attachment was not scanned?')))return;
 await api('versions/'+id+'/approve','POST',{confirm:true,manualUnscanned:true},crypto.randomUUID());
 return load();
}if(a==='approve'){if(!confirm(t('اعتماد هذا الإصدار للتمويلات الجديدة من تاريخ سريانه؟ لن تتغير التمويلات السابقة.','Approve this version for new funding from its effective date? Prior funding remains unchanged.')))return;await api('versions/'+id+'/approve','POST',{confirm:true},crypto.randomUUID());return load();}if(a==='defaults'){
 const scope='vehicle_financing',current=await api('fee-defaults?'+new URLSearchParams({scope}));
 investorForm(t('رسوم التسجيل المرجعية للمجموعة','Group registration fee defaults'),[
  field('scope','نوع الخدمة','Service scope',scope),
  field('baseFee','رسوم التسجيل','Registration fee',current.baseFee,'number'),
  field('currency','العملة','Currency',current.currency)
 ],async(d,key)=>{
  if(!confirm(t('حفظ مرجع رسوم التسجيل للاتفاقيات الجديدة؟','Save registration defaults for new agreements?')))throw Error(t('لم يحفظ.','Save cancelled.'));
  await api('fee-defaults','POST',{...d,confirm:true},key);
 });
 }}

 function bind(){const host=document.getElementById('investor-registry');if(!host)return;RegisterView.bind(host,render);
 const profileWindow=document.getElementById('investor-profile-window');if(profileWindow){FloatingRecords.open(profileWindow,{close:()=>{selected=null;render();}});RegisterView.bind(profileWindow,render);const items=[...profileWindow.querySelectorAll('[data-investor-thumb]')].map(host=>{const d=selected.documents.find(d=>d.version_id===host.dataset.investorThumb);host.tabIndex=0;host.setAttribute('role','button');host.setAttribute('aria-label',t('عرض ','View ')+d.original_name);host.onclick=()=>documentFile(d.version_id);host.onkeydown=event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();host.click();}};return {host,id:d.version_id,name:d.original_name,mime:d.mime,size:Number(d.size),load:()=>blobFile(d.version_id),available:!d.withdrawn&&d.scan_status==='clean'};}).filter(i=>i.available);stopThumbnails=AttachmentViewer.thumbnails(profileWindow,items);}[host,profileWindow].filter(Boolean).forEach(container=>container.querySelectorAll('[data-investor-registry]').forEach(b=>b.onclick=async()=>{if(actionBusy)return;actionBusy=true;for(const n of document.querySelectorAll('[data-investor-registry]')){n.disabled=true;n.dataset.profileBusy='1';}try{await handle(b.dataset.investorRegistry,b.dataset.id);}catch(err){error=err.message;render();}finally{actionBusy=false;for(const n of document.querySelectorAll('[data-profile-busy]')){n.disabled=false;delete n.dataset.profileBusy;}if(ABCentral.viewAs?.readOnly)ViewAsUI.bind();}}));}
 const movementName=kind=>({capital_deposit:t('إيداع رأس مال','Capital deposit'),funding_reservation:t('حجز لتمويل','Funding reservation'),vehicle_funding:t('تخصيص وصرف تمويل','Vehicle funding'),installment_collection:t('تحصيل قسط — أصل وعائد وفق الاتفاقية','Installment collection — principal/return per agreement'),principal_released:t('إعادة أصل محصل للرصيد المتاح','Collected principal released'),release_reversal:t('قيد عكسي لإعادة الأصل','Principal release reversal'),capital_refund:t('سحب رأس مال','Capital withdrawal'),returns_payout:t('صرف مستحقات وعوائد','Returns payout')})[kind]||kind;
 async function financialAction(action,agreement,fundingId){if(action==='reverse-release'){let uploaded;const dialog=investorForm(t('قيد عكسي موثق — لا يحذف الحركة الأصلية','Documented reversal — original movement retained'),[field('reason','سبب التصحيح','Correction reason','','textarea'),field('file','مستند التصحيح','Correction PDF/image','','file')],async(d,key)=>{if(!confirm(t('تأكيد عكس إعادة الأصل؟ يجب أن يبقى الرصيد المتاح غير سالب.','Confirm release reversal? Available capital must stay nonnegative.')))throw Error(t('لم يحفظ.','Not saved.'));if(!uploaded)uploaded=await upload(d.file,{companyId:agreement.companyId},key+':proof');await api('releases/'+fundingId+'/reverse','POST',{reason:d.reason,documentVersionId:uploaded.versionId,confirm:true},key);await InvestorUI.open(agreement.id);});fileAccept(dialog);return;}const funding=agreement.financings.find(f=>f.id===fundingId);if(!funding)throw Error('notFound');if(action==='registration-source'){const available=funding.installments.filter(i=>i.kind==='admin'&&VehiclePolicy.units(i.amount)===VehiclePolicy.units(funding.termsSnapshot.registrationBaseFee));investorForm(t('تحديد فاتورة التسجيل الفعلية لهذا التمويل','Select actual registration invoice for this financing'),[field('invoiceId','فاتورة التسجيل المطابقة للرسوم الأساسية','Registration invoice matching the base fee','','text',true,available.map(i=>({id:i.id,name:'#'+i.number+' — '+WorkspaceUI.formatNumber(i.amount)+' '+agreement.currency})))],async(d,key)=>{if(!confirm(t('تأكيد أن هذه الفاتورة هي رسوم التسجيل؟','Confirm this is the registration fee invoice?')))throw Error(t('لم يحفظ.','Not saved.'));await api('funding/'+fundingId+'/registration-source','POST',{...d,confirm:true},key);await InvestorUI.open(agreement.id);});return;}let uploaded;const release=action==='release-principal',companyId=agreement.companyId||funding.vehicle?.companyId;
 const banks=(agreement.options?.depositBanks||[]).filter(b=>b.companyId===companyId);
 const fields=[...(release&&!agreement.companyId&&banks.length?[field('bankAccountId','حساب الشركة الذي حُصّل فيه القسط','Company collection bank account','','text',true,banks)]:[]),...(release?[field('amount','الأصل المحصل المطلوب إعادته للمتاح','Collected principal to release',funding.capitalAvailable,'number'),field('effectiveOn','تاريخ الحركة','Effective date',today(),'date')]:[]),field('reason','سبب الإجراء','Reason','','textarea'),field('file','مستند الإجراء — PDF أو صورة','Supporting PDF/image','','file')],dialog=investorForm(release?t('تأكيد تحويل الأصل المحصّل إلى صندوق المستثمرين','Confirm principal transfer into investor custody'):t('تسوية التمويل مع حفظ المستحقات والسجل','Settle financing; entitlements/history retained'),fields,async(d,key)=>{if(!confirm(t('تأكيد الإجراء المالي الموثق؟','Confirm the documented financial action?')))throw Error(t('لم يحفظ.','Not saved.'));if(!uploaded)uploaded=await upload(d.file,{companyId:release?companyId:agreement.companyId},key+':proof');const {file,...values}=d;await api('funding/'+fundingId+(release?'/release':'/settle'),'POST',{...values,documentVersionId:uploaded.versionId,confirm:true},key);await InvestorUI.open(agreement.id);});fileAccept(dialog);}
 function bindVehicleRequest(form){
  if(!form||form.querySelector('[data-investor-request-preview]'))return;
  const {companyId:company,investorId:investor,financeType:finance,currency}=form.elements;
  if(!company||!investor||!finance)return;
  const box=document.createElement('div');
  box.className='full';
  box.dataset.investorRequestPreview='1';
  box.innerHTML='<input type="hidden" name="investorAgreementId"><input type="hidden" name="investorAgreementVersionId"><p role="status" aria-live="polite"></p>';
  const submit=form.querySelector('[type=submit]');
  submit.before(box);
  const info=box.querySelector('p'),agreement=form.elements.investorAgreementId,version=form.elements.investorAgreementVersionId;
  let epoch=0;
  function block(message){
   info.textContent=message;
   investor.setCustomValidity(message);
   submit.disabled=!!message;
  }
  async function refresh(){
   const n=++epoch;
   box.hidden=finance.value!=='investor';
   agreement.value=version.value='';
   if(box.hidden){block('');return;}
   if(!company.value||!investor.value){block(t('اختر الشركة والمستثمر.','Select a company and investor.'));return;}
   block(t('جارٍ التحقق من الاتفاقية…','Checking agreement…'));
   try{
    const params=new URLSearchParams({companyId:company.value,investorId:investor.value,currency:currency?.value||'AED'});
    const result=await ABCentral.api('vehicles/investor-agreement?'+params);
    if(n!==epoch||!form.isConnected)return;
    const item=result.agreement;
    if(!item){
     block(result.ambiguous?t('توجد عدة اتفاقيات مؤهلة. حدّد اتفاقية سارية واحدة في إدارة المستثمرين.','Multiple eligible agreements. Set one active agreement in Investor management.'):t('لا توجد اتفاقية سارية مؤهلة. اعتمد اتفاقية في إدارة المستثمرين.','No eligible agreement. Approve an effective agreement in Investor management.'));
     return;
    }
    agreement.value=item.agreementId;
    version.value=item.versionId;
    block('');
    info.textContent=t('اتفاقية التمويل رقم ','Funding agreement #')+item.number+t(' · الإصدار ',' · Version ')+item.version+t(' · حصة التسجيل ',' · Registration share ')+item.registrationShareAmount+' '+item.currency;
   }catch(err){
    if(n===epoch&&form.isConnected)block(t('تعذّر التحقق من الاتفاقية. راجع صلاحياتك وإعدادات إدارة المستثمرين ثم أعد المحاولة.','Could not verify the agreement. Check access and Investor management settings, then retry.'));
   }
  }
  for(const input of [company,investor,finance,currency].filter(Boolean))input.addEventListener('change',refresh);
  form.addEventListener('submit',event=>{
   if(finance.value==='investor'&&!version.value){event.preventDefault();event.stopImmediatePropagation();investor.reportValidity();}
  },true);
  void refresh();
 }
 root.InvestorRegistryUI={render:renderUI,bind,versionForm,financialAction,movementName,financialError,bindVehicleRequest,backToProfile:async id=>{selected=await api('profiles/'+id);await load();}};
})(globalThis);
