/* Opt-in, same-origin API adapter. No browser-state import and no local write fallback. */
(function () {
  "use strict";
  const C = (window.ABCentral = {
    enabled: window.AB_CONFIG?.central === true,
    ready: false,
    actor: null,
    areas: [],
    grants: [],
    documents: new Map(),
    enrollment: new Map(),
    notice: "",
    csrf: "",
  });
  if (!C.enabled) return;
  let activeBank = null,
    activeCompany = null,
    activeUser = null;
  const text = (ar, en) => (getLocale() === "ar" ? ar : en);
  const escape = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  let warningTimer, expiryTimer;
  function watchSession(expiresAt){
    clearTimeout(warningTimer);
    clearTimeout(expiryTimer);
    document.getElementById('session-warning')?.remove();
    const remaining=Date.parse(expiresAt)-Date.now();
    if(!Number.isFinite(remaining)||remaining<=0)return;
    const actor=C.actor;
    warningTimer=setTimeout(()=>{
      if(!actor||C.actor!==actor)return;
      const note=document.createElement('aside');
      note.id='session-warning';
      note.setAttribute('role','alert');
      note.className='content-panel';
      note.style.cssText='position:fixed;inset:auto 1rem 1rem;z-index:10000';
      note.textContent=text('ستنتهي الجلسة خلال دقيقتين أو أقل. احفظ عملك الآن.','Session expires in two minutes or less. Save your work now.');
      (document.querySelector('dialog[open]:last-of-type')||document.body).append(note);
    },Math.max(0,remaining-120000));
    expiryTimer=setTimeout(()=>{
      document.getElementById('session-warning')?.remove();
      if(actor&&C.actor===actor)void api('bootstrap').catch(()=>{});
    },remaining+500);
  }
  async function api(path, method = "GET", body, key, options = {}) {
    if((C.viewAs||C.previewUncertain)&&!["GET","HEAD"].includes(method)&&!["view-as/start","view-as/stop","logout","central-reports/preview","central-reports/export","personnel/export","communication-templates/preview","communications/from-template/preview"].includes(path.split("?")[0]))throw Error("viewAsReadOnly");
    const controller=options.timeoutMs?new AbortController():null, timeout=controller?setTimeout(()=>controller.abort(),options.timeoutMs):null;
    const finish=globalThis.OperationUI?.begin(path,method,{control:options.control});try{
    if (key) {
      const digest = new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(key + method + path + JSON.stringify(body)),
        ),
      );
      const h = [...digest]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      key =
        h.slice(0, 8) +
        "-" +
        h.slice(8, 12) +
        "-4" +
        h.slice(13, 16) +
        "-8" +
        h.slice(17, 20) +
        "-" +
        h.slice(20, 32);
    }
    const actorAtRequest = C.actor, csrfAtRequest = C.csrf;
    const r = await fetch("/api/" + path, {
      method,
      ...(controller?{signal:controller.signal}:{}),
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-AB-Request": "1",
        ...(C.csrf ? { "X-CSRF-Token": C.csrf } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({ error: "unavailable" }));
      // Initial bootstrap can legitimately be anonymous. Ignore late failures
      // from a previous identity and never replay a write after re-authentication.
      if (r.status === 401 && d.error === "loginRequired" && actorAtRequest &&
          C.actor === actorAtRequest && C.csrf === csrfAtRequest &&
          !document.getElementById("central-session-ended")) {
        const dialog = document.createElement("dialog");
        dialog.id = "central-session-ended";
        dialog.setAttribute("aria-labelledby", "central-session-message");
        dialog.innerHTML = `<p id="central-session-message">${text(
          "تعذّر التحقق من جلسة الدخول. أعد تحميل الصفحة وسجّل الدخول عند الحاجة. راجع آخر عملية قبل تكرارها.",
          "Your session could not be verified. Reload and sign in if needed. Check your last action before retrying."
        )}</p><button class="primary-btn">${text("إعادة التحميل","Reload")}</button>`;
        dialog.querySelector("button").onclick = () => location.reload();
        if(!C.viewAs&&actorAtRequest.username){
          dialog.querySelector('p').textContent=text(
            'تعذّر التحقق من الجلسة. أدخل كلمة مرور حسابك لاستكمال العمل. إعادة التحميل تفقد المدخلات غير المحفوظة.',
            'Session verification failed. Enter your password to resume. Reloading discards unsaved input.');
          const form=document.createElement('form');
          form.innerHTML=`<label>${escape(actorAtRequest.username)} <input class="input" type="password" required maxlength="128" autocomplete="current-password" aria-label="${text('كلمة المرور','Password')}"></label>
            <button type="submit" class="primary-btn">${text('استكمال العمل','Resume work')}</button><p role="alert"></p>`;
          form.onsubmit=async event=>{
            event.preventDefault();
            const input=form.querySelector('input'),button=form.querySelector('button');
            if(button.disabled)return;
            button.disabled=true;
            try{
              await api('login','POST',{username:actorAtRequest.username,password:input.value});
              const fresh=await api('bootstrap');
              if(C.actor!==actorAtRequest||fresh.actor.id!==actorAtRequest.id||fresh.viewAs||
                JSON.stringify(fresh.actor)!==JSON.stringify(actorAtRequest)||JSON.stringify(fresh.grants)!==JSON.stringify(C.grants)){
                location.reload();return;
              }
              C.csrf=fresh.csrfToken;
              watchSession(fresh.sessionExpiresAt);
              dialog.close();dialog.remove();
              show(text('تم تسجيل الدخول. تحقق من آخر عملية قبل إعادة الحفظ. لم تُعَد أي عملية تلقائياً.',
                'Signed in. Check the last operation before saving again. Nothing was retried automatically.'));
            }catch{
              form.querySelector('[role=alert]').textContent=text('تعذر تسجيل الدخول. تحقق من كلمة المرور والاتصال.','Sign-in failed. Check your password and connection.');
            }finally{input.value='';button.disabled=false;}
          };
          dialog.append(form);
        }
        dialog.oncancel = event => event.preventDefault();
        document.body.append(dialog);
        dialog.showModal();
      }
      if(d.error==='providerUnavailable'&&actorAtRequest)show(text('تعذّر الاتصال بخدمة تسجيل الدخول. تحقق من آخر عملية قبل إعادة المحاولة.','Sign-in service unavailable. Check your last operation before retrying.'));
      throw Object.assign(Error(d.error || "unavailable"),{links:d.links,fields:d.fieldErrors,existingInvestorId:d.existingInvestorId,missingAccounts:d.missingAccounts,companyId:d.companyId,reference:d.reference,status:r.status});
    }
    const result=await r.json();
    if(!["GET","HEAD"].includes(method))globalThis.DashboardUI?.invalidate();
    return result;
    }catch(error){if(controller?.signal.aborted)throw Object.assign(Error("requestTimeout"),{reference:"client-"+crypto.randomUUID()});if(options.timeoutMs&&error instanceof TypeError)throw Object.assign(Error("requestUnavailable"),{reference:"client-"+crypto.randomUUID()});throw error;}finally{clearTimeout(timeout);finish?.();}
  }
  C.api=api;
  C.selectUserScreen=selection=>{activeUser=selection;C.notice='';};
  C.openUser=async id=>{if(!await WorkspaceUI.leave())return;activeUser=id;app.state.currentPage='users';await readDocuments({userId:id}).catch(()=>[]);await load();};
  C.bankClosed=()=>{activeBank=null;};
  C.openBank=async id=>{if(!await WorkspaceUI.leave())return;await api('bank-accounts/'+id);activeBank=id;await readDocuments({bankAccountId:id}).catch(()=>[]);BankAccounts.centralSelect(id);FinanceWorkbench.select('accounts',false);app.state.currentPage='bankAccounts';await load();};
  C.companyClosed=()=>{activeCompany=null;};
  C.openCompany=async id=>{if(!await WorkspaceUI.leave())return;await api('companies/'+id);activeCompany=id;app.state.currentPage='companies';await readDocuments({companyId:id}).catch(()=>[]);CompanyDocuments.centralSelect(id);await load();};
  async function load(draw = true) {
    const b = await api("bootstrap");
    if(C.actor?.id!==b.actor.id){C.hiddenUserId=null;globalThis.CenterForms?.clear();globalThis.AttachmentViewer?.close();globalThis.FinanceWorkbench?.reset();globalThis.CustomerUI?.reset();globalThis.VehicleUI?.reset();globalThis.PersonnelUI?.reset();globalThis.LedgerUI?.reset();globalThis.RegisterStore?.clear();globalThis.RegisterView?.clear();globalThis.FinancialTables?.clear();C.documents.clear();C.enrollment.clear();activeUser=activeCompany=activeBank=null;globalThis.CompanyDocuments?.centralSelect?.(null);globalThis.UserManagement?.centralSelect?.(null);}
    C.actor = b.actor;
    C.viewAs=b.viewAs||null;C.previewUncertain=false;
    C.trainingResetAvailable=b.trainingResetAvailable===true;
    C.resetTestDatabaseAvailable=b.resetTestDatabaseAvailable===true;
    C.csrf = b.csrfToken;
    watchSession(b.sessionExpiresAt);
    C.areas = b.areas;
    C.grants = b.grants;
    C.audit = b.audit;
    C.summary = b.summary;
    Object.assign(app.state, {
      users: b.users,
      roles: b.roles,
      companies: b.companies,
      departments: b.departments,
      bankAccounts: b.bankAccounts,
      bankReference: b.bankReference,
      bankAccountPurposes: b.bankAccountPurposes,
      bankAccountAudit: b.bankAccountAudit,
      companyDocumentAlertDays: b.companyDocumentAlertDays,
      currentUser: { id: b.actor.id },
    });
    C.ready = true;
    UserManagement.centralSelect(activeUser);
    if (draw) render();
    void globalThis.MyWorkUI?.checkCollectionNotice();
    if(draw&&globalThis.RecordLinks)void RecordLinks.openHash();
  }
  C.reload=load;
  C.emptyState = () => ({
    users: [],
    roles: [],
    companies: [],
    departments: [],
    tasks: [],
    notificationList: [],
    currentUser: null,
    currentPage: "dashboard",
    companyFilters: { query: "", status: "all", emirate: "all" },
  });
  C.loading = () => {
    document.getElementById("app").textContent =
      "Connecting to the central test backend…";
  };
  C.areaStore = {
    emirateId: (v) =>
      UaeAreaSeed.emirates.find((e) => e.id === v || e.legacy === v)?.id,
    canAdd: () =>
      C.actor?.roleId === "owner" ||
      C.actor?.permissions?.some((p) =>
        ["create_company", "edit_company", "manage_area_reference"].includes(p),
      ),
    local: () => C.areas.filter((a) => a.sourceId === "central-user"),
    getArea: (id) => C.areas.find((a) => a.id === id),
    find: (id, name) =>
      C.areas.find(
        (a) =>
          a.emirateId === id &&
          [a.ar, a.en, ...(a.aliases || [])].some(
            (v) => AreaReference.normalize(v) === AreaReference.normalize(name),
          ),
      ),
    list: (id, q = "") =>
      C.areas.filter(
        (a) =>
          a.emirateId === id &&
          [a.ar, a.en, ...(a.aliases || [])].some((v) =>
            AreaReference.normalize(v).includes(AreaReference.normalize(q)),
          ),
      ),
    selection: (value, id) => {
      const eid = C.areaStore.emirateId(value),
        e = UaeAreaSeed.emirates.find((e) => e.id === eid),
        a = C.areaStore.getArea(id);
      if (!e || (id && a?.emirateId !== eid)) throw Error("invalidSelection");
      return {
        emirate: e.legacy,
        emirateId: eid,
        areaId: id || null,
        region: a?.en || a?.ar || "",
      };
    },
    add: () => {
      throw Error("centralOnly");
    },
  };
  C.bankDocuments = (id) =>
    (C.documents.get("bankAccountId=" + id) || []).filter(d=>!d.withdrawn).map((d) => ({
      ...d,
      id: d.versionId,
      parentId: d.parentVersionId || null,
    }));
  function values(form, disabled = true) {
    return Object.fromEntries(
      [...form.elements]
        .filter(
          (e) =>
            e.name &&
            e.type !== "file" &&
            (disabled || !e.disabled) &&
            e.type !== "checkbox",
        )
        .map((e) => [e.name, e.value]),
    );
  }
  function idempotency(form, slot = "operation") {
    (form._centralKeySlots ||= new Set()).add(slot);
    return form.dataset[slot] || (form.dataset[slot] = crypto.randomUUID());
  }
  const readFile = (file) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1]);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  async function upload(owner, file, metadata, key) {
    if (!file || !file.name) return;
    const slots = [
      "tradeLicense",
      "establishmentCard",
      "labourCard",
      "photo",
      "idFront",
      "idBack",
      "passport",
      "contract",
      "driving",
    ];
    if (slots.includes(metadata.category) && !metadata.parentId) {
      const rows = C.documents.get(new URLSearchParams(owner).toString()) || [],
        previous = rows.filter((d) => d.category === metadata.category).at(-1);
      if (previous)
        metadata = {
          ...metadata,
          parentId: previous.id,
          parentVersionId: previous.versionId,
          relation: "version",
        };
    }
    return api(
      "documents",
      "POST",
      {
        ...owner,
        ...(owner.userId && C.enrollment.get(owner.userId)
          ? { enrollmentToken: C.enrollment.get(owner.userId) }
          : {}),
        category: "other",
        title: file.name,
        description: "",
        date: new Date().toISOString().slice(0, 10),
        relation: "related",
        ...metadata,
        name: file.name,
        mime: file.type,
        base64: await readFile(file),
      },
      key,
    );
  }
  async function readDocuments(owner) {
    const q = new URLSearchParams(owner).toString();
    if(C.documentOwnerKey!==q){C.documentHistory=false;C.documentOwnerKey=q;}
    const rows = await api("documents?" + q+(C.documentHistory?"&history=true":""));
    C.documents.set(q, rows);
    return rows;
  }
  function show(message) {
    C.notice = message;
    let node = document.getElementById("central-notice");
    if (!node) {
      node = document.createElement("p");
      node.id = "central-notice";
      node.className = "company-desc";
      node.setAttribute("role", "status");
      (
        document.querySelector(".main") || document.getElementById("app")
      ).prepend(node);
    }
    const drawer=document.querySelector('.cd-profile[open]');if(drawer&&node.parentElement!==drawer)drawer.prepend(node);
    node.textContent = message;
    C.bindUserReveal?.();
  }
  function error(e) {
    show(
      text("لم يُؤكَّد اكتمال العملية: ", "Operation not confirmed: ") +
        ({verificationUnavailable:text('حُفظ السجل، لكن تعذر تأكيد استرجاعه. أعد المحاولة دون إنشاء سجل جديد.','Record committed, but readback could not be confirmed. Retry without creating another record.'),invalidFields:text('راجع الحقول المحددة في النموذج.','Review the highlighted fields.'),duplicate:text('يوجد حساب مطابق؛ لم يتم إنشاء نسخة مكررة.','A matching account already exists; no duplicate was created.'),denied:text('لا تملك صلاحية تنفيذ هذه العملية.','You do not have permission for this operation.')}[e.message]||e.message),
    );
  }
  function panel(owner, host) {
    if (!host) return;
    if(owner.userId&&app.state.users.find(u=>u.id===owner.userId)?.employeeId){host.querySelector('.central-documents')?.remove();return;}
    if(owner.companyId&&!CompanyDocuments.canAction('files',owner.companyId))return;
    const q = new URLSearchParams(owner).toString(),
      rows = C.documents.get(q) || [];
    host.querySelector(".central-documents")?.remove();
    const section = document.createElement("section");
    section.className = "central-documents";
    const documentLabel = value => {
      if (!owner.companyId) return value;
      const labels = {
        original: text("أصل", "Original"), annex: text("ملحق", "Annex"),
        amendment: text("تعديل", "Amendment"), correspondence: text("مراسلات", "Correspondence"),
        other: text("أخرى", "Other"), pending: text("قيد الفحص", "Pending"),
        clean: text("سليم", "Clean"), rejected: text("مرفوض", "Rejected"),
      };
      if (CompanyDocuments.types.some(type => type.id === value)) return CompanyDocuments.text(value);
      return labels[value] ?? value;
    };
    section.innerHTML = `<h3>${text("المستندات المركزية وإصداراتها", "Central documents and versions")}</h3><p>${text("الإصدارات القديمة محفوظة. التنزيل متاح بعد اجتياز فحص الملفات.", "Previous versions are retained. Download requires a clean file scan.")}</p><div class="table-wrap"><table><tbody>${rows.map((d) => `<tr><td>${escape(d.title)}</td><td>${escape(documentLabel(d.category))}</td><td>v${d.version}</td><td>${escape(rows.find((p) => p.versionId === d.parentVersionId)?.title || "—")}</td><td>${escape(d.createdBy)}</td><td>${escape(d.createdAt)}</td><td>${escape(documentLabel(d.scanStatus))}</td><td><button type="button" class="ghost-btn" data-central-download="${d.versionId}" ${d.scanStatus === "clean" ? "" : "disabled"}>${text("تنزيل / عرض", "Download / view")}</button></td></tr>`).join("")}</tbody></table></div>`;
    if (
      owner.companyId && CompanyDocuments.canAction('manageFiles',owner.companyId) &&
      (CompanyDocuments.isEditing() || !CompanyDocuments.canAction('edit',owner.companyId))
    )
      section.innerHTML += `<form id="central-doc-form" data-company="${escape(owner.companyId)}"><div class="form-grid"><label>${text("المستند", "Document")}<input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx,.pptx" required /></label><label>${text("العنوان", "Title")}<input class="input" name="title" maxlength="200" required /></label><label>${text("الوصف", "Description")}<input class="input" name="description" maxlength="4000" /></label><label>${text("التاريخ", "Date")}<input class="input" name="date" type="date" required /></label><label>${text("التصنيف", "Category")}<select class="input" name="category">${["original", "annex", "amendment", "correspondence", "other", ...CompanyDocuments.types.map(type=>type.id)].map((c) => `<option value="${c}">${escape(documentLabel(c))}</option>`).join("")}</select></label><label>${text("المستند السابق", "Previous document")}<select class="input" name="parentId"><option value="">—</option>${rows.map((d) => `<option value="${d.versionId}">${escape(d.title)} v${d.version}</option>`).join("")}</select></label><label>${text("العلاقة", "Relationship")}<select class="input" name="relation"><option value="related">${text("مستند مرتبط", "Related document")}</option><option value="version">${text("إصدار جديد", "New version")}</option></select></label></div><button type="submit" class="secondary-btn">${text("حفظ المستند على الخادم", "Save document on server")}</button></form>`;
    host.append(section);
    globalThis.AttachmentViewer?.bindInputs(host);
    const bankCompany=app.state.bankAccounts.find(a=>a.id===owner.bankAccountId)?.companyId;
    const canRemove=!owner.userId&&(!owner.companyId||CompanyDocuments.isEditing()||!CompanyDocuments.canAction('edit',owner.companyId))&&(C.actor.roleId==='owner'||owner.companyId&&CompanyDocuments.canAction('manageFiles',owner.companyId)||owner.bankAccountId&&C.actor.companyBankPermissions?.some(g=>g.companyId===bankCompany&&g.permissions.includes('manage_documents')));
    AttachmentViewer.mountActions(section,{items:rows,history:!!C.documentHistory,canRemove,id:d=>d.versionId,findButton:d=>section.querySelector('[data-central-download="'+CSS.escape(d.versionId)+'"]'),remove:d=>api('documents/'+d.versionId+'/withdraw','POST',{reason:'Confirmed removal from current attachments; retain history'},crypto.randomUUID()),reload:async value=>{C.documentHistory=value;await readDocuments(owner);render();}});
  }
  C.bindUserReveal=()=>{document.querySelectorAll('[data-account-permissions]').forEach(b=>b.onclick=()=>{if(document.querySelector('#um-profile[data-central-busy]'))return;if(RecordProfile.confirmLeave(document.querySelector('#um-profile')))PermissionUI.open(b.dataset.accountPermissions);});if(!C.hiddenUserId||app.state.currentPage!=='users'||document.querySelector('#um-profile'))return;const host=document.getElementById('central-notice');if(!host||host.querySelector('[data-show-created-user]'))return;const button=document.createElement('button');button.type='button';button.className='ghost-btn';button.dataset.showCreatedUser='1';button.textContent=text('إظهار المستخدم الجديد','Show created user');button.onclick=()=>{const id=C.hiddenUserId;C.hiddenUserId=null;C.notice=text('تم إظهار المستخدم المحفوظ في السجل.','The saved user is now shown in the register.');UserManagement.reveal(id);};host.append(' ',button);};
  function userSaveError(e,committed){const messages={employeeLinkConfirmationRequired:text('أكد ربط الحساب بالموظف المحدد قبل الحفظ؛ لم يبدأ إنشاء حساب المصادقة.','Confirm linking this account to the selected employee before saving; authentication enrollment has not started.'),enrollmentIncomplete:text('أُنشئت المصادقة ولم يكتمل حفظ الملف؛ احتُفظ بطلب الاستكمال. أعد المحاولة بالمدخلات نفسها دون إنشاء نموذج آخر.','Authentication was created but the profile did not finish saving. Its recovery receipt is retained. Retry the same inputs without starting another form.'),enrollmentInputChanged:text('يوجد إنشاء قيد الاستكمال بمدخلات مختلفة. راجع طلب الإنشاء السابق قبل تغيير البيانات.','An enrollment is pending with different inputs. Review the original enrollment before changing data.'),authIdentityNeedsReview:text('البريد مرتبط بحساب مصادقة قائم لا يمكن ربطه تلقائياً بأمان. يلزم فحص مخوّل؛ لم يُحذف الحساب أو تتغير بياناته.','This email belongs to an existing authentication identity that cannot safely be linked automatically. Authorized review is required; it was not deleted or modified.'),enrollmentNeedsReview:text('تعذر التحقق من حالة إنشاء المصادقة. احتُفظ بطلب الاستكمال؛ أعد المحاولة أو استخدم مرجع المتابعة لدى المسؤول.','Authentication enrollment could not be verified. The recovery receipt is retained; retry or give the reference to the administrator.'),enrollmentIdentityMismatch:text('توقّف الاستكمال لاختلاف هوية المصادقة أو حالة تأكيد البريد؛ يلزم فحص مخوّل.','Recovery stopped because authentication identity or confirmation differs; authorized review is required.'),invalidUserCompany:text('يجب أن يشمل نطاق الحساب شركة توظيف الموظف.','Account scope must include the employee employment company.'),loginAlreadyLinked:text('هذا الموظف مرتبط بحساب قائم بالفعل؛ افتح حسابه من ملف الموظف.','This employee already has a login; open it from the employee profile.'),supervisionCycle:text('علاقة الإشراف في ملف الموظف تحتاج تصحيحاً قبل ربط حساب الدخول.','Employee supervision must be corrected before linking a login.'),authEnrollmentInvalid:text('لم تُرجع خدمة المصادقة تأكيداً صالحاً. احتُفظ بطلب الاستكمال للمراجعة الآمنة.','Authentication returned an invalid confirmation. The recovery receipt is retained for safe review.'),enrollmentNotConfigured:text('خدمة إنشاء حسابات المصادقة غير مهيأة على الخادم؛ لم يُنشأ المستخدم.','Server authentication enrollment is not configured; no user was created.'),providerUnavailable:text('خدمة المصادقة غير متاحة حالياً. المدخلات باقية؛ أعد المحاولة.','Authentication service is temporarily unavailable. Inputs remain; retry.'),authRejected:text('رفضت خدمة المصادقة طلب إنشاء الحساب. راجع البريد ومتطلبات كلمة المرور أو إعداد الخدمة.','Authentication service rejected enrollment. Check email, password requirements or service configuration.'),weak:text('كلمة المرور لا تستوفي المتطلبات الموضحة.','Password does not meet the displayed requirements.'),mismatch:text('كلمتا المرور غير متطابقتين.','Passwords do not match.'),invalid:text('راجع الحقول المحددة.','Review the highlighted fields.'),duplicate:text('اسم المستخدم أو البريد مستخدم بالفعل؛ لم يُنشأ حساب آخر.','Username or email already exists; another account was not created.'),denied:text('لا تملك صلاحية إنشاء هذا المستخدم أو تعيينه لهذا النطاق.','You lack permission to create or assign this user in this scope.'),createdInputChanged:text('أُنشئ السجل بالقيم السابقة. أعد القيم السابقة لتأكيد استرجاعه، أو افتح سجله من القائمة لمراجعة التغييرات اللاحقة.','The original values were committed. Restore them to confirm readback, or open the record from the list to review later edits.'),verificationUnavailable:text('تعذر تأكيد استرجاع المستخدم؛ أعد المحاولة دون إنشاء نموذج جديد.','User readback could not be confirmed; retry without creating a new form.'),invalidId:text('راجع صيغة الهوية.','Check the identity format.'),cycle:text('المسؤول المباشر غير صالح أو يسبب حلقة في الهيكل الإداري.','Manager is invalid or creates a reporting cycle.'),departmentCompany:text('اختر إدارة تتبع شركة مرتبطة بالمستخدم.','Choose a department belonging to an assigned company.')};return (committed?text('حُفظ سجل المستخدم؛ لم تكتمل الخطوة التالية. ','User record was committed; a following step is incomplete. '):'')+(messages[e.message]||text('تعذر إكمال الحفظ بسبب استجابة الخادم أو خدمة المصادقة. المدخلات باقية؛ أعد المحاولة.','Server or authentication service could not complete the save. Inputs remain; retry.'))+(e.reference?' · '+text('مرجع المتابعة: ','Reference: ')+e.reference:'');}
  C.bind = () => {
    document.querySelector(".demo-box")?.remove();
    const note = text(
      "وضع مركزي تجريبي: الحفظ عبر الخادم فقط، دون نقل بيانات المتصفح. المستندات قيد الفحص لا تُعرض قبل اعتمادها. خدمات الاستعادة والإرسال والمهام المركزية غير مفعلة في هذه المرحلة.",
      "Central test mode: server-confirmed saves only; browser data is not imported. Quarantined documents cannot be downloaded. Recovery, sending services and central tasks are not enabled in this phase.",
    );
    document
      .querySelectorAll(
        ".bk-page > .company-desc,.company-document-note > .company-desc,.um-page > .company-desc,.cd-profile > .company-desc,.area-reference > .company-desc",
      )
      .forEach((n) => (n.textContent = note));
    if (C.actor) {
      let banner = document.getElementById("central-mode");
      if (!banner) {
        banner = document.createElement("p");
        banner.id = "central-mode";
        banner.className = "company-desc";
        document.querySelector(".main")?.prepend(banner);
      }
      banner.textContent = note;
    }
    if (C.notice) show(C.notice);
    C.bindUserReveal();
    document.querySelectorAll('[data-action="quick-task"]').forEach((b) => {
      b.disabled = true;
      b.title = note;
    });
    document
      .querySelector("#bk-doc-form button[type=submit]")
      ?.replaceChildren(
        document.createTextNode(
          text("حفظ المستندات على الخادم", "Save documents on server"),
        ),
      );
    const userSections = document.querySelectorAll(".um-page > section[data-audit-panel]");
    if (userSections.length) {
      const auditSection = userSections[userSections.length - 1];
      auditSection.querySelector("h2").textContent = text(
        "سجل تدقيق الخادم",
        "Server audit trail",
      );
      const p = auditSection.querySelector("p");
      if (p)
        p.textContent = text(
          "محفوظ في قاعدة البيانات؛ المالك يرى سجل المجموعة والآخرون عملياتهم فقط.",
          "Stored in the database; owner sees group events, others see their own actions.",
        );
    }
    if (activeBank)
      panel(
        { bankAccountId: activeBank },
        document.querySelector(".bk-documents"),
      );
    if (activeCompany)
      panel(
        { companyId: activeCompany },
        document.querySelector(".cd-profile"),
      );
    if (activeUser)
      panel({ userId: activeUser }, document.querySelector(".um-editor"));
  };
  function unlockProfile(form){for(const input of form._centralLockedFields||[])if(input.isConnected)input.disabled=false;delete form._centralLockedFields;}
  async function saveForm(form) {
    const fd = new FormData(form),
      kind = form.id;
    C.notice = "";
    let savedMessage="";
    document.getElementById("central-notice")?.remove();
    const stamp = JSON.stringify(
      [...fd]
        .filter(
          ([k]) => !["password", "demoPassword", "demoConfirm"].includes(k),
        )
        .map(([k, v]) => [
          k,
          typeof v === "string" ? v : [v.name, v.size, v.lastModified],
        ]),
    );
    if (form._centralStamp !== stamp) {
      // Reset only keys owned by this adapter. Preserve revision, edit baseline, owner IDs and validation context.
      for (const k of form._centralKeySlots || []) delete form.dataset[k];
      form._centralKeySlots = new Set();
      form._centralStamp = stamp;
    }
    if (kind === "login-form") {
      await api("login", "POST", {
        username: fd.get("username"),
        password: fd.get("password"),
      });
      await load();
      return;
    }
    if(kind==='um-company-rights'){await api('users/'+form.dataset.user+'/company-permissions','PATCH',{revision:Number(form.dataset.revision),...values(form,false)},idempotency(form));await load();show(text('تم حفظ صلاحيات الشركات.','Company permissions saved.'));return;}
    if (kind === "company-form" || kind === "cd-profile-form") {
      const data = values(form,false);
      if(kind==='cd-profile-form'){if(!CompanyDocuments.isEditing())throw Error('denied');const original=new Map(JSON.parse(form.dataset.original||'[]'));for(const key of Object.keys(data))if(original.get(key)===data[key])delete data[key];delete data.status;}
      delete data["baseRole"];
      const old =
        kind === "cd-profile-form" ? activeCompany : form.dataset.savedId;
      const row = app.state.companies.find((c) => c.id === old);
      if (row) data.revision = kind==='cd-profile-form'?Number(form.dataset.companyRevision):row.revision;
      if(kind==='company-form'||form.dataset.locationDirty==='true')Object.assign(data,C.areaStore.selection(form.elements.emirate.value,form.elements.areaId.value));
      else for(const key of ['emirate','emirateId','areaId','region'])delete data[key];
      const logo = fd.get("logo");
      if (logo?.name) {
        if (
          logo.size > 512000 ||
          !["image/png", "image/jpeg", "image/webp"].includes(logo.type)
        )
          throw Error("Raster logo limit: 500 KB");
        data.logo = "data:" + logo.type + ";base64," + (await readFile(logo));
      }
      const submittedProfile=kind==='cd-profile-form'?JSON.parse(RecordProfile.snapshot(form)):null;
      if(submittedProfile){form._centralLockedFields=[...form.closest('.record-drawer').querySelectorAll('form input,form select,form textarea,form button')].filter(input=>!input.disabled);for(const input of form._centralLockedFields)input.disabled=true;}
      const result = await api(
        "companies" + (old ? "/" + old : ""),
        old ? "PATCH" : "POST",
        data,
        idempotency(form),
      );
      form.dataset.savedId = result.id;
      if(submittedProfile){form.dataset.companyRevision=String(data.revision+1);const baseline=new Map(JSON.parse(form.dataset.original||'[]'));for(const [key,value]of submittedProfile)if(form.elements.namedItem(key)?.type!=='file')baseline.set(key,value);form.dataset.original=JSON.stringify([...baseline]);}
      const created=kind==='company-form';
      // The POST is committed. Never leave a creation form available for a follow-up retry.
      if(created){
        app.state.companyFormOpen=false;
        activeCompany=null;
        CompanyDocuments.centralSelect(null);
        form.inert=true;
      }
      let uploadFailed=false;
      try {
        if(!created)await load(false);
        if(!created || (result.canManageFiles && CompanyDocuments.canAction('createFiles'))){
          for (const category of [
            "tradeLicense",
            "establishmentCard",
            "labourCard",
          ]) {
            const file = fd.get("cd-file-" + category);
            if (file?.name)
              await upload(
                { companyId: result.id },
                file,
                { category },
                idempotency(form, "file" + category),
              );
          }
          for (const [i, file] of fd.getAll("documents").entries())
            if (file.name)
              await upload(
                { companyId: result.id },
                file,
                {},
                idempotency(form, "genericFile" + i),
              );
        }
      } catch(err) {
        if(!created)throw err;
        uploadFailed=true;
      }
      try {
        if(!created){
          activeCompany=result.id;
          CompanyDocuments.centralSelect(activeCompany);
          if(CompanyDocuments.canAction('files',activeCompany))await readDocuments({companyId:activeCompany});
        }
        await load(false);
        const companyGrid=RegisterStore.get('companies',['arabicName','englishName','tradeLicenseNumber','emirate','expiryDate','licenseStatus','status']);
        const visible=await companyGrid.refresh(created && !result.canRead ? undefined : result.id);
        if(!visible)throw Error('verificationUnavailable');
        if(!visible.match)savedMessage=text('حُفظت الشركة على الخادم؛ السجل خارج البحث أو الفلاتر الحالية.','Company saved on the server; it is outside the current search or filters.');
      } catch(err) {
        if(!created)throw err;
        savedMessage=text('تم إنشاء الشركة. تعذر تحديث السجل. حدّث الصفحة دون إعادة الإنشاء.','Company created. The register could not refresh. Reload without creating it again.');
      }
      if(created && !result.canRead)savedMessage=text('تم إنشاء الشركة بنجاح. لن تظهر في سجلك حتى تُمنح صلاحية عرضها.','Company created successfully. It will appear in your register once you are granted access to view it.');
      if(uploadFailed)savedMessage=text('تم إنشاء الشركة. تعذر تأكيد رفع جميع المرفقات. راجع مستندات الشركة قبل رفع الملفات الناقصة. لا تُعد إنشاء الشركة.','Company created. Some uploads could not be confirmed. Check the company documents before uploading missing files. Do not create the company again.');
      render();
    } else if (kind === "bk-account-form") {
      const data = values(form),
        old = form.dataset.savedId || form.dataset.bankId || null,
        row = app.state.bankAccounts.find((b) => b.id === old) || (old ? await api("bank-accounts/"+old) : null);
      if(row&&row.openingBalance===undefined)delete data.openingBalance;
      if (row) data.revision = form.dataset.bankRevision ? Number(form.dataset.bankRevision) : row.revision;
      data.licenseId =
        row && row.companyId === data.companyId
          ? row.licenseId
          : app.state.companies.find((c) => c.id === data.companyId)
              ?.licenseId || null;
      const result = await api(
        "bank-accounts" + (old ? "/" + old : ""),
        old ? "PATCH" : "POST",
        data,
        idempotency(form),
      );
      // Preserve the committed identity before readback: a failed refresh must never create a duplicate.
      form.dataset.savedId = result.id;
      form.dataset.bankRevision = String(data.revision===undefined?1:data.revision+1);
      if(!old&&result.canRead===false){
        activeBank=null;
        BankAccounts.centralSelect(null);
        render();
        show(text('تم إنشاء الحساب. صلاحيتك لا تشمل عرضه.','Account created. Your permissions exclude viewing it.'));
        return;
      }
      const persisted = await api("bank-accounts/" + result.id);
      if (persisted.id !== result.id) throw Error("verificationUnavailable");
      await load(false);
      if (!app.state.bankAccounts.some(b => b.id === result.id))
        throw Error("verificationUnavailable");
      const bankGrid=RegisterStore.get('banks',['companyName','bankName','accountName','accountNumber','iban','status','purposeName']);
      const visible=await bankGrid.refresh(result.id);
      if(!visible)throw Error('verificationUnavailable');
      activeBank = null;
      BankAccounts.centralSelect(null);
      globalThis.DashboardUI?.invalidate();render();
      if(!visible.match)savedMessage=text('حُفظ الحساب على الخادم؛ السجل خارج البحث أو الفلاتر الحالية.','Account saved on the server; it is outside the current search or filters.');
    } else if (kind === "um-profile") {
      const data = values(form, false);
      data.companyIds = form.elements.companyIds.disabled
        ? undefined
        : fd.getAll("companyIds");
      data.departmentIds = form.elements.departmentIds.disabled
        ? undefined
        : fd.getAll("departmentIds");
      const old=form.dataset.userId||null;
      if(old)data.revision=Number(form.dataset.userRevision||app.state.users.find(u=>u.id===old)?.revision);
      else{if(fd.get('demoPassword')!==fd.get('demoConfirm'))throw Error('mismatch');data.password=fd.get('demoPassword');}
      delete data.demoPassword;delete data.demoConfirm;if(!old&&form.dataset.sourceEmployeeId){data.sourceEmployeeId=form.dataset.sourceEmployeeId;data.confirmEmployeeLink=form.dataset.linkEmployeeOnSave==='true'||!!form.querySelector('[data-confirm-employee-link]')?.checked;if(!data.confirmEmployeeLink)throw Object.assign(Error('employeeLinkConfirmationRequired'),{fields:{confirmEmployeeLink:'employeeLinkConfirmationRequired'}});}
      const payload=JSON.stringify(data);
      if(form._userResult&&form._userPayload!==payload)throw Error('createdInputChanged');
      const r=form._userResult||await api('users'+(old?'/'+old:''),old?'PATCH':'POST',data,idempotency(form));
      form._userResult=r;form._userPayload=payload;form.dataset.savedId=r.id;
      if(r.enrollmentUploadToken)C.enrollment.set(r.id,r.enrollmentUploadToken);
      await load(false);
      const verified=app.state.users.find(u=>u.id===r.id);
      if(!verified||data.username!==undefined&&verified.username.toLowerCase()!==data.username.toLowerCase()||data.email!==undefined&&verified.email?.toLowerCase()!==data.email.toLowerCase()||!old&&verified.roleId!==(data.baseRole||'employee'))throw Error('verificationUnavailable');
      if(data.sourceEmployeeId){
        const employee=await api('personnel/employees/'+data.sourceEmployeeId);
        if(employee.userId!==r.id)throw Error('verificationUnavailable');
      }
      for(const key of ['companyIds','departmentIds'])if(data[key]&&JSON.stringify([...data[key]].sort())!==JSON.stringify([...(verified[key]||[])].sort()))throw Error('verificationUnavailable');
      for(const slot of ['photo','idFront','idBack','passport','contract','driving']){const file=fd.get('file-'+slot);if(file?.name)await upload({userId:r.id},file,{category:slot},idempotency(form,'file'+slot));}
      if(old)await readDocuments({userId:r.id}).catch(()=>[]);
      activeUser=old?r.id:null;UserManagement.centralSelect(activeUser);await load(false);if(!old)UserManagement.reveal(r.id);else render();
      savedMessage=text('تم حفظ المستخدم والتحقق من سجله: ','Saved and verified user: ')+verified.username;
      if(!old&&!UserManagement.visible(r.id)){C.hiddenUserId=r.id;savedMessage+=text(' — لا يظهر بسبب البحث أو فلاتر الأعمدة الحالية.',' — outside the current search or column filters.');}
      if(!old){C.hiddenUserId=UserManagement.visible(r.id)?null:r.id;show(savedMessage);C.bindUserReveal();}
    } else if (kind === "um-grant") {
      const scope = String(fd.get("scope"));
      await api(
        "users/" + activeUser + "/grants",
        "POST",
        {
          action: fd.get("action"),
          scope: {
            type: scope,
            id: scope === "group" ? "" : fd.get("scopeId"),
          },
          delegable: fd.get("delegable") === "on",
        },
        idempotency(form),
      );
      await load();
    } else if (kind === "bk-doc-form") {
      const files = [...form.querySelector("input[type=file]").files];
      if (!files.length) throw Error("required");
      for (const [i, file] of files.entries()) {
        const parent = fd.get("parentId-" + i),
          all = C.documents.get("bankAccountId=" + activeBank) || [],
          original = all.find((d) => d.versionId === parent);
        await upload(
          { bankAccountId: activeBank },
          file,
          {
            category: fd.get("category-" + i),
            title: fd.get("title-" + i),
            description: fd.get("description-" + i) || "",
            date: fd.get("date-" + i),
            parentId: original?.id || null,
            parentVersionId: original?.versionId || null,
            relation: fd.get("relation-" + i),
          },
          idempotency(form, "doc" + i),
        );
      }
      await readDocuments({ bankAccountId: activeBank });
      BankAccounts.centralSelect(activeBank);
      await load();
    } else if (kind === "central-doc-form") {
      const owner = { companyId: form.dataset.company },
        rows = C.documents.get(new URLSearchParams(owner).toString()) || [],
        parent = rows.find((d) => d.versionId === fd.get("parentId"));
      await upload(
        owner,
        fd.get("file"),
        {
          title: fd.get("title"),
          description: fd.get("description") || "",
          date: fd.get("date"),
          category: fd.get("category"),
          relation: fd.get("relation"),
          parentId: parent?.id || null,
          parentVersionId: parent?.versionId || null,
        },
        idempotency(form),
      );
      await readDocuments(owner);
      await load();
    } else if (kind === "cd-thresholds") {
      await api(
        "settings/alerts",
        "PATCH",
        { days: fd.get("days") },
        idempotency(form),
      );
      await load();
    }
    show(
      savedMessage || text(
        "تم الحفظ والتحقق على قاعدة بيانات الخادم.",
        "Saved and verified by the server database.",
      ),
    );
  }
  const forms = new Set([
    "login-form",
    "um-company-rights",
    "company-form",
    "cd-profile-form",
    "bk-account-form",
    "um-profile",
    "um-grant",
    "bk-doc-form",
    "central-doc-form",
    "cd-thresholds",
  ]);
  document.addEventListener(
    "input",
    () => {
      C.notice = "";
      document.getElementById("central-notice")?.remove();
    },
    true,
  );
  document.addEventListener(
    "submit",
    async (event) => {
      if (!forms.has(event.target.id)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const form = event.target,
        button = form.querySelector("[type=submit]");
      if (form.dataset.centralBusy || (form.id==='company-form' && form.dataset.savedId)) return;
      C.notice='';document.getElementById('central-notice')?.remove();
      if(globalThis.FormValidation && !FormValidation.validate(form))return;
      form.dataset.centralBusy = "1";
      const userForm=form.id==='um-profile',buttonText=button?.textContent;
      if(userForm){form.inert=true;form.setAttribute('aria-busy','true');const progress=form.querySelector('[data-user-save-status]');progress.setAttribute('role','status');progress.textContent=text('جارٍ الحفظ…','Saving…');if(button)button.textContent=text('جارٍ الحفظ…','Saving…');}
      if (button) button.disabled = true;
      try {
        await saveForm(form);
      } catch (e) {
        if(userForm){form.inert=false;form.removeAttribute('aria-busy');}
        unlockProfile(form);
        globalThis.FormValidation?.fromError(form,e);
        if(form.id==='um-profile'){const message=userSaveError(e,!!form.dataset.savedId);const status=form.querySelector('[data-user-save-status]');if(status){status.textContent=message;status.setAttribute('role','alert');if(!form.querySelector('[aria-invalid]'))status.scrollIntoView({block:'center'});}show(message);return;}
        if (form.dataset.savedId)
          show(
            text(
              "حُفظ سجل البيانات، لكن العملية التالية لم تكتمل؛ أعد المحاولة دون إنشاء سجل مكرر: ",
              "The record was committed, but a following step failed; retry without creating another record: ",
            ) + e.message,
          );
        else error(e);
      } finally {
        unlockProfile(form);
        delete form.dataset.centralBusy;
        if(userForm){form.inert=false;form.removeAttribute('aria-busy');if(button?.isConnected)button.textContent=buttonText;}
        if (button?.isConnected) button.disabled = false;
      }
    },
    true,
  );
  document.addEventListener(
    "click",
    async (event) => {
      const b = event.target.closest("button");
      if (!b) return;
      if(document.querySelector('#um-profile[data-central-busy]')&&(b.dataset.page||b.dataset.ws||['new','close'].includes(b.dataset.um)||b.dataset.action==='logout')){event.preventDefault();event.stopImmediatePropagation();return;}
      const action = b.dataset.action,
        bk = b.dataset.bk,
        um = b.dataset.um,
        cd = b.dataset.cd;
      if(action==='logout'&&!CompanyDocuments.leave()){event.preventDefault();event.stopImmediatePropagation();return;}
      if(["new","close","open"].includes(bk)&&!BankAccounts.leave()){event.preventDefault();event.stopImmediatePropagation();return;}
      if(cd==="edit"&&C.companyStatusBusy){event.preventDefault();event.stopImmediatePropagation();return;}
      if (bk === "new") activeBank = null;
      if (bk === "close") activeBank = null;
      if(cd==='close'){if(!CompanyDocuments.leave()){event.preventDefault();event.stopImmediatePropagation();return;}CompanyDocuments.cancelEdit(false);activeCompany=null;}
      if (
        action === "open-company-form" ||
        bk === "new" ||
        bk === "close" ||
        um === "close" ||
        cd === "close"
      ) {
        C.notice = "";
        document.getElementById("central-notice")?.remove();
      }
      const special =
        action === "logout" ||
        action === "toggle-company-status" ||
        bk === "open" ||
        bk === "toggle" ||
        um === "profile" ||
        cd === "profile" ||
        um === "status" ||
        um === "revoke" ||
        um === "reset" ||
        bk === "reference" ||
        b.dataset.centralDownload ||
        /^(cd-)?area-save$/.test(b.id) ||
        b.id.endsWith("area-save") ||
        bk === "view-doc" ||
        bk === "download";
      if (!special) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      b.disabled = true;
      try {
        if (action === "logout") {
          await api("logout", "POST", {});
          FinanceWorkbench.reset();globalThis.CustomerUI?.reset();globalThis.VehicleUI?.reset();globalThis.PersonnelUI?.reset();
          globalThis.CenterForms?.clear();
          C.actor = null;
          C.viewAs=null;
          C.csrf = "";
          void globalThis.MyWorkUI?.checkCollectionNotice();
          globalThis.RegisterStore?.clear();globalThis.RegisterView?.clear();globalThis.FinancialTables?.clear();
          C.documents.clear();C.documentOwnerKey=null;C.documentHistory=false;
          globalThis.AttachmentViewer?.close();
          C.enrollment.clear();
          activeBank = activeCompany = activeUser = null;
          BankAccounts.logout();
          CompanyDocuments.logout();
          UserManagement.logout();
          AuthFlows.logout();
          app.state = C.emptyState();
          render();
        } else if (action === "toggle-company-status") {
          if(C.companyStatusBusy)return;
          const r=app.state.companies.find(c=>c.id===b.dataset.companyId)||await api('companies/'+b.dataset.companyId);
          const nextStatus=b.dataset.nextStatus||(r.status==='Active'?'Inactive':'Active');
          if(!confirm(text('تأكيد ','Confirm ')+localeText(nextStatus==='Active'?'enable':'disable')+text(' الشركة: ',' company: ')+(getLocale()==='ar'?(r.arabicName||r.englishName):(r.englishName||r.arabicName))))return;
          C.companyStatusBusy=true;const page=app.state.currentPage,status=nextStatus;let committed=false;
          try{await api('companies/'+r.id,'PATCH',{revision:r.revision,status});committed=true;const verified=await api('companies/'+r.id);if(verified.status!==status)throw Error('verificationUnavailable');Object.assign(app.state.companies.find(c=>c.id===r.id)||r,verified);const grid=RegisterStore.get('companies');for(const item of grid.rows)if(item.id===r.id)Object.assign(item,verified);globalThis.DashboardUI?.invalidate();await grid.refresh(r.id,false);show(text('تم حفظ حالة الشركة والتحقق منها.','Company status saved and verified.'));}
          catch(e){if(committed)throw Error(text('حُفظ طلب الحالة، لكن تعذر التحقق من استرجاعها. حدّث السجل قبل المحاولة مجدداً.','Status committed, but readback could not be verified. Refresh before retrying.'));throw e;}finally{C.companyStatusBusy=false;if(app.state.currentPage===page&&!RecordProfile.dirty(document.getElementById('cd-profile-form')))render();}
        } else if (bk === "toggle") {
          const row=await api('bank-accounts/'+b.dataset.id);
          if(!confirm(text('تأكيد تغيير حالة الحساب: ','Confirm account status change: ')+row.accountName))return;
          await api('bank-accounts/'+row.id,'PATCH',{revision:row.revision,status:row.status==='Active'?'Inactive':'Active'});
          await load(false);await RegisterStore.get('banks').refresh(row.id);render();
          show(text('تم حفظ حالة الحساب والتحقق منها.','Account status saved and verified.'));
        } else if (bk === "open") {
          activeBank = b.dataset.id;
          await readDocuments({ bankAccountId: activeBank }).catch(() => []);
          BankAccounts.centralSelect(activeBank);
          await load();
        } else if (cd === "profile") {
          activeCompany = b.dataset.company;
          if(CompanyDocuments.canAction('files',activeCompany))await readDocuments({ companyId: activeCompany }).catch(() => []);
          CompanyDocuments.centralSelect(activeCompany);
          await load();
        } else if (um === "profile") {
          activeUser = b.dataset.id;
          await readDocuments({ userId: activeUser }).catch(() => []);
          await load();
        } else if (um === "status") {
          const r = app.state.users.find((u) => u.id === b.dataset.id);
          await api("users/" + r.id, "PATCH", {
            revision: r.revision,
            status: r.status === "Active" ? "Disabled" : "Active",
          });
          await load();
        } else if (um === "revoke") {
          await api("users/" + activeUser + "/revoke", "POST", {
            grantId: b.dataset.grant,
          });
          await load();
        } else if (um === "reset") {
          show(
            text(
              "خدمة إعادة التعيين غير مفعلة؛ لم يُرسل طلب أو تُغيّر كلمة مرور.",
              "Reset is not configured; no request was sent and no password changed.",
            ),
          );
        } else if (bk === "reference") {
          const kind = document.getElementById("bk-ref-kind").value,
            r = await api("references/" + kind, "POST", {
              ar: document.getElementById("bk-ref-ar").value,
              en: document.getElementById("bk-ref-en").value,
            });
          await load(false);
          const select = document.getElementById(
            kind === "bank" ? "bk-bankId" : "bk-purposeId",
          );
          if(select){if(![...select.options].some(o=>o.value===r.id))select.add(new Option(getLocale() === "ar" ? r.ar : r.en, r.id));select.value=r.id;}else render();
          show(text("حُفظ المرجع على الخادم.", "Reference saved on server."));
        } else if (b.id.endsWith("area-save")) {
          const prefix = b.id.slice(0, -"area-save".length),
            form = b.closest("form"),
            r = await api("areas", "POST", {
              emirateId: C.areaStore.emirateId(form.elements.emirate.value),
              ar: document.getElementById(prefix + "area-name-ar").value,
              en: document.getElementById(prefix + "area-name-en").value,
            });
          await load(false);
          const a = C.areaStore.getArea(r.id),
            select = form.elements.areaId;
          if (![...select.options].some((o) => o.value === r.id))
            select.add(new Option(a.en || a.ar, r.id));
          select.value = r.id;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          document.getElementById(prefix + "area-new").hidden = true;
          show(
            text(
              "حُفظت المنطقة مركزياً واختيرت.",
              "Area saved centrally and selected.",
            ),
          );
        } else {
          let versionId = b.dataset.centralDownload || b.dataset.doc;
          const r = await fetch(
            "/api/documents/" + encodeURIComponent(versionId) + "/file",
            { credentials: "same-origin" },
          );
          if (!r.ok) throw Error((await r.json()).error);
          const blob=await r.blob();let name='document';try{const encoded=r.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''(.+)$/i)?.[1];if(encoded)name=decodeURIComponent(encoded);}catch{}await AttachmentViewer.show([{name,load:async()=>blob}]);
        }
      } catch (e) {
        error(e);
      } finally {
        if (b.isConnected) b.disabled = false;
      }
    },
    true,
  );
  document.addEventListener("DOMContentLoaded", async () => {
    try {
      await load();
    } catch (e) {
      C.ready = true;
      if(["viewAsExpired","viewAsInvalid","viewAsSessionMismatch","viewAsUnavailable"].includes(e.message)){await ViewAsUI.recover();return;}
      if (e.message === "loginRequired") {
        C.actor = null;
        render();
      } else {
        C.loading();
        document.getElementById("app").textContent =
          "Central backend unavailable. Reload to retry; browser data was not read or overwritten.";
      }
    }
  });
})();
