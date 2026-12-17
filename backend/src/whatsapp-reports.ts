import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError, requireOk } from "./core.js";
import { model, audit } from "./data.js";
import { internationalPhone } from "./phone.js";
import { localeSchema } from "./communication-language.js";
import {
  append,
  matchingContacts,
  reserveTemplateCost,
  verifyTemplateSpend,
} from "./communication.js";
import {
  enqueueApprovedReportNotice,
  reportRecipients,
  recipientAllowed,
  scheduleIdentity,
  type ApprovedReportNoticeAdapter,
} from "./group-agent-report-delivery.js";
import { requireExecutiveDelegation } from "./group-agent-executive-policy.js";

const template = "ab_staff_report_v1";
export const reportCopy = {
  ar: "تقرير جديد متاح. سجّل الدخول إلى النظام للاطلاع عليه.",
  en: "A new report is available. Sign in to view it.",
  ur: "نئی رپورٹ دستیاب ہے۔ اسے دیکھنے کے لیے سائن ان کریں۔",
  ml: "പുതിയ റിപ്പോർട്ട് ലഭ്യമാണ്. കാണാൻ സൈൻ ഇൻ ചെയ്യുക.",
};
const prefix = "group-agent-directive:";
const consentKey = (id: string) => "wa-report-consent:" + id;
async function setting(c: any, key: string) {
  return (
    await c.query(
      "select value from ab.settings where tenant_id=ab.tenant() and key=$1",
      [key],
    )
  ).rows[0]?.value;
}
function number(user: any) {
  try {
    return internationalPhone(user?.phone || "");
  } catch {
    return "";
  }
}
function contact(m: any, cipher: any, id: string) {
  const phone = number(
    m.state.users.find((u: any) => u.id === id && u.status === "Active"),
  );
  if (
    !phone ||
    m.state.users.some(
      (u: any) => u.id !== id && u.status === "Active" && number(u) === phone,
    )
  )
    return null;
  return {
    to: phone.slice(1),
    digest: cipher.digest("wa-staff:" + id + ":" + phone),
  };
}
export function registerReportConsent(
  app: any,
  call: any,
  cipher: any,
  tenant: string,
) {
  const path = "/api/communication/report-consent";
  function check(m: any, s: any, req: any) {
    requireOk(
      !s.viewAs &&
        req.query?.asUserId === undefined &&
        s.tenant_id === tenant &&
        m.actor.id === s.user_id &&
        m.actor.status === "Active",
      403,
      "denied",
    );
  }
  app.get(
    path,
    call(async (c: any, m: any, s: any, req: any) => {
      check(m, s, req);
      const stored = await setting(c, consentKey(s.user_id));
      const v = stored ? cipher.open(stored.encrypted) : null;
      const phone = contact(m, cipher, s.user_id);
      return {
        enabled: !!phone && v?.enabled === true && v.digest === phone.digest,
        locale: v?.locale || "en",
      };
    }),
  );
  app.post(
    path,
    call(async (c: any, m: any, s: any, req: any) => {
      check(m, s, req);
      z.uuid().parse(req.headers["idempotency-key"]);
      const choice = z
        .object({ enabled: z.boolean(), locale: localeSchema })
        .strict()
        .parse(req.body);
      const phone = contact(m, cipher, s.user_id);
      requireOk(!choice.enabled || phone, 422, "uniqueStaffPhoneRequired");
      const value = {
        ...choice,
        digest: phone?.digest,
        at: new Date().toISOString(),
        revision: randomUUID(),
      };
      await c.query(
        "insert into ab.settings(tenant_id,key,value) values($1,$2,$3) on conflict(tenant_id,key) do update set value=excluded.value",
        [tenant, consentKey(s.user_id), { encrypted: cipher.seal(value) }],
      );
      await audit(
        c,
        tenant,
        s.user_id,
        choice.enabled ? "wa_report_opt_in" : "wa_report_opt_out",
        "user",
        s.user_id,
        ["locale", "consent"],
      );
      return { ok: true };
    }),
  );
}

type Notice = Parameters<ApprovedReportNoticeAdapter>[1];
// Verify the original audience and current schedule. Never substitute a customer
// phone, a model suggestion or a caller-supplied destination for a staff contact.
async function authorize(
  c: any,
  cipher: any,
  tenant: string,
  numberId: string,
  reportId: string,
  userId: string,
  expected: "queued" | "awaiting-approved-channel",
) {
  const row = await setting(c, prefix + reportId);
  requireOk(row, 403, "denied");
  const d = cipher.open(row.encrypted),
    delivery = d.reportDelivery;
  const owner = await model(c, d.ownerId, cipher);
  const at = Date.parse(delivery?.distributedAt);
  requireOk(
    d.id === reportId &&
      owner.actor.roleId === "owner" &&
      delivery?.state === "distributed" &&
      delivery.channels.includes("whatsapp") &&
      delivery.recipients.some(
        (r: any) =>
          r.authorized && r.userId === userId && r.whatsapp === expected,
      ) &&
      at <= Date.now() &&
      Date.now() - at < 86400000,
    403,
    "reportUnavailable",
  );
  const schedules = (
    await c.query(
      "select key,value from ab.settings where tenant_id=$1 and key like 'group-agent-research-schedule:%'",
      [tenant],
    )
  ).rows;
  const current = schedules.find(
    (s: any) =>
      scheduleIdentity(tenant, s.key, cipher.open(s.value.encrypted)) ===
      d.scheduleId,
  );
  requireOk(current, 403, "scheduleUnavailable");
  const config = cipher.open(current.value.encrypted);
  const ids = [...new Set(config.companyIds || [config.companyId])].sort();
  requireOk(
    ((current.value.enabled === true && current.value.state === "active") ||
      (current.value.state === "expired" &&
        current.value.lastRun?.id === reportId)) &&
      config.ownerId === d.ownerId &&
      config.kind === d.scheduleKind &&
      JSON.stringify(ids) === JSON.stringify([...d.companyIds].sort()) &&
      config.channels?.includes("whatsapp") &&
      reportRecipients(config, d.ownerId).includes(userId),
    403,
    "scheduleChanged",
  );
  requireOk(
    await recipientAllowed(
      c,
      cipher,
      owner,
      userId,
      d.scheduleKind,
      d.companyIds,
    ),
    403,
    "denied",
  );
  const research = d.scheduleKind === "research",
    collection = d.scheduleKind === "collection";
  await requireExecutiveDelegation(
    c,
    tenant,
    d.companyIds,
    "manager",
    research ? "research_review" : "plan_directive",
  );
  await requireExecutiveDelegation(
    c,
    tenant,
    d.companyIds,
    research ? "marketer" : collection ? "collector" : "auditor",
    research
      ? "research_draft"
      : collection
        ? "collection_report"
        : "audit_review",
  );
  const phone = contact(owner, cipher, userId);
  const saved = await setting(c, consentKey(userId)),
    consent = saved && cipher.open(saved.encrypted);
  const verified = await setting(c, "wa-report-verified:" + userId);
  requireOk(
    phone &&
      consent?.enabled === true &&
      consent.digest === phone.digest &&
      Date.parse(consent.at) <= at &&
      verified?.verified === true &&
      verified.digest === phone.digest &&
      Date.parse(verified.at) <= at,
    403,
    "staffConsentRequired",
  );
  const locale = localeSchema.parse(consent.locale);
  const approval = await setting(c, "wa-report-template:" + locale);
  requireOk(
    approval?.owner === true &&
      approval.policy === true &&
      approval.template === template &&
      approval.numberId === numberId &&
      approval.content === reportCopy[locale] &&
      Date.parse(approval.at) <= at,
    403,
    "approvalRequired",
  );
  requireOk(
    !(await matchingContacts(c, cipher, phone.to)).length &&
      !(
        await c.query("select 1 from ab.wa_routes where phone_digest=$1", [
          cipher.digest("wa:" + phone.to),
        ])
      ).rowCount,
    403,
    "ambiguousContact",
  );
  return {
    to: phone.to,
    ownerId: d.ownerId,
    revision: consent.revision,
    input: { template, locale, reference: reportId },
  };
}
async function enqueue(c: any, cipher: any, numberId: string, n: Notice) {
  const proof = await authorize(
    c,
    cipher,
    n.tenantId,
    numberId,
    n.reportId,
    n.recipientId,
    "awaiting-approved-channel",
  );
  const price = await reserveTemplateCost(c, n.tenantId);
  const digest = "wa:" + cipher.digest(n.eventKey);
  const thread = randomUUID();
  // 019 history and 035 cost ledger, without a customer route or a second inbox.
  await c.query(
    "insert into ab.communication_threads(id,tenant_id,company_id,source_type,source_id,subject_cipher,template_digest,created_by) values($1,$2,$3,'company',$3,$4,$5,$6)",
    [
      thread,
      n.tenantId,
      n.companyIds[0],
      cipher.seal({ whatsapp: true, staff: true }),
      digest,
      n.ownerId,
    ],
  );
  const id = await append(
    c,
    cipher,
    { id: thread, tenant_id: n.tenantId },
    digest,
    "automation",
    { text: reportCopy[proof.input.locale] },
    n.ownerId,
    { category: "utility", estimate: price },
  );
  requireOk(id, 409, "duplicateReportNotice");
  const payload = {
    ...proof,
    staff: { userId: n.recipientId, reportId: n.reportId },
  };
  await c.query(
    "insert into ab.wa_jobs(tenant_id,direction,job_key,payload_cipher) values($1,'out',$2,$3)",
    [n.tenantId, id, cipher.seal(payload)],
  );
  return { queued: true };
}

// Called exclusively by the existing WhatsApp worker, inside the tenant lock.
// Each recipient has a savepoint; a revoked grant must not roll back other users.
export async function collectReportNotices(
  c: any,
  cipher: any,
  tenant: string,
  numberId: string,
) {
  const rows = (
    await c.query(
      "select key,value from ab.settings where tenant_id=$1 and key like 'group-agent-directive:%' and value ? 'waReportDue' order by value->>'waReportDue' limit 5 for update skip locked",
      [tenant],
    )
  ).rows;
  for (const row of rows) {
    const d = cipher.open(row.value.encrypted);
    for (const recipient of d.reportDelivery.recipients) {
      if (recipient.whatsapp !== "awaiting-approved-channel") continue;
      await c.query("savepoint wa_recipient");
      try {
        const owner = await model(c, d.ownerId, cipher);
        await enqueueApprovedReportNotice(
          c,
          owner,
          { user_id: d.ownerId, tenant_id: tenant },
          cipher,
          d.id,
          recipient.userId,
          (client, n) => enqueue(client, cipher, numberId, n),
        );
      } catch (error) {
        await c.query("rollback to savepoint wa_recipient");
        if (!(
          error instanceof ApiError &&
          [401, 403, 404, 409, 422].includes(error.status)
        ))
          throw error;
        const current = await setting(c, row.key),
          doc = cipher.open(current.encrypted);
        const target = doc.reportDelivery.recipients.find(
          (r: any) => r.userId === recipient.userId,
        );
        target.whatsapp = "blocked";
        target.reason = ["pricingRequired", "spendingLimit"].includes(
          error.code,
        )
          ? "budget"
          : "approval-or-scope";
        await c.query("update ab.settings set value=$2 where key=$1", [
          row.key,
          { ...current, encrypted: cipher.seal(doc) },
        ]);
        await audit(
          c,
          tenant,
          d.ownerId,
          "wa_report_blocked",
          "group_agent_directive",
          d.id,
          [target.reason],
        );
      }
      await c.query("release savepoint wa_recipient");
    }
    await c.query(
      "update ab.settings set value=value-'waReportDue' where tenant_id=$1 and key=$2",
      [tenant, row.key],
    );
  }
}
export async function verifyReportNotice(
  c: any,
  cipher: any,
  tenant: string,
  numberId: string,
  id: string,
  data: any,
) {
  const proof = await authorize(
    c,
    cipher,
    tenant,
    numberId,
    data.staff.reportId,
    data.staff.userId,
    "queued",
  );
  requireOk(
    proof.to === data.to &&
      proof.ownerId === data.ownerId &&
      proof.revision === data.revision &&
      JSON.stringify(data.input) === JSON.stringify(proof.input),
    403,
    "approvalChanged",
  );
  await verifyTemplateSpend(c, id);
}
