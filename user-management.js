/* Session-only ERP workflow. Production authorization must run on a trusted backend. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.UserManagement = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const bankActions = ['view', 'create', 'edit', 'close', 'view_documents', 'manage_documents'];
  const financeActions=['view','create','approve','cheques','custody','receive_custody','reconcile','chart','notifications','print','export','sensitive'].map(a=>'finance_'+a);
  const companyLabels = {
    view_company:['عرض شركات المجموعة','View group companies'],
    create_company:['إنشاء شركة في المجموعة','Create a group company'],
    edit_company:['تعديل بيانات الشركة والرخصة','Edit company and licence details'],
    view_company_documents:['عرض مستندات الشركة','View company documents'],
    manage_company_documents:['إدارة مستندات الشركة','Manage company documents'],
    activate_company:['تفعيل الشركة','Activate company'],
    deactivate_company:['تعطيل الشركة','Deactivate company']
  };
  const companyActions = Object.keys(companyLabels);
  const actions = [...companyActions,...['view','create','edit','activate','deactivate','contracts'].map(a=>'contracting_'+a), 'hr_view', 'hr_create', 'hr_edit', 'hr_private', 'hr_documents', 'hr_document_update', 'hr_document_review', 'hr_leave_approve', 'hr_account_status', 'hr_task_manage', 'hr_task_delegate', 'hr_evaluation_models', 'hr_evaluation_weights', 'hr_evaluation_view', 'hr_evaluation_approve', 'hr_evaluation_visibility', 'hr_salary_view', 'hr_salary_edit', 'hr_payroll_prepare', 'hr_payroll_approve', 'hr_awards', 'hr_deductions', 'hr_coaching', 'hr_termination', 'hr_clearance', 'hr_eos_view', 'hr_reserve', 'hr_library_view', 'hr_library_download', 'hr_library_manage', 'hr_configure', 'hr_audit', 'hr_export'].concat(['create', 'edit', 'status', 'assign', 'grant', 'reset', 'attachments', 'redelegate', ...bankActions.map(a => 'bank_' + a), ...financeActions,...['view','invoice_create','invoice_correct','invoice_import','collect','collection_override','hand_over','receive','deposit','deposit_verify','fund_manage','petty_spend','voucher_create','voucher_approve','voucher_batch','voucher_cancel','cheques','settle','journal_create','journal_approve','account_manage','item_manage','item_create','item_edit','statement_upload','reconcile','close','group_close','report','collection_report_view','custody_view','assigned_followup','export','configure','cards','card_settle','intercompany','audit'].map(a=>'ledger_'+a),...['view','create','edit','funding_approve','disburse','receive_funds','settle_custody','invoices','collect','approve','reschedule','reschedule_extend','sale','sale_approve','print','export','insurance','gps','location','keys','circular_issue','circular_complete','circular_exception','recovery','recovery_approve','recovery_assign','recovery_close','settlement','writeoff_approve','configure','documents','notify','audit','import'].map(a=>'vehicle_'+a),...['view','create','edit','status','transfer','export','print','documents','relations','followup','review','audit','notify','configure','import','undertaking_issue','undertaking_edit','undertaking_cancel','undertaking_complete'].map(a=>'customer_'+a)]);
  const legacy = { create: 'create_user', edit: 'edit_user', status: 'deactivate_user' };
  const copy = value => JSON.parse(JSON.stringify(value));
  const clean = user => { const value = copy(user); delete value.password; return value; };
  // Shared creation validation. No permissions or credential values are returned.
  function fieldErrors(data,{passwordRequired=false,nameArRequired=true}={}){const errors={};for(const key of [...(nameArRequired?['nameAr']:[]),'nameEn'])if(typeof data[key]!=='string'||!data[key].trim())errors[key]='required';if(!/^[A-Za-z0-9_.-]{3,64}$/.test(data.username||''))errors.username=data.username?'invalidUsername':'required';if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email||''))errors.email=data.email?'invalidEmail':'required';if(data.hireDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(data.hireDate)||Number.isNaN(Date.parse(data.hireDate))))errors.hireDate='invalid';if(data.status&&!['Active','Pending','Disabled'].includes(data.status))errors.status='invalidReference';if(data.emiratesId&&!/^784-?\d{4}-?\d{7}-?\d$/.test(data.emiratesId))errors.emiratesId='invalidId';if(passwordRequired){const p=data.password;if(typeof p!=='string'||p.length<12||p.length>128||!/[A-Z]/.test(p)||!/[a-z]/.test(p)||!/[0-9]/.test(p)||! /[^a-zA-Z0-9\s]/.test(p)||/\s/.test(p))errors.password=p?'weak':'required';}return errors;}
  function createService(source, now = () => new Date().toISOString(), persistence = {}) {
    const records = new Map(source.users.map(user => [user.id, clean(user)]));
    const roles = copy(source.roles), companies = copy(source.companies), departments = copy(source.departments);
    const grants = new Map(), files = new Map(), audit = [...(persistence.initialAudit||[])];
    for(const row of persistence.initialGrants||[]) { const list=grants.get(row.userId)||[];list.push(copy(row.entry));grants.set(row.userId,list); }
    const grantSnapshot=()=>[...grants].flatMap(([userId,entries])=>entries.map(entry=>({userId,entry:copy(entry)})));
    let sequence = 0;
    const user = id => records.get(id);
    const isOwner = id => user(id)?.roleId === 'owner';
    const associations = (u, type) => u[`${type}Ids`] || (u[`${type}Id`] ? [u[`${type}Id`]] : []);
    function descendants(manager, target) {
      const visited = new Set(); let current = user(target);
      while (current?.managerId && !visited.has(current.id)) {
        visited.add(current.id);
        if (current.managerId === manager) return true;
        current = user(current.managerId);
      }
      return false;
    }
    function validScope(scope) {
      if (!scope || !['group', 'company', 'department', 'reports'].includes(scope.type)) return false;
      if (scope.type === 'group') return scope.id === '';
      const options = scope.type === 'company' ? companies : scope.type === 'department' ? departments : [...records.values()];
      return options.some(row => row.id === scope.id);
    }
    function inScope(scope, target) {
      if (!validScope(scope) || !target) return false;
      if (scope.type === 'group') return true;
      if (scope.type === 'company') return associations(target, 'company').includes(scope.id);
      if (scope.type === 'department') return associations(target, 'department').includes(scope.id);
      return descendants(scope.id, target.id) || target.managerId === scope.id;
    }
    function scopeContains(parent, child) {
      if (!validScope(parent) || !validScope(child)) return false;
      if (parent.type === 'group') return true;
      // Deliberately conservative: a limited grant may only be re-granted within the same explicit scope.
      return parent.type === child.type && parent.id === child.id;
    }
    function effective(id, action) {
      const actor = user(id);
      if (!actor || actor.status !== 'Active') return [];
      const result = (grants.get(id) || []).filter(g => g.action === action);
      const role = roles.find(r => r.id === actor.roleId);
      if (isOwner(id) || (role?.securityManaged!==true && legacy[action] && role?.permissions.includes(legacy[action]))) {
        result.push({ action, scope: { type: 'group', id: '' }, delegable: isOwner(id) });
      }
      if(role?.securityManaged===true&&(role.permissions.includes(action)||legacy[action]&&role.permissions.includes(legacy[action])))for(const companyId of actor.companyIds||[])if(companies.some(c=>c.id===companyId))result.push({action,scope:{type:'company',id:companyId},delegable:false});
      if (action.startsWith('bank_')) {
        for (const entry of (Array.isArray(actor.companyBankPermissions) ? actor.companyBankPermissions : [])) {
          if (Array.isArray(entry.permissions) && entry.permissions.includes(action.slice(5)) && companies.some(c => c.id === entry.companyId)) result.push({action, scope:{type:'company',id:entry.companyId}, delegable:false});
        }
      }
      return result;
    }
    function can(id, action, target) {
      if (!actions.includes(action) || !target) return false;
      if (target.roleId === 'owner' && !isOwner(id)) return false;
      return effective(id, action).some(g => inScope(g.scope, target));
    }
    function requireAction(id, action, target) {
      if (!can(id, action, target)) throw new Error('denied');
    }
    function log(actorId, action, targetId, fields = []) {
      audit.push(Object.freeze({ id: ++sequence, at: now(), actorId, action, targetId, fields: [...fields] }));
    }
    function visible(id, target) {
      if (!target?.id) return false;
      const actor = user(id);
      const legacyViewer = actor?.status === 'Active' && (actor.roleId === 'general_manager' || roles.find(r => r.id === actor.roleId)?.permissions.includes('view_users'));
      return actor?.status === 'Active' && (id === target.id || legacyViewer || actions.filter(action => !companyActions.includes(action)&&!action.startsWith('contracting_')&&!action.startsWith('bank_')&&!action.startsWith('finance_')&&!action.startsWith('customer_')&&!action.startsWith('vehicle_')&&!action.startsWith('ledger_')&&!action.startsWith('hr_')).some(action => can(id, action, target)));
    }
    function validate(data, targetId) {
      if (((!records.has(targetId) || user(targetId)?.nameAr) && !data.nameAr?.trim()) || !data.nameEn?.trim() || !/^[A-Za-z0-9_.-]{3,64}$/.test(data.username || '') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email || '')) throw new Error('invalid');
      if ([...records.values()].some(u => u.id !== targetId && (u.username.toLowerCase() === data.username.toLowerCase() || u.email?.toLowerCase() === data.email.toLowerCase()))) throw new Error('duplicate');
      if (data.emiratesId && !/^784-?\d{4}-?\d{7}-?\d$/.test(data.emiratesId)) throw new Error('invalidId');
      if (!['Active', 'Pending', 'Disabled'].includes(data.status)) throw new Error('invalid');
      if (data.hireDate && (!/^\d{4}-\d{2}-\d{2}$/.test(data.hireDate) || Number.isNaN(Date.parse(data.hireDate)))) throw new Error('invalid');
      for (const [key, options] of [['companyIds', companies], ['departmentIds', departments]]) {
        if (!Array.isArray(data[key]) || data[key].some(id => !options.some(item => item.id === id))) throw new Error('invalid');
      }
      if (data.managerId && (!user(data.managerId) || data.managerId === targetId || descendants(targetId, data.managerId))) throw new Error('cycle');
      if (data.departmentIds.some(id => departments.find(d=>d.id===id).scope!=='group' && !data.companyIds.includes(departments.find(d => d.id === id).companyId))) throw new Error('departmentCompany');
    }
    function attachmentCheck(list) {
      const slots = ['photo', 'idFront', 'idBack', 'passport', 'contract', 'driving'];
      if (list.some(({slot, file}) => !slots.includes(slot) || !file || file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'application/pdf'].includes(file.type) || (slot === 'photo' && !file.type.startsWith('image/')))) throw new Error('fileError');
    }
    const assignmentKeys = ['jobTitle', 'hireDate', 'managerId', 'companyIds', 'departmentIds'];
    const profileKeys = ['nameAr', 'nameEn', 'emiratesId', 'nationality', 'phone', 'email', 'username'];
    function update(actorId, targetId, data, attachments = [], options = {}) {
      const previous = user(targetId);
      if (targetId && !previous) throw new Error('denied');
      const isNew = !previous;
      const candidate = { ...(previous || {id: `demo-${crypto.randomUUID()}`, roleId: 'employee', status: 'Pending'}), ...Object.fromEntries([...profileKeys, ...assignmentKeys, 'status'].map(k => [k, data[k]])) };
      if (isNew && options.roleId && options.roleId !== 'employee') {
        if (!isOwner(actorId) || options.roleId === 'owner' || !roles.some(r => r.id === options.roleId)) throw new Error('denied');
        candidate.roleId = options.roleId;
      }
      if (!isNew && options.verifier) throw new Error('denied');
      validate(candidate, candidate.id);
      const baseline = { nameEn:previous?.fullName || '', nameAr:'', jobTitle:'', hireDate:'', managerId:'', companyIds:previous ? associations(previous, 'company') : [], departmentIds:previous ? associations(previous, 'department') : [], ...previous };
      const changed = keys => keys.filter(key => JSON.stringify(candidate[key]) !== JSON.stringify(baseline[key] ?? ''));
      if (previous && candidate.status !== previous.status && (previous.roleId === 'owner' || targetId === actorId)) throw new Error('ownerProtected');
      // Check both old and new memberships, so scoped operators cannot move records out of their remit.
      function check(action) {
        requireAction(actorId, action, candidate);
        if (previous) requireAction(actorId, action, previous);
      }
      if (isNew) check('create'); else if (changed(profileKeys).length) check('edit');
      if (changed(assignmentKeys).length) check('assign');
      if (candidate.status !== (previous?.status || 'Pending')) check('status');
      if (attachments.length) { check('attachments'); if (!isNew) check('edit'); attachmentCheck(attachments); }
      candidate.fullName = candidate.nameEn;
      candidate.companyId = candidate.companyIds[0] || '';
      candidate.departmentId = candidate.departmentIds[0] || '';
      const localLogin = persistence.save?.(copy(candidate), options.verifier) === true;
      records.set(candidate.id, copy(candidate));
      if (localLogin) log(actorId, 'demoLoginSaved', candidate.id, ['username', 'roleId', 'status']);
      if (attachments.length) {
        const stored = files.get(candidate.id) || new Map();
        attachments.forEach(({slot, file}) => stored.set(slot, file)); files.set(candidate.id, stored);
        log(actorId, 'attachmentsUpdated', candidate.id, attachments.map(item => item.slot));
      }
      log(actorId, isNew ? 'created' : 'updated', candidate.id, changed([...profileKeys, ...assignmentKeys, 'status']));
      if (changed(assignmentKeys).length) log(actorId, 'assigned', candidate.id, changed(assignmentKeys));
      if (candidate.status !== previous?.status) log(actorId, 'statusChanged', candidate.id, ['status', previous?.status || 'Pending', candidate.status]);
      return clean(candidate);
    }
    function setStatus(actorId, targetId, status) {
      const target = user(targetId); requireAction(actorId, 'status', target);
      if (targetId === actorId || target.roleId === 'owner') throw new Error('ownerProtected');
      if (!['Active', 'Disabled', 'Pending'].includes(status)) throw new Error('invalid');
      persistence.save?.({...copy(target), status});
      const before = target.status; target.status = status; log(actorId, 'statusChanged', targetId, ['status', before, status]);
    }
    function grant(actorId, targetId, entry) {
      const target = user(targetId); requireAction(actorId, 'grant', target);
      if(companyActions.includes(entry.action) && (!isOwner(actorId)||entry.scope?.type!=='company'||entry.delegable))throw new Error('denied');
      if(entry.scope?.type==='department'&&departments.some(d=>d.id===entry.scope.id&&d.status==='Inactive'))throw new Error('denied');
      if ((String(entry.action).startsWith('bank_')||String(entry.action).startsWith('finance_')||String(entry.action).startsWith('customer_')||String(entry.action).startsWith('vehicle_')||String(entry.action).startsWith('ledger_')||String(entry.action).startsWith('hr_')) && !['group', 'company'].includes(entry.scope?.type)) throw new Error('denied');
      if (targetId === actorId || target.roleId === 'owner' || !actions.includes(entry.action) || !validScope(entry.scope)) throw new Error('denied');
      if (!effective(actorId, 'grant').some(g => scopeContains(g.scope, entry.scope))) throw new Error('denied');
      if (!isOwner(actorId) && !effective(actorId, 'redelegate').some(g => scopeContains(g.scope, entry.scope))) throw new Error('denied');
      const rights = effective(actorId, entry.action);
      if (!rights.some(g => scopeContains(g.scope, entry.scope))) throw new Error('denied');
      // Managing grants does not by itself authorize passing that management power on.
      if ((entry.delegable || entry.action === 'grant' || entry.action === 'redelegate') && !effective(actorId, 'redelegate').some(g => scopeContains(g.scope, entry.scope))) throw new Error('denied');
      if (!isOwner(actorId) && !rights.some(g => g.delegable && scopeContains(g.scope, entry.scope))) throw new Error('denied');
      const list = grants.get(targetId) || [];
      if (list.some(g => g.action === entry.action && JSON.stringify(g.scope) === JSON.stringify(entry.scope))) throw new Error('duplicate');
      const saved = { id: `grant-${++sequence}`, action:entry.action, scope:copy(entry.scope), delegable:entry.delegable === true, issuer:actorId };
      list.push(saved); grants.set(targetId, list); persistence.grantsChanged?.(grantSnapshot()); log(actorId, 'granted', targetId, [saved.action, saved.scope.type, saved.scope.id, saved.delegable ? 'redelegate' : 'nonDelegable']);
      return copy(saved);
    }
    function revoke(actorId, targetId, grantId) {
      const target = user(targetId); requireAction(actorId, 'grant', target);
      const list = grants.get(targetId) || [], entry = list.find(g => g.id === grantId);
      if (!entry || (!isOwner(actorId) && entry.issuer !== actorId)) throw new Error('denied');
      // Also remove downstream grants issued using this authority. Conservatively revoke all descendants.
      const visited = new Set();
      function cascade(issuer) {
        if (visited.has(issuer)) return; visited.add(issuer);
        for (const [id, entries] of grants) {
          const removed = entries.filter(g => g.issuer === issuer);
          if (removed.length) { grants.set(id, entries.filter(g => g.issuer !== issuer)); log(actorId, 'revoked', id, removed.map(g => g.action)); cascade(id); }
        }
      }
      grants.set(targetId, list.filter(g => g.id !== grantId)); log(actorId, 'revoked', targetId, [entry.action]);
      // Company actions are owner-only, non-delegable and cannot underpin downstream grants.
      if(!companyActions.includes(entry.action))cascade(targetId);
      persistence.grantsChanged?.(grantSnapshot());
    }
    return {
      actions, companyActions, companies, departments,
      companyGrants(id) {
        return companyActions.flatMap(action => effective(id,action)
          .filter(g=>g.scope.type==='company')
          .map(g=>({companyId:g.scope.id,action})));
      },
      summary() { const rows=[...records.values()];return {total:rows.length,active:rows.filter(u=>u.status==='Active').length,byRole:Object.fromEntries(roles.map(r=>[r.id,rows.filter(u=>u.roleId===r.id).length]))}; },
      bankPermissions(id, companyId) { return bankActions.filter(action => effective(id, 'bank_' + action).some(g => g.scope.type === 'group' || g.scope.type === 'company' && g.scope.id === companyId)); },
      syncDirectories(state) { companies.splice(0, companies.length, ...copy(state.companies)); departments.splice(0, departments.length, ...copy(state.departments)); },
      get: (actorId, id) => visible(actorId, user(id) || {}) ? clean(user(id)) : null,
      list: actorId => [...records.values()].filter(u => visible(actorId, u)).map(clean),
      actor: id => user(id) ? clean(user(id)) : null,
      can, has: (id, action) => effective(id, action).length > 0,
      update, setStatus, grant, revoke,
      grants: (actorId, targetId) => visible(actorId, user(targetId) || {}) ? copy(grants.get(targetId) || []) : [],
      reset(actorId, targetId) { requireAction(actorId, 'reset', user(targetId)); log(actorId, 'resetRequested', targetId); },
      files(actorId, targetId) { requireAction(actorId, 'attachments', user(targetId)); return [...(files.get(targetId) || new Map())].map(([slot, file]) => ({slot, name:file.name, type:file.type})); },
      file(actorId, targetId, slot) { requireAction(actorId, 'attachments', user(targetId)); const file=files.get(targetId)?.get(slot); if (!file) throw new Error('invalid'); log(actorId,'attachmentViewed',targetId,[slot]); return file; },
      audit: actorId => audit.filter(row => isOwner(actorId) || row.actorId === actorId).map(copy),
      enter(actorId, targetId) { if (!visible(actorId, user(targetId) || {})) throw new Error('denied'); }
    };
  }
  const messages = {
    ar: {
      contracting_view:'عرض الشركات المتعاقدة',contracting_create:'إضافة شركة متعاقدة',contracting_edit:'تعديل شركة متعاقدة',contracting_activate:'تفعيل شركة متعاقدة',contracting_deactivate:'تعطيل شركة متعاقدة',contracting_contracts:'إدارة عقود الشركات المتعاقدة',
      title:'إدارة المستخدمين والتعيينات', demo:'وضع تجريبي — استخدم بيانات وهمية فقط. بيانات هذه الشاشة والمرفقات والتفويضات وسجل التدقيق تبقى في ذاكرة الصفحة وتُفقد عند إعادة تحميلها. الحسابات الجديدة لا تسجّل الدخول قبل ربط Backend آمن.',
      search:'البحث بالاسم أو اسم المستخدم أو البريد', searchButton:'بحث / تصفية', displayName:'المستخدم', nonDelegable:'لا يجوز إعادة تفويضها', all:'الكل', add:'إضافة مستخدم', profile:'عرض / تعديل الملف', save:'حفظ', cancel:'إغلاق', identity:'البيانات الشخصية', assignment:'التعيين والارتباط الإداري',
      nameAr:'الاسم بالعربية', nameEn:'الاسم بالإنجليزية', emiratesId:'الهوية الإماراتية', nationality:'الجنسية', phone:'رقم الهاتف', email:'البريد الإلكتروني', jobTitle:'المسمى الوظيفي', hireDate:'تاريخ التعيين', username:'اسم المستخدم', status:'حالة الحساب', managerId:'المسؤول المباشر', companyIds:'الشركات المسموح بالوصول إليها', departmentIds:'الوحدات الإدارية المسموح بالوصول إليها',
      Active:'نشط', Pending:'قيد الانتظار', Disabled:'موقوف', attachmentsTitle:'المرفقات الشخصية', photo:'الصورة الشخصية', idFront:'الهوية — الأمام', idBack:'الهوية — الخلف', passport:'جواز السفر', contract:'عقد العمل', driving:'رخصة القيادة (اختياري)', fileHint:'PNG أو JPEG أو PDF، حتى 5 MB لكل ملف. الصور الشخصية PNG أو JPEG فقط. اختيار ملف جديد يستبدل ملف الجلسة بعد الحفظ. لا تستخدم وثائق حقيقية. تحديث المرفقات يتطلب صلاحية التعديل والاطلاع معًا.', open:'عرض', none:'لا يوجد',
      permissions:'الصلاحيات والتفويضات', create:'إضافة مستخدم', edit:'تعديل بيانات مستخدم', statusAction:'تفعيل / إيقاف حساب', assign:'تعيين الوظيفة والمسؤول والارتباطات', grant:'منح وتعديل الصلاحيات', reset:'طلب إعادة تعيين الدخول', attachments:'الاطلاع على المرفقات الشخصية', redelegate:'السماح الصريح بإعادة التفويض',
      group:'المجموعة', company:'شركة', department:'إدارة', reports:'موظفون تابعون لمسؤول', scope:'النطاق', scopeId:'الشركة / الإدارة / المسؤول', action:'الصلاحية', delegable:'يمكن إعادة تفويض هذه الصلاحية (يتطلب تفويضًا صريحًا)', grantButton:'منح الصلاحية', revoke:'سحب', inherited:'صلاحيات الأدوار الحالية محفوظة ولا تُعدّل من هذه الشاشة.',
      resetButton:'محاكاة طلب إعادة تعيين الدخول', resetConfirm:'سيُسجل طلب تجريبي فقط، دون تغيير كلمة المرور أو إرسال رسالة. هل تريد المتابعة؟', resetDone:'سُجّل الطلب التجريبي. الإرسال والرابط الآمن وتغيير بيانات الدخول تتطلب Backend.',
      saved:'حُفظت التغييرات في الجلسة فقط.', granted:'مُنحت الصلاحية في الجلسة.', revoked:'سُحب التفويض والتفويضات التابعة له في الجلسة.', statusConfirm:'هل تريد تغيير حالة الحساب في هذه الجلسة؟', audit:'سجل التدقيق التجريبي', auditHint:'المالك يرى جميع عمليات الجلسة؛ الآخرون يرون عملياتهم فقط. لا يحتوي السجل على قيم الهوية أو محتوى الملفات.', at:'الوقت (دبي)', actor:'منفذ الإجراء', target:'المستخدم', event:'العملية', fields:'الحقول / النطاق', noResults:'لا توجد نتائج', readOnly:'عرض فقط حسب صلاحياتك الحالية.',
      denied:'الإجراء غير مسموح أو خارج نطاق تفويضك.', invalid:'تحقق من الأسماء والبريد واسم المستخدم والتاريخ والارتباطات.', duplicate:'اسم المستخدم أو البريد أو التفويض موجود بالفعل.', invalidId:'صيغة الهوية الإماراتية غير صحيحة (تبدأ بـ 784 وتتكون من 15 رقمًا).', cycle:'المسؤول المباشر غير صالح أو يؤدي إلى حلقة إدارية.', departmentCompany:'اختر الشركة التابعة للإدارة المحددة.', fileError:'نوع الملف أو حجمه غير مسموح.', ownerProtected:'لا يمكن إيقاف حساب المالك أو إيقاف حسابك بنفسك.', scopeTarget:'يجب أن يكون المستخدم ضمن النطاق الذي تمنحه.', created:'إنشاء مستخدم', updated:'تعديل ملف', assigned:'تعيين إداري', statusChanged:'تغيير حالة', attachmentsUpdated:'تحديث مرفقات', attachmentViewed:'عرض مرفق', resetRequested:'طلب إعادة تعيين تجريبي',
      activate:'تفعيل', disable:'إيقاف', filePreview:'معاينة المرفق', close:'إغلاق المعاينة', confirmRevoke:'سحب هذا التفويض والتفويضات التابعة له؟', total:'المستخدمون الظاهرون',
    },
    en: {
      contracting_view:'View contracting companies',contracting_create:'Create contracting company',contracting_edit:'Edit contracting company',contracting_activate:'Activate contracting company',contracting_deactivate:'Deactivate contracting company',contracting_contracts:'Manage contracting-company contracts',
      title:'Users & assignments', demo:'Demo — use fictional data only. Profiles, files, grants and audit entries on this screen stay in page memory and disappear on reload. New accounts cannot sign in until a secure backend is connected.',
      search:'Search name, username or email', searchButton:'Search / filter', displayName:'User', nonDelegable:'Cannot re-delegate', all:'All', add:'Add user', profile:'View / edit profile', save:'Save', cancel:'Close', identity:'Personal information', assignment:'Job & reporting assignments',
      nameAr:'Arabic name', nameEn:'English name', emiratesId:'Emirates ID', nationality:'Nationality', phone:'Phone', email:'Email', jobTitle:'Job title', hireDate:'Hire date', username:'Username', status:'Account status', managerId:'Direct manager', companyIds:'Companies permitted for access', departmentIds:'Administrative units permitted for access',
      Active:'Active', Pending:'Pending', Disabled:'Disabled', attachmentsTitle:'Personal attachments', photo:'Profile photo', idFront:'Emirates ID — front', idBack:'Emirates ID — back', passport:'Passport', contract:'Employment contract', driving:'Driving licence (optional)', fileHint:'PNG, JPEG or PDF, up to 5 MB each. Profile photos must be PNG or JPEG. A new selection replaces the session file after saving. Never use real documents. Updating files requires both edit and attachment access.', open:'View', none:'None',
      permissions:'Permissions & delegation', create:'Create user', edit:'Edit user profile', statusAction:'Activate / disable account', assign:'Assign job, manager and memberships', grant:'Manage permission grants', reset:'Request sign-in reset', attachments:'View personal attachments', redelegate:'Explicit permission to re-delegate',
      group:'Group', company:'Company', department:'Department', reports:'Employees reporting to a manager', scope:'Scope', scopeId:'Company / department / manager', action:'Permission', delegable:'May re-delegate this permission (requires explicit delegation authority)', grantButton:'Grant permission', revoke:'Revoke', inherited:'Existing role permissions are preserved and cannot be changed here.',
      resetButton:'Simulate sign-in reset request', resetConfirm:'This only records a demo request. It does not change a password or send a message. Continue?', resetDone:'Demo request recorded. Delivery, secure reset links and credential changes require a backend.',
      saved:'Changes saved for this page session only.', granted:'Permission granted for this session.', revoked:'Grant and downstream grants revoked for this session.', statusConfirm:'Change this account status for this session?', audit:'Demo audit log', auditHint:'The owner sees all session events; others see their own events only. No ID values or file contents are recorded.', at:'Time (Dubai)', actor:'Actor', target:'User', event:'Action', fields:'Fields / scope', noResults:'No results', readOnly:'Read-only under your current permissions.',
      denied:'Action denied or outside your delegated scope.', invalid:'Check names, email, username, date and memberships.', duplicate:'Username, email or permission grant already exists.', invalidId:'Invalid Emirates ID (15 digits starting with 784).', cycle:'Invalid manager or reporting cycle.', departmentCompany:'Select the company associated with each selected department.', fileError:'File type or size is not allowed.', ownerProtected:'You cannot disable the owner or your own account.', scopeTarget:'The recipient must belong to the scope being granted.', created:'User created', updated:'Profile updated', assigned:'Assignment updated', statusChanged:'Status changed', attachmentsUpdated:'Attachments updated', attachmentViewed:'Attachment viewed', resetRequested:'Demo reset requested',
      activate:'Activate', disable:'Disable', filePreview:'Attachment preview', close:'Close preview', confirmRevoke:'Revoke this grant and its downstream grants?', total:'Visible users',
    }
  };
  Object.assign(messages.ar, {
    demo:'وضع تجريبي — استخدم بيانات وهمية فقط. الملفات الشخصية الحساسة والمرفقات والتفويضات والتدقيق في ذاكرة الصفحة. خيار الدخول المحلي يحفظ بيانات الدليل الأساسية ومشتق كلمة المرور في هذا المتصفح فقط؛ ليس مصادقة آمنة أو حساباً مركزياً.',
    legacyLoginNote:'هذا حساب دخول تجريبي سابق. تعديل الملف واسم المستخدم هنا للجلسة فقط ولا يغيّر بيانات دخوله الأصلية المحفوظة. تغيير بيانات الدخول الفعلي يحتاج خدمة مصادقة آمنة.',
    demoLogin:'بيانات دخول تجريبية محلية (اختياري)', enableDemoLogin:'إنشاء دخول تجريبي محفوظ في هذا المتصفح',
    demoLoginNote:'استخدم كلمة مرور وهمية من 12 إلى 128 حرفاً تشمل حرفاً كبيراً وصغيراً ورقماً ورمزاً، دون مسافات. يُحفظ مشتق مملّح فقط مع الاسم وبيانات التواصل والارتباطات الأساسية؛ لا تُحفظ الهوية أو الجنسية أو المرفقات. الحساب النشط يمكنه الدخول هنا فقط. دون هذا الخيار يبقى الملف للجلسة. اختيار دور غير الموظف عند الإنشاء متاح للمالك فقط.',
    demoPassword:'كلمة مرور تجريبية', demoConfirm:'تأكيد كلمة المرور التجريبية', baseRole:'الدور الأساسي', savedLocalLogin:'حُفظ دليل الدخول التجريبي محلياً؛ البيانات الحساسة والمرفقات والتفويضات تبقى للجلسة فقط.',
    demoLoginSaved:'حفظ دليل الدخول التجريبي', mismatch:'كلمتا المرور غير متطابقتين.', weak:'كلمة المرور لا تستوفي المتطلبات المعروضة.', cryptoUnavailable:'تجهيز الدخول المحلي غير متاح؛ يلزم متصفح يدعم Web Crypto عبر HTTPS أو localhost.', credentialStorageInvalid:'تعذر قراءة دليل الدخول المحلي؛ لم يُستبدل أو يُحذف.', storageFailed:'فشل حفظ دليل الدخول والتحقق منه؛ لم يُعتمد التغيير.',
    bank_view:'البنوك: عرض الحسابات', bank_create:'البنوك: إنشاء حساب', bank_edit:'البنوك: تعديل حساب', bank_close:'البنوك: إغلاق حساب', bank_view_documents:'البنوك: عرض المستندات', bank_manage_documents:'البنوك: إضافة مستندات'
  });
  Object.assign(messages.en, {
    demo:'Demo — use fictional data only. Sensitive profiles, files, grants and audit stay in page memory. Optional local sign-in saves basic directory metadata and a password verifier in this browser only; it is not secure authentication or a central account.',
    legacyLoginNote:'This is a legacy demo sign-in account. Session profile/username edits do not change its existing saved sign-in credentials. Actual credential changes require secure authentication services.',
    demoLogin:'Local demo sign-in (optional)', enableDemoLogin:'Create sign-in saved in this browser',
    demoLoginNote:'Use a fictional 12–128 character password with uppercase, lowercase, digit and symbol, without spaces. Only a salted verifier plus names, contact and basic membership metadata are saved; never ID, nationality or files. Active accounts can sign in here only. Without this option the profile is session-only. Only the owner can choose a non-employee role at creation.',
    demoPassword:'Demo password', demoConfirm:'Confirm demo password', baseRole:'Base role', savedLocalLogin:'Demo sign-in directory saved locally; sensitive data, files and grants remain session-only.',
    demoLoginSaved:'Demo sign-in directory saved', mismatch:'Passwords do not match.', weak:'Password does not meet the displayed requirements.', cryptoUnavailable:'Local sign-in setup unavailable; use a Web Crypto browser over HTTPS or localhost.', credentialStorageInvalid:'Local sign-in directory could not be read; it was not overwritten or deleted.', storageFailed:'Sign-in directory saving/verification failed; changes were not committed.',
    bank_view:'Bank accounts: view', bank_create:'Bank accounts: create', bank_edit:'Bank accounts: edit', bank_close:'Bank accounts: close', bank_view_documents:'Bank documents: view', bank_manage_documents:'Bank documents: add'
  });
  let employeeDirectory=null;let pendingEmployeeContext=null;let service, selected = null, notice = '', query = '', previewUrl;
  for(const [k,ar] of Object.entries({"view": "عرض ملفات الموظفين", "create": "إنشاء موظف", "edit": "تعديل موظف", "private": "الهوية والعقد والبيانات الخاصة", "documents": "عرض وثائق الموظفين", "document_update": "إضافة إصدارات وثائق", "document_review": "مراجعة وثائق الموظفين", "leave_approve": "اعتماد الإجازات", "account_status": "إيقاف الدخول وإعادة تفعيله", "task_manage": "إدارة المهام التشغيلية", "task_delegate": "تفويض المهام دون صلاحية مالية", "evaluation_models": "نماذج تقييم الموظفين", "evaluation_weights": "أوزان التقييم", "evaluation_view": "عرض التقييم التفصيلي", "evaluation_approve": "اعتماد تقييم شهري", "evaluation_visibility": "ضبط ظهور التقييم", "salary_view": "عرض الرواتب", "salary_edit": "تعديل الراتب والتوزيع", "payroll_prepare": "إعداد مسير الرواتب", "payroll_approve": "اعتماد مسير الرواتب", "awards": "المكافآت والحوافز", "deductions": "الخصومات القانونية", "coaching": "خطط التأهيل", "termination": "طلبات إنهاء الخدمة", "clearance": "إخلاء الطرف والعهد", "eos_view": "تقدير نهاية الخدمة", "reserve": "المخصصات والاحتياطي", "library_view": "عرض المكتبة المركزية", "library_download": "تنزيل وثائق المكتبة", "library_manage": "إدارة إصدارات المكتبة", "configure": "إعدادات شؤون الموظفين", "audit": "تدقيق شؤون الموظفين", "export": "تصدير الموظفين"})){messages.ar['hr_'+k]='شؤون الموظفين: '+ar;messages.en['hr_'+k]='Personnel: '+k.replaceAll('_',' ');}
  const financeLabels={view:['عرض العمليات المالية','View finance'],create:['إنشاء عملية مالية','Create finance operation'],approve:['اعتماد مالي','Approve finance'],cheques:['إدارة الشيكات','Manage cheques'],custody:['تسجيل العهد والتسليم','Record custody/handover'],receive_custody:['تأكيد استلام العهدة','Confirm custody receipt'],reconcile:['المطابقة البنكية','Reconcile banks'],chart:['تهيئة دليل الحسابات','Configure chart'],notifications:['تحديد مستلمي الإشعار','Configure notification recipients'],print:['طباعة تقارير مالية','Print finance reports'],export:['تصدير تقارير مالية','Export finance reports'],sensitive:['البيانات المالية الحساسة','Sensitive finance data']};
  for(const [k,v] of Object.entries(financeLabels)){messages.ar['finance_'+k]=v[0];messages.en['finance_'+k]=v[1];}
  for(const [k,ar] of Object.entries({view:'عرض العملاء',create:'إنشاء عميل',edit:'تعديل عميل',status:'إيقاف وتفعيل العميل',transfer:'نقل العميل',export:'تصدير العملاء',print:'طباعة العملاء',documents:'وثائق العملاء',relations:'علاقات العملاء',followup:'المتابعة والاتصالات',review:'مراجعة التكرار والاستثناءات',audit:'سجل تدقيق العملاء',notify:'استلام إشعارات العملاء',configure:'إعدادات متابعة العملاء',import:'استيراد العملاء',undertaking_issue:'إصدار تعهد',undertaking_edit:'تعديل التعهد',undertaking_cancel:'إلغاء التعهد',undertaking_complete:'استكمال التعهد'})){messages.ar['customer_'+k]=ar;messages.en['customer_'+k]='Customers: '+k.replaceAll('_',' ');}
  for(const [k,ar] of Object.entries({view:'عرض المركبات',create:'إنشاء طلب ومركبة',edit:'تعديل المركبة',funding_approve:'اعتماد التمويل',disburse:'صرف التمويل والموردين',receive_funds:'استلام عهدة التمويل',settle_custody:'تسوية عهدة التمويل',invoices:'إصدار فواتير المركبة',collect:'تخصيص التحصيل',approve:'اعتماد المعالجات والإنهاء',reschedule:'إعادة جدولة التمويل',reschedule_extend:'اعتماد تمديد الجدولة',sale:'إنشاء طلب بيع',sale_approve:'اعتماد البيع',print:'طباعة مستندات المركبة',export:'تصدير تقارير المركبات',insurance:'إدارة التأمين',gps:'إدارة GPS دون تفعيل الربط',location:'الاطلاع على بيانات الموقع',keys:'إدارة المفاتيح',circular_issue:'إصدار تعميم مركبات',circular_complete:'استكمال متطلب تعميم',circular_exception:'اعتماد استثناء تعميم',recovery:'متابعة الاسترداد',recovery_approve:'اعتماد إدراج للاسترداد',recovery_assign:'إسناد مندوب الاسترداد',recovery_close:'إغلاق مهمة الاسترداد',settlement:'إدارة تسوية المركبة',writeoff_approve:'اعتماد الشطب المحاسبي',configure:'إعدادات المركبات والقوالب',documents:'وثائق المركبات',notify:'تلقي إشعارات المركبات',audit:'سجل تدقيق المركبات',import:'استيراد المركبات'})){messages.ar['vehicle_'+k]=ar;messages.en['vehicle_'+k]='Vehicles: '+k.replaceAll('_',' ');}
  Object.assign(messages.ar,{"view_dashboard": "عرض لوحة التحكم", "view_users": "عرض المستخدمين", "create_user": "إضافة مستخدم", "edit_user": "تعديل مستخدم", "deactivate_user": "إيقاف مستخدم", "view_company": "عرض الشركات", "create_company": "إضافة شركة", "edit_company": "تعديل شركة", "view_tasks": "عرض المهام", "create_task": "إضافة مهمة", "edit_task": "تعديل مهمة", "update_task_status": "تحديث حالة المهمة", "view_reports": "عرض التقارير", "export_reports": "تصدير التقارير", "view_investors": "عرض المستثمرين", "create_investment": "إدارة اتفاقية استثمار", "view_finance": "عرض الإدارة المالية", "edit_finance": "تعديل الإدارة المالية", "view_marketing": "عرض التسويق", "create_campaign": "إضافة حملة", "view_customer_data": "عرض بيانات العملاء", "create_customer": "إضافة عميل", "manage_notifications": "إدارة الإشعارات", "assign_task": "إسناد مهمة", "approve_request": "اعتماد طلب", "reject_request": "رفض طلب", "delegate_access": "إدارة التفويض"});
  Object.assign(messages.en,{"view_dashboard": "View dashboard", "view_users": "View users", "create_user": "Create user", "edit_user": "Edit user", "deactivate_user": "Deactivate user", "view_company": "View companies", "create_company": "Create company", "edit_company": "Edit company", "view_tasks": "View tasks", "create_task": "Create task", "edit_task": "Edit task", "update_task_status": "Update task state", "view_reports": "View reports", "export_reports": "Export reports", "view_investors": "View investors", "create_investment": "Manage investment agreement", "view_finance": "View finance", "edit_finance": "Edit finance", "view_marketing": "View marketing", "create_campaign": "Create campaign", "view_customer_data": "View customer data", "create_customer": "Create customer", "manage_notifications": "Manage notifications", "assign_task": "Assign task", "approve_request": "Approve request", "reject_request": "Reject request", "delegate_access": "Manage delegation"});
  for(const [key,[ar,en]] of Object.entries(companyLabels)){
    messages.ar[key]=ar;
    messages.en[key]=en;
  }
  const ledgerPermissionLabels={"item_edit":["تعديل أو مسح بند محاسبي","Edit or remove accounting item"],"item_create":["إضافة بند محاسبي","Create accounting item"],"view":["عرض الخزينة والمحاسبة","View treasury and ledger"],"invoice_create":["إصدار فاتورة","Issue invoice"],"invoice_correct":["تصحيح فاتورة بإجراء موثق","Correct invoice with an audited action"],"invoice_import":["استيراد المستندات المحاسبية","Import accounting documents"],"collect":["تسجيل تحصيل","Record collection"],"collection_override":["اعتماد استثناء تحصيل","Approve collection exception"],"hand_over":["تسليم التحصيلات","Hand over collections"],"receive":["تأكيد استلام التحصيلات","Confirm collection handover"],"deposit":["تسجيل إيداع","Record deposit"],"deposit_verify":["تأكيد الإيداع البنكي","Verify bank deposit"],"fund_manage":["إدارة الصناديق والعهد","Manage funds and custody"],"petty_spend":["تسجيل مصروف عهدة","Record petty cash expense"],"voucher_create":["إنشاء سند مالي","Create financial voucher"],"voucher_approve":["اعتماد سند مالي","Approve financial voucher"],"voucher_batch":["تجميع السندات المعتمدة","Batch approved vouchers"],"voucher_cancel":["إلغاء سند وفق الضوابط","Cancel voucher under policy"],"cheques":["إدارة الشيكات","Manage cheques"],"settle":["إجراء تسوية مالية","Perform settlement"],"journal_create":["إنشاء قيد محاسبي","Create journal"],"journal_approve":["اعتماد قيد محاسبي","Approve journal"],"account_manage":["إدارة دليل الحسابات","Manage chart of accounts"],"item_manage":["إدارة البنود المحاسبية","Manage accounting items"],"statement_upload":["رفع كشف بنكي","Upload bank statement"],"reconcile":["المطابقة البنكية","Reconcile bank statement"],"close":["إقفال فترة الشركة","Close company period"],"group_close":["إقفال فترة المجموعة","Close group period"],"report":["عرض التقارير المالية","View financial reports"],"export":["تصدير التقارير المالية","Export financial reports"],"configure":["إعدادات الخزينة والمحاسبة","Configure treasury and ledger"],"cards":["إدارة البطاقات المالية","Manage financial cards"],"card_settle":["تسوية البطاقات المالية","Settle financial cards"],"intercompany":["تحويلات بين الشركات","Intercompany transfers"],"audit":["عرض التدقيق المالي","View financial audit"]};
  for(const [key,names]of Object.entries(ledgerPermissionLabels)){messages.ar['ledger_'+key]='الخزينة والمحاسبة: '+names[0];messages.en['ledger_'+key]='Treasury and ledger: '+names[1];}
  function t(key) { return messages[getLocale() === 'ar' ? 'ar' : 'en'][key] || key; }
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  Object.assign(messages.ar,{ledger_collection_report_view:'عرض تقرير التحصيل',ledger_custody_view:'عرض العهد والتسليم',ledger_assigned_followup:'متابعة مهام التحصيل المسندة'});
  Object.assign(messages.en,{ledger_collection_report_view:'View collections report',ledger_custody_view:'View custody and handovers',ledger_assigned_followup:'Follow up assigned collections'});
  function getService() { if (!service) service = createService({...app.state, users:[...app.state.users, ...DemoCredentials.directory()]}, undefined, {initialGrants:globalThis.ABCentral?.enabled?globalThis.ABCentral.grants:[],initialAudit:globalThis.ABCentral?.enabled?globalThis.ABCentral.audit:[],save:(candidate, verifier)=>DemoCredentials.saveProfile(candidate, verifier)}); else service.syncDirectories(app.state); return service; }
  function actorId() { return app.state.currentUser?.id; }
  function name(user) { return (getLocale() === 'ar' ? user.nameAr : user.nameEn) || user.fullName || user.username; }
  function hydrated(u) {
    return {nameAr:'', nameEn:u?.fullName || '', emiratesId:'', nationality:'', phone:'', email:'', jobTitle:'', hireDate:'', managerId:'', companyIds:u?.companyId ? [u.companyId] : [], departmentIds:u?.departmentId ? [u.departmentId] : [], ...u};
  }
  function option(value, label, chosen) { return `<option value="${esc(value)}" ${chosen ? 'selected' : ''}>${esc(label)}</option>`; }
  function field(key, value, disabled, type = 'text', required = false) {
    return `<div class="form-group"><label for="um-${key}">${(globalThis.ABCentral?.enabled&&key==='demoPassword'?(getLocale()==='ar'?'كلمة المرور':'Password'):globalThis.ABCentral?.enabled&&key==='demoConfirm'?(getLocale()==='ar'?'تأكيد كلمة المرور':'Confirm password'):t(key))}</label><input id="um-${key}" class="input" name="${key}" type="${type}" value="${esc(value)}" ${disabled ? 'disabled' : ''} ${required ? 'required' : ''} maxlength="${type === 'password' ? '128' : key === 'emiratesId' ? '18' : '160'}" ${type==='password'?'autocomplete="new-password"':''} /></div>`;
  }
  function selectField(key, options, values, disabled, multiple = false) {
    return `<div class="form-group"><label for="um-${key}">${globalThis.ABCentral?.enabled&&key==='managerId'?(getLocale()==='ar'?'مسؤول نطاق الإشراف الأمني':'Security reporting scope manager'):t(key)}</label><select id="um-${key}" class="input" name="${key}" ${disabled ? 'disabled' : ''} ${multiple ? 'multiple size="4"' : ''}>${multiple ? '' : option('',t('none'),!values[0])}${options.map(o=>option(o.id,o.label,values.includes(o.id))).join('')}</select></div>`;
  }
  function renderEditor() {
    if (selected === null) return '';
    const s=getService(), actor=actorId(), existing=selected ? s.get(actor,selected) : null;
    if (selected && !existing) { selected=null;return ''; }
    const u=hydrated(existing), isNew=!existing;
    const employeeContext=isNew&&pendingEmployeeContext?.actorId===actor?pendingEmployeeContext:null;
    const fromProfile=employeeContext?.fromProfile;
    if(employeeContext)u.companyIds=[employeeContext.person.companyId];
    if(isNew&&globalThis.ABCentral?.enabled&&ABCentral.actor?.roleId==='owner'&&(!employeeDirectory||employeeDirectory.actorId!==actor)){employeeDirectory={loading:true,actorId:actor};void ABCentral.api('personnel/login-directory').then(d=>{if(actorId()!==actor)return;employeeDirectory={...d,actorId:actor};const picker=document.querySelector('[data-employee-picker]');if(picker){const value=picker.value;picker.replaceChildren(new Option(getLocale()==='ar'?'حساب مستقل باستثناء المالك':'Independent account — owner exception',''));for(const p of d.rows)picker.add(new Option((getLocale()==='ar'?p.nameAr:p.nameEn)+' #'+p.number+' — '+p.companyName+(p.userId?' — '+(getLocale()==='ar'?'لديه حساب بالفعل':'Already has a login'):''),p.id));picker.value=value;}}).catch(error=>{employeeDirectory={error:error.message,actorId:actor};});}
    const has=(action)=>isNew?s.has(actor,action):s.can(actor,action,existing);
    const owner=existing?.roleId==='owner';
    const basic=isNew?s.has(actor,'create'):has('edit'), assign=has('assign'), status=has('status')&&!owner&&selected!==actor;
    const companyOptions=s.companies.map(c=>({id:c.id,label:((getLocale()==='ar'?c.arabicName:c.englishName)||c.name||c.id)+' — '+(c.tradeLicenseNumber||c.id)}));
    const departmentOptions=s.departments.filter(d=>d.status!=='Inactive'||u.departmentIds.includes(d.id)).map(d=>({id:d.id,label:d.name}));
    const managerOptions=s.list(actor).filter(v=>v.id!==selected).map(v=>({id:v.id,label:name(v)}));
    const attachmentAllowed=!isNew&&!u.employeeId&&has('attachments'), attachmentWritable=!globalThis.ABCentral?.enabled&&attachmentAllowed&&basic;
    const attachmentList=!isNew&&attachmentAllowed?s.files(actor,selected):[];
    return `<section class="content-panel um-editor" id="um-editor"><div class="section-head"><h2>${isNew?t('add'):esc(name(existing))}</h2><button class="ghost-btn" type="button" data-um="close">${t('cancel')}</button></div>
      <p class="muted">${t('inherited')}</p>${globalThis.ABCentral?.enabled&&!u.employeeId?`<p>${getLocale()==='ar'?'البيانات الوظيفية والوثائق تُدار من ملف الموظف. المستندات القديمة غير المرتبطة محفوظة للقراءة دون تخمين صاحبها.':'Employment details and documents belong in Personnel. Unlinked historical documents remain available for read-only access without guessing their employee.'}</p>`:''}${existing&&app.state.users.some(v=>v.id===existing.id)?`<p class="muted">${t('legacyLoginNote')}</p>`:''}<p class="muted">${localeText('role')}: ${esc(getRoleName(existing?.roleId || 'employee'))}</p>
      ${!isNew&&globalThis.ABCentral?.enabled&&ABCentral.actor?.roleId==='owner'?`<section class="record-data-section"><h3>${getLocale()==='ar'?'إدارة الصلاحيات':'Permission management'}</h3><button type="button" class="secondary-btn" data-account-permissions="${esc(existing.id)}">${getLocale()==='ar'?'إدارة الصلاحيات':'Manage permissions'}</button></section>`:''}<form id="um-profile" data-user-id="${esc(existing?.id||'')}" data-user-revision="${existing?.revision||''}">${u.employeeId?`<p>${getLocale()==='ar'?'البيانات الشخصية والمستندات تُدار من ملف الموظف.':'Personal details and documents are managed in the employee profile.'}</p><button type="button" class="ghost-btn" data-um="employee-profile" data-employee="${esc(u.employeeId)}">${getLocale()==='ar'?'فتح ملف الموظف':'Open employee profile'}</button>`:''}${isNew&&globalThis.ABCentral?.enabled&&ABCentral.actor?.roleId==='owner'?`<section class="record-data-section full">${fromProfile?'':`<label>${getLocale()==='ar'?'اختيار الموظف من شؤون الموظفين':'Choose employee from Personnel'}<select class="input" data-reference-search data-employee-picker><option value="">${getLocale()==='ar'?'حساب مستقل باستثناء المالك':'Independent account — owner exception'}</option>${(employeeDirectory?.rows||[]).map(p=>`<option value="${esc(p.id)}" ${pendingEmployeeContext?.id===p.id?'selected':''}>${esc((getLocale()==='ar'?p.nameAr:p.nameEn)+' #'+p.number+' — '+p.companyName+(p.userId?' — '+(getLocale()==='ar'?'لديه حساب بالفعل':'Already has a login'):''))}</option>`).join('')}</select></label>`}<div data-employee-source-summary></div>${employeeContext&&!fromProfile?`<label><input type="checkbox" id="um-confirmEmployeeLink" name="confirmEmployeeLink" data-confirm-employee-link required>${getLocale()==='ar'?'أؤكد إنشاء الحساب وربطه بهذا الموظف؛ الدور ونطاق الوصول حسب اختياراتي أدناه':'Confirm creating and linking this employee login; role and access scope use my choices below'}</label>`:''}</section>`:''}<h3>${t('identity')}</h3><div class="form-grid">
      ${globalThis.ABCentral?.enabled?['emiratesId','nationality','jobTitle','hireDate',...(u.employeeId?['nameAr','nameEn','phone']:[])].map(key=>`<input type="hidden" name="${key}" value="${esc(u[key]||'')}" ${(['jobTitle','hireDate'].includes(key)?!assign:!basic)?'disabled':''}>`).join(''):''}${(u.employeeId?['email','username']:globalThis.ABCentral?.enabled?['nameAr','nameEn','phone','email','username']:['nameAr','nameEn','emiratesId','nationality','phone','email','username']).map(k=>field(k,u[k],!basic||!!u.employeeId&&['nameAr','nameEn','emiratesId','nationality','phone'].includes(k),k==='email'?'email':k==='phone'?'tel':'text',['nameAr','nameEn','email','username'].includes(k))).join('')}
      <div class="form-group"><label for="um-status">${t('status')}</label><select id="um-status" name="status" class="input" ${status?'':'disabled'}>${['Pending','Active','Disabled'].map(v=>option(v,t(v),v===(u.status||'Pending'))).join('')}</select></div>
      </div>${isNew&&globalThis.ABCentral?.enabled?`<fieldset class="um-login-setup" data-central-credentials="true"><legend>${getLocale()==='ar'?'بيانات الدخول المركزية':'Central sign-in credentials'}</legend><p class="muted">${getLocale()==='ar'?'كلمة مرور من 12 إلى 128 خانة، تشمل حرفاً كبيراً وصغيراً ورقماً ورمزاً دون مسافات. تُنشأ لدى خدمة المصادقة ولا تُحفظ في المتصفح.':'Use 12–128 characters including uppercase, lowercase, a number and a symbol, without spaces. Credentials are enrolled through the authentication service, not browser storage.'}</p><div class="form-grid">${field('demoPassword','',false,'password',true)}${field('demoConfirm','',false,'password',true)}<div><label for="um-base-role">${t('baseRole')}</label><select class="input" id="um-base-role" name="baseRole" ${s.actor(actor)?.roleId==='owner'?'':'disabled'}>${app.state.roles.filter(r=>r.id!=='owner').map(r=>option(r.id,r.name,r.id==='employee')).join('')}</select></div></div></fieldset>`:''}${isNew&&!globalThis.ABCentral?.enabled?`<fieldset class="um-login-setup"><legend>${t('demoLogin')}</legend><p class="muted">${t('demoLoginNote')}</p><label class="um-checkbox"><input type="checkbox" id="um-local-login" name="localLogin" />${t('enableDemoLogin')}</label><div class="form-grid">${field('demoPassword','',true,'password')}${field('demoConfirm','',true,'password')}<div><label for="um-base-role">${t('baseRole')}</label><select class="input" id="um-base-role" name="baseRole" ${s.actor(actor)?.roleId==='owner'?'':'disabled'}>${app.state.roles.filter(r=>r.id!=='owner').map(r=>option(r.id,r.name,r.id==='employee')).join('')}</select></div></div></fieldset>`:''}<h3>${globalThis.ABCentral?.enabled?(getLocale()==='ar'?'نطاق الوصول الأمني — مستقل عن ملف الموظف':'Security access scope — independent of employee profile'):t('assignment')}</h3><div class="form-grid">
      ${globalThis.ABCentral?.enabled?'':field('jobTitle',u.jobTitle,!assign)+field('hireDate',u.hireDate,!assign,'date')}
      ${globalThis.ABCentral?.enabled?`<details class="full"><summary>${getLocale()==='ar'?'إعدادات متقدمة — نطاق الإشراف الأمني':'Advanced settings — security reporting scope'}</summary><p>${getLocale()==='ar'?'اختياري؛ يستخدم فقط في تفويض نطاق المرؤوسين. لا يُستمد من المسؤول المباشر للموظف.':'Optional; used only by explicit reports-scope delegation. It is independent of the employee supervisor.'}</p>${selectField('managerId',managerOptions,[u.managerId],!assign)}</details>`:selectField('managerId',managerOptions,[u.managerId],!assign)}
      ${selectField('companyIds',companyOptions,u.companyIds,!assign,true)}
      ${selectField('departmentIds',departmentOptions,u.departmentIds,!assign,true)}
      </div>
      ${attachmentAllowed?`<h3>${t('attachmentsTitle')}</h3><p class="muted">${t('fileHint')}</p><div class="form-grid">${['photo','idFront','idBack','passport','contract','driving'].map(slot=>`<div class="form-group"><label for="um-file-${slot}">${t(slot)}</label>${attachmentWritable?`<input id="um-file-${slot}" name="file-${slot}" type="file" accept="${slot==='photo'?'image/png,image/jpeg':'image/png,image/jpeg,application/pdf'}" />`:``}${attachmentList.some(f=>f.slot===slot)?`<button type="button" class="ghost-btn" data-um="file" data-slot="${slot}">${t('open')}: ${esc(attachmentList.find(f=>f.slot===slot).name)}</button>`:''}</div>`).join('')}</div>`:''}
      <p role="status" aria-live="polite" data-user-save-status></p>${basic||assign||status||attachmentWritable?`<button type="submit" class="primary-btn">${fromProfile?(getLocale()==='ar'?'إنشاء الحساب وربطه':'Create and link login'):t('save')}</button>`:`<p>${t('readOnly')}</p>`}</form>
      ${!isNew?`<details class="permission-advanced"><summary>${getLocale()==='ar'?'إعدادات متقدمة':'Advanced settings'}</summary>`:''}
      ${!isNew&&!owner&&globalThis.ABCentral?.enabled&&s.actor(actor)?.roleId==='owner'?`<form id="um-company-rights" class="form-grid" data-user="${esc(selected)}" data-revision="${u.revision||1}"><h3 class="full">${getLocale()==='ar'?'صلاحيات الشركات المستقلة':'Independent company permissions'}</h3><p class="full">${getLocale()==='ar'?'التوريث يحافظ على المنح الحالية. لا يُطبّق تغيير قبل حفظ المالك. لا تتغير صلاحية العرض.':'Inherit preserves existing grants. Changes apply only when the owner saves. View access is unchanged.'}</p>${['edit','activate','deactivate'].map(action=>`<label>${getLocale()==='ar'?({edit:'تعديل بيانات الشركة',activate:'تفعيل الشركة',deactivate:'تعطيل الشركة'})[action]:({edit:'Edit company',activate:'Activate company',deactivate:'Deactivate company'})[action]}<select class="input" name="${action}">${['inherit','allow','deny'].map(effect=>`<option value="${effect}" ${(u.companyPermissions?.[action]||'inherit')===effect?'selected':''}>${getLocale()==='ar'?({inherit:'توريث الصلاحيات الحالية',allow:'سماح',deny:'منع'})[effect]:effect}</option>`).join('')}</select></label>`).join('')}<button type="submit" class="secondary-btn">${getLocale()==='ar'?'حفظ صلاحيات الشركات':'Save company permissions'}</button></form>`:''}
      ${!isNew&&(!ABCentral?.enabled||ABCentral.actor?.roleId==='owner')?`<h3>${t('permissions')}</h3><div class="um-grants">${s.grants(actor,selected).map(g=>`<div class="um-grant"><span>${t(g.action==='status'?'statusAction':g.action)} · ${t(g.scope.type)} ${esc(g.scope.type==='company'?(s.companies.find(c=>c.id===g.scope.id)?.englishName||g.scope.id):g.scope.type==='department'?(s.departments.find(d=>d.id===g.scope.id)?.name||g.scope.id):g.scope.type==='reports'?name(s.actor(g.scope.id)||{}):'')} ${g.delegable?'· '+t('redelegate'):''}</span>${has('grant')?`<button class="ghost-btn" data-um="revoke" data-grant="${esc(g.id)}">${t('revoke')}</button>`:''}</div>`).join('')||`<p class="muted">${t('none')}</p>`}</div>
      ${(!ABCentral?.enabled||ABCentral.actor?.roleId==='owner')&&has('grant')&&!owner&&selected!==actor?`<form id="um-grant" class="form-grid"><div><label for="um-action">${t('action')}</label><select id="um-action" name="action" class="input">${actions.filter(action=>!companyActions.includes(action)&&s.has(actor,action)).map(action=>option(action,t(action==='status'?'statusAction':action),false)).join('')}</select></div><div><label for="um-scope">${t('scope')}</label><select class="input" id="um-scope" name="scope">${['group','company','department','reports'].map(v=>option(v,t(v),false)).join('')}</select></div><div id="um-scope-options"></div><label class="um-checkbox"><input type="checkbox" name="delegable" ${s.has(actor,'redelegate')?'':'disabled'} />${t('delegable')}</label><button type="submit" class="secondary-btn">${t('grantButton')}</button></form>`:''}
      ${has('reset')?`<button class="secondary-btn" data-um="reset">${t('resetButton')}</button>`:''}`:''}
      ${!isNew?'</details>':''}
    </section>`;
  }
  function renderPage() {
    const s=getService(),actor=actorId();
    if (!actor || s.actor(actor)?.status!=='Active') return `<section class="content-panel">${t('denied')}</section>`;
    const header=`<div class="um-page">${pendingEmployeeContext?.actorId===actor?`<div class="section-head"><p>${getLocale()==='ar'?'تُستمد بيانات الموظف من ملفه في شؤون الموظفين. راجع إعدادات الدخول ونطاق الوصول قبل الحفظ.':'Employee details come from Personnel. Review the login settings and access scope before saving.'}</p><button type="button" class="ghost-btn" data-um="return-employee">${getLocale()==='ar'?'العودة لملف الموظف':'Return to employee profile'}</button></div>`:''}<div class="company-desc" role="note">${t('demo')}</div><div id="um-notice" role="status" aria-live="polite">${notice?esc(t(notice)):''}</div>`;
    const preview=`<dialog id="um-preview"><button class="ghost-btn" data-um="close-preview">${t('close')}</button><h3>${t('filePreview')}</h3><div id="um-preview-body"></div></dialog>`;
    const editor=renderEditor();
    if(editor) return `${header}${editor}${preview}</div>`;
    const visible=s.list(actor).map(u=>({...u,displayName:name(u),companyNames:hydrated(u).companyIds.map(id=>s.companies.find(c=>c.id===id)?.englishName||id).join(' · '),departmentNames:hydrated(u).departmentIds.map(id=>s.departments.find(d=>d.id===id)?.name||id).join(' · ')}));
    const keys=['displayName','username','jobTitle','status','companyNames','departmentNames'];const register=RegisterView.select('users',visible,keys,{query,pageSize:50,search:u=>[u.nameAr,u.nameEn,u.fullName,u.username,u.email,u.phone,u.jobTitle,u.companyNames,u.departmentNames]});const rows=register.rows;
    return `${header}<section class="content-panel"><div class="section-head"><h2>${t('title')}</h2></div>
      <form id="um-filters" class="register-search"><div><label for="um-search">${t('search')}</label><input class="input" type="search" id="um-search" name="query" value="${esc(query)}" /></div><button class="ghost-btn" type="submit">${t('searchButton')}</button></form>
      <p>${t('total')}: ${register.total}</p><div data-register-view="users">${RegisterView.controls(register)}<div class="table-wrap"><table><thead><tr>${keys.map(k=>`<th>${RegisterTools.head(k,t(({companyNames:'companyIds',departmentNames:'departmentIds'})[k]||k),register.facets[k]||[],register.state,k==='status'?t:undefined)}</th>`).join('')}<th>${t('action')}</th></tr></thead><tbody>${rows.map(u=>`<tr><td>${esc(name(u))}</td><td>${esc(u.username)}</td><td>${esc(u.jobTitle||'—')}</td><td><span class="badge ${u.status==='Active'?'active':u.status==='Pending'?'pending':'disabled'}">${t(u.status)}</span></td><td>${esc(u.companyNames)}</td><td>${esc(u.departmentNames)}</td><td><div class="row-actions"><button class="ghost-btn" data-um="profile" data-id="${esc(u.id)}">${t('profile')}</button>${s.can(actor,'status',u)&&u.roleId!=='owner'&&u.id!==actor?`<button class="ghost-btn" data-um="status" data-id="${esc(u.id)}">${t(u.status==='Active'?'disable':'activate')}</button>`:''}</div></td></tr>`).join('')||`<tr><td colspan="5">${t('noResults')}</td></tr>`}</tbody></table></div></div></section></div>`;
  }
  function refresh(text = '') { notice=text;render(); }
  function scopeOptions() {
    const type=document.getElementById('um-scope')?.value,container=document.getElementById('um-scope-options');if(!container)return;
    const s=getService(),options=type==='company'?s.companies.map(c=>({id:c.id,label:c.englishName||c.name})):type==='department'?s.departments.filter(d=>d.status!=='Inactive').map(d=>({id:d.id,label:d.name})):s.list(actorId()).map(u=>({id:u.id,label:name(u)}));
    container.innerHTML=type==='group'?'':`<label for="um-scope-id">${t('scopeId')}</label><select class="input" id="um-scope-id" name="scopeId" required>${options.map(o=>option(o.id,o.label,false)).join('')}</select>`;
  }
  function bind() {
    if(app.state.currentPage!=='users')return;
    const s=getService();const picker=document.querySelector('[data-employee-picker]');if(picker)picker.onchange=async()=>{if(picker._choosing)return;const before=pendingEmployeeContext?.person?.id||'',form=picker.closest('form')||document.getElementById('um-profile'),owner=actorId();if(form&&!RecordProfile.confirmLeave(form)){picker.value=before;return;}const p=employeeDirectory?.rows?.find(p=>p.id===picker.value);if(!p){pendingEmployeeContext=null;selected='';refresh();return;}if(p.userId){notice=getLocale()==='ar'?'هذا الموظف لديه حساب دخول بالفعل':'This employee already has a login';selected=p.userId;pendingEmployeeContext=null;refresh(notice);return;}picker._choosing=true;const controls=[...(form?.elements||[])].map(n=>[n,n.disabled]);controls.forEach(([n])=>n.disabled=true);try{const full=await ABCentral.api('personnel/employees/'+p.id);if(owner!==actorId()||!picker.isConnected)return;UserManagement.newFromEmployee({...p,...full});}catch(err){picker.value=before;const box=document.getElementById('um-notice');if(box)box.textContent=err.message;}finally{picker._choosing=false;controls.forEach(([n,disabled])=>{if(n.isConnected)n.disabled=disabled;});}};const form=document.getElementById('um-profile'),person=pendingEmployeeContext?.actorId===actorId()?pendingEmployeeContext.person:null;if(form&&!selected&&person){form.dataset.sourceEmployeeId=person.id;if(pendingEmployeeContext.fromProfile)form.dataset.linkEmployeeOnSave='true';for(const [key,value]of Object.entries({nameAr:person.nameAr,nameEn:person.nameEn,phone:person.phone,email:person.email,jobTitle:person.jobTitle,hireDate:person.hiredOn})){const input=form.elements[key];if(input){input.value=value||'';input.readOnly=key!=='email'||Boolean(value);}}const summary=form.querySelector('[data-employee-source-summary]');if(summary)summary.textContent=(getLocale()==='ar'?person.nameAr:person.nameEn)+' #'+person.number+' — '+(person.companyName||person.companyId);const photo=person.documents?.rows?.filter(r=>r.kind==='photo'&&r.scan_status==='clean'&&!r.archived).sort((a,b)=>b.version-a.version)[0];if(summary&&photo){const host=document.createElement('div');host.className='attachment-thumbnails';summary.prepend(host);AttachmentViewer.thumbnails(host,[{name:photo.name||'photo',mime:photo.mime,host,load:async()=>{const file=await ABCentral.api('personnel/employees/'+person.id+'/documents/'+photo.version_id);return new Blob([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],{type:file.mime});}}]);}}
    const run=fn=>{try{fn();}catch(error){const n=document.getElementById('um-notice');if(n){notice=error.message;n.textContent=t(error.message);n.scrollIntoView({block:'nearest'});}}};
    document.querySelectorAll('[data-um]').forEach(button=>button.addEventListener('click',()=>run(()=>{
      const actor=actorId(),id=button.dataset.id,action=button.dataset.um;
      if(action==='return-employee'){if(pendingEmployeeContext?.actorId!==actorId())throw Error('denied');const id=pendingEmployeeContext.id;void(async()=>{if(!await WorkspaceUI.leave())return;pendingEmployeeContext=null;await PersonnelUI.openProfile(id);})().catch(err=>{notice=err.message;refresh();});return;}
      if(action==='profile'){s.enter(actor,id);selected=id;refresh();}
      if(action==='close'){selectScreen('users');refresh();}
      if(action==='status'&&confirm(t('statusConfirm'))){const u=s.get(actor,id);s.setStatus(actor,id,u.status==='Active'?'Disabled':'Active');refresh('saved');}
      if(action==='reset'&&confirm(t('resetConfirm'))){s.reset(actor,selected);refresh('resetDone');}
      if(action==='revoke'&&confirm(t('confirmRevoke'))){s.revoke(actor,selected,button.dataset.grant);refresh('revoked');}
      if(action==='file'){
        const file=s.file(actor,selected,button.dataset.slot);AttachmentViewer.show([{name:file.name,load:async()=>file}]);
      }
      if(action==='employee-profile'){void(async()=>{if(!await WorkspaceUI.leave())return;await PersonnelUI.openProfile(button.dataset.employee);})().catch(err=>{notice=err.message;refresh();});return;}if(action==='close-preview'){document.getElementById('um-preview').close();if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;refresh();}
    })));
    RegisterView.bind(document.querySelector('.um-page'),()=>refresh());
    document.getElementById('um-filters')?.addEventListener('submit',event=>{event.preventDefault();const fd=new FormData(event.target);query=String(fd.get('query')||'');refresh();});
    document.getElementById('um-local-login')?.addEventListener('change',event=>{for(const key of ['demoPassword','demoConfirm']){const input=document.getElementById('um-'+key);input.disabled=!event.target.checked;input.required=event.target.checked;}});
    document.getElementById('um-profile')?.addEventListener('submit',async event=>{event.preventDefault();const form=event.target,submittedActor=actorId(),submittedTarget=selected,button=form.querySelector('button[type=submit]');if(button.disabled)return;button.disabled=true;try {
      const previous=selected?s.get(actorId(),selected):null,u=hydrated(previous),fd=new FormData(event.target),data={};
      for(const key of ['nameAr','nameEn','emiratesId','nationality','phone','email','username','jobTitle','hireDate','managerId','status'])data[key]=fd.has(key)?String(fd.get(key)).trim():(u[key]??(key==='status'?'Pending':''));
      for(const key of ['companyIds','departmentIds'])data[key]=event.target.elements[key].disabled?u[key]:fd.getAll(key);
      const attachments=['photo','idFront','idBack','passport','contract','driving'].map(slot=>({slot,file:fd.get(`file-${slot}`)})).filter(f=>f.file&&f.file.name);
      const localLogin=fd.get('localLogin')==='on';
      const verifier=localLogin?await DemoCredentials.prepare(String(fd.get('demoPassword')||''),String(fd.get('demoConfirm')||'')):undefined;
      if(actorId()!==submittedActor||selected!==submittedTarget||!form.isConnected)throw new Error('denied');
      const saved=s.update(submittedActor,submittedTarget||null,data,attachments,{roleId:previous?undefined:String(fd.get('baseRole')||'employee'),verifier});selected=saved.id;refresh(localLogin||DemoCredentials.directory().some(u=>u.id===saved.id)?'savedLocalLogin':'saved');
    } catch(error) { const node=document.getElementById('um-notice');if(node)node.textContent=t(error.message); } finally { if(button.isConnected)button.disabled=false; } });
    function grantScopeChoices(){const action=document.getElementById('um-action')?.value,scope=document.getElementById('um-scope');if(!scope)return;for(const option of scope.options)option.disabled=(action?.startsWith('bank_')||action?.startsWith('finance_')||action?.startsWith('customer_')||action?.startsWith('vehicle_')||action?.startsWith('ledger_'))&&!['group','company'].includes(option.value);if(scope.selectedOptions[0]?.disabled)scope.value='company';scopeOptions();}
    document.getElementById('um-action')?.addEventListener('change',grantScopeChoices);document.getElementById('um-scope')?.addEventListener('change',scopeOptions);grantScopeChoices();
    document.getElementById('um-grant')?.addEventListener('submit',event=>{event.preventDefault();run(()=>{const fd=new FormData(event.target);s.grant(actorId(),selected,{action:String(fd.get('action')),scope:{type:String(fd.get('scope')),id:String(fd.get('scopeId')||'')},delegable:fd.get('delegable')==='on'});refresh('granted');});});
  }
  function canCreate(){return getService().has(actorId(),'create');}
  function selectScreen(screen){
    const adding=screen==='user-new';
    if(adding&&!canCreate())return false;
    pendingEmployeeContext=null;
    selected=adding?'':null;
    notice='';
    globalThis.ABCentral?.selectUserScreen?.(selected);
    return true;
  }
  return { canCreate, selectScreen, isAdding:()=>selected==='', newFromEmployee(p,fromProfile=false){
    if(!globalThis.ABCentral?.enabled||ABCentral.actor?.roleId!=='owner'&&getCurrentUser()?.roleId!=='owner')throw Error('denied');
    pendingEmployeeContext={id:p.id,actorId:actorId(),person:p,fromProfile};
    app.state.currentPage='users';
    selected='';
    service=undefined;
    render();
    const form=document.getElementById('um-profile');
    if(form)RecordProfile.capture(form);
  },companyActions,permissionLabel:t,fieldErrors, centralSelect(id) {selected=id;service=undefined;}, reveal(id){query='';RegisterView.reset('users');selected=null;refresh();document.querySelector('[data-um="profile"][data-id="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'center'});}, visible(id){return !!document.querySelector('[data-um="profile"][data-id="'+CSS.escape(id)+'"]');}, createService, render:renderPage, bind, escape:esc,
    effectiveUser(user) { return user ? getService().actor(user.id) : null; },
    visibleUsers() { return getService().list(actorId()); },
    summary() { return globalThis.ABCentral?.enabled?globalThis.ABCentral.summary:getService().summary(); },
    actorForModules(user) { const s=getService(),u=user&&s.actor(user.id);return u?{...u,permissions:app.state.roles.find(r=>r.id===u.roleId)?.permissions||[],companyBankPermissions:s.companies.map(c=>({companyId:c.id,permissions:s.bankPermissions(u.id,c.id)}))}:null; },
    cleanup() { if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null; },
    logout() { pendingEmployeeContext=null;selected=null;notice='';query='';globalThis.RegisterView?.clear();if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null; }
  };
});
/* Dual permission lists stage the existing owner plan; no access changes before confirmation. */
(function(root){if(typeof window==='undefined')return;'use strict';
 const t=(a,b)=>getLocale()==='ar'?a:b,e=v=>WorkspaceUI.esc(v);
 const label=a=>{const value=UserManagement.permissionLabel(a);return value===a?a.replaceAll('_',' '):value;};
 const technical=new Set(['grant','reset','redelegate']);
 let who='',selected='',query='',contextMode='employee',contextId='',data=null,error='',loading=false,busy=false;
 let assistantCompany='';
 let planResult=null,draft=null,committed=false,saveKey='',savedMessage='',scopeValue='',draftAdds=new Set(),draftRevokes=new Set();
 let accountOperations=new Map(),jobEnroll=false;
 let listQueries={available:'',granted:''},checked={available:new Set(),granted:new Set()};
 function clearDraft(){assistantCompany='';accountOperations=new Map();jobEnroll=false;draftAdds=new Set();draftRevokes=new Set();planResult=draft=null;saveKey='';checked={available:new Set(),granted:new Set()};}
 const dirty=()=>draftAdds.size>0||draftRevokes.size>0||accountOperations.size>0||jobEnroll||!!document.querySelector('#permission-plan [name=collectorCompany]:checked');
 const canLeave=()=>!busy&&!committed&&(!dirty()||confirm(t('توجد تغييرات صلاحيات لم تُحفظ. تجاهلها؟','Discard unsaved permission changes?')));
 function sync(){if(who!==ABCentral.actor?.id){who=ABCentral.actor?.id;selected=query=contextId=scopeValue='';contextMode='employee';data=null;error=savedMessage='';loading=busy=committed=false;listQueries={available:'',granted:''};clearDraft();}}
 async function load(){
  if(loading||!selected)return;
  loading=true;
  const id=selected,actor=who,requestedCompany=assistantCompany;
  try{
   const result=await CenterForms.api('users/'+id+'/permission-summary');
   if(actor!==ABCentral.actor?.id||id!==selected)return;
   data=result;
   error='';
   listQueries={available:'',granted:''};
   const companies=result.companies.filter(c=>result.user.companyIds?.includes(c.id));
   scopeValue=result.employee&&companies.some(c=>c.active)?'account':companies.length?'company:'+companies[0].id:'';
   clearDraft();
   if(requestedCompany){
    if(result.canEdit&&result.collectorAvailable&&companies.some(c=>c.id===requestedCompany&&c.active)){
     scopeValue='company:'+requestedCompany;
     assistantCompany=requestedCompany;
    }else{
     error=t('تعذّر تجهيز صلاحية متابعة التحصيل لهذا الموظف في الشركة المحددة.','Could not prepare collection follow-up access for this employee at the selected company.');
    }
   }
  }catch(err){
   if(actor===ABCentral.actor?.id&&id===selected)error=err.message;
  }finally{
   loading=false;
   if(app.state.currentPage==='roles')render();
  }
 }
 function group(action){if(UserManagement.companyActions.includes(action))return t('شركات المجموعة والكيانات القانونية','Group companies and legal entities');if(/^(bank_|finance_)/.test(action))return t('الحسابات البنكية والإدارة المالية','Banking and finance');if(action.startsWith('ledger_'))return t('الخزينة والمحاسبة','Treasury and accounting');if(action.startsWith('vehicle_'))return t('المركبات','Vehicles');if(action.startsWith('customer_'))return t('العملاء','Customers');if(/^(hr_|task_|personnel_)/.test(action))return t('الموظفون والمهام','Staff and tasks');if(/invest/.test(action))return t('المستثمرون','Investors');if(/report/.test(action))return t('التقارير','Reports');if(/^(marketing_|contracting_)/.test(action))return t('العقود وتطوير الأعمال','Contracts and business development');return t('الإدارة والمستخدمون','Administration and users');}
 function scope(){const [type,id='']=scopeValue.split(':');return {type,id};}
 function scopeName(value){const [type,id='']=value.split(':');return type==='group'?t('المجموعة','Group'):type==='company'?(data.companies.find(c=>c.id===id)?.name||id):type==='department'?(data.departments.find(d=>d.id===id)?.name||id):t('التابعون لمسؤول','Reporting users');}
 const grantScope=g=>g.scope.type+(g.scope.id?':'+g.scope.id:'');
 const accountMode=()=>scopeValue==='account';
 const accountCompanies=()=>data.companies.filter(co=>co.active&&data.user.companyIds?.includes(co.id));
 function accountEntries(){
  const available=[],granted=[],job=data.jobPermissions;
  const companies=accountCompanies().map(co=>co.id),managed=new Set(job.managedIds),accountIds=new Set(job.accountGrantIds);
  const catalog=data.accountScopeCatalog.filter(action=>!technical.has(action));
  for(const action of new Set(catalog)){
   const scoped=data.directGrants.filter(g=>g.action===action&&g.scope.type==='company'&&!managed.has(g.id));
   const accountGrant=job.accountActions?.includes(action)||scoped.some(g=>accountIds.has(g.id)&&companies.includes(g.scope.id));
   const legacy=scoped.filter(g=>!accountIds.has(g.id));
   const inherited=data.rolePermissions.includes(action)||data.directGrants.some(g=>g.action===action&&g.scope.type==='group');
   const templateCompanies=companies.filter(id=>jobEnroll||job.templateCompanyIds.includes(id));
   const template=templateCompanies.length>0&&!!job.template?.actions.includes(action);
   const active=template&&templateCompanies.some(id=>!job.exceptions[id]?.includes(action));
   const draft=accountOperations.get(action);
   const direct=draft==='grant'||(accountGrant&&!['revoke','remove'].includes(draft));
   const fromTemplate=draft==='restore'||(active&&!['exclude','remove'].includes(draft));
   const row={key:action,action,account:true,template,fromTemplate,direct,legacy,inherited,
    pending:!!draft||jobEnroll&&fromTemplate,operation:draft};
   if(!inherited&&!direct&&!fromTemplate)available.push(row);
   if(inherited||direct||fromTemplate||legacy.length)
    granted.push({...row,inherited:inherited||(!direct&&!fromTemplate&&legacy.length>0)});
  }
  return {available,granted};
 }
 function entries(){if(accountMode())return accountEntries();const inherited=new Set(data.rolePermissions),direct=data.directGrants.filter(g=>grantScope(g)===scopeValue&&!draftRevokes.has(g.id));
 const granted=[...inherited].filter(a=>!technical.has(a)).map(action=>({key:'inherited:'+action,action,inherited:true}));
 for(const g of direct)if(!technical.has(g.action))granted.push({key:'grant:'+g.id,action:g.action,grant:g,inherited:data.jobPermissions.managedIds.includes(g.id),template:data.jobPermissions.managedIds.includes(g.id)});
 for(const action of draftAdds)if(!technical.has(action))granted.push({key:'add:'+action,action,added:true});
 const actions=new Set(granted.map(g=>g.action));return {available:data.catalog.filter(a=>(scope().type==='company'||!UserManagement.companyActions.includes(a))&&!technical.has(a)&&!actions.has(a)&&(scope().type!=='department'||!/^(bank_|finance_|customer_|vehicle_|ledger_)/.test(a))).map(action=>({key:action,action})),granted};
 }
 function list(side,title,items){const visible=items.filter(v=>RegisterTools.search([label(v.action),group(v.action),v.action.replaceAll('_',' ')],listQueries[side]));const groups=new Map();for(const item of visible){const name=group(item.action);if(!groups.has(name))groups.set(name,[]);groups.get(name).push(item);}
 return `<section class="permission-list-panel"><h3>${title}</h3><label>${t('بحث داخل الصلاحيات','Search permissions')}<input class="input" type="search" data-permission-search="${side}" value="${e(listQueries[side])}"></label><div class="record-action-row"><button type="button" class="ghost-btn" data-permission-select="${side}" data-select="1" ${!data.canEdit?'disabled':''}>${t('تحديد الكل','Select all')}</button><button type="button" class="ghost-btn" data-permission-select="${side}" data-select="0" ${!data.canEdit?'disabled':''}>${t('إلغاء الكل','Clear all')}</button></div><p role="status">${visible.length} / ${items.length} · ${t('محدد','Selected')}: <span data-permission-selection-count="${side}">${checked[side].size}</span></p><div class="permission-list-scroll" role="group" aria-label="${title}">${[...groups].map(([name,rows])=>`<fieldset><legend>${e(name)}</legend>${rows.map(row=>`<label class="permission-list-item ${row.inherited?'permission-inherited':''}"><input type="checkbox" data-permission-choice="${side}" value="${e(row.key)}" ${checked[side].has(row.key)?'checked':''} ${row.inherited||!data.canEdit?'disabled':''}><span><strong>${e(label(row.action))}</strong>${row.account?`<small>${[row.fromTemplate?t('من قالب الوظيفة','From job template'):'',
 row.direct?t('إضافة خاصة للموظف','Employee-specific grant'):'',
 row.template&&!row.fromTemplate?t('استثناء من القالب','Template exception'):'',
 row.legacy.length?t('منح سابق محدد بشركة','Existing company-specific grant'):'',
 row.pending?t('قيد الحفظ','Pending save'):'',
 side==='available'&&row.legacy.length?t('راجع التوسيع إلى نطاق الحساب','Review extension to account scope'):''].filter(Boolean).join(' · ')}</small>`:row.template?`<small>${t('من قالب الوظيفة','From job template')}</small>`:row.inherited?`<small>${t('موروثة من الدور — تُعدّل من القالب','Inherited from role — change through template')+' · '+e(getRoleName(data.user.roleId))}</small>`:row.added?`<small>${t('إضافة معلقة — لم تُحفظ','Pending addition — not saved')}</small>`:row.grant?`<small>${t('منحة مباشرة','Direct grant')}</small>`:''}</span></label>`).join('')}</fieldset>`).join('')||`<p>${t('لا توجد صلاحيات مطابقة','No matching permissions')}</p>`}</div></section>`;}
 function listBody(){const rows=entries();return `${list('available',t('الصلاحيات المتاحة','Available permissions'),rows.available)}<div class="permission-transfer-buttons"><button class="secondary-btn" type="button" data-permission-move="add" ${!data.canEdit||!scopeValue?'disabled':''} aria-label="${t('إضافة الصلاحيات المختارة','Add selected permissions')}"><span aria-hidden="true">${getLocale()==='ar'?'←':'→'}</span> ${t('منح المختار','Grant selected')}</button><button class="secondary-btn" type="button" data-permission-move="remove" ${!data.canEdit||!scopeValue?'disabled':''} aria-label="${t('إعادة الصلاحيات المختارة','Remove selected permissions')}"><span aria-hidden="true">${getLocale()==='ar'?'→':'←'}</span> ${t('سحب المختار','Revoke selected')}</button></div>${list('granted',t('الصلاحيات الممنوحة','Granted permissions'),rows.granted)}`;}
 function templateInfo(){if(contextMode==='employee'||!contextId)return '';if(contextMode==='role'){const role=app.state.roles.find(r=>r.id===contextId);return `<section class="record-section"><h3>${t('قالب الدور الحالي','Current role template')}: ${e(getRoleName(contextId))}</h3><p>${(role?.permissions||[]).map(a=>e(label(a))).join('، ')||'—'}</p><p>${t('القالب للعرض. اختر موظفاً أدناه لتعديل منحه المباشرة؛ لا يُعدل القالب أو بقية الموظفين.','Template is read-only. Choose an employee below to edit direct grants; the template and other users are unchanged.')}</p></section>`;}return `<p>${t('اختر موظفاً من الإدارة لعرض دوره ومنحه. لا يوجد قالب صلاحيات إداري مستقل مفعّل.','Choose a department employee to review their role and grants. No separate department permission template is active.')}</p>`;}
 function renderUI(){sync();if(ABCentral.actor?.roleId!=='owner')return '';if(selected&&!data&&!loading&&!error)queueMicrotask(load);
 if(contextMode==='department'&&app.state.departments.some(d=>d.id===contextId&&d.status==='Inactive'))contextId='';
 const directoryIds=u=>u.staffUnitIds?.length?u.staffUnitIds:u.departmentIds||[];
 const users=app.state.users.filter(u=>(contextMode!=='role'||!contextId||u.roleId===contextId)&&(contextMode!=='department'||!contextId||directoryIds(u).includes(contextId))&&RegisterTools.search([u.nameAr,u.nameEn,u.fullName,u.username,u.companyIds?.map(id=>app.state.companies.find(c=>c.id===id)?.englishName),directoryIds(u).map(id=>app.state.departments.find(d=>d.id===id)?.name)],query));
 if(selected&&!users.some(u=>u.id===selected)){const current=app.state.users.find(u=>u.id===selected);if(current)users.unshift(current);}
 const unitLabel=d=>{
   const co=app.state.companies.find(c=>c.id===d.companyId);
   const scope=d.scope==='group'?t('المجموعة','Group'):t(co?.arabicName,co?.englishName)||co?.englishName||d.companyId;
   return (t(d.nameAr,d.nameEn)||d.name)+' — '+scope;
 };
 const contexts=contextMode==='role'?app.state.roles:app.state.departments.filter(d=>d.status!=='Inactive');
 return `<section class="content-panel" id="permission-admin"><h2>${t('الأدوار والصلاحيات','Roles & permissions')}</h2><div class="record-action-row"><button type="button" class="secondary-btn" data-job-templates>${t('قوالب الوظائف','Job templates')}</button><button type="button" class="secondary-btn" data-security-roles>${t('الأدوار الأمنية','Security roles')}</button>${contextMode==='role'&&contextId&&contextId!=='owner'?`<button type="button" class="secondary-btn" data-role-dashboard>${t('صلاحيات لوحة الدور','Role dashboard rights')}</button>`:''}</div><p>${t('نقل الصلاحيات يُعد مسودة فقط. تُطبق التغييرات بعد الحفظ والمراجعة والتأكيد.','Moving permissions stages a draft. Changes apply only after saving, review and confirmation.')}</p><div class="permission-target-grid"><label>${t('الاختيار بحسب','Select by')}<select class="input" id="permission-context-mode"><option value="employee">${t('الموظف','Employee')}</option><option value="role" ${contextMode==='role'?'selected':''}>${t('الدور','Role')}</option><option value="department" ${contextMode==='department'?'selected':''}>${t('الوحدة الإدارية','Department')}</option></select></label>${contextMode!=='employee'?`<label>${t('الدور / الوحدة','Role / department')}<select class="input" id="permission-context"><option value="">—</option>${contexts.map(c=>`<option value="${e(c.id)}" ${contextId===c.id?'selected':''}>${e(contextMode==='role'?getRoleName(c.id):unitLabel(c))}</option>`).join('')}</select></label>`:''}<label>${t('بحث عن موظف','Find employee')}<input type="search" class="input" id="permission-search" value="${e(query)}"></label><label>${t('الموظف','Employee')}<select class="input" id="permission-user"><option value="">—</option>${users.map(u=>`<option value="${e(u.id)}" ${selected===u.id?'selected':''}>${e((getLocale()==='ar'?u.nameAr:u.nameEn)||u.fullName||u.username)} · ${e(directoryIds(u).map(id=>app.state.departments.find(d=>d.id===id)?.name).filter(Boolean).join('، ')||t('دون قسم','No department'))} · ${e(u.companyIds?.map(id=>{const c=app.state.companies.find(c=>c.id===id);return c?.arabicName||c?.englishName;}).filter(Boolean).join('، ')||'—')}</option>`).join('')}</select></label></div>${templateInfo()}<p role="alert">${e(error)}</p>${error?`<button class="secondary-btn" type="button" data-permission-retry>${t('إعادة المحاولة','Retry')}</button>`:''}${loading?`<p role="status">${t('جارٍ تحميل الصلاحيات…','Loading permissions…')}</p>`:''}${data?details():''}</section>`;
 }
 const collectorCompanyName=id=>{const companies=data?.companies||app.state.companies.map(c=>({id:c.id,name:c.englishName,nameAr:c.arabicName,licenseNumber:c.tradeLicenseNumber,emirate:c.emirate}));const company=companies.find(c=>c.id===id);
  if(!company)return id;
  const name=getLocale()==='ar'?(company.nameAr||company.name):company.name;
  const twins=companies.filter(c=>c.licenseNumber===company.licenseNumber&&
   (getLocale()==='ar'?(c.nameAr||c.name):c.name)===name);
  let code='';
  if(twins.length>1){
   let length=8;
   while(twins.some(c=>c.id!==id&&c.id.slice(0,length)===id.slice(0,length)))length++;
   code=id.slice(0,length);
  }
  return [name,company.licenseNumber||'—',CompanyDocuments.category('emirate',company.emirate)||'—',code].filter(Boolean).join(' · ');
 };
 function jobOptions(){
  const employment=data.employee;
  return `<section class="record-section" data-job-options><p><strong>${t('شركة الانتساب','Employing company')}</strong> ·
   ${employment?e(collectorCompanyName(employment.companyId))+' · '+e(employment.jobTitle):t('لا يوجد ملف موظف مرتبط','No linked employee profile')}</p>
   ${employment&&accountMode()?`<p>${t('نطاق الشركات المحفوظ','Saved company scope')} ·
    ${accountCompanies().map(co=>e(collectorCompanyName(co.id))).join('، ')||'—'}</p>
   ${data.jobPermissions.template?`<label class="permission-list-item"><input type="checkbox" data-job-enroll ${jobEnroll?'checked':''}>
    <span>${t('تطبيق قالب الوظيفة على نطاق الحساب','Apply job template to account scope')} · ${e(data.jobPermissions.template.jobTitle)}</span></label>`:''}`:''}</section>`;

 }
 function permissionReview({review}){
  const {employee,template,companies,changes}=review;
  const employeeName=(getLocale()==='ar'?data.user.nameAr:data.user.nameEn)||data.user.username;
  const templates={collector:t('محصّل','Collector'),representative:t('مندوب','Representative'),marketing:t('تسويق','Marketing')};
  const kinds={add:t('إضافة','Add'),revoke:t('سحب','Revoke'),exclude:t('استثناء من القالب','Exclude from template'),restore:t('إلغاء الاستثناء','Remove exception')};
  const sources={individual:t('إضافة خاصة للموظف','Employee-specific grant'),template:t('قالب الوظيفة','Job template'),
   downstream:t('منح تابع','Downstream grant'),templateException:t('استثناء خاص بالموظف','Employee-specific exception')};
  const reasons={collectorAccountInactive:t('حساب المستخدم غير نشط','User account is inactive'),
   collectorEmployeeInactive:t('لا يوجد ملف موظف فعّال مرتبط','No active linked employee record'),
   collectorCompanyInactive:t('الشركة غير نشطة','Company is inactive'),
   collectorOutsideWorkScope:t('الشركة خارج نطاق عمل الموظف','Company is outside the employee’s work scope')};
  function changeRows(entries,summarizeScope=false){
   const rows=new Map();
   for(const entry of entries){
    const {action,scope,userId,kind,source}=entry,key=JSON.stringify([action,scope.type,summarizeScope&&scope.type==='company'?null:scope.id,userId]);
    if(!rows.has(key))rows.set(key,{action,scope,userId,details:new Map()});
    rows.get(key).details.set(kind+':'+source,kinds[kind]+' · '+sources[source]);
   }
   return [...rows.values()].map(row=>`<p data-permission-review-change><strong>${e(label(row.action))}</strong>
    ${row.scope.type==='company'?'':' · '+e(({group:t('نطاق المجموعة','Group scope'),department:t('نطاق القسم','Department scope'),
     reports:t('نطاق التابعين','Reporting scope')})[row.scope.type]||row.scope.type)+(row.scope.type==='department'?' · '+e(scopeName('department:'+row.scope.id)):'')}
    ${row.userId===data.user.id?'':' · '+e(app.state.users.find(u=>u.id===row.userId)?.fullName||row.userId)}
    <br>${[...row.details.values()].map(e).join(' / ')}</p>`).join('');
  }
  if(review.accountScope)return `<div class="permission-selected-summary">
   <span>${t('الموظف','Employee')} · <strong>${e(employeeName)}</strong></span>
   <span>${t('نطاق الشركات المحفوظ','Saved company scope')} · ${companies.map(co=>e(collectorCompanyName(co.id))).join('، ')}</span>
   </div><section class="record-section" data-account-permission-review>
    <h4>${t('الصلاحيات التي ستتغير','Permissions that will change')}</h4>
    ${changeRows(changes,true)||`<p>${t('لا تغييرات','No changes')}</p>`}
   </section>`;
  const outcome=(value)=>value?t('مسموح','Allowed'):t('غير مسموح','Not allowed');
  const external=changes.filter(row=>row.scope.type!=='company'||!companies.some(company=>company.id===row.scope.id));
  return `<div class="permission-selected-summary">
   <span>${t('الموظف','Employee')} · <strong>${e(employeeName)}</strong></span>
   <span>${t('شركة الانتساب','Employing company')} · ${employee?e(collectorCompanyName(employee.companyId)):'—'}</span>
   <span>${t('القالب المختار','Selected template')} · ${template?e([...new Set([templates[template.id],template.jobTitle])].filter(Boolean).join(' · ')):t('بدون قالب','No template')}</span>
  </div>
  ${companies.length?`<h4>${t('تطبيق الصلاحيات على','Apply permissions to')}</h4>
   <ul data-job-review class="permission-review-companies">${companies.map(company=>`<li class="record-section" data-permission-review-company="${e(company.id)}">
    <h4>${e(collectorCompanyName(company.id))}</h4>
    <p data-review-followup><strong>${t('متابعة التحصيل','Collection follow-up')}</strong> · ${outcome(company.followup)}</p>
    <p data-review-receipt><strong>${t('تسجيل قبض','Record receipt')}</strong> · ${outcome(company.receipt)}</p>
    ${company.reason?`<p role="alert">${e(reasons[company.reason]||company.reason)}</p>`:''}
    ${changeRows(changes.filter(row=>row.scope.type==='company'&&row.scope.id===company.id))||`<p>${t('لا تغييرات','No changes')}</p>`}
   </li>`).join('')}</ul>`:''}
  ${external.length?`<section class="record-section"><h4>${t('تغييرات النطاقات الأخرى','Changes in other scopes')}</h4>${changeRows(external)}</section>`:''}
  ${!companies.length&&!external.length?`<p>${t('لا تغييرات','No changes')}</p>`:''}`;
 }
 async function openJobTemplates(){
  const model=await ABCentral.api('job-permission-templates');
  const node=document.createElement('dialog');node.className='record-form-dialog job-template-window';node.dataset.centerOwned='1';
  node.innerHTML=`<h2>${t('قوالب الوظائف','Job templates')}</h2><button type="button" data-job-close>${t('إغلاق','Close')}</button>
   <form data-job-template-form><div class="job-template-editor"><label>${t('القالب','Template')}<select name="template">${model.templates.map(template=>`<option value="${e(template.id)}">${e(({collector:t('محصّل','Collector'),representative:t('مندوب','Representative'),marketing:t('تسويق','Marketing')})[template.id])}</option>`).join('')}</select></label>
   <label>${t('الوظيفة كما تظهر في ملف الموظف','Job title as recorded in the employee profile')}<input class="input" name="jobTitle" required maxlength="160"></label>
   <fieldset><legend>${t('الصلاحيات الأساسية','Base permissions')}</legend>
    <label>${t('بحث داخل الصلاحيات','Search permissions')}<input class="input" type="search" data-job-permission-search></label>
    <div class="permission-list-scroll" data-job-actions tabindex="0"></div></fieldset></div>
   <div class="job-template-footer"><button type="submit" class="primary-btn">${t('مراجعة أثر التغييرات','Review impact')}</button></div></form>
   <section data-job-template-review hidden></section><p role="alert"></p>`;
  document.body.append(node);FloatingRecords.open(node,{preferredWidth:800,centerInViewport:true,close:()=>node.close()});
  node.addEventListener('close',()=>node.remove(),{once:true});
  node.querySelector('[data-job-close]').onclick=()=>node.close();
  const form=node.querySelector('form'),review=node.querySelector('[data-job-template-review]'),message=node.querySelector('[role=alert]');
  const search=form.querySelector('[data-job-permission-search]'),actionList=form.querySelector('[data-job-actions]');
  const drafts=new Map(model.templates.map(template=>[template.id,{jobTitle:template.jobTitle,actions:new Set(template.actions)}]));
  const expanded=new Set();
  const currentDraft=()=>drafts.get(form.elements.template.value);
  const collectionRight=action=>action==='ledger_collect'||action==='ledger_assigned_followup'||action.startsWith('ledger_collection_');
  function displayActions(focusAction){
   const collector=form.elements.template.value==='collector',selected=currentDraft().actions,query=search.value.trim();
   const chosen=t('الصلاحيات المختارة','Selected permissions'),collections=t('صلاحيات التحصيل','Collection permissions');
   const terms=query.split(/\s+/).filter(Boolean);
   const visible=model.actions.filter(action=>{
    const fields=[label(action),action.replaceAll('_',' '),group(action),
     collectionRight(action)?collections:'',selected.has(action)?chosen:''];
    return terms.every(term=>RegisterTools.search(fields,term));
   });
   const grouped=actions=>{
    const groups=new Map();
    for(const action of actions){
     const name=group(action);
     if(!groups.has(name))groups.set(name,[]);
     groups.get(name).push(action);
    }
    return groups;
   };
   const items=(actions,name)=>actions.map(action=>{
    const full=label(action);
    let categoryPrefix=name;
    if(action.startsWith('ledger_'))categoryPrefix=t('الخزينة والمحاسبة','Treasury and ledger');
    if(action.startsWith('hr_'))categoryPrefix=t('شؤون الموظفين','Personnel');
    const prefix=categoryPrefix+':';
    const title=full.startsWith(prefix)?full.slice(prefix.length).trim():full;
    return `<label class="permission-list-item"><input type="checkbox" name="action" value="${e(action)}" ${selected.has(action)?'checked':''}><span>${e(title)}</span></label>`;
   }).join('');
   const sections=actions=>[...grouped(actions)].map(([name,rows])=>
    `<section><h5><b>${e(name)}</b></h5>${items(rows,name)}</section>`).join('');
   const selectedRows=visible.filter(action=>selected.has(action));
   const unselected=visible.filter(action=>!selected.has(action));
   actionList.innerHTML=query
    ?sections(visible)||`<p role="status">${t('لا توجد نتائج','No results')}</p>`
    :`<section><h4>${chosen} (${selected.size})</h4>
    ${sections(selectedRows)||`<p>${t('لا توجد صلاحيات مختارة','No selected permissions')}</p>`}</section>
    ${collector?`<section><h4>${collections}</h4>${sections(unselected.filter(collectionRight))||
     `<p>${t('لا توجد صلاحيات تحصيل إضافية','No additional collection permissions')}</p>`}</section>`:''}
    ${[...grouped(unselected.filter(action=>!collector||!collectionRight(action)))].map(([name,actions])=>
     `<details data-job-action-group="${e(name)}" ${expanded.has(name)?'open':''}><summary><b>${e(name)}</b></summary>${items(actions,name)}</details>`).join('')}`;
   if(focusAction)[...actionList.querySelectorAll('[name=action]')].find(input=>input.value===focusAction)?.focus();
  }
  function display(){
   form.elements.jobTitle.value=currentDraft().jobTitle;
   displayActions();
  }
  form.elements.template.onchange=display;
  form.elements.jobTitle.oninput=()=>{currentDraft().jobTitle=form.elements.jobTitle.value;};
  search.oninput=()=>displayActions();
  actionList.addEventListener('toggle',event=>{
   const name=event.target.dataset.jobActionGroup;
   if(name&&!search.value.trim())event.target.open?expanded.add(name):expanded.delete(name);
  },true);
  actionList.onchange=event=>{
   const input=event.target;
   if(input.name!=='action')return;
   const draft=currentDraft();
   input.checked?draft.actions.add(input.value):draft.actions.delete(input.value);
   if(!input.checked)expanded.add(group(input.value));
   displayActions(input.value);
  };
  display();
  form.onsubmit=async event=>{
   event.preventDefault();message.textContent='';
   const values=new FormData(form),request={id:values.get('template'),jobTitle:values.get('jobTitle'),actions:[...currentDraft().actions]};
   const submit=form.querySelector('[type=submit]');submit.disabled=true;
   try{
    const result=await ABCentral.api('job-permission-templates/plan','POST',request,crypto.randomUUID());
    const original=model.templates.find(template=>template.id===request.id).actions;
    const added=request.actions.filter(action=>!original.includes(action));
    const removed=original.filter(action=>!request.actions.includes(action));
    const permissionList=actions=>actions.length?`<ul>${actions.map(action=>`<li>${e(label(action))}</li>`).join('')}</ul>`:'<p>—</p>';
    const employeeImpact=user=>{
     const groups=new Map(),companies=new Set();
     for(const [sign,changes] of [['+',user.add],['−',user.revoke]]){
      for(const {action,companyId} of changes){
       const key=sign+action;
       if(!groups.has(key))groups.set(key,{sign,action,ids:new Set()});
       groups.get(key).ids.add(companyId);
       companies.add(companyId);
      }
     }
     const names=ids=>[...ids].map(id=>e(collectorCompanyName(id))).join(' · ');
     const changes=[...groups.values()].map(g=>`<li><bdi>${g.sign}</bdi> ${e(label(g.action))} — ${names(g.ids)}</li>`).join('');
     return `<li><details><summary>${e(user.name)} — ${names(companies)} <bdi>+${user.add.length} / −${user.revoke.length}</bdi></summary><ul>${changes}</ul></details></li>`;
    };
    form.hidden=true;review.hidden=false;
    review.innerHTML=`<div class="job-template-impact" tabindex="0"><h3 tabindex="-1">${t('أثر التعديل قبل الحفظ','Impact before saving')}</h3>
     <p>${t('الوظيفة','Job title')} · ${e(request.jobTitle)}</p>
     <h4>${t('الصلاحيات المضافة','Added permissions')}</h4>${permissionList(added)}
     <h4>${t('الصلاحيات المحذوفة','Removed permissions')}</h4>${permissionList(removed)}
     <h4>${t('الموظفون المتأثرون','Affected employees')}</h4>
     ${result.employees.length?`<ul data-job-template-affected>${result.employees.map(employeeImpact).join('')}</ul>`:
      `<p data-job-template-only>${t('يحدّث الحفظ القالب فقط. تبقى صلاحيات الموظفين الحاليين كما هي.','Saving updates only the template. Current employee permissions stay the same.')}</p>`}
     </div><div class="job-template-footer">
      <button type="button" class="secondary-btn" data-job-template-cancel>${t('رجوع للتعديل','Back to editing')}</button>
      <button type="button" class="primary-btn" data-job-template-save>${t('تأكيد وحفظ القالب','Confirm and save template')}</button>
     </div>`;
    review.querySelector('h3').focus({preventScroll:true});
    const key=crypto.randomUUID();
    review.querySelector('[data-job-template-cancel]').onclick=()=>{review.hidden=true;review.replaceChildren();form.hidden=false;submit.focus({preventScroll:true});};
    const back=review.querySelector('[data-job-template-cancel]');
    review.querySelector('[data-job-template-save]').onclick=async ({currentTarget:button})=>{
     button.disabled=back.disabled=true;message.textContent='';try{await ABCentral.api('job-permission-templates/apply','POST',{...request,planHash:result.planHash},key);
      node.close();if(selected){data=null;await load();}else render();
     }catch(err){message.textContent=saveError(err);button.disabled=back.disabled=false;}
    };
   }catch(err){message.textContent=saveError(err);}finally{submit.disabled=false;}
  };
 }
 function collectorOptions(){
  if(!data.canEdit||!data.collectorAvailable)return '';
  return `<details class="record-section" data-collector-options><summary>${t('محصّل — متابعة فقط','Collector — follow-up only')}</summary>
   <fieldset class="permission-list-panel"><legend>${t('الشركات','Companies')}</legend><div class="permission-list-scroll">${data.companies.map(c=>
   `<label class="permission-list-item"><input type="checkbox" name="collectorCompany" value="${e(c.id)}"><span>${e(collectorCompanyName(c.id))}</span></label>`).join('')}</div>
   <label class="permission-list-item"><input type="checkbox" name="collectorReceipt"><span>${t('تسجيل قبض','Record receipt')}</span></label></fieldset></details>`;
 }
 function companyOverrideSummary(overrides={}){
  const effects={inherit:t('توريث','Inherit'),allow:t('سماح','Allow'),deny:t('منع','Deny')};
  return ['edit','activate','deactivate'].map(key=>label(key+'_company')+' — '+effects[overrides[key]||'inherit']).join(' · ');
 }
 function details(){const d=data,role=d.roles.find(r=>r.id===d.user.roleId);return `<section class="permission-selected-summary"><strong>${e((getLocale()==='ar'?d.user.nameAr:d.user.nameEn)||d.user.username)}</strong><span>${e(getRoleName(d.user.roleId))}</span><span>${e(d.departments.filter(v=>d.user.departmentIds.includes(v.id)).map(v=>v.name).join('، ')||'—')}</span><span>${e(d.companies.filter(c=>d.user.companyIds?.includes(c.id)).map(c=>c.name).join('، ')||'—')}</span></section><div class="record-action-row">${d.canEdit?`<button type="button" class="secondary-btn" data-user-dashboard>${t('صلاحيات لوحات التحكم والمؤشرات','Dashboard and indicator rights')}</button>`:''}<button type="button" class="secondary-btn" data-permission-profile>${t('ملف الموظف','Employee profile')}</button><button type="button" class="secondary-btn" data-permission-preview ${d.user.roleId==='owner'?'disabled':''}>${t('معاينة شاشة الموظف','Preview employee screen')}</button></div>${!d.canEdit?`<p>${t('لا يسمح بتعديل صلاحيات حساب المالك أو منح الذات صلاحيات.','Owner permissions and self-escalation cannot be changed here.')}</p>`:''}<form id="permission-plan">${jobOptions()}${accountMode()?'':collectorOptions()}<div class="permission-scope-row"><label>${t('الشركة / الرخصة / القسم','Company / licence / department')}<select name="scope" class="input" ${!d.canEdit?'disabled':''}><option value="">${t('اختر نطاقاً','Choose scope')}</option>${d.employee&&accountCompanies().length?`<option value="account" ${accountMode()?'selected':''}>${t('نطاق الشركات المحفوظ','Saved company scope')}</option>`:''}${d.companies.filter(c=>d.user.companyIds?.includes(c.id)).map(c=>`<option value="company:${e(c.id)}" ${scopeValue==='company:'+c.id?'selected':''}>${e([c.name,c.licenseNumber].filter(Boolean).join(' — '))}</option>`).join('')}${d.departments.filter(v=>v.status!=='Inactive'&&d.user.departmentIds.includes(v.id)).map(v=>`<option value="department:${e(v.id)}" ${scopeValue==='department:'+v.id?'selected':''}>${e(v.name)}</option>`).join('')}<option value="group" ${scopeValue==='group'?'selected':''}>${t('المجموعة — منح واسع','Group — broad grant')}</option></select></label><p data-permission-scope-summary>${e(scopeValue?scopeName(scopeValue):'')}${scope().type==='company'?' · '+e(d.companies.find(c=>c.id===scope().id)?.licenseNumber||'—'):''}<br>${t('الرخصة الحالية تتبع نطاق شركتها. صلاحيات الدور الموروثة تبقى ظاهرة ومقفلة.','The current licence uses its company scope. Inherited role permissions stay visible and locked.')}</p></div><div class="permission-dual-list" data-permission-lists>${listBody()}</div><p role="status" data-permission-draft-status>${t('إضافات معلقة','Pending additions')}: ${draftAdds.size} · ${t('سحوبات معلقة','Pending revocations')}: ${draftRevokes.size}</p><p role="status" data-permission-result>${e(savedMessage)}</p><p role="alert" data-permission-plan-error></p><div class="record-action-row">${d.canEdit?`<button type="submit" class="primary-btn" ${busy?'disabled':''}>${t('حفظ ومراجعة التغييرات','Save and review changes')}</button><button type="button" class="secondary-btn" data-permission-discard>${t('إلغاء التغييرات','Cancel changes')}</button>`:''}</div><details class="permission-advanced"><summary>${t('إعدادات متقدمة','Advanced settings')}</summary><p>${t('المنح في نطاقات أخرى والتفويضات الإدارية تبقى محفوظة. هذه المعلومات للعرض؛ تغيير القوالب يحتاج إجراءً مصرحاً به.','Other-scope and administrative grants are retained. This information is read-only; template changes require an authorized procedure.')}</p>${CenterForms.table('permission-direct:'+selected,d.directGrants.map(g=>({permission:label(g.action),scope:scopeName(grantScope(g))})),[['permission',t('المنحة المباشرة','Direct grant')],['scope',t('النطاق','Scope')]])}<p>${t('استثناءات صلاحيات الشركات الحالية','Current company overrides')}: ${e(companyOverrideSummary(d.companyOverrides))}</p>${CenterForms.table('permission-bank:'+selected,d.bankAccess.map(b=>({company:b.name,rights:b.permissions.map(a=>label('bank_'+a)).join('، ')})),[['company',t('الشركة','Company')],['rights',t('الصلاحيات البنكية','Bank rights')]])}<p>${t('إدارة التفويضات وإعادة تعيين الدخول متاحة من إعدادات ملف الموظف المتقدمة وفق الصلاحيات الحالية.','Delegation and sign-in reset are available through employee profile advanced settings under existing permissions.')}</p></details></form><div id="permission-confirmation" aria-live="polite"></div>`;}
 function refreshLists(host){savedMessage='';host.querySelector('[data-permission-result]').textContent='';host.querySelector('[data-permission-lists]').innerHTML=listBody();host.querySelector('[data-permission-draft-status]').textContent=t('إضافات معلقة','Pending additions')+': '+(draftAdds.size+[...accountOperations.values()].filter(op=>['grant','restore'].includes(op)).length)+' · '+t('سحوبات معلقة','Pending revocations')+': '+(draftRevokes.size+[...accountOperations.values()].filter(op=>['revoke','exclude','remove'].includes(op)).length);bindLists(host);}
 function bindLists(host){for(const b of host.querySelectorAll('[data-permission-select]'))b.onclick=()=>{if(!data.canEdit||busy||committed)return;const side=b.dataset.permissionSelect,yes=b.dataset.select==='1';for(const box of b.closest('.permission-list-panel').querySelectorAll('[data-permission-choice]:not(:disabled)')){if(yes)checked[side].add(box.value);else checked[side].delete(box.value);}refreshLists(host);};for(const input of host.querySelectorAll('[data-permission-search]'))input.oninput=ev=>{const side=ev.target.dataset.permissionSearch,value=ev.target.value,caret=ev.target.selectionStart;listQueries[side]=value;refreshLists(host);const next=host.querySelector('[data-permission-search='+side+']');next.focus();next.setSelectionRange(caret,caret);};
 for(const input of host.querySelectorAll('[data-permission-choice]'))input.onchange=ev=>{if(busy||committed)return;const side=ev.target.dataset.permissionChoice;ev.target.checked?checked[side].add(ev.target.value):checked[side].delete(ev.target.value);host.querySelector('[data-permission-selection-count='+side+']').textContent=checked[side].size;};
 for(const b of host.querySelectorAll('[data-permission-move]'))b.onclick=()=>{if(!data.canEdit||!scopeValue||busy||committed)return;const rows=entries();
 if(accountMode()){
  const add=b.dataset.permissionMove==='add',side=add?'available':'granted';
  for(const row of rows[side].filter(row=>checked[side].has(row.key)&&!row.inherited)){
   if(add&&['revoke','exclude','remove'].includes(row.operation)||!add&&['grant','restore'].includes(row.operation)){
    accountOperations.delete(row.action);
   }else{
    accountOperations.set(row.action,add?(row.template&&!row.fromTemplate?'restore':'grant'):
     row.direct&&row.fromTemplate?'remove':row.direct?'revoke':'exclude');
   }
  }
 }else if(b.dataset.permissionMove==='add'){for(const row of rows.available)if(checked.available.has(row.key)){const revoked=data.directGrants.find(g=>g.action===row.action&&grantScope(g)===scopeValue&&draftRevokes.has(g.id));if(revoked)draftRevokes.delete(revoked.id);else draftAdds.add(row.action);}}else for(const row of rows.granted)if(!row.inherited&&checked.granted.has(row.key)){if(row.added)draftAdds.delete(row.action);else draftRevokes.add(row.grant.id);}checked={available:new Set(),granted:new Set()};planResult=null;host.querySelector('#permission-confirmation').replaceChildren();refreshLists(host);};
 }
 function saveError(err){
  if(['permissionsChanged','revisionConflict'].includes(err.message))return t('تغيّرت صلاحيات الموظف أو بياناته منذ فتحها. بقيت مسودتك للمراجعة.','The employee record or permissions changed after opening. Your draft is retained for review.');
  if(err.status===403)return t('رفض الخادم العملية لعدم توفر الصلاحية.','The server denied permission for this operation.');
  if(!err.status||err.status>=500)return t('تعذر الاتصال بالخادم أو التحقق من النتيجة.','Could not reach the server or verify the result.')+(err.status?' ('+err.message+')':'');
  return err.message;
 }
 function capture(form){const current=scope(),values=new FormData(form),companyIds=values.getAll('collectorCompany');if(accountMode())return {revision:data.user.revision,grantVersion:data.grantVersion,
  accountScope:{enroll:jobEnroll,operations:[...accountOperations].flatMap(([action,operation])=>(operation==='remove'?['revoke','exclude']:[operation]).map(operation=>({action,operation})))},
  adds:[],revokeIds:[]};return {...(companyIds.length?{collector:{companyIds,includeReceipt:values.has('collectorReceipt')}}:{}),revision:data.user.revision,grantVersion:data.grantVersion,adds:[...draftAdds].map(action=>({action,scope:current,delegable:false})),revokeIds:[...draftRevokes]};}
 function bind(){const host=document.getElementById('permission-admin');if(!host)return;const resetSelection=()=>{selected='';data=null;error='';scopeValue='';committed=false;clearDraft();};
 host.querySelector('#permission-search').oninput=ev=>{if(busy||committed){ev.target.value=query;return;}query=ev.target.value;const caret=ev.target.selectionStart;render();const n=document.getElementById('permission-search');n.focus();n.setSelectionRange(caret,caret);};
 host.querySelector('#permission-context-mode').onchange=ev=>{if(!canLeave()){ev.target.value=contextMode;return;}contextMode=ev.target.value;contextId='';resetSelection();render();};
 host.querySelector('#permission-context')?.addEventListener('change',ev=>{if(!canLeave()){ev.target.value=contextId;return;}contextId=ev.target.value;resetSelection();render();});
 host.querySelector('#permission-user').onchange=ev=>{if(!canLeave()){ev.target.value=selected;return;}selected=ev.target.value;data=null;error='';scopeValue='';committed=false;clearDraft();render();};
 host.querySelector('[data-permission-retry]')?.addEventListener('click',load);host.querySelector('[data-permission-profile]')?.addEventListener('click',()=>{if(leave())ABCentral.openUser(selected);});host.querySelector('[data-permission-preview]')?.addEventListener('click',()=>{if(leave())ViewAsUI.start(selected);});
 host.querySelector('[data-job-templates]')?.addEventListener('click',()=>{if(!dirty())openJobTemplates().catch(err=>alert(saveError(err)));});
 host.querySelector('[data-security-roles]')?.addEventListener('click',()=>SecurityRolesUI.open().catch(err=>alert(err.message)));host.querySelector('[data-role-dashboard]')?.addEventListener('click',()=>DashboardRightsUI.open({roleId:contextId}).catch(err=>alert(err.message)));host.querySelector('[data-user-dashboard]')?.addEventListener('click',()=>DashboardRightsUI.open({userId:selected}).catch(err=>alert(err.message)));
 const form=host.querySelector('#permission-plan');if(!form)return;bindLists(host);
 if(assistantCompany){
  const checkbox=[...form.querySelectorAll('[name=collectorCompany]')].find(input=>input.value===assistantCompany);
  assistantCompany='';
  if(checkbox){
   checkbox.checked=true;
   checkbox.closest('details').open=true;
   queueMicrotask(()=>{if(form.isConnected)form.requestSubmit();});
  }
 }
 form.elements.scope.onchange=ev=>{if(!canLeave()){ev.target.value=scopeValue;return;}scopeValue=ev.target.value;clearDraft();render();};
 host.querySelector('[data-permission-discard]')?.addEventListener('click',()=>{if(busy||!canLeave())return;clearDraft();render();});
 form.querySelector('[data-job-enroll]')?.addEventListener('change',event=>{
  if(accountOperations.size||draftRevokes.size){event.target.checked=jobEnroll;return;}
  jobEnroll=event.target.checked;refreshLists(host);
 });
 if(!data.canEdit){form.onsubmit=ev=>ev.preventDefault();return;}
 form.onsubmit=async ev=>{ev.preventDefault();if(busy||committed)return;if(!(accountMode()&&(accountOperations.size||jobEnroll))&&(!scopeValue||!(draftAdds.size||draftRevokes.size))&&!form.querySelector('[name=collectorCompany]:checked')){host.querySelector('[data-permission-plan-error]').textContent=t('اختر نطاقاً وانقل الصلاحيات المطلوبة قبل الحفظ.','Choose a scope and move permissions before saving.');return;}busy=true;form.inert=true;error=savedMessage='';host.querySelector('[data-permission-result]').textContent='';host.querySelector('[data-permission-plan-error]').textContent='';try{draft=capture(form);planResult=await ABCentral.api('users/'+selected+'/permission-plan','POST',draft,crypto.randomUUID());saveKey=crypto.randomUUID();const node=host.querySelector('#permission-confirmation');node.innerHTML=`<section class="record-section"><h3 tabindex="-1">${t('ملخص مراجعة الصلاحيات','Permission review summary')}</h3>
  ${permissionReview(planResult)}
  <p role="alert" data-permission-error></p>
  <div class="record-action-row"><button type="button" class="secondary-btn" data-permission-cancel>${t('رجوع للتعديل','Back to editing')}</button>
   <button type="button" class="primary-btn" data-permission-confirm ${planResult.review.companies.some(c=>c.reason)?'disabled':''}>${t('تأكيد وحفظ الصلاحيات','Confirm and save permissions')}</button></div></section>`;
 form.hidden=true;const heading=node.querySelector('h3');heading.focus({preventScroll:true});heading.scrollIntoView({block:'start'});
 node.querySelector('[data-permission-cancel]').onclick=()=>{if(busy||committed)return;node.replaceChildren();planResult=null;form.hidden=false;form.querySelector('[type=submit]').focus();};
 node.querySelector('[data-permission-confirm]').onclick=async event=>{if(busy)return;busy=true;form.inert=true;event.target.disabled=true;try{if(!committed){await ABCentral.api('users/'+selected+'/permission-apply','POST',{...draft,confirm:true,planHash:planResult.planHash},saveKey);committed=true;}const updated=await ABCentral.api('users/'+selected+'/permission-summary');await ABCentral.reload();data=updated;clearDraft();savedMessage=t('تم حفظ تغييرات الصلاحيات.','Permission changes saved.');error='';committed=false;busy=false;render();}catch(err){node.querySelector('[data-permission-error]').textContent=(committed?t('تم الحفظ؛ تعذر التحقق. أعد المحاولة دون تكرار التغيير. ','Saved; readback failed. Retry without repeating changes. '):t('تعذر الحفظ: ','Save failed: '))+saveError(err);event.target.disabled=false;}finally{busy=false;form.inert=false;}};
 }catch(err){host.querySelector('[data-permission-plan-error]').textContent=saveError(err);}finally{busy=false;form.inert=false;}};
 }
 function leave(){if(app.state.currentPage!=='roles')return true;if(!canLeave())return false;clearDraft();data=null;return true;}
 function prepareCollector(userId,companyId){
  if(ABCentral.actor?.roleId!=='owner'||ABCentral.viewAs||!userId||!companyId||!canLeave())return false;
  sync();
  selected=userId;
  contextMode='employee';
  contextId=query=error=savedMessage='';
  data=null;
  clearDraft();
  assistantCompany=companyId;
  app.state.currentPage='roles';
  render();
  return true;
 }
 root.PermissionUI={prepareCollector,render:renderUI,bind,leave,refresh(){if(!dirty()&&!busy){data=null;error='';}},open(id){if(!canLeave())return;sync();selected=id;data=null;clearDraft();app.state.currentPage='roles';render();}};
})(globalThis);

/* Owner-reviewed dashboard restrictions and the existing role catalog. No writes on open. */
(function(root){if(typeof window==='undefined')return;'use strict';
 const t=(a,b)=>getLocale()==='ar'?a:b,e=v=>WorkspaceUI.esc(v),label=p=>UserManagement.permissionLabel(p),names={companies:['الشركات','Companies'],contractingCompanies:['الشركات المتعاقدة','Contracting companies'],banks:['الحسابات البنكية','Bank accounts'],customers:['العملاء','Customers'],vehicles:['المركبات','Vehicles'],invoices:['الفواتير والتحصيل','Invoices and collections'],employees:['الموظفون','Employees'],tasks:['المهام والموافقات','Tasks and approvals'],marketing:['التسويق','Marketing'],investments:['المستثمرون','Investors'],financial:['الإيرادات والسيولة والبيانات المالية','Income, liquidity and financial data'],charts:['الرسوم البيانية','Charts'],reports:['التقارير','Reports'],alerts:['التنبيهات','Alerts']};
 const localized=r=>(getLocale()==='ar'?r.nameAr:r.nameEn)||r.name||r.nameEn||r.nameAr||r.id;
 const api=(p,method='GET',body,key)=>ABCentral.api(p,method,body,key);
 function modal(title){const node=document.createElement('dialog');node.className='record-form-dialog security-management-dialog';node.dataset.centerOwned='1';node.innerHTML='<h2>'+e(title)+'</h2><div data-security-content></div><button type="button" class="ghost-btn" data-security-close>'+t('إغلاق','Close')+'</button><p role="alert" data-security-error></p>';node.dataset.actor=ABCentral.actor?.id||'';node.querySelector('[data-security-close]').onclick=()=>{if(!node._busy){node.close();node.remove();}};document.body.append(node);FloatingRecords.open(node);return node;}
 async function work(node,fn){if(node._busy)return;node._busy=true;node.setAttribute('aria-busy','true');node.querySelector('[data-security-error]').textContent='';const timer=setTimeout(()=>{if(node._busy&&node.isConnected){const p=document.createElement('p');p.dataset.securityLoading='1';p.setAttribute('role','status');p.textContent=t('جارٍ تنفيذ العملية...','Processing...');node.append(p);}},180);try{if(node.dataset.actor!==ABCentral.actor?.id)throw Error('staleSession');await fn();}catch(err){node.querySelector('[data-security-error]').textContent=err.message;}finally{clearTimeout(timer);node.querySelector('[data-security-loading]')?.remove();node._busy=false;node.removeAttribute('aria-busy');}}
 function choices(name,rows,chosen,labeler=localized){return rows.map(r=>`<label class="permission-list-item"><input type="checkbox" name="${e(name)}" value="${e(r.id)}" ${chosen?.includes(r.id)?'checked':''}><span>${e(labeler(r))}</span></label>`).join('');}
 function review(node,form,description,apply,readback){const box=node.querySelector('[data-security-review]');box.innerHTML='<section class="record-section"><h3>'+t('معاينة التغييرات قبل الحفظ','Review changes before saving')+'</h3>'+description+'<div class="record-action-row"><button type="button" class="primary-btn" data-security-confirm>'+t('تأكيد وحفظ','Confirm and save')+'</button><button type="button" class="secondary-btn" data-security-cancel>'+t('إلغاء','Cancel')+'</button></div></section>';form.inert=true;const key=crypto.randomUUID();let committed=false;box.querySelector('[data-security-cancel]').onclick=()=>{if(!node._busy&&!committed){box.replaceChildren();form.inert=false;}};box.querySelector('[data-security-confirm]').onclick=()=>work(node,async()=>{box.querySelectorAll('button').forEach(b=>b.disabled=true);try{if(!committed){await apply(key);committed=true;}await readback();node.close();node.remove();await ABCentral.reload();PermissionUI.refresh();render();}finally{if(node.isConnected)box.querySelectorAll('button').forEach(b=>b.disabled=false);}});}
 root.DashboardRightsUI={async open(target){const actor=ABCentral.actor?.id,initial=await api('central-dashboard/security?'+new URLSearchParams(target));if(actor!==ABCentral.actor?.id)throw Error('staleSession');const node=modal(t('صلاحيات لوحات التحكم والمؤشرات','Dashboard and indicator rights')),value=initial.value;node.querySelector('[data-security-content]').innerHTML=`<p>${t('هذه القيود مستقلة عن نطاق عمل الموظف وتضيق صلاحيات البيانات الحالية فقط. إزالة القيد لا تمنح صلاحية بيانات جديدة.','These restrictions are separate from employee work scope and only narrow existing data access. Removing a restriction grants no new data right.')}</p><form data-security-form><label><input type="checkbox" name="open" ${value.open?'checked':''}>${t('فتح لوحة التحكم العامة','Open the existing general dashboard')}</label><section class="record-section"><h3>${t('المؤشرات وفتح التفاصيل','Indicators and drill-down')}</h3><div class="dashboard-security-grid">${initial.datasets.map(id=>`<fieldset><legend>${e(t(...names[id]))}</legend><label><input type="checkbox" name="widgets" value="${e(id)}" ${value.widgets.includes(id)?'checked':''}>${t('عرض المؤشر','View indicator')}</label><label><input type="checkbox" name="details" value="${e(id)}" ${value.details.includes(id)?'checked':''}>${t('فتح التفاصيل','Open details')}</label></fieldset>`).join('')}</div></section><section class="record-section"><h3>${t('محتوى اللوحة الحالية','Existing dashboard content')}</h3>${choices('panels',initial.panels.map(id=>({id})),value.panels,r=>t(...names[r.id]))}</section><div class="form-grid"><fieldset><legend>${t('نطاق الشركات والرخص','Company and licence scope')}</legend><label><input type="checkbox" name="restrictCompanies" ${value.companyIds!==null?'checked':''}>${t('تقييد نطاق الشركات الحالي','Restrict current company scope')}</label><div class="permission-list-scroll">${choices('companyIds',initial.companies,value.companyIds||initial.companies.map(c=>c.id))}</div></fieldset><fieldset><legend>${t('نطاق الوحدات الإدارية','Administrative unit data scope')}</legend><p>${t('عند تقييد الوحدات، لا تظهر المجاميع المالية التي لا تحمل نسبة إدارية موثقة.','Unit restrictions hide financial aggregates without a recorded administrative attribution.')}</p><label><input type="checkbox" name="restrictDepartments" ${value.departmentIds!==null?'checked':''}>${t('تقييد بيانات الوحدات','Restrict unit data')}</label><div class="permission-list-scroll">${choices('departmentIds',initial.departments,value.departmentIds||initial.departments.map(d=>d.id))}</div></fieldset></div>${target.userId?`<fieldset><legend>${t('تفويض المعاينة المركزية','Central preview delegation')}</legend><p>${t('اختر الشركات المسموح بمعاينة مستخدميها ضمن نطاق الموظف الحالي.','Select companies whose users may be previewed within the employee’s current scope.')}</p><div class="permission-list-scroll">${choices('previewCompanyIds',initial.companies,value.previewCompanyIds||[])}</div></fieldset>`:''}<button type="submit" class="primary-btn">${t('مراجعة التغييرات','Review changes')}</button></form><div data-security-review></div>`;
 const form=node.querySelector('form');form.querySelectorAll('[name=widgets]').forEach(b=>b.onchange=()=>{if(!b.checked)form.querySelector('[name=details][value="'+b.value+'"]').checked=false;});form.onsubmit=event=>{event.preventDefault();work(node,async()=>{const d=new FormData(form),next={...(target.userId?{previewCompanyIds:d.getAll('previewCompanyIds')}:{}),open:d.has('open'),widgets:d.getAll('widgets'),details:d.getAll('details'),panels:d.getAll('panels'),companyIds:d.has('restrictCompanies')?d.getAll('companyIds'):null,departmentIds:d.has('restrictDepartments')?d.getAll('departmentIds'):null},body={...target,value:next,version:initial.version},plan=await api('central-dashboard/security-plan','POST',body,crypto.randomUUID()),describe=v=>RecordLayout.values([...(target.userId?[[t('شركات المعاينة','Preview companies'),(v.previewCompanyIds||[]).map(id=>localized(initial.companies.find(c=>c.id===id))).join('، ')||t('لا شيء','None')]]:[]),[t('فتح اللوحة','Open dashboard'),v.open?t('نعم','Yes'):t('لا','No')],[t('المؤشرات','Indicators'),v.widgets.map(k=>t(...names[k])).join('، ')||t('لا شيء','None')],[t('التفاصيل','Details'),v.details.map(k=>t(...names[k])).join('، ')||t('لا شيء','None')],[t('المحتوى','Content'),v.panels.map(k=>t(...names[k])).join('، ')||t('لا شيء','None')],[t('الشركات','Companies'),v.companyIds===null?t('النطاق الأمني القائم','Existing security scope'):v.companyIds.map(id=>localized(initial.companies.find(c=>c.id===id))).join('، ')||t('لا شيء','None')],[t('الوحدات','Units'),v.departmentIds===null?t('النطاق الأمني القائم','Existing security scope'):v.departmentIds.map(id=>localized(initial.departments.find(c=>c.id===id))).join('، ')||t('لا شيء','None')]]);review(node,form,'<h4>'+t('قبل','Before')+'</h4>'+describe(plan.before)+'<h4>'+t('بعد','After')+'</h4>'+describe(plan.after),key=>api('central-dashboard/security-apply','POST',{...body,confirm:true,planHash:plan.planHash},key),()=>api('central-dashboard/security?'+new URLSearchParams(target)));});};}};
 root.SecurityRolesUI={async open(){const actor=ABCentral.actor?.id,data=await api('security-roles');if(actor!==ABCentral.actor?.id)throw Error('staleSession');const node=modal(t('إدارة الأدوار الأمنية','Security role management'));drawRoles(node,data);}};
 function drawRoles(node,data){node._refresh=async()=>drawRoles(node,await api('security-roles'));node.querySelector('[data-security-content]').innerHTML=`<p>${t('الأدوار الأمنية مستقلة عن المناصب والوحدات الإدارية. إلغاء الربط يعيد المستخدم إلى دور تختاره صراحة ولا يمس منحَه الفردية أو نطاقاته.','Security roles are separate from jobs and administrative units. Unlinking requires explicitly choosing a replacement role and preserves individual grants and scopes.')}</p>${!data.enabled?`<p role="status">${t('تعديل الأدوار وتعيينها ينتظر اعتماد الترحيل الأمني المختبر. لا تُغير صلاحيات الحسابات الحالية.','Role edits and assignments await approval of the isolated-tested security migration. Current account permissions remain unchanged.')}</p>`:''}<div class="record-action-row"><button type="button" class="secondary-btn" data-role-new ${data.enabled?'':'disabled'}>${t('إنشاء دور أمني','Create security role')}</button><button type="button" class="secondary-btn" data-role-assign ${data.enabled?'':'disabled'}>${t('تعيين / إلغاء ارتباط دور','Assign / replace role')}</button></div>${data.rows.map(r=>`<details><summary>${e(localized(r))} (${r.members.length})</summary><p>${r.permissions.map(p=>e(label(p))).join(' · ')}</p>${r.id!=='owner'?`<button type="button" class="secondary-btn" data-role-edit="${e(r.id)}" ${data.enabled?'':'disabled'}>${r.editable?t('تعديل صلاحيات الدور','Edit role permissions'):t('نسخ إلى دور أمني للمجموعة','Copy to a group security role')}</button>`:''}<p>${r.members.map(u=>e(localized(u)||u.username)).join(' · ')}</p></details>`).join('')}`;node.querySelector('[data-role-new]').onclick=()=>roleEditor(data,null,node).catch(err=>{node.querySelector('[data-security-error]').textContent=err.message;});node.querySelector('[data-role-assign]').onclick=()=>assignmentEditor(data,node).catch(err=>{node.querySelector('[data-security-error]').textContent=err.message;});node.querySelectorAll('[data-role-edit]').forEach(b=>b.onclick=()=>roleEditor(data,data.rows.find(r=>r.id===b.dataset.roleEdit),node).catch(err=>{node.querySelector('[data-security-error]').textContent=err.message;}))}
 async function roleEditor(data,role,parent){if(!data.enabled)return;const node=modal(t('صلاحيات الدور الأمني','Security role permissions')),chosen=new Set(role?.permissions||[]);node.querySelector('[data-security-content]').innerHTML=`<form data-security-form><div class="form-grid"><label>${t('الاسم العربي','Arabic name')}<input class="input" name="nameAr" required maxlength="160" value="${e(role?.editable?role.nameAr||role.name:'')}"></label><label>${t('الاسم الإنجليزي','English name')}<input class="input" name="nameEn" required maxlength="160" value="${e(role?.editable?role.nameEn||role.name:'')}"></label><label>${t('الوصف','Description')}<textarea class="input" name="description" maxlength="2000">${e(role?.description||'')}</textarea></label></div><label>${t('بحث في الصلاحيات','Search permissions')}<input class="input" type="search" data-role-search></label><div class="permission-dual-list"><fieldset><legend>${t('الصلاحيات المتاحة','Available permissions')}</legend><div class="permission-list-scroll" data-role-available></div></fieldset><div class="permission-transfer-buttons"><button type="button" class="secondary-btn" data-role-transfer="add">${t('منح المحدد','Grant selected')} ${getLocale()==='ar'?'←':'→'}</button><button type="button" class="secondary-btn" data-role-transfer="remove">${getLocale()==='ar'?'→':'←'} ${t('سحب المحدد','Revoke selected')}</button></div><fieldset><legend>${t('الصلاحيات الممنوحة','Granted permissions')}</legend><div class="permission-list-scroll" data-role-granted></div></fieldset></div><button class="primary-btn" type="submit">${t('مراجعة التغييرات','Review changes')}</button></form><div data-security-review></div>`;const form=node.querySelector('form'),draw=()=>{const q=form.querySelector('[data-role-search]').value;for(const side of ['available','granted'])form.querySelector('[data-role-'+side+']').innerHTML=data.catalog.filter(p=>(side==='granted')===chosen.has(p)&&RegisterTools.search([label(p),p],q)).map(p=>`<label class="permission-list-item"><input type="checkbox" value="${e(p)}"><span>${e(label(p))}</span></label>`).join('');};draw();form.querySelector('[data-role-search]').oninput=draw;form.querySelectorAll('[data-role-transfer]').forEach(b=>b.onclick=()=>{const add=b.dataset.roleTransfer==='add';for(const c of form.querySelectorAll('[data-role-'+(add?'available':'granted')+'] input:checked'))add?chosen.add(c.value):chosen.delete(c.value);draw();});form.onsubmit=event=>{event.preventDefault();work(node,async()=>{const values=Object.fromEntries(new FormData(form)),body={...values,permissions:[...chosen],revision:role?.editable?role.revision:0,version:data.version,...(role?.editable?{id:role.id}:{})},plan=await api('security-roles/plan','POST',body,crypto.randomUUID());body.id=plan.after.id;review(node,form,RecordLayout.values([[t('الدور','Role'),plan.after.nameAr+' / '+plan.after.nameEn],[t('الصلاحيات السابقة','Previous permissions'),(plan.before?.permissions||[]).map(label).join(' · ')],[t('الصلاحيات الجديدة','New permissions'),plan.after.permissions.map(label).join(' · ')],[t('الحسابات المتأثرة','Affected accounts'),plan.affectedUsers.map(localized).join(' · ')||t('لا توجد حسابات مرتبطة','No assigned accounts')]]),key=>api('security-roles/apply','POST',{...body,confirm:true,planHash:plan.planHash},key),async()=>{await api('security-roles');if(parent?.isConnected)await parent._refresh();});});};}
 async function assignmentEditor(data,parent){const users=app.state.users.filter(u=>u.id!==ABCentral.actor.id&&u.roleId!=='owner'),node=modal(t('تعيين / استبدال الدور الأمني','Assign / replace security role'));node.querySelector('[data-security-content]').innerHTML=`<form data-security-form><div class="form-grid"><label>${t('المستخدم','User')}<select class="input" name="userId" required><option value="">—</option>${users.map(u=>`<option value="${e(u.id)}">${e(localized(u)||u.username)}</option>`).join('')}</select></label><label>${t('الدور البديل المعتمد','Explicit replacement role')}<select class="input" name="roleId" required><option value="">—</option>${data.rows.filter(r=>r.id!=='owner').map(r=>`<option value="${e(r.id)}">${e(localized(r))}</option>`).join('')}</select></label></div><button class="primary-btn" type="submit">${t('مراجعة التغييرات','Review changes')}</button></form><div data-security-review></div>`;const form=node.querySelector('form');form.onsubmit=event=>{event.preventDefault();work(node,async()=>{const values=Object.fromEntries(new FormData(form)),u=users.find(u=>u.id===values.userId),body={...values,revision:u.revision,version:data.version},plan=await api('security-roles/assignment-plan','POST',body,crypto.randomUUID());review(node,form,RecordLayout.values([[t('المستخدم','User'),localized(u)],[t('الدور السابق','Previous role'),localized(data.rows.find(r=>r.id===plan.before))],[t('الدور الجديد','New role'),localized(data.rows.find(r=>r.id===plan.after))],[t('الصلاحيات الموروثة السابقة','Previous inherited permissions'),plan.beforePermissions.map(label).join(' · ')],[t('الصلاحيات الموروثة الجديدة','New inherited permissions'),plan.afterPermissions.map(label).join(' · ')],[t('المنح الفردية المحفوظة','Retained individual grants'),plan.individualGrants.map(g=>label(g.action)+' · '+g.scope.type+' '+g.scope.id).join(' · ')],[t('نطاق الشركات المحفوظ','Retained company scope'),plan.companyIds.map(id=>app.state.companies.find(c=>c.id===id)?.englishName||id).join(' · ')],[t('نطاق الوحدات المحفوظ','Retained unit scope'),plan.departmentIds.map(id=>app.state.departments.find(d=>d.id===id)?.name||id).join(' · ')],[t('استثناءات الشركات المحفوظة','Retained company overrides'),JSON.stringify(plan.companyOverrides)]])+'<p>'+t('لا تتغير الشركات أو الوحدات أو المنح الفردية. لا يُسند الدور بسبب المسمى الوظيفي.','Companies, units and individual grants remain unchanged. Job title never assigns a security role.')+'</p>',key=>api('security-roles/assignment-apply','POST',{...body,confirm:true,planHash:plan.planHash},key),async()=>{await api('users/'+u.id+'/permission-summary');if(parent?.isConnected)await parent._refresh();});});};}
})(globalThis);
