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
  function html() {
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
    const steps = [
      [
        "أثبت ملكية حساب الأعمال والرقم الموحد وصلاحيات الإدارة",
        "Verify ownership of the business portfolio, single number and admin access",
      ],
      [
        "تحقق من أهلية Coexistence في مسار Meta الرسمي. توقف إن طُلب نقل الرقم أو حذف التطبيق.",
        "Verify Coexistence in Meta onboarding. Stop if migration or app removal is required.",
      ],
      [
        "طابق WABA ومعرّف الرقم، واحفظ الأسرار في مخزن الخادم فقط",
        "Match WABA and phone number IDs. Store secrets only on the server",
      ],
      [
        "راجع توقيع Webhook ومزامنة التطبيق والفحص والاحتفاظ",
        "Review webhook signatures, app echoes, scanner and retention",
      ],
      [
        "اعتمد اللغات والقوالب والموافقات وسقف الإنفاق واختبار الهاتف",
        "Review languages, templates, consent, spending cap and handset test",
      ],
    ];
    detail.innerHTML = `<details id="wa-setup"><summary>${t("معالج إعداد Meta", "Meta setup assistant")}</summary><p></p><button class="secondary-btn" type="button">${t("تحققت من الخطوة", "Confirm check")}</button></details><h3>${t("الشهر الحالي بتوقيت دبي", "This month in Dubai")} · AED</h3><div class="wa-metrics">${Object.entries(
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
   )}<button class="primary-btn">${t("حفظ", "Save")}</button></form><p>${t("جميع الرسائل الآلية معطلة", "All automations disabled")}</p>`;
    let step = 0;
    const setup = $("setup"),
      next = setup.querySelector("button");
    function advance() {
      setup.querySelector("p").textContent =
        step < steps.length
          ? step + 1 + "/" + steps.length + " · " + t(...steps[step++])
          : t(
              "اكتملت القائمة محلياً. يلزم اعتماد المالك للتفعيل.",
              "Local checklist complete. Activation requires owner approval.",
            );
    }
    next.onclick = () => {
      if (step === steps.length) next.hidden = true;
      advance();
    };
    advance();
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
    if (!enabled()) return reset();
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
  root.CommunicationUI = { open, enabled, title, html, bind, reset };
})(globalThis);
