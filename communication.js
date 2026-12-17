(function (root) {
  "use strict";
  const t = (ar, en) => (getLocale() === "ar" ? ar : en),
    e = WorkspaceUI.esc,
    $ = (id) => document.getElementById("wa-" + id);
  const title = () => t("مركز التواصل", "Communication center");
  const enabled = () =>
    (root.AB_CONFIG?.communicationSandbox ||
      root.AB_CONFIG?.communicationLive) &&
    !ABCentral.viewAs &&
    (CustomerUI.canEnter() || ABCentral.actor?.roleId?.startsWith("security:"));
  let actor,
    timer,
    rows = [],
    owner = false,
    selected = "",
    sequence = 0,
    seen = new Map(),
    initialized = false,
    alerts = false;
  function reset() {
    clearInterval(timer);
    actor = null;
    rows = [];
    selected = "";
    owner = false;
    alerts = false;
    sequence++;
    initialized = false;
    seen.clear();
  }
  const api = (path = "", body) =>
    ABCentral.api(
      "communication" + path,
      body ? "POST" : "GET",
      body,
      body ? crypto.randomUUID() : undefined,
    );
  const labels = {
    all: ["الكل", "All"],
    incoming: ["الوارد", "Inbox"],
    outgoing: ["الصادر", "Sent"],
    fresh: ["جديدة", "New"],
    unread: ["غير مقروءة", "Unread"],
    reply: ["تحتاج رداً", "Needs reply"],
    customer: ["العميل", "Customer"],
    phone: ["تطبيق الهاتف", "Phone app"],
    automation: ["قالب تجريبي", "Template simulation"],
    erp: ["النظام", "ERP"],
    sent: ["مرسلة", "Sent"],
    delivered: ["مستلمة", "Delivered"],
    read: ["مقروءة", "Read"],
    dead: ["تحتاج مراجعة", "Review required"],
    ready: ["في الطابور", "Queued"],
    working: ["قيد المعالجة", "Processing"],
    dispatching: ["قيد الإرسال", "Sending"],
    uncertain: ["بانتظار تأكيد من واتساب", "Awaiting confirmation"],
    failed: ["فشل الإرسال", "Failed"],
  };
  const label = (k) => t(...labels[k]);
  const btn = (id, text) =>
    `<button type="button" class="secondary-btn" id="wa-${id}">${text}</button>`;
  const canSetup = () =>
    root.ABCentral?.enabled &&
    ABCentral.actor?.roleId === "owner" &&
    !ABCentral.viewAs &&
    !ABCentral.previewUncertain;
  const visible = () => canSetup() || enabled();
  const sections = {
    number: ["إعداد الرقم", "Number setup"],
    operations: ["الرسائل التلقائية", "Automatic messages"],
    template: [
      "القوالب واللغات والموافقات",
      "Templates, languages & approvals",
    ],
    budget: ["حدود التكلفة", "Spending limits"],
  };
  const services = {
    invoice: ["إصدار فاتورة", "Invoice"],
    registration: ["تجديد التسجيل", "Registration renewal"],
    insurance: ["انتهاء التأمين", "Insurance expiry"],
    missing_documents: ["مستندات ناقصة", "Missing documents"],
    order_status: ["حالة الطلب", "Order status"],
    appointment: ["موعد خدمة", "Service appointment"],
  };
  const opLabels = {
    invoice_issued: ["عند إصدار الفاتورة", "When an invoice is issued"],
    invoice_due: ["إشعار أول الشهر", "Monthly notice"],
    weekly: ["متابعة المستحقات غير المسددة", "Outstanding invoice review"],
    payment_received: [
      "تأكيد الدفعة وسند القبض",
      "Payment confirmation & receipt",
    ],
    ownership: ["ملكية المركبة", "Vehicle registration"],
    residence: ["الإقامة", "Residence permit"],
    passport: ["جواز السفر", "Passport"],
    emiratesId: ["الهوية الإماراتية", "Emirates ID"],
    routeReplies: ["توجيه ردود التحصيل", "Route collection replies"],
  };
  function operationsPanel(ops, active) {
    if (!ops) return "";
    const { rules: r, items, copies, review, scheduled, companies } = ops;
    const checked = (flag) => (flag ? "checked" : "");
    const label = (key) => t(...opLabels[key]);
    const toggle = (key, desc = "") =>
      `<label class="wa-option"><input type="checkbox" name="${key}" ${checked(r[key])}><span>${label(key)}${desc ? `<small>${desc}</small>` : ""}</span></label>`;
    const tabs = {
      schedule: t("المواعيد", "Schedule"),
      types: t("الفواتير وسندات القبض", "Invoices & receipts"),
      texts: t("اعتماد النصوص", "Text approvals"),
      review:
        t("المراجعة اليدوية", "Manual review") + " (" + review.length + ")",
    };
    const col = (it, k) =>
      `<input type="checkbox" aria-label="${e(t(it.ar, it.en))} · ${k === "invoice" ? t("الفاتورة", "Invoice") : t("السند", "Receipt")}" name="${k}-${it.id}" ${it[k] ? checked(r.items[it.id]?.[k]) : "disabled"}>`;
    const name = (id) => {
      const co = companies.find((v) => v.id === id);
      return co ? e(t(co.ar, co.en) || co.en || co.ar || "") : "";
    };
    return `<div class="wa-master"><label class="wa-option"><input type="checkbox" name="enabled" ${checked(r.enabled)}><span>${t("تشغيل الجدولة", "Enable schedules")}</span></label><small>${t("تُطبّق القواعد بعد الحفظ. لا يمكن تشغيل قناة الإرسال من هنا.", "Rules apply after saving. This does not activate the channel.")}</small></div>
    <div class="wa-sub">${Object.entries(tabs)
      .map(
        ([key, title]) =>
          `<button type="button" data-op="${key}" aria-pressed="${key === active}">${title}</button>`,
      )
      .join("")}</div>
    <section data-panel="schedule" ${active === "schedule" ? "" : "hidden"}>
    <div class="wa-columns"><div><h3>${t("الفواتير والتحصيل", "Invoices & collections")}</h3>
    ${toggle("invoice_issued", t("بعد تسجيل الإصدار المعتمد، دون الفواتير السابقة.", "After posting, excluding earlier invoices."))}
    ${toggle("invoice_due", t("رسالة عامة واحدة لكل عميل في كل شركة، دون مرفقات، لفواتير الشهر غير المسددة فقط.", "One notice per customer per company for open invoices due this month. No attachments."))}
    ${toggle("payment_received", t("رسالة واحدة بعد الاعتماد، دون مبالغ في النص.", "One message after clearance. No amounts in the text."))}
    ${toggle("weekly", t("تذكير داخلي فقط حتى السداد. لا يُرسل طلب تحصيل عبر واتساب.", "Internal only until settled. No WhatsApp debt requests."))}
    <label class="wa-interval">${t("تكرار المتابعة كل", "Review every")}<input type="number" name="interval" min="1" max="90" required value="${r.interval}">${t("أيام", "days")}</label>
    </div><div><h3>${t("انتهاء الوثائق", "Document expiry")}</h3>
    <div class="wa-pair">${["ownership", "residence", "passport", "emiratesId"].map((k) => toggle(k)).join("")}</div>
    <label>${t("أيام التذكير قبل الانتهاء", "Days before expiry")}<input name="days" dir="ltr" required value="${r.days.join(", ")}"></label>
    <small>${t("افصل الأرقام بفاصلة. الصفر يعني يوم الانتهاء.", "Separate days by commas. Zero means the expiry date.")}</small>
    ${toggle("routeReplies", t("للمحصّلين المخوّلين ضمن الشركة، بإشراف «محصل» تحت «مدير» حسب التفويض.", "Authorized company collectors only, supervised by Collector under Manager when delegated."))}
    </div></div></section>
    <section data-panel="types" ${active === "types" ? "" : "hidden"}>
    <h3>${t("السماح بالإرسال التلقائي حسب البند", "Allow automatic delivery by item")}</h3>
    <p>${t("كل بند جديد مستثنى، بما فيه رسوم الإقامة. تُحال الدفعة المختلطة بالكامل للمراجعة. الخيار الرمادي غير متاح في الدليل المالي.", "New items, including residence fees, are excluded. Mixed batches require manual review. Grey controls are unavailable in the ledger.")}</p>
    <div class="wa-type-list"><div class="wa-type head"><span>${t("البند المالي", "Financial item")}</span><span>${t("فاتورة", "Invoice")}</span><span>${t("سند قبض", "Receipt")}</span></div>
    ${items.map((it) => `<div class="wa-type"><span>${e(t(it.ar, it.en))}<small dir="auto">${e(it.code)} · ${it.companies.length ? it.companies.map(name).join("، ") : t("حسب نطاق البند", "Item scope")}</small></span>${col(it, "invoice")}${col(it, "receipt")}</div>`).join("") || t("لا توجد بنود متاحة", "No items available")}</div></section>
    <section data-panel="texts" ${active === "texts" ? "" : "hidden"}>
    <h3>${t("اعتماد المالك لكل لغة", "Owner approval per language")}</h3>
    <p>${t("لا يغني الاعتماد عن موافقة المستلم والقالب الرسمي وحد الإنفاق. يُستبدل {{1}} بتاريخ الانتهاء.", "Recipient consent, official template approval and budget are also required. {{1}} is the expiry date.")}</p>
    ${Object.keys(opLabels)
      .filter((k) => copies.some((x) => x.event === k))
      .map(
        (key) =>
          `<details><summary>${label(key)}</summary>${copies
            .filter((x) => x.event === key)
            .map(
              (x) =>
                `<label class="wa-option"><input type="checkbox" name="reviewed" value="${x.key}" ${checked(r.reviewed.includes(x.key))}><b>${x.locale.toUpperCase()}</b><span dir="auto" lang="${x.locale}">${e(x.text)}</span></label>`,
            )
            .join("")}</details>`,
      )
      .join("")}</section>
    <section data-panel="review" ${active === "review" ? "" : "hidden"}>
    <h3>${t("مراجعة المالك", "Owner review")}</h3>
    <p>${t("حسب آخر إعدادات محفوظة. عدد الحالات المجدولة قبل فحص الموافقة والتكلفة", "Saved rules. Candidates before consent and cost checks")} · ${scheduled}</p>
    ${review.map((v) => `<article>${name(v.company)} · ${v.event === "mixed" ? t("سند مختلط", "Mixed receipt") : t("متابعة داخلية لفاتورة", "Internal invoice review")} <bdi>${e(v.ref)}</bdi></article>`).join("") || t("لا توجد حالات تحتاج إلى مراجعة حالياً.", "Nothing to review right now.")}</section>`;
  }
  function operationValues(form, ops) {
    const fd = new FormData(form),
      values = String(fd.get("days"))
        .replace(/[٠-٩]/g, (n) => String(n.charCodeAt(0) - 1632))
        .split(/[,،]/)
        .map((v) => v.trim());
    if (
      !values.every((v) => /^\d{1,3}$/.test(v) && Number(v) <= 365) ||
      new Set(values.map(Number)).size !== values.length ||
      values.length > 12
    )
      return;
    const items = {};
    for (const it of ops.items) {
      const invoice = fd.has("invoice-" + it.id),
        receipt = fd.has("receipt-" + it.id);
      if (invoice || receipt) items[it.id] = { invoice, receipt };
    }
    return {
      section: "operations",
      rules: {
        ...Object.fromEntries(
          ["enabled", ...Object.keys(opLabels)].map((key) => [
            key,
            fd.has(key),
          ]),
        ),
        days: values.map(Number),
        interval: Number(fd.get("interval")),
        items,
        reviewed: fd.getAll("reviewed"),
      },
    };
  }
  async function setup(panel) {
    let opTab = "schedule";
    const current = () => panel.isConnected && canSetup();
    let data,
      section = "number",
      event = "invoice",
      locale = getLocale() === "ar" ? "ar" : "en";
    async function read() {
      data = await api("/setup");
      if (current()) draw();
    }
    function draw() {
      const {
        number: n,
        config,
        reviews,
        templates,
        languages,
        transport,
      } = data;
      const saved = reviews[event + ":" + locale];
      const value = saved?.text ?? templates[event][languages.indexOf(locale)];
      const input = (key, name, type = "text", attrs = "") =>
        `<label>${name}<input name="${key}" dir="ltr" type="${type}" value="${e(String(n[key] ?? config[key] ?? ""))}" ${attrs}></label>`;
      const choose = (name, label, values, choice) =>
        `<label>${label}<select name="${name}">${Object.entries(values)
          .map(
            ([key, title]) =>
              `<option value="${key}" ${choice === key ? "selected" : ""}>${title}</option>`,
          )
          .join("")}</select></label>`;
      const total = Object.keys(services).length * languages.length;
      const approved = Object.values(reviews).filter((r) => r.approved).length;
      const requirements = [
        [
          n.owned && n.phone,
          t(
            "ملكية الرقم الموحّد وحساب الأعمال",
            "Ownership of the number and business account",
          ),
        ],
        [
          n.waba && n.numberId,
          t("معرّفات الحساب والرقم من Meta", "Business and phone IDs from Meta"),
        ],
        [
          approved === total,
          t("مراجعة القوالب واللغات", "Template & language review") +
            " (" +
            approved +
            "/" +
            total +
            ")",
        ],
        [
          config.limit !== null && config.rate > 0,
          t("الميزانية وسعر الرسالة", "Budget and unit price"),
        ],
      ];
      const live = transport === "configured";
      const status = live
        ? t("القناة مهيّأة على الخادم", "Transport configured on server")
        : transport === "sandbox"
          ? t("محاكاة محلية", "Local simulation")
          : t("غير مرتبط", "Not connected");
      const number = `<h3>${t("رقم واحد لجميع شركات المجموعة", "One number for all group companies")}</h3>
      <p>${t("أدخل الرقم بصيغته الدولية. يمكنك حفظه الآن واستكمال المعرّفات من مدير واتساب في Meta لاحقاً.", "Enter the international number. Save now and add IDs from Meta WhatsApp Manager later.")}</p>
      ${input("phone", t("رقم واتساب للأعمال", "Business phone"), "tel", 'placeholder="+971 …" maxlength="32"')}
      <label class="wa-check"><input name="owned" type="checkbox" ${n.owned ? "checked" : ""}>${t("أؤكد ملكية المجموعة للرقم وصلاحية إدارة الحساب", "I confirm group ownership and admin access")}</label>
      <div class="wa-pair">${input("waba", t("معرّف حساب الأعمال (WABA)", "Business account ID (WABA)"), "text", 'inputmode="numeric" pattern="[1-9][0-9]{4,24}"')}${input("numberId", t("معرّف الرقم (Phone Number ID)", "Phone Number ID"), "text", 'inputmode="numeric" pattern="[1-9][0-9]{4,24}"')}</div>
      <small>${t("لا تُدخل مفاتيح أو رموزاً سرية هنا. حفظ البيانات لا يربط الرقم ولا ينقله.", "Never enter secrets here. Saving does not connect or migrate the number.")}</small>`;
      const template = `<h3>${t("مراجعة القالب الخدمي", "Review a service template")}</h3>
      <div class="wa-pair">${choose("event", t("الخدمة", "Service"), Object.fromEntries(Object.entries(services).map(([k, v]) => [k, t(...v)])), event)}${choose("locale", t("لغة القالب", "Template language"), { ar: "العربية", en: "English", ur: "اردو", ml: "മലയാളം" }, locale)}</div>
      <label>${saved?.approved ? t("معتمد داخلياً", "Reviewed and approved") : t("بانتظار اعتماد المالك", "Pending owner approval")}<textarea lang="${locale}" name="text" dir="auto" rows="4" required maxlength="1024">${e(value)}</textarea></label>
      <small>${t("أبقِ {{1}} لرقم الملف. تعديل النص يلغي اعتماده. الاعتماد الداخلي لا يمنح موافقة العميل أو Meta ولا يغيّر القالب التشغيلي.", "Keep {{1}} for the file number. Edits reset review. Internal approval does not grant recipient or Meta consent or replace the operational template.")}</small>`;
      const budget = `<h3>${t("الميزانية الشهرية بالدرهم الإماراتي", "Monthly budget in AED")}</h3>
      ${input("limit", t("حد الإنفاق الشهري", "Monthly spending cap"), "number", 'min="0" max="10000000" step="0.000001"')}
      ${input("rate", t("سعر الرسالة التقديري", "Estimated message rate"), "number", 'min="0" max="10000000" step="0.000001"')}
      ${input("freeLimit", t("حد الرسائل المجانية للتنبيه", "Free message alert threshold"), "number", 'min="1" step="1"')}
      <small>${t("يتوقف حجز الرسائل المدفوعة عند غياب الحد أو السعر الموجب. يَظهر التنبيه في التقارير عند بلوغ ٨٠٪ من الحد.", "Paid reservations require a cap and a positive rate. Reports warn at 80% of a limit.")}</small>`;
      const operations =
        section === "operations" ? operationsPanel(data.operations, opTab) : "";
      panel.innerHTML = `<div class="wa-heading"><div><h2>WhatsApp Business</h2><span>${live ? t("الإعدادات لا تغيّر حالة التشغيل", "Setup cannot change transport status") : t("الإرسال الفعلي معطّل", "Live sending disabled")}</span></div><strong>${status}</strong></div>
      <div class="wa-tabs">${Object.entries(sections)
        .map(
          ([key, title]) =>
            `<button type="button" data-section="${key}" aria-pressed="${key === section}">${t(...title)}</button>`,
        )
        .join("")}</div>
      <div class="wa-work ${operations ? "wa-operations" : ""}"><form id="wa-owner-form">${{ number, template, budget, operations }[section]}
      <div class="wa-actions"><button class="primary-btn" value="save">${operations ? t("حفظ إعدادات الرسائل", "Save message settings") : section === "budget" ? t("حفظ الحدود", "Save limits") : t("حفظ المسودة", "Save draft")}</button>
      ${section === "template" ? `<button class="secondary-btn" value="${saved?.approved ? "revoke" : "approve"}">${saved?.approved ? t("سحب الاعتماد", "Revoke approval") : t("اعتماد داخلي", "Approve internally")}</button>` : ""}</div>
      <span role="status"></span></form>
      <div class="wa-progress"><h3>${t("جاهزية الإعداد", "Setup progress")}</h3>
      <ol>${requirements.map(([ok, label], i) => `<li><b class="${ok ? "done" : ""}">${ok ? "✓" : i + 1}</b>${label}</li>`).join("")}</ol>
      <h3>${t("قبل التفعيل", "Before activation")}</h3>
      <p>${t("تحقّق من أهلية التشغيل المتزامن (Coexistence) لدى Meta. توقّف إذا طُلب نقل الرقم أو حذف التطبيق.", "Confirm Coexistence eligibility with Meta. Stop if asked to migrate the number or remove the app.")}</p>
      <p>${t("يلزم تأمين مفاتيح الخادم والتحقق من توقيع Webhook وفحص المرفقات والاحتفاظ بها، ثم موافقات المستلمين وMeta واختبار مزامنة الهاتف واعتماد المالك.", "Secure server secrets, verify webhook signatures, scanning and retention, obtain recipient and Meta approvals, test phone sync and request owner authorization.")}</p></div></div>`;
      const form = $("owner-form"),
        fields = form.elements,
        msg = form.querySelector("[role=status]");
      panel.querySelectorAll("[data-section]").forEach(
        (b) =>
          (b.onclick = () => {
            section = b.dataset.section;
            draw();
          }),
      );
      if (section === "template") {
        fields.event.onchange = fields.locale.onchange = () => {
          event = fields.event.value;
          locale = fields.locale.value;
          draw();
        };
        fields.text.oninput = () =>
          (form.querySelector(".secondary-btn").disabled =
            fields.text.value !== value);
      }
      if (operations) {
        form.querySelectorAll("[data-op]").forEach(
          (button) =>
            (button.onclick = () => {
              opTab = button.dataset.op;
              form
                .querySelectorAll("[data-op]")
                .forEach((b) =>
                  b.setAttribute("aria-pressed", String(b === button)),
                );
              form
                .querySelectorAll("[data-panel]")
                .forEach((s) => (s.hidden = s.dataset.panel !== opTab));
            }),
        );
        form.addEventListener(
          "invalid",
          () => form.querySelector("[data-op=schedule]").click(),
          true,
        );
      }
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const raw = Object.fromEntries(new FormData(form));
        const change = operations
          ? operationValues(form, data.operations)
          : section === "number"
            ? { ...raw, section, owned: fields.owned.checked }
            : section === "template"
              ? { ...raw, section, action: ev.submitter?.value || "save" }
              : {
                  section,
                  config: Object.fromEntries(
                    Object.entries(raw).map(([k, v]) => [
                      k,
                      v === "" ? null : Number(v),
                    ]),
                  ),
                };
        if (!change) {
          form.querySelector("[data-op=schedule]").click();
          msg.textContent = t(
            "حدّد من ١ إلى ١٢ موعداً دون تكرار، من ٠ إلى ٣٦٥ يوماً.",
            "Use 1–12 unique days from 0 to 365.",
          );
          return;
        }
        const controls = [
          ...panel.querySelectorAll("input,textarea,select,button"),
        ].filter((el) => !el.disabled);
        controls.forEach((el) => (el.disabled = true));
        try {
          await api("/setup", { version: data.revision, change });
          if (!current()) return;
          await read();
          if (current())
            panel.querySelector("[role=status]").textContent = t(
              "تم الحفظ",
              "Saved",
            );
        } catch (err) {
          controls.forEach((el) => (el.disabled = false));
          msg.textContent =
            err.status === 409
              ? t(
                  "تغيّرت البيانات. أعد فتح الإعدادات للمراجعة.",
                  "Settings changed. Reopen to review.",
                )
              : t(
                  "تعذّر تأكيد الحفظ. راجع القيم وأعد فتح الإعدادات.",
                  "Save unconfirmed. Check values and reopen setup.",
                );
        }
      };
    }
    try {
      await read();
    } catch {
      if (current())
        panel.textContent = t(
          "تعذّر تحميل الإعدادات. أعد فتح المركز.",
          "Could not load settings. Reopen the center.",
        );
    }
  }
  function html() {
    if (!enabled())
      return canSetup()
        ? '<section id="wa-center" class="content-panel"><div id="wa-admin"></div></section>'
        : "";

    return `<section id="wa-center" class="content-panel"><header><strong>WhatsApp · ${root.AB_CONFIG?.communicationLive ? t("الاتصال الرسمي", "Official transport") : t("تجربة محلية فقط، الإرسال الفعلي معطّل", "Local sandbox only · live sending disabled")}</strong>${btn("alerts", t("إشعارات الجهاز", "Device alerts"))}<span id="wa-settings"></span></header>
<div id="wa-notice" role="status"></div>
<div class="wa-grid"><aside><input type="search" id="wa-search" placeholder="${t("الاسم، الهاتف، المركبة أو الملف", "Name, phone, vehicle or file")}"><select id="wa-filter" aria-label="${t("تصفية", "Filter")}">${Object.keys(
      labels,
    )
      .slice(0, 6)
      .map((k) => `<option value="${k}">${label(k)}</option>`)
      .join(
        "",
      )}</select><div id="wa-pending"></div><div id="wa-list"></div></aside>
<section id="wa-detail">${t("اختر محادثة لعرض سجل التواصل", "Select a conversation to see its history")}</section></div></section>`;
  }
  function notice(text) {
    if ($("notice")) $("notice").textContent = text;
  }
  function fail() {
    notice(
      t(
        "تعذّر إتمام العملية. تحقق من البيانات والصلاحيات.",
        "Unable to complete. Check the data and permissions.",
      ),
    );
  }
  function list() {
    if (!$("list")) return;
    const q = $("search").value.trim().toLowerCase(),
      filter = $("filter").value;
    const matches = rows.filter(
      (r) =>
        [
          r.name,
          r.phone,
          r.file,
          ...r.vehicles.flatMap((v) => [v.plate, v.fileNumber]),
        ]
          .join(" ")
          .toLowerCase()
          .includes(q) &&
        {
          all: true,
          incoming: r.incoming,
          outgoing: r.outgoing,
          fresh: r.incoming && !r.outgoing,
          unread: r.unread,
          reply: r.incoming && r.latest === r.incoming,
        }[filter],
    );
    $("list").innerHTML =
      matches
        .map(
          (r) =>
            `<button class="wa-row" aria-pressed="${selected === r.id}" data-thread="${r.id}"><b>${e(r.name)}</b> ${r.unread ? `<mark>${r.unread}</mark>` : ""}<br><small>${e(t(r.companyAr, r.companyEn))} · #${e(r.file)}</small><br><bdi>${e(r.phone)}</bdi></button>`,
        )
        .join("") || t("لا توجد محادثات", "No conversations");
    $("list")
      .querySelectorAll("button")
      .forEach((b) => (b.onclick = () => show(b.dataset.thread).catch(fail)));
  }
  async function refresh() {
    const user = actor;
    if (!user || user !== ABCentral.actor?.id) return reset();
    const data = await api();
    if (user !== actor || user !== ABCentral.actor?.id) return;
    owner = data.owner;
    rows = data.rows.sort((a, b) => Number(b.last) - Number(a.last));
    const total = rows.reduce((n, r) => n + r.unread, 0);
    const badge = total + data.pending.length;
    if ($("count")) $("count").textContent = badge ? "(" + badge + ")" : "";
    if ($("pending") && !$("pending").contains(document.activeElement)) {
      $("pending").innerHTML = data.pending.length
        ? `<details open><summary>${t("أرقام بانتظار الربط", "Unmatched numbers")} (${data.pending.length})</summary>${data.pending.map((x) => `<form data-resolve="${x.id}"><bdi>${e(x.phone)}</bdi><span>${e(x.text || x.kind)}</span><input required name="file" pattern="[0-9]+" placeholder="${t("رقم الملف", "File number")}"><button class="secondary-btn">${t("ربط بالعميل", "Link customer")}</button></form>`).join("")}</details>`
        : "";
      $("pending")
        .querySelectorAll("form")
        .forEach(
          (form) =>
            (form.onsubmit = async (ev) => {
              ev.preventDefault();
              if (
                !confirm(
                  t(
                    "هل تحققت من هوية صاحب الرقم والملف؟",
                    "Have you verified the contact and file?",
                  ),
                )
              )
                return;
              try {
                const { id } = await api("/resolve", {
                  pending: form.dataset.resolve,
                  file: new FormData(form).get("file"),
                });
                form.reset();
                document.activeElement.blur();
                await refresh();
                await show(id);
              } catch {
                fail();
              }
            }),
        );
    }
    for (const r of rows) {
      if (r.unread && r.incoming !== seen.get(r.id) && initialized) {
        notice(t("رسالة جديدة من ", "New message from ") + r.name);
        if ($("notice")) {
          const jump = document.createElement("button");
          jump.className = "secondary-btn";
          jump.textContent = t("عرض", "Open");
          jump.onclick = () => show(r.id).catch(fail);
          $("notice").append(jump);
        }
        if (alerts && root.Notification?.permission === "granted") {
          try {
            const n = new Notification(title(), {
              body: t("رسالة جديدة", "New message"),
              tag: "wa-" + r.incoming,
            });
            n.onclick = async () => {
              if (
                actor !== user ||
                ABCentral.actor?.id !== user ||
                !(await CustomerUI.leave())
              )
                return;
              root.focus();
              app.state.currentPage = "communication";
              selected = r.id;
              render();
            };
          } catch {
            alerts = false;
          }
        }
      }
      seen.set(r.id, r.incoming);
    }
    initialized = true;
    if (selected && !rows.some((r) => r.id === selected)) {
      sequence++;
      selected = "";
      if ($("detail")) $("detail").replaceChildren();
    }
    list();
    if (owner && $("settings") && !$("report")) {
      $("settings").innerHTML = btn(
        "report",
        t("التقارير والإعدادات", "Reports & settings"),
      );
      $("report").onclick = () => report().catch(fail);
      $("settings").insertAdjacentHTML(
        "beforeend",
        btn("start", t("فتح ملف مراسلة", "Start conversation")),
      );
      $("start").onclick = async () => {
        const file = prompt(
          t(
            "رقم ملف العميل ذو رقم واتساب موثّق",
            "Customer file with verified WhatsApp number",
          ),
        );
        if (!file) return;
        try {
          const { id } = await api("/start", { file });
          await refresh();
          await show(id);
        } catch {
          fail();
        }
      };
    }
  }
  async function show(id) {
    const r = rows.find((x) => x.id === id);
    if (!r) return;
    selected = id;
    notice("");
    list();
    const seq = ++sequence,
      detail = $("detail");
    detail.replaceChildren();
    const data = await api("/" + id);
    if (
      seq !== sequence ||
      !detail.isConnected ||
      actor !== ABCentral.actor?.id
    )
      return;
    const languageOptions = (selected) =>
      Object.entries({ ar: "العربية", en: "English", ur: "اردو", ml: "മലയാളം" })
        .map(
          ([id, n]) =>
            `<option value="${id}" ${selected === id ? "selected" : ""}>${n}</option>`,
        )
        .join("");
    detail.innerHTML = `<header>${btn("profile", e(r.name) + " · #" + e(r.file))}<span>${e(t(r.companyAr, r.companyEn))} · <bdi>${e(r.phone)}</bdi></span></header>
 <p>${r.vehicles.map((v) => e(v.plate) + " #" + e(v.fileNumber)).join(" · ")}</p>
 <form id="wa-link"><input required name="number" pattern="[0-9]+" placeholder="${t("رقم المهمة", "Task number")}"><button class="secondary-btn">${t("ربط مهمة", "Link task")}</button>${data.links.map((l) => "#" + e(l.number) + " " + e(l.state)).join(" · ")}</form>
 <div id="wa-log">${data.messages
   .map(
     (x, i) =>
       `<article class="${x.origin === "customer" ? "wa-in" : ""}"><small>${label(x.origin)} ${e(x.senderName)} · ${new Date(x.date).toLocaleString("en-GB", { timeZone: "Asia/Dubai", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })} · ${label(x.status)}</small><p dir="auto">${e(x.text)}</p>${x.original ? `<details><summary>${t("الأصل", "Original")}</summary><p dir="auto">${e(x.original)}</p></details>` : ""}<details><summary>${t("ترجمة محلية", "Local translation")}</summary>${
         Object.entries(x.translations)
           .filter(([, v]) => v && v !== x.text)
           .map(([k, v]) => `<p dir="auto" lang="${k}">${e(v)}</p>`)
           .join("") ||
         (x.text
           ? `<select aria-label="${t("من", "From")}">${languageOptions(data.locale)}</select> → <select aria-label="${t("إلى", "To")}">${languageOptions(getLocale())}</select> <button type="button" class="secondary-btn" data-local="${i}">${t("ترجمة على الجهاز", "Translate on device")}</button><p dir="auto" role="status"></p>`
           : "")
       }</details>${x.file ? `<button class="secondary-btn" data-file="${i}">${t("تنزيل", "Download")} · ${e(x.file.mime)}</button>` : ""}</article>`,
   )
   .join("")}</div>
 ${!data.assigned ? btn("claim", t("استلام المحادثة", "Claim conversation")) : ""}
 ${data.missingLanguage ? `<p role="status">${t("الإنجليزية مؤقتاً. أكمل لغة التواصل في ملف العميل.", "English for now. Set the preferred language in the customer profile.")}</p>` : ""}
 <label>${t("لغة النص", "Source language")} <select id="wa-source">${languageOptions(getLocale())}</select></label>
 <label>${t("لغة الرسالة", "Message language")} <select id="wa-language">${languageOptions(data.locale)}</select></label>
 ${btn("translate", t("معاينة الترجمة", "Preview translation"))}<div id="wa-preview" dir="auto" role="status"></div>
 <form id="wa-compose"><textarea name="text" maxlength="4096" placeholder="${t("رسالة تجريبية", "Test message")}"></textarea>
 <input type="file" name="attachment" accept="image/png,image/jpeg,application/pdf"><small>PNG / JPG / PDF · 512 KB</small>
 ${owner && !root.AB_CONFIG?.communicationLive ? `<select name="origin">${["erp", "customer", "phone"].map((k) => `<option value="${k}">${label(k)}</option>`).join("")}</select>` : ""}
 <button class="primary-btn">${root.AB_CONFIG?.communicationLive ? t("إرسال", "Send") : t("محاكاة الإرسال", "Simulate send")}</button></form>`;
    if (owner) {
      const panel = document.createElement("form");
      panel.innerHTML = `<label>${t("الموظف المكلّف", "Assigned employee")}<select name="user"><option value="">—</option>${data.staff.map((u) => `<option value="${u.id}" ${u.id === data.assigned ? "selected" : ""}>${e(u.name)}</option>`).join("")}</select></label><button class="secondary-btn">${t("حفظ التكليف", "Save assignment")}</button>`;
      panel.onsubmit = async (ev) => {
        ev.preventDefault();
        try {
          await api("/" + id + "/assign", {
            user: new FormData(panel).get("user") || null,
          });
          notice(t("تم حفظ التكليف", "Assignment saved"));
        } catch {
          fail();
        }
      };
      $("link").before(panel);
      const agents = document.createElement("form");
      agents.innerHTML = `<select aria-label="${t("الوكيل", "Agent")}" name="role">${Object.entries(
        {
          manager: t("المدير", "Manager"),
          auditor: t("مدقق", "Auditor"),
          collector: t("محصل", "Collector"),
          marketer: t("مسوق", "Marketer"),
        },
      )
        .map(([id, label]) => `<option value="${id}">${label}</option>`)
        .join(
          "",
        )}</select><input required name="directive" placeholder="${t("معرّف التوجيه التنفيذي", "Executive directive ID")}"><button class="secondary-btn">${t("إرفاق ملخص بلا بيانات شخصية", "Attach anonymous summary")}</button>`;
      agents.onsubmit = async (ev) => {
        ev.preventDefault();
        const form = new FormData(agents);
        try {
          await api("/" + id + "/agent-preview", {
            role: form.get("role"),
            directiveId: form.get("directive"),
          });
          notice(t("تم تحديث التوجيه", "Directive updated"));
        } catch {
          fail();
        }
      };
      panel.after(agents);
    }
    if ($("claim"))
      $("claim").onclick = async () => {
        try {
          await api("/" + id + "/claim", {});
          await show(id);
        } catch {
          fail();
        }
      };
    const editor = $("compose").elements.text,
      language = $("language"),
      preview = $("preview");
    let original = "";
    editor.oninput = () => {
      original = "";
      preview.replaceChildren();
    };
    language.onchange = () => {
      if (original) editor.value = original;
      editor.oninput();
    };
    const unavailable = t(
      "لا تتوفر ترجمة محلية لهذا النص. راجعه مع مترجم.",
      "No local translation available. Ask a translator to review.",
    );
    async function localTranslation(text, sourceLanguage, targetLanguage) {
      const { translated, parts } = await api("/" + id + "/translate", {
        text,
        locale: targetLanguage,
      });
      if (translated) return translated;
      const pair = { sourceLanguage, targetLanguage };
      if (
        !root.Translator ||
        sourceLanguage === targetLanguage ||
        parts.length > 81
      )
        return null;
      // Never trigger a language pack download or a remote translation service.
      if ((await root.Translator.availability(pair)) !== "available")
        return null;
      const translator = await root.Translator.create(pair);
      try {
        const output = [];
        for (const part of parts) {
          const core = part.value.trim();
          output.push(part.value);
          if (!part.locked && core) {
            const value = await translator.translate(core);
            output[output.length - 1] = part.value.replace(core, () => value);
          }
        }
        return output.join("");
      } finally {
        translator.destroy();
      }
    }
    detail.querySelectorAll("[data-local]").forEach(
      (b) =>
        (b.onclick = async () => {
          const [from, to] = b.parentElement.querySelectorAll("select");
          b.disabled = true;
          try {
            b.nextElementSibling.textContent =
              (await localTranslation(
                data.messages[b.dataset.local].text,
                from.value,
                to.value,
              )) || unavailable;
          } catch {
            b.nextElementSibling.textContent = unavailable;
          } finally {
            b.disabled = false;
          }
        }),
    );
    $("source").onchange = language.onchange;
    $("translate").onclick = async () => {
      const text = (original || editor.value).trim(),
        locale = language.value;
      try {
        if (!text) return;
        const source = $("source").value;
        const translated = await localTranslation(text, source, locale);
        if (
          !editor.isConnected ||
          locale !== language.value ||
          source !== $("source").value ||
          text !== (original || editor.value).trim()
        )
          return;
        preview.textContent = translated || unavailable;
        if (translated && translated !== text) {
          const apply = document.createElement("button");
          apply.className = "secondary-btn";
          apply.textContent = t(
            "استخدام مع حفظ الأصل",
            "Use and retain original",
          );
          apply.onclick = () => {
            original = text;
            editor.value = translated;
            preview.textContent = text;
          };
          preview.append(apply);
        }
      } catch {
        fail();
      }
    };
    $("log").scrollTop = $("log").scrollHeight;
    detail.querySelectorAll("[data-file]").forEach(
      (b) =>
        (b.onclick = () => {
          const file = data.messages[b.dataset.file].file,
            a = document.createElement("a");
          a.download = "test." + file.mime.split("/")[1];
          a.href = "data:" + file.mime + ";base64," + file.base64;
          a.click();
        }),
    );
    $("profile").onclick = () => CustomerUI.open(r.customer).catch(fail);
    for (const k of ["link", "compose"])
      $(k).onsubmit = async (ev) => {
        ev.preventDefault();
        const form = ev.currentTarget,
          button = form.querySelector("button");
        if (button.disabled) return;
        button.disabled = true;
        try {
          const f = new FormData(form),
            body =
              k === "link"
                ? { number: f.get("number") }
                : {
                    origin: f.get("origin") || "erp",
                    text: f.get("text"),
                    locale: language.value,
                    original: original || undefined,
                    expectedLast: data.messages.at(-1)?.id ?? null,
                  };
          const file = f.get("attachment");
          if (file?.size) {
            if (file.size > 524288) throw Error();
            const bytes = new Uint8Array(await file.arrayBuffer());
            body.file = {
              mime: file.type,
              base64: btoa(
                Array.from(bytes, (x) => String.fromCharCode(x)).join(""),
              ),
            };
          }
          if (seq !== sequence || !form.isConnected) return;
          await api("/" + id + (k === "link" ? "/link" : "/message"), body);
          await refresh();
          if (seq === sequence) await show(id);
        } catch (err) {
          if (err.message === "templateRequired")
            notice(
              t(
                "انتهت نافذة الخدمة أو لم تبدأ. يلزم قالب معتمد.",
                "Outside the service window. An approved template is required.",
              ),
            );
          else if (err.message === "conversationChanged")
            notice(
              t(
                "وصل رد آخر. افتح المحادثة مجدداً قبل الرد.",
                "Another reply arrived. Reopen the conversation before replying.",
              ),
            );
          else fail();
        } finally {
          button.disabled = false;
        }
      };
    if (r.unread && data.messages.length) {
      await api("/" + id + "/read", { last: data.messages.at(-1).id });
      await refresh();
    }
  }
  async function report() {
    selected = "";
    const seq = ++sequence,
      detail = $("detail"),
      {
        config,
        counts,
        warning,
        estimate,
        templates,
        unsettled,
        byCategory,
        queue,
      } = await api("/report");
    if (seq !== sequence || !detail.isConnected) return;
    const fields = {
      limit: ["حد الإنفاق الشهري", "Monthly budget"],
      rate: ["سعر الوحدة التقديري", "Estimated unit rate"],
      freeLimit: ["حد مجاني افتراضي", "Simulated free allowance"],
    };
    const names = {
      incoming: labels.incoming,
      outgoing: labels.outgoing,
      free: ["مجانية", "Free"],
      paid: ["مدفوعة", "Paid"],
      texts: ["نصوص", "Texts"],
      images: ["صور", "Images"],
      templates: ["قوالب", "Templates"],
      documents: ["مستندات", "Documents"],
      actual: ["التكلفة الفعلية", "Actual cost"],
      estimate: ["التقدير", "Estimate"],
    };
    detail.innerHTML = `${btn("setup", t("إعداد رقم المجموعة والقوالب", "Group number & template setup"))}<h3>${t("الشهر الحالي بتوقيت دبي", "This month in Dubai")} · AED</h3><div class="wa-metrics">${Object.entries(
      { ...counts, estimate },
    )
      .map(
        ([k, v]) =>
          `<article>${t(...names[k])}<br><strong>${v ?? "—"}</strong></article>`,
      )
      .join("")}</div>
 ${warning ? `<p role="alert">${t("بلغ الاستهلاك 80% من الحد أو أكثر", "At least 80% of a limit used")}</p>` : ""}
 <form id="wa-config">${Object.entries(fields)
   .map(
     ([k, n]) =>
       `<label>${t(...n)}<input type="number" min="${k === "freeLimit" ? 1 : 0}" step="${k === "freeLimit" ? 1 : "0.000001"}" name="${k}" value="${config[k] ?? ""}"></label>`,
   )
   .join(
     "",
   )}<button class="primary-btn">${t("حفظ", "Save")}</button></form><p>${t("راجع قواعد التشغيل في الرسائل التلقائية", "Check rules under Automatic messages")}</p>`;
    $("setup").onclick = () => {
      detail.innerHTML = '<div id="wa-admin"></div>';
      void setup($("admin"));
    };
    detail.insertAdjacentHTML(
      "beforeend",
      `<p>${queue.map((v) => (v.direction === "in" ? label("incoming") : t("الصادر", "Outbound")) + " · " + label(v.state) + " " + v.total).join(" | ")}</p><p>${byCategory.map((v) => e(v.category) + " · " + v.messages).join(" | ")}</p><details><summary>${t("قوالب للمراجعة", "Templates for review")}</summary>${Object.values(
        templates,
      )
        .map((v) =>
          v
            .map(
              (line, i) =>
                `<p dir="auto" lang="${["ar", "en", "ur", "ml"][i]}">${e(line)}</p>`,
            )
            .join(""),
        )
        .join(
          "",
        )}</details>${unsettled.map((v) => `<form data-bill="${v.id}">#${v.id} · ${e(v.category)}<input name="aed" type="number" min="0" step="0.000001" required placeholder="AED"><button class="secondary-btn">${t("تسجيل التكلفة الفعلية", "Record actual cost")}</button></form>`).join("")}`,
    );
    detail.querySelectorAll("[data-bill]").forEach(
      (form) =>
        (form.onsubmit = async (ev) => {
          ev.preventDefault();
          try {
            await api("/reconcile", {
              id: form.dataset.bill,
              aed: Number(new FormData(form).get("aed")),
            });
            await report();
          } catch {
            fail();
          }
        }),
    );
    $("config").onsubmit = async (ev) => {
      ev.preventDefault();
      try {
        await api(
          "/settings",
          Object.fromEntries(
            [...new FormData(ev.currentTarget)].map(([k, v]) => [
              k,
              v === "" ? null : Number(v),
            ]),
          ),
        );
        if (seq === sequence) await report();
      } catch {
        fail();
      }
    };
  }
  function bind() {
    if (!enabled()) {
      reset();
      if (canSetup() && $("admin")) void setup($("admin"));
      return;
    }
    sequence++;
    if (!$("center")) selected = "";
    if (actor !== ABCentral.actor.id) {
      reset();
      actor = ABCentral.actor.id;
    }
    if (/^#wa-[a-f0-9-]{36}$/.test(location.hash)) {
      const key = location.hash.slice(4);
      history.replaceState(null, "", location.pathname + location.search);
      queueMicrotask(() => open(key));
      return;
    }
    clearInterval(timer);
    timer = setInterval(() => refresh().catch(fail), 15000);
    if ($("center")) {
      $("search").oninput = list;
      $("filter").onchange = list;
      $("alerts").onclick = async () => {
        try {
          alerts = (await Notification.requestPermission()) === "granted";
          if (alerts && "serviceWorker" in navigator && "PushManager" in root) {
            const { publicKey } = await api("/push-key");
            if (publicKey) {
              await navigator.serviceWorker.register(
                "/communication-worker.js",
              );
              const reg = await navigator.serviceWorker.ready;
              const sub =
                (await reg.pushManager.getSubscription()) ||
                (await reg.pushManager.subscribe({
                  userVisibleOnly: true,
                  applicationServerKey: publicKey,
                }));
              await api("/device", sub.toJSON());
              alerts = false;
              notice(
                t("إشعارات الخلفية مفعلة", "Background notifications enabled"),
              );
              return;
            }
          }
        } catch {
          alerts = false;
        }
        notice(
          alerts
            ? t("مفعّلة في هذه الجلسة", "Enabled for this session")
            : t("غير متاحة", "Unavailable"),
        );
      };
    }
    refresh()
      .then(() => {
        if (selected && $("detail")) return show(selected);
      })
      .catch(fail);
  }
  function open(id) {
    if (!enabled()) return;
    app.state.currentPage = "communication";
    selected = id;
    render();
  }
  root.CommunicationUI = { open, visible, enabled, title, html, bind, reset };
})(globalThis);
