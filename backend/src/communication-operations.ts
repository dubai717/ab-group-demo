import { z } from "zod";
import {
  formRevision,
  ledgerForm,
  renderLedgerPdf,
  type LedgerForm,
} from "./ledger-pdf.js";
import { transaction } from "./core.js";
import { requireOk, ApiError } from "./core.js";
import { model } from "./data.js";
import { invoices, L } from "./ledger-domain.js";
import { languages, preference } from "./communication-language.js";
import {
  append,
  matchingContacts,
  reserveTemplateCost,
  verifyDestination,
} from "./communication.js";
import { assignedCollectorCompanies } from "./collector-access.js";
import { financeRight } from "./finance.js";
import { readExecutivePolicy } from "./group-agent-executive-policy.js";

// The weekly collection review has deliberately no provider template.
export const operationCopy = {
  invoice_issued: [
    "الفاتورة الصادرة مرفقة للاطلاع.",
    "Your newly issued invoice is attached.",
    "آپ کی جاری کردہ انوائس منسلک ہے۔",
    "നിങ്ങളുടെ പുതിയ ഇൻവോയ്സ് ചേർത്തിട്ടുണ്ട്.",
  ],
  invoice_due: [
    "إشعار شهري من مجموعة إيه بي. لديكم فواتير مستحقة هذا الشهر.",
    "Monthly notice from AB Group. You have invoices due this month.",
    "اے بی گروپ کی ماہانہ اطلاع۔ آپ کی انوائسز اس ماہ واجب الادا ہیں۔",
    "എബി ഗ്രൂപ്പിൽ നിന്നുള്ള പ്രതിമാസ അറിയിപ്പ്. ഈ മാസം അടയ്ക്കേണ്ട ഇൻവോയ്സുകൾ ഉണ്ട്.",
  ],
  payment_received: [
    "تم استلام دفعتكم. سند القبض مرفق، شكراً لكم.",
    "Payment received. Your receipt is attached. Thank you.",
    "آپ کی ادائیگی موصول ہو گئی ہے۔ رسید منسلک ہے۔ شکریہ۔",
    "തുക ലഭിച്ചു. രസീത് ചേർത്തിട്ടുണ്ട്. നന്ദി.",
  ],
  ownership: [
    "تاريخ انتهاء ملكية المركبة هو {{1}}.",
    "Vehicle registration expires on {{1}}.",
    "گاڑی کی رجسٹریشن {{1}} کو ختم ہوگی۔",
    "വാഹന രജിസ്ട്രേഷൻ {{1}} ന് അവസാനിക്കും.",
  ],
  residence: [
    "تاريخ انتهاء الإقامة هو {{1}}.",
    "Your residence permit expires on {{1}}.",
    "آپ کا اقامہ {{1}} کو ختم ہوگا۔",
    "താമസാനുമതിയുടെ കാലാവധി {{1}} ന് അവസാനിക്കും.",
  ],
  passport: [
    "تاريخ انتهاء جواز السفر هو {{1}}.",
    "Your passport expires on {{1}}.",
    "آپ کا پاسپورٹ {{1}} کو ختم ہوگا۔",
    "പാസ്‌പോർട്ടിന്റെ കാലാവധി {{1}} ന് അവസാനിക്കും.",
  ],
  emiratesId: [
    "تاريخ انتهاء الهوية الإماراتية هو {{1}}.",
    "Your Emirates ID expires on {{1}}.",
    "آپ کا اماراتی شناختی کارڈ {{1}} کو ختم ہوگا۔",
    "എമിറേറ്റ്സ് ഐഡിയുടെ കാലാവധി {{1}} ന് അവസാനിക്കും.",
  ],
};
type Event = keyof typeof operationCopy;
const events = Object.keys(operationCopy) as Event[];
const days = z
  .array(z.number().int().min(0).max(365))
  .min(1)
  .max(12)
  .refine((v) => new Set(v).size === v.length);
const rules = z.strictObject({
  enabled: z.boolean(),
  invoice_issued: z.boolean().default(false),
  invoice_due: z.boolean(),
  payment_received: z.boolean(),
  weekly: z.boolean(),
  routeReplies: z.boolean(),
  interval: z.number().int().min(1).max(90),
  ownership: z.boolean(),
  residence: z.boolean(),
  passport: z.boolean(),
  emiratesId: z.boolean(),
  days,
  items: z.record(
    z.union([z.uuid(), z.string().regex(/^vehicle:[a-f0-9-]{36}:[a-z_]+$/)]),
    z.strictObject({ invoice: z.boolean(), receipt: z.boolean() }),
  ),
  reviewed: z.array(z.string()).max(28),
});
export const operationsChange = z.strictObject({
  section: z.literal("operations"),
  rules,
});
type Rules = z.infer<typeof rules>;
export const defaults: Rules = {
  enabled: false,
  invoice_issued: false,
  invoice_due: false,
  payment_received: false,
  weekly: false,
  routeReplies: false,
  interval: 7,
  days: [30, 7, 0],
  ownership: false,
  residence: false,
  passport: false,
  emiratesId: false,
  items: {},
  reviewed: [],
};
const localDay = (time: Date) =>
  new Date(time.getTime() + 14400000).toISOString().slice(0, 10);
const formatDay = (iso: string) => iso.split("-").reverse().join("/");
export function distance(day: string, from: string) {
  return (Date.parse(day) - Date.parse(from)) / 86400000;
}
export function receiptDecision(flags: boolean[]) {
  return flags.length && flags.every(Boolean)
    ? "send"
    : flags.some(Boolean)
      ? "review"
      : "excluded";
}
async function catalogue(c: any, cipher: any) {
  const items = (
    await c.query(
      "select * from ab.finance_items order by active desc,name_ar,id",
    )
  ).rows.flatMap((r: any) => {
    const d = cipher.open(r.payload_cipher);
    if (!d.invoice && !d.receipt) return [];
    return [
      {
        id: r.id,
        ar: r.name_ar,
        en: r.name_en,
        code: r.code,
        invoice: r.active && !!d.invoice,
        receipt: r.active && !!d.receipt,
        companies: r.catalogue_company_ids ?? d.companyIds ?? [],
      },
    ];
  }) as {
    id: string;
    ar: string;
    en: string;
    code: string;
    invoice: boolean;
    receipt: boolean;
    companies: string[];
  }[];
  // Pre-ledger invoices have no catalogue ID. Keep each company's choices independent.
  const legacy =
    await c.query(`select distinct 'vehicle' source,i.company_id,i.kind from ab.vehicle_invoices i
    where not exists(select 1 from ab.finance_invoice_links l where l.invoice_id=i.id)
    union select distinct 'custody',company_id,kind from ab.finance_receipts where batch_id is null
    order by 1,2,3`);
  for (const v of legacy.rows) {
    const invoice = v.source === "vehicle";
    items.push({
      id: [v.source, v.company_id, v.kind].join(":"),
      code: v.kind,
      ar: invoice
        ? "فواتير المركبات غير المرتبطة ببند"
        : "سند عهدة بلا مستلم معتمد",
      en: invoice
        ? "Vehicle invoices without ledger item"
        : "Custody receipt without verified recipient",
      invoice,
      receipt: false,
      companies: [v.company_id],
    });
  }
  return items;
}
export async function saveOperations(
  c: any,
  cipher: any,
  draft: any,
  value: Rules,
  actor: string,
) {
  const items = await catalogue(c, cipher);
  for (const [id, v] of Object.entries(value.items)) {
    const item = items.find((x) => x.id === id);
    requireOk(
      item && (!v.invoice || item.invoice) && (!v.receipt || item.receipt),
      422,
      "invalidItem",
    );
  }
  const approved = events.flatMap((ev) =>
    languages.map(
      (lang, i) => ev + ":" + lang + ":" + cipher.digest(operationCopy[ev][i]),
    ),
  );
  requireOk(
    value.reviewed.every((v) => approved.includes(v)),
    422,
    "invalidTemplate",
  );
  // No historical receipts on first activation, reactivation or newly allowed item.
  const now = (
    await c.query("select clock_timestamp() as stamp")
  ).rows[0].stamp.toISOString();
  const previous = draft.operations;
  const starts: Record<string, string> = {};
  if (value.enabled && value.payment_received)
    for (const [id, v] of Object.entries(value.items))
      if (v.receipt) starts[id] = previous?.starts?.[id] ?? now;
  const issues: Record<string, string> = {};
  if (value.enabled && value.invoice_issued)
    for (const [id, v] of Object.entries(value.items))
      if (v.invoice) issues[id] = previous?.issues?.[id] ?? now;
  draft.operations = { rules: value, starts, issues, actor };
}
type Candidate = {
  event: Event | "weekly" | "mixed";
  company: string;
  customer: string;
  key: string;
  ref: string;
  ids?: string[];
  forms?: LedgerForm[];
  date?: string;
};
async function candidates(
  c: any,
  cipher: any,
  op: any,
  now: Date,
  companies: Set<string>,
  items: Awaited<ReturnType<typeof catalogue>>,
  only?: string,
) {
  const r: Rules = op.rules,
    day = localDay(now),
    result: Candidate[] = [];
  const byId = new Map(items.map((it) => [it.id, it]));
  const allowed = (id: string, kind: "receipt" | "invoice", co: string) => {
    const it = byId.get(id);
    return !!(
      it?.[kind] &&
      r.items[id]?.[kind] &&
      (!it.companies.length || it.companies.includes(co))
    );
  };
  if (!r.enabled) return result;
  const clients = (
    await c.query(
      "select id,company_id,payload_cipher from ab.customers where status='Active' and company_id=any($1::uuid[]) and ($2::uuid is null or id=$2)",
      [[...companies], only ?? null],
    )
  ).rows;
  const active = new Map<string, string>(
    clients.map((a: any) => [a.id, a.company_id]),
  );
  const expires = (
    company: string,
    customer: string,
    event: "ownership" | "passport" | "emiratesId" | "residence",
    date: string,
  ) => {
    if (!r[event] || !date || !r.days.includes(distance(date, day))) return;
    const key = [event, customer, date, day].join(":");
    if (!result.some((v) => v.key === key))
      result.push({
        event,
        company,
        customer,
        key,
        ref: formatDay(date),
        date,
      });
  };
  if (r.passport || r.residence || r.emiratesId)
    for (const a of clients) {
      for (const doc of cipher.open(a.payload_cipher).identityDocuments || []) {
        const k = doc.kind === "visa" ? "residence" : doc.kind;
        if (["passport", "emiratesId", "residence"].includes(k))
          expires(a.company_id, a.id, k, doc.expiresOn);
      }
    }
  if (r.ownership)
    for (const v of (
      await c.query(
        "select company_id,customer_id,payload_cipher from ab.vehicles where status='Active' and customer_id=any($1::uuid[])",
        [[...active.keys()]],
      )
    ).rows)
      if (active.get(v.customer_id) === v.company_id)
        expires(
          v.company_id,
          v.customer_id,
          "ownership",
          cipher.open(v.payload_cipher).ownershipExpiresOn,
        );
  if (r.weekly || r.invoice_issued || (r.invoice_due && day.endsWith("-01")))
    for (const company of companies) {
      const monthly = new Set<string>();
      const bills = await invoices(c, { companyId: company, customerId: only });
      if (
        items.some(
          (it) =>
            it.id.startsWith("vehicle:") && allowed(it.id, "invoice", company),
        )
      ) {
        const unlinked = await c.query(
          `select i.id,i.invoice_number,i.customer_id,i.kind,i.currency,i.created_at,i.created_at issued_on,i.due_on::text as "dueOn",
          (i.amount-ab.financial_allocation_total(i.id)-coalesce((select sum(a.amount) from ab.vehicle_invoice_adjustments a where a.invoice_id=i.id),0))::text balance
          from ab.vehicle_invoices i where i.company_id=$1 and ($2::uuid is null or i.customer_id=$2)
          and to_jsonb(i)->>'contracting_company_id' is null and not exists(select 1 from ab.finance_invoice_links l where l.invoice_id=i.id)
          order by i.invoice_number`,
          [company, only ?? null],
        );
        for (const v of unlinked.rows)
          bills.push({
            ...v,
            item_id: "vehicle:" + company + ":" + v.kind,
            bookOutstanding: v.balance,
            outstanding: v.balance,
          });
      }
      for (const i of bills) {
        if (
          active.get(i.customer_id) !== company ||
          i.contracting_company_id ||
          L.units(i.bookOutstanding) <= 0n ||
          !allowed(i.item_id, "invoice", company)
        )
          continue;
        const age = distance(day, i.dueOn);
        if (r.weekly && age >= r.interval && age % r.interval === 0)
          result.push({
            company,
            customer: i.customer_id,
            event: "weekly",
            key: "weekly:" + i.id + ":" + day,
            ref: String(i.invoice_number),
          });
        // Read committed issuance, never drafts, historical adoption or retroactive activation.
        const issued = localDay(i.issued_on);
        if (issued > day) continue;
        const start = op.issues?.[i.item_id];
        const recent =
          r.invoice_issued &&
          start &&
          i.created_at >= new Date(start) &&
          i.created_at <= now &&
          now.getTime() - i.created_at.getTime() <= 86400000 &&
          i.financial_source !== "vehicle:" + i.id;
        const month =
          r.invoice_due &&
          day.endsWith("-01") &&
          i.dueOn.startsWith(day.slice(0, 7));
        if (month) monthly.add(i.customer_id);
        if (recent)
          result.push({
            company,
            customer: i.customer_id,
            event: "invoice_issued",
            key: "invoice:" + i.id + ":" + localDay(i.created_at),
            ref: "",
            ids: [i.id],
          });
      }
      // Company and tenant are included by messageId. No invoice data belongs
      // in the monthly payload or its identity, even if the open set changes.
      for (const customer of monthly)
        result.push({
          company,
          customer,
          event: "invoice_due",
          key: "monthly:" + customer + ":" + day.slice(0, 7),
          ref: "",
        });
    }
  if (r.payment_received) {
    const batches = new Map<string, any[]>();
    const receipts = await c.query(
      `select b.id batch,b.company_id,b.customer_id,b.amount total,r.id,r.item_id,r.reference,r.received_on,r.amount,r.currency,r.payment_state,r.customer_id recipient,f.created_at cleared
 from ab.finance_receipt_batches b join ab.finance_receipts r on r.batch_id=b.id and r.company_id=b.company_id
 left join ab.finance_kpi_facts f on f.company_id=b.company_id and f.kind='collection_confirmed' and f.source_key in ('receipt:'||r.id,'receipt-cleared:'||r.id)
 where b.customer_id=any($1::uuid[]) and to_jsonb(b)->>'contracting_company_id' is null order by b.id,r.receipt_number`,
      [[...active.keys()]],
    );
    for (const row of receipts.rows) {
      if (!batches.has(row.batch)) batches.set(row.batch, []);
      batches.get(row.batch)!.push(row);
    }
    for (const [batch, lines] of batches) {
      const { company_id: company, customer_id: customer, total } = lines[0];
      if (
        active.get(customer) !== company ||
        lines.some(
          (v) =>
            v.recipient !== customer ||
            v.payment_state !== "Cleared" ||
            !v.cleared ||
            v.cleared > now,
        ) ||
        lines.reduce((n, v) => n + L.units(v.amount), 0n) !== L.units(total)
      )
        continue;
      const flags = lines.map((v) => allowed(v.item_id, "receipt", company));
      const decision = receiptDecision(flags);
      if (
        decision === "excluded" ||
        !lines.some(
          (v, i) =>
            flags[i] &&
            op.starts[v.item_id] &&
            v.cleared >= new Date(op.starts[v.item_id]),
        )
      )
        continue;
      if (decision === "review") {
        result.push({
          event: "mixed",
          company,
          customer,
          key: "mixed:" + batch,
          ref: lines.map((v) => v.reference).join(", "),
        });
        continue;
      }
      if (
        lines.some(
          (v) =>
            !op.starts[v.item_id] ||
            v.cleared < new Date(op.starts[v.item_id]) ||
            now.getTime() - v.cleared.getTime() > 86400000,
        )
      )
        continue;
      result.push({
        event: "payment_received",
        company,
        customer,
        key: "receipt:" + batch,
        ref: "",
        ids: lines.map((v) => v.id),
      });
    }
  }
  return result;
}

function companies(m: any): Set<string> {
  return new Set(
    m.state.companies
      .filter((co: any) => co.status === "Active")
      .map((co: any) => co.id),
  );
}
export async function operationsView(
  c: any,
  cipher: any,
  m: any,
  draft: any,
  now = new Date(),
) {
  const items = await catalogue(c, cipher),
    rules: Rules = draft.operations?.rules ?? defaults;
  const pending = await candidates(
    c,
    cipher,
    { ...draft.operations, rules },
    now,
    companies(m),
    items,
  );
  const review = pending
    .filter((x) => x.event === "weekly" || x.event === "mixed")
    .map((x) => ({ event: x.event, ref: x.ref, company: x.company }));
  const copies = events.flatMap((event) =>
    languages.map((locale, i) => ({
      event,
      locale,
      text: operationCopy[event][i],
      key: event + ":" + locale + ":" + cipher.digest(operationCopy[event][i]),
    })),
  );
  return {
    items,
    rules,
    copies,
    review,
    scheduled: pending.length - review.length,
    companies: m.state.companies.map((v: any) => ({
      id: v.id,
      ar: v.arabicName,
      en: v.englishName,
    })),
  };
}
function messageId(cipher: any, tenant: string, x: Candidate) {
  // Provider callbacks replace external_id, so deduplicate on the permanent message UUID.
  const h = cipher.digest(["wa-operation", tenant, x.company, x.key].join(":"));
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    "4" + h.slice(13, 16),
    "a" + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-");
}
async function context(c: any, cipher: any, tenant: string) {
  const config = (
    await c.query(
      "select config from ab.wa_settings where tenant_id=$1 for update",
      [tenant],
    )
  ).rows[0]?.config;
  const draft = config?.setup && cipher.open(config.setup);
  if (!draft?.operations?.rules.enabled) return;
  const op = draft.operations,
    m = await model(c, op.actor, cipher);
  if (m.actor.roleId !== "owner" || m.actor.status !== "Active") return;
  return { op, m, number: draft.number, items: await catalogue(c, cipher) };
}
async function approved(
  c: any,
  cipher: any,
  x: Candidate,
  ctx: NonNullable<Awaited<ReturnType<typeof context>>>,
  numberId: string,
) {
  if (
    x.event === "mixed" ||
    x.event === "weekly" ||
    !ctx.number.owned ||
    ctx.number.numberId !== numberId ||
    !ctx.number.waba
  )
    return;
  const routes = (
    await c.query(
      "select t.*,cu.payload_cipher from ab.wa_threads t join ab.customers cu on cu.id=t.customer_id and cu.company_id=t.company_id where t.customer_id=$1 and t.company_id=$2 and cu.status='Active'",
      [x.customer, x.company],
    )
  ).rows;
  if (routes.length !== 1) return;
  const thread = routes[0],
    to = cipher.open(thread.phone_cipher).phone;
  const { locale } = preference(cipher.open(thread.payload_cipher));
  const content = operationCopy[x.event][languages.indexOf(locale)];
  if (
    !ctx.op.rules.reviewed.includes(
      x.event + ":" + locale + ":" + cipher.digest(content),
    )
  )
    return;
  const approvalKey = "wa-approval:" + thread.id + ":" + x.event + ":" + locale;
  const proof = (
    await c.query(
      "select value from ab.settings where tenant_id=$1 and key=$2",
      [thread.tenant_id, approvalKey],
    )
  ).rows[0]?.value;
  const template = "ab_" + (x.event === "emiratesId" ? "emirates_id" : x.event);
  if (
    !proof ||
    proof.owner !== true ||
    proof.optIn !== true ||
    proof.policy !== true ||
    proof.template !== true ||
    proof.content !== content ||
    proof.phoneDigest !== thread.phone_digest ||
    proof.numberId !== numberId ||
    proof.templateName !== template ||
    (x.ids &&
      (proof.documents !== true || proof.approvedForm !== formRevision)) ||
    (proof.expiresAt && !(Date.parse(proof.expiresAt) > Date.now()))
  )
    return;
  const matches = await matchingContacts(c, cipher, to);
  if (matches.length !== 1 || matches[0].id !== x.customer) return;
  await verifyDestination(c, cipher, thread);
  if (x.ids) {
    x.forms = [];
    for (const id of x.ids)
      x.forms.push(
        await ledgerForm(
          c,
          cipher,
          ctx.m,
          x.event === "payment_received" ? "receipt" : "invoice",
          id,
          "send",
          x,
        ),
      );
  }
  return {
    thread,
    data: {
      to,
      content,
      approvalKey,
      input: { template, locale, reference: x.ref },
      operation: {
        customer: x.customer,
        digest: cipher.digest(JSON.stringify(x)),
        numberId,
      },
    },
  };
}
export async function scheduleOperations(
  c: any,
  cipher: any,
  tenant: string,
  numberId: string,
  now = new Date(),
) {
  const ctx = await context(c, cipher, tenant);
  if (!ctx) return 0;
  let count = 0;
  for (const x of await candidates(
    c,
    cipher,
    numberId
      ? { ...ctx.op, rules: { ...ctx.op.rules, weekly: false } }
      : {
          ...ctx.op,
          rules: {
            ...defaults,
            enabled: true,
            weekly: ctx.op.rules.weekly,
            interval: ctx.op.rules.interval,
            payment_received: ctx.op.rules.payment_received,
            items: ctx.op.rules.items,
          },
        },
    now,
    companies(ctx.m),
    ctx.items,
  )) {
    const id = messageId(cipher, tenant, x);
    if (x.event === "weekly" || x.event === "mixed") {
      if (numberId) continue;
      await c.query(
        `insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id)
 values(gen_random_uuid(),$1,$2,$3,$4,$5,$6) on conflict(tenant_id,user_id,event_key) do nothing`,
        [
          tenant,
          x.company,
          ctx.op.actor,
          "customer:review_" + x.event,
          "wa-review:" + id,
          x.customer,
        ],
      );
      continue;
    }
    if (!numberId) continue;
    if (
      (await c.query("select 1 from ab.wa_delivery where message_id=$1", [id]))
        .rowCount
    )
      continue;

    let ok;
    try {
      ok = await approved(c, cipher, x, ctx, numberId);
    } catch (err) {
      if (err instanceof ApiError) continue;
      throw err;
    }
    if (!ok) continue;
    const { thread, data } = ok;
    // Avoid superseding an active dispatch or interrupting an unanswered inbound message.
    if (
      (
        await c.query(
          `select 1 from ab.wa_messages w left join ab.wa_jobs j on j.direction='out' and j.job_key=w.message_id::text
 where w.thread_id=$1 and (j.state in ('ready','working','dispatching','uncertain') or
 (w.origin='customer' and w.id=(select max(id) from ab.wa_messages where thread_id=$1)))`,
          [thread.id],
        )
      ).rowCount
    )
      continue;
    let estimate;
    try {
      estimate = await reserveTemplateCost(c, tenant);
    } catch (err) {
      if (err instanceof ApiError) break;
      throw err;
    }
    const dataForHistory = {
      text: data.content.replace("{{1}}", x.ref),
      operation: x.event,
    };
    const added = await append(
      c,
      cipher,
      thread,
      "operation:" + id,
      "automation",
      dataForHistory,
      ctx.op.actor,
      { category: "utility", estimate },
      undefined,
      id,
    );
    if (!added) continue;
    await c.query(
      "insert into ab.wa_jobs(tenant_id,direction,job_key,payload_cipher) values($1,'out',$2,$3)",
      [tenant, id, cipher.seal(data)],
    );
    count++;
  }
  return count;
}
// Called before any upload and again immediately before the provider POST.
export async function verifyOperation(
  c: any,
  cipher: any,
  tenant: string,
  numberId: string,
  id: string,
  data: any,
  now = new Date(),
) {
  const ctx = await context(c, cipher, tenant);
  requireOk(ctx, 403, "operationStopped");
  const x = (
    await candidates(
      c,
      cipher,
      ctx.op,
      now,
      companies(ctx.m),
      ctx.items,
      data.operation.customer,
    )
  ).find((v) => messageId(cipher, tenant, v) === id);
  requireOk(x, 403, "operationStopped");
  const ok = await approved(c, cipher, x, ctx, numberId);
  requireOk(
    ok && JSON.stringify(ok.data) === JSON.stringify(data),
    403,
    "operationChanged",
  );
  return x;
}
export async function financialDocument(x: Candidate) {
  if (x.ids)
    requireOk(
      x.forms && x.forms.length === x.ids.length,
      409,
      "missingDocument",
    );
  if (x.forms) return renderLedgerPdf(x.forms);
}

// Called on the existing reports timer, including when there is no Graph binding.
export async function internalReviewTick(
  pool: any,
  cipher: any,
  now = new Date(),
) {
  if (
    !(
      await pool.query(
        "select to_regprocedure('ab.communication_review_scopes()') ok",
      )
    ).rows[0].ok
  )
    return;
  for (const scope of (
    await pool.query("select * from ab.communication_review_scopes()")
  ).rows)
    await transaction(pool, scope.tenant_id, scope.actor_id, async (c) => {
      await scheduleOperations(c, cipher, scope.tenant_id, "", now);
    });
}
export async function collectionReply(c: any, cipher: any, r: any) {
  const config = (
    await c.query("select config from ab.wa_settings where tenant_id=$1", [
      r.tenant_id,
    ])
  ).rows[0]?.config;
  const rules = config?.setup && cipher.open(config.setup).operations?.rules;
  if (!rules?.enabled || !rules.routeReplies) return false;
  const last = (
    await c.query(
      `select w.origin,w.payload_cipher from ab.wa_messages w left join ab.wa_jobs j on j.job_key=w.message_id::text and j.direction='out'
 where w.thread_id=$1 and w.origin<>'customer' and w.status<>'failed' and (j.state is null or j.state='done')
 and w.created_at>now()-interval '30 days' order by w.id desc limit 1`,
      [r.id],
    )
  ).rows[0];
  return (
    last?.origin === "automation" &&
    ["invoice_due", "invoice_issued", "payment_received"].includes(
      cipher.open(last.payload_cipher).operation,
    )
  );
}
export async function collectionRecipient(c: any, m: any, r: any) {
  if (
    m.actor.roleId === "owner" ||
    financeRight(m, "ledger_collect", r.company_id)
  )
    return true;
  if (
    !(await assignedCollectorCompanies(c, m, [r.company_id])).includes(
      r.company_id,
    )
  )
    return false;
  return !!(
    await c.query(
      `select 1 from ab.tasks t join ab.hr_employees e on e.id=t.employee_id
 where t.company_id=$1 and e.user_id=$2 and t.state not in ('Completed','Closed') and
 ((t.source_type='collection_account' and t.source_id=$3) or
 (t.source_type='collection_invoice' and exists(select 1 from ab.vehicle_invoices i where i.company_id=$1 and i.customer_id=$3 and i.id=t.source_id)))`,
      [r.company_id, m.actor.id, r.customer_id],
    )
  ).rowCount;
}
export async function supervised(c: any, r: any) {
  const manager = await readExecutivePolicy(c, r.tenant_id, "manager"),
    collector = await readExecutivePolicy(c, r.tenant_id, "collector");
  return (
    manager.enabled &&
    collector.enabled &&
    manager.companyIds.includes(r.company_id) &&
    collector.companyIds.includes(r.company_id) &&
    manager.actions.includes("plan_directive") &&
    collector.actions.includes("collection_followup")
  );
}
