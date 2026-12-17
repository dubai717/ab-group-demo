import {
  collectionReply,
  collectionRecipient,
  operationsChange,
  operationsView,
  saveOperations,
  supervised,
} from "./communication-operations.js";
import { validateNewPhone } from "./phone.js";
import {
  serviceTemplates,
  languages,
  localeSchema,
  preference,
  translate,
  checkedTranslation,
  translationParts,
} from "./communication-language.js";
export { serviceTemplates } from "./communication-language.js";
import {
  requireExecutiveDelegation,
  executiveIdentity,
} from "./group-agent-executive-policy.js";
import { randomUUID } from "node:crypto";
import type { cloudApi } from "./whatsapp-cloud.js";
import { audit, model } from "./data.js";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { requireOk } from "./core.js";
import { customerCan } from "./customers.js";
import { vehicleData, vehicleRight } from "./vehicle-domain.js";
import { task } from "./personnel-domain.js";

const useCases = [
  "invoice",
  "registration",
  "insurance",
  "missing_documents",
  "order_status",
  "appointment",
] as const;
export function automationPlan(
  event: unknown,
  approval: {
    owner: boolean;
    optIn: boolean;
    template: boolean;
    policy: boolean;
  },
) {
  const supported = z.enum(useCases).safeParse(event).success;
  return {
    eligible:
      supported &&
      approval.owner &&
      approval.optIn &&
      approval.template &&
      approval.policy,
    enabled: false,
  };
}
const amount = z.number().nonnegative().max(1e7).nullable();
const settings = z
  .object({
    limit: amount,
    freeLimit: z.number().int().positive().nullable(),
    rate: amount,
  })
  .strict();
const setupPath = "/api/communication/setup";
const metaId = z.string().regex(/^([1-9][0-9]{4,24})?$/);
const setupChange = () => z.discriminatedUnion("section", [
  operationsChange,
  z.strictObject({
    section: z.literal("number"),
    phone: z.string().max(32),
    waba: metaId,
    numberId: metaId,
    owned: z.boolean(),
  }),
  z.strictObject({ section: z.literal("budget"), config: settings }),
  z.strictObject({
    section: z.literal("template"),
    event: z.enum(useCases),
    locale: localeSchema,
    text: z
      .string()
      .trim()
      .max(1024)
      .regex(/^[^{}]*\{\{1\}\}[^{}]*$/u),
    action: z.enum(["save", "approve", "revoke"]),
  }),
]);
const costs = (config: any) =>
  settings.parse({
    rate: config?.rate ?? null,
    limit: config?.limit ?? null,
    freeLimit: config?.freeLimit ?? null,
  });

// Setup is accessible before provisioning. It cannot create provider credentials,
// recipient consent, Meta proof, dispatch jobs or operational approval records.
export function registerCommunicationSetup(
  app: any,
  authenticated: any,
  cipher: any,
  tenant?: string,
  live = false,
) {
  const handle = authenticated(async (c: any, m: any, s: any, req: any) => {
    requireOk(
      m.actor.status === "Active" &&
        m.actor.roleId === "owner" &&
        s.user_id === m.actor.id &&
        !s.viewAs &&
        req.query?.asUserId === undefined &&
        (!tenant || s.tenant_id === tenant),
      403,
      "denied",
    );
    const write = req.method === "POST";
    if (write) {
      z.uuid().parse(req.headers["idempotency-key"]);
      await c.query(
        "insert into ab.wa_settings values($1,'{}') on conflict do nothing",
        [s.tenant_id],
      );
    }
    const config =
      (
        await c.query(
          "select config from ab.wa_settings where tenant_id=$1" +
            (write ? " for update" : ""),
          [s.tenant_id],
        )
      ).rows[0]?.config ?? {};
    const revision = cipher.digest(JSON.stringify(config));
    const draft = config.setup
      ? cipher.open(config.setup)
      : {
          number: { phone: "", waba: "", numberId: "", owned: false },
          reviews: {},
        };
    if (!write)
      return {
        revision,
        config: costs(config),
        number: draft.number,
        operations: await operationsView(c, cipher, m, draft),
        reviews: draft.reviews,
        templates: serviceTemplates,
        languages,
        transport: live ? "configured" : tenant ? "sandbox" : "offline",
      };
    const { version, change } = z
      .strictObject({ version: z.string(), change: setupChange() })
      .parse(req.body);
    requireOk(version === revision, 409, "setupChanged");
    const fields: string[] = [change.section];
    if (change.section === "operations") {
      await saveOperations(c, cipher, draft, change.rules, s.user_id);
      if (change.rules.enabled && (change.rules.weekly || change.rules.payment_received))
        config.reviewActor = s.user_id;
      else delete config.reviewActor;
    } else if (change.section === "number") {
      const { phone, numberId, waba, owned } = change;
      const normalized = validateNewPhone(phone);
      requireOk(normalized || !owned, 422, "invalidPhone");
      draft.number = { phone: normalized, numberId, waba, owned };
    } else if (change.section === "budget") {
      Object.assign(config, change.config);
    } else {
      const { event, locale, text, action } = change;
      const key = event + ":" + locale;
      const previous = draft.reviews[key];
      const current =
        previous?.text ?? serviceTemplates[event][languages.indexOf(locale)];
      requireOk(
        action === "save" || text === current,
        409,
        "saveBeforeApproval",
      );
      draft.reviews[key] = {
        text,
        approved:
          action === "approve" ||
          (action === "save" &&
            text === current &&
            previous?.approved === true),
      };
      fields.push(event, locale, action);
    }
    config.setup = cipher.seal(draft);
    await c.query("update ab.wa_settings set config=$2 where tenant_id=$1", [
      s.tenant_id,
      config,
    ]);
    await audit(
      c,
      s.tenant_id,
      s.user_id,
      "whatsapp_setup_updated",
      "communication",
      null,
      fields,
    );
    return { ok: true };
  });
  app.get(setupPath, handle);
  app.post(setupPath, handle);
}
const media = z
  .object({
    mime: z.enum(["image/png", "image/jpeg", "application/pdf"]),
    base64: z.base64().max(700000),
  })
  .strict();
const message = z
  .object({ text: z.string().trim().max(4096), file: media.optional() })
  .strict()
  .refine((x) => x.text || x.file);
type Message = z.infer<typeof message>;
export function canChat(m: any, r: any) {
  const a = m.actor;
  return (
    a.status === "Active" &&
    (a.roleId === "owner" ||
      (a.companyIds.includes(r.company_id) &&
        customerCan(m, "view", r.company_id) &&
        customerCan(m, "followup", r.company_id) &&
        (["general_manager", "regional_manager"].includes(a.roleId) ||
          !r.assigned_to ||
          r.assigned_to === a.id)))
  );
}
async function lockReply(c: any, id: string, expected: string | null) {
  await c.query(
    "select thread_id from ab.wa_routes where thread_id=$1 for update",
    [id],
  );
  const last = (
    await c.query(
      "select max(id) last from ab.wa_messages where thread_id=$1",
      [id],
    )
  ).rows[0].last;
  requireOk(expected === last, 409, "conversationChanged");
}
const month =
  "date_trunc('month',created_at at time zone 'Asia/Dubai')=date_trunc('month',now() at time zone 'Asia/Dubai')";
async function reserve(
  c: any,
  tenant: string,
  id: string,
  expected: string | null,
  write: (price: number) => Promise<void>,
) {
  const price = await reserveTemplateCost(c, tenant);
  await lockReply(c, id, expected);
  await write(price);
}
export async function reserveTemplateCost(
  c: any,
  tenant: string,
): Promise<number> {
  const config = (
    await c.query(
      "select config from ab.wa_settings where tenant_id=$1 for update",
      [tenant],
    )
  ).rows[0]?.config;
  requireOk(
    config?.limit != null && config.rate != null && config.rate > 0,
    409,
    "pricingRequired",
  );
  const ok = (
    await c.query(
      `select coalesce(sum(coalesce(actual_aed,estimated_aed,$1::numeric)),0)+$1::numeric <= $2::numeric allowed from ab.wa_messages where paid and ${month}`,
      [config.rate, config.limit],
    )
  ).rows[0].allowed;
  requireOk(ok, 409, "spendingLimit");
  return config.rate;
}
export async function bindContact(
  c: any,
  cipher: any,
  customerId: string,
  phone: string,
  actor: string,
  assignee: string | null = null,
) {
  const x = (
    await c.query("select * from ab.customers where id=$1 for share", [
      customerId,
    ])
  ).rows[0];
  requireOk(x, 404, "notFound");
  const digest = cipher.digest("wa:" + phone);
  await c.query("select pg_advisory_xact_lock(hashtext($1))", [digest]);
  const existing = (
    await c.query(
      "select * from ab.wa_threads where phone_digest=$1 and customer_id=$2 and company_id=$3",
      [digest, x.id, x.company_id],
    )
  ).rows[0];
  if (existing) return existing;
  const id = randomUUID();
  await c.query(
    `insert into ab.communication_threads(id,tenant_id,company_id,source_type,source_id,subject_cipher,template_digest,created_by)
 values($1,$2,$3,'customer',$4,$5,$6,$7)`,
    [
      id,
      x.tenant_id,
      x.company_id,
      x.id,
      cipher.seal({ subject: "WhatsApp", whatsapp: true }),
      "wa:" + id,
      actor,
    ],
  );
  await c.query("insert into ab.wa_routes values($1,$2,$3,$4,$5)", [
    x.tenant_id,
    id,
    digest,
    cipher.seal({ phone }),
    assignee,
  ]);
  return (await c.query("select * from ab.wa_threads where id=$1", [id]))
    .rows[0];
}
async function notify(c: any, cipher: any, r: any, messageId: string) {
  const financial = await collectionReply(c, cipher, r);
  if (financial && (await supervised(c, r)))
    await c.query(
      `insert into ab.audit_events(id,tenant_id,actor_id,actor_type,action,entity_type,entity_id,fields,request_id)
       select gen_random_uuid(),tenant_id,sender_id,'service','whatsapp_collection_review','communication',thread_id,
         ARRAY['manager','collector','collection_followup'],gen_random_uuid()
       from ab.wa_messages where thread_id=$1 and origin='automation' and sender_id is not null
       order by id desc limit 1`,
      [r.id],
    );
  const targets = (
    await c.query(
      "select id from ab.users where status='Active' and ($1::uuid is null or role_id in ('owner','general_manager','regional_manager') or id=$1)",
      [r.assigned_to],
    )
  ).rows;
  for (const user of targets) {
    const m = await model(c, user.id, cipher);
    if (!canChat(m, r) || (financial && !(await collectionRecipient(c, m, r))))
      continue;
    const pref = (
      await c.query("select value from ab.settings where key=$1", [
        "notification-preferences:" + user.id,
      ])
    ).rows[0]?.value;
    if (pref?.optionalInternal === false) continue;
    await c.query(
      "insert into ab.communication_participants values($1,$2,$3) on conflict do nothing",
      [r.tenant_id, r.id, user.id],
    );
    const n = (
      await c.query(
        `insert into ab.finance_notifications(id,tenant_id,company_id,user_id,action,event_key,entity_id)
 values(gen_random_uuid(),$1,$2,$3,'communication:whatsapp',$4,$5) on conflict(tenant_id,user_id,event_key) do nothing returning id`,
        [
          r.tenant_id,
          r.company_id,
          user.id,
          (financial ? "wa-collection:" : "wa:") + messageId,
          r.id,
        ],
      )
    ).rows[0];
    if (n)
      await c.query(
        "insert into ab.wa_push(tenant_id,notification_id,device) select tenant_id,$1,digest from ab.wa_devices where user_id=$2 on conflict do nothing",
        [n.id, user.id],
      );
  }
}
export async function append(
  c: any,
  cipher: any,
  r: any,
  key: string,
  origin: "erp" | "phone" | "customer" | "automation",
  data: Message,
  sender: string | null = null,
  price?: { category: string; estimate: number },
  created?: Date,
  durableId?: string,
) {
  await c.query("select pg_advisory_xact_lock(hashtext($1))", [key]);
  if (
    (await c.query("select 1 from ab.wa_delivery where external_id=$1", [key]))
      .rowCount
  )
    return;
  await c.query(
    "select thread_id from ab.wa_routes where thread_id=$1 for update",
    [r.id],
  );
  const kind =
    origin === "automation"
      ? "template"
      : data.file
        ? data.file.mime === "application/pdf"
          ? "document"
          : "image"
        : "text";
  if (data.file) {
    const bytes = Buffer.from(data.file.base64, "base64");
    const magic = {
      "application/pdf": "255044462d",
      "image/jpeg": "ffd8ff",
      "image/png": "89504e470d0a1a0a",
    };
    requireOk(
      bytes.length <= 524288 &&
        bytes.toString("hex", 0, 8).startsWith(magic[data.file.mime]),
      422,
      "invalidFile",
    );
  }
  const id = durableId ?? randomUUID();
  await c.query(
    "insert into ab.communication_messages(id,tenant_id,thread_id,sender_id,channel,body_cipher,created_at) values($1,$2,$3,$4,'whatsapp',$5,coalesce($6,clock_timestamp()))",
    [
      id,
      r.tenant_id,
      r.id,
      sender,
      cipher.seal({ ...data, file: undefined }),
      created || null,
    ],
  );
  await c.query(
    "insert into ab.wa_delivery(tenant_id,message_id,external_id,origin,kind,status,paid,category,estimated_aed) values($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [
      r.tenant_id,
      id,
      key,
      origin,
      kind,
      origin === "customer" ? "delivered" : "sent",
      !!price,
      price?.category || "service",
      price?.estimate ?? null,
    ],
  );
  if (data.file)
    await c.query(
      "insert into ab.wa_media(tenant_id,message_id,payload_cipher) values(ab.tenant(),$1,$2)",
      [id, cipher.seal(data.file)],
    );
  if (origin === "customer") await notify(c, cipher, r, id);
  if (sender)
    await audit(
      c,
      r.tenant_id,
      sender,
      "whatsapp_recorded",
      "communication",
      r.id,
      ["sender", "channel"],
    );
  return id;
}
export async function matchingContacts(c: any, cipher: any, phone: string) {
  return (
    await c.query(
      "select id,payload_cipher from ab.customers where status='Active'",
    )
  ).rows.filter((x: any) =>
    cipher
      .open(x.payload_cipher)
      .phones?.some(
        (p: any) =>
          p.whatsapp &&
          p.status === "valid" &&
          p.number.replace(/\D/g, "") === phone,
      ),
  );
}
export async function verifyDestination(c: any, cipher: any, r: any) {
  const phone = cipher.open(r.phone_cipher).phone;
  const matches = await matchingContacts(c, cipher, phone);
  const other = (
    await c.query(
      "select 1 from ab.wa_threads where phone_digest=$1 and id<>$2",
      [r.phone_digest, r.id],
    )
  ).rowCount;
  requireOk(
    !other && !matches.some((x: any) => x.id !== r.customer_id),
    409,
    "ambiguousContact",
  );
  const active = (
    await c.query(
      "select 1 from ab.customers where id=$1 and company_id=$2 and status='Active'",
      [r.customer_id, r.company_id],
    )
  ).rowCount;
  requireOk(active, 403, "denied");
}
async function ingest(
  c: any,
  cipher: any,
  phone: string,
  external: string,
  origin: "customer" | "phone",
  data: Message,
  actor: string,
  created?: Date,
) {
  const digest = cipher.digest("wa:" + phone);
  await c.query("select pg_advisory_xact_lock(hashtext($1))", [digest]);
  if (
    (
      await c.query(
        "select 1 from ab.wa_delivery where external_id=$1 union all select 1 from ab.wa_pending where external_id=$1",
        [external],
      )
    ).rowCount
  )
    return;
  const routes = (
    await c.query(
      "select t.* from ab.wa_threads t join ab.customers x on x.id=t.customer_id and x.company_id=t.company_id where t.phone_digest=$1 and x.status='Active'",
      [digest],
    )
  ).rows;
  const matches = await matchingContacts(c, cipher, phone);
  if (!routes.length && matches.length === 1)
    routes.push(await bindContact(c, cipher, matches[0].id, phone, actor));
  if (
    routes.length !== 1 ||
    matches.some((x: any) => x.id !== routes[0].customer_id)
  ) {
    await c.query(
      "insert into ab.wa_pending(tenant_id,phone_digest,external_id,payload_cipher,created_at) values(ab.tenant(),$1,$2,$3,coalesce($4,clock_timestamp())) on conflict do nothing",
      [digest, external, cipher.seal({ phone, data, origin }), created || null],
    );
    return;
  }
  await append(
    c,
    cipher,
    routes[0],
    external,
    origin,
    data,
    null,
    undefined,
    created,
  );
}
export function validateMeta(
  raw: Buffer,
  signature: string,
  secret: string,
  numberId: string,
) {
  requireOk(
    secret &&
      numberId &&
      /^sha256=[a-f0-9]{64}$/.test(signature) &&
      timingSafeEqual(
        Buffer.from(signature.slice(7), "hex"),
        createHmac("sha256", secret).update(raw).digest(),
      ),
    403,
    "denied",
  );
  const envelope = JSON.parse(raw.toString());
  requireOk(
    envelope.object === "whatsapp_business_account",
    422,
    "invalidEvent",
  );
  for (const entry of envelope.entry)
    for (const change of entry.changes)
      requireOk(
        change.value.metadata.phone_number_id === numberId,
        403,
        "denied",
      );
  return envelope;
}
export async function verifyDispatch(
  c: any,
  cipher: any,
  id: string,
  data: any,
) {
  const r = (
    await c.query(
      "select t.*,w.sender_id,w.origin,w.created_at from ab.wa_threads t join ab.wa_messages w on w.thread_id=t.id where w.message_id=$1",
      [id],
    )
  ).rows[0];
  requireOk(
    r &&
      canChat(await model(c, r.sender_id, cipher), r) &&
      cipher.open(r.phone_cipher).phone === data.to,
    403,
    "denied",
  );
  await verifyDestination(c, cipher, r);
  requireOk(
    (
      await c.query(
        "select message_id from ab.wa_messages where thread_id=$1 order by id desc limit 1",
        [r.id],
      )
    ).rows[0].message_id === id,
    403,
    "superseded",
  );
  if (r.origin === "erp")
    requireOk(
      (
        await c.query(
          "select 1 from ab.wa_messages where thread_id=$1 and origin='customer' and created_at between now()-interval '24 hours' and now()",
          [r.id],
        )
      ).rowCount,
      403,
      "templateRequired",
    );
  else {
    const a = (
      await c.query("select value from ab.settings where key=$1", [
        data.approvalKey,
      ])
    ).rows[0]?.value;
    requireOk(
      a?.owner === true &&
        a.optIn === true &&
        a.template === true &&
        a.policy === true &&
        a.content === data.content,
      403,
      "approvalRequired",
    );
    await verifyTemplateSpend(c, id);
  }
}
export async function verifyTemplateSpend(c: any, id: string) {
  requireOk(
    (
      await c.query(
        `select 1 from ab.wa_settings where (config->>'rate')::numeric>0 and (config->>'limit')::numeric >= (select sum(greatest(coalesce(actual_aed,estimated_aed,0),(config->>'rate')::numeric)) from ab.wa_messages where paid and ${month}) and exists(select 1 from ab.wa_messages where message_id=$1 and ${month})`,
        [id],
      )
    ).rowCount,
    403,
    "spendingLimit",
  );
}
export async function receiveMeta(
  c: any,
  cipher: any,
  raw: Buffer,
  signature: string,
  secret: string,
  numberId: string,
  actor: string,
  download?: (id: string) => Promise<NonNullable<Message["file"]>>,
) {
  const envelope = validateMeta(raw, signature, secret, numberId);
  for (const entry of envelope.entry)
    for (const change of entry.changes) {
      const v = change.value;
      requireOk(v.metadata.phone_number_id === numberId, 403, "denied");
      if (change.field === "messages")
        for (const st of v.statuses || []) {
          const status = z
            .enum(["sent", "delivered", "read", "failed"])
            .parse(st.status);
          const correlation = z.uuid().safeParse(st.biz_opaque_callback_data);
          if (correlation.success) {
            const job = await c.query(
              "update ab.wa_jobs set state='done',payload_cipher=null where direction='out' and job_key=$1 and state in ('uncertain','dispatching') returning job_key",
              [correlation.data],
            );
            if (job.rowCount)
              await c.query(
                "update ab.wa_delivery set external_id=$2 where message_id=$1",
                [correlation.data, z.string().min(1).max(256).parse(st.id)],
              );
          }
          await c.query(
            `update ab.wa_delivery set status=case when status='sent' or (status='delivered' and $2='read') then $2 else status end,
 paid=coalesce($3,paid),category=coalesce($4,category) where external_id=$1 and origin<>'customer'`,
            [
              st.id,
              status,
              typeof st.pricing?.billable === "boolean"
                ? st.pricing.billable
                : null,
              st.pricing?.category || null,
            ],
          );
        }
      const echo = change.field === "smb_message_echoes";
      if (!echo && change.field !== "messages") continue;
      for (const msg of (echo ? v.message_echoes : v.messages) || []) {
        const phone = z
          .string()
          .regex(/^\d{6,15}$/)
          .parse(echo ? msg.to : msg.from);
        const external = z.string().min(1).max(256).parse(msg.id);
        if (
          (
            await c.query(
              "select 1 from ab.wa_delivery where external_id=$1 union all select 1 from ab.wa_pending where external_id=$1",
              [external],
            )
          ).rowCount
        )
          continue;
        let data: Message;
        if (msg.type === "text") data = message.parse({ text: msg.text.body });
        else {
          requireOk(
            download && ["image", "document"].includes(msg.type),
            422,
            "unsupportedMedia",
          );
          const m = msg[msg.type];
          data = message.parse({
            text: m.caption || "",
            file: await download(z.string().regex(/^\d+$/).parse(m.id)),
          });
        }
        await ingest(
          c,
          cipher,
          phone,
          external,
          echo ? "phone" : "customer",
          data,
          actor,
          msg.timestamp ? new Date(Number(msg.timestamp) * 1000) : undefined,
        );
      }
    }
}
export function registerCommunication(
  app: any,
  authenticated: any,
  cipher: any,
  simulation?: ReturnType<typeof cloudApi>,
  liveTenant?: string,
) {
  const call = (handler: any) =>
    authenticated(async (c: any, m: any, s: any, req: any) => {
      requireOk(!liveTenant || liveTenant === s.tenant_id, 403, "denied");
      requireOk(!s.viewAs && req.query?.asUserId === undefined, 403, "denied");
      if (req.method !== "GET") z.uuid().parse(req.headers["idempotency-key"]);
      return handler(c, m, s, req);
    });
  // Only an offline Graph emulator is bound by the test harness. Never dispatch
  // from a database transaction to a live provider.
  async function dispatch(
    c: any,
    id: string | undefined,
    r: any,
    payload: Parameters<ReturnType<typeof cloudApi>["send"]>[1],
  ) {
    if (!id) return;
    if (liveTenant) {
      const extra =
        "template" in payload
          ? {
              approvalKey:
                "wa-approval:" +
                r.id +
                ":" +
                payload.template.slice(3) +
                ":" +
                payload.locale,
              content:
                serviceTemplates[
                  payload.template.slice(3) as keyof typeof serviceTemplates
                ][languages.indexOf(payload.locale)],
            }
          : {};
      await c.query(
        "insert into ab.wa_jobs(tenant_id,direction,job_key,payload_cipher) values(ab.tenant(),'out',$1,$2)",
        [
          id,
          cipher.seal({
            to: cipher.open(r.phone_cipher).phone,
            input: payload,
            ...extra,
          }),
        ],
      );
      return;
    }
    if (!simulation) return;
    const external = await simulation.send(
      cipher.open(r.phone_cipher).phone,
      payload,
      id,
    );
    await c.query(
      "update ab.wa_delivery set external_id=$2 where message_id=$1",
      [id, external],
    );
  }
  const base = "/api/communication";
  const owner = (m: any) =>
    requireOk(
      m.actor.status === "Active" && m.actor.roleId === "owner",
      403,
      "denied",
    );
  async function threads(c: any, m: any, id?: string) {
    const rows = (
      await c.query(
        `select t.*,x.payload_cipher,x.file_number from ab.wa_threads t join ab.customers x on x.id=t.customer_id and x.company_id=t.company_id where ($1::uuid is null or t.id=$1) for share of x`,
        [id || null],
      )
    ).rows;
    return rows.filter((r: any) => canChat(m, r));
  }
  async function thread(c: any, m: any, req: any) {
    const id = z.uuid().parse(req.params.id);
    if (req.method !== "GET") {
      // Serialize assignment changes with replies before checking current scope.
      await c.query(
        "select thread_id from ab.wa_routes where thread_id=$1 for update",
        [id],
      );
    }
    const [r] = await threads(c, m, id);
    requireOk(r, 403, "denied");
    return r;
  }
  app.post(
    base + "/resolve",
    call(async (c: any, m: any, s: any, req: any) => {
      owner(m);
      const d = z
        .object({ pending: z.uuid(), file: z.string().regex(/^\d{1,18}$/) })
        .strict()
        .parse(req.body);
      const p = (
        await c.query("select * from ab.wa_pending where id=$1", [d.pending])
      ).rows[0];
      requireOk(p, 404, "notFound");
      const customer = (
        await c.query(
          "select id from ab.customers where file_number=$1 and status='Active'",
          [d.file],
        )
      ).rows[0];
      requireOk(customer, 404, "notFound");
      const r = await bindContact(
        c,
        cipher,
        customer.id,
        cipher.open(p.payload_cipher).phone,
        s.user_id,
      );
      const pending = (
        await c.query(
          "select * from ab.wa_pending where phone_digest=$1 order by created_at,id",
          [p.phone_digest],
        )
      ).rows;
      requireOk(
        pending.some((x: any) => x.id === p.id),
        409,
        "alreadyResolved",
      );
      for (const row of pending) {
        const x = cipher.open(row.payload_cipher);
        await append(
          c,
          cipher,
          r,
          row.external_id,
          x.origin,
          x.data,
          null,
          undefined,
          row.created_at,
        );
      }
      await c.query("delete from ab.wa_pending where phone_digest=$1", [
        p.phone_digest,
      ]);
      await audit(
        c,
        s.tenant_id,
        s.user_id,
        "whatsapp_contact_linked",
        "communication",
        r.id,
        ["customer"],
      );
      return { id: r.id };
    }),
  );
  app.post(
    base + "/:id/claim",
    call(async (c: any, m: any, s: any, req: any) => {
      const r = await thread(c, m, req);
      requireOk(
        !r.assigned_to || r.assigned_to === s.user_id,
        409,
        "alreadyClaimed",
      );
      await c.query(
        "update ab.wa_routes set assigned_to=$2 where thread_id=$1",
        [r.id, s.user_id],
      );
      await audit(
        c,
        s.tenant_id,
        s.user_id,
        "whatsapp_claimed",
        "communication",
        r.id,
        ["assigned_to"],
      );
      return { ok: true };
    }),
  );
  app.post(
    base + "/:id/assign",
    call(async (c: any, m: any, s: any, req: any) => {
      owner(m);
      const r = await thread(c, m, req);
      const id = z.uuid().nullable().parse(req.body.user);
      if (id) {
        const target = await model(c, id, cipher);
        requireOk(canChat(target, { ...r, assigned_to: id }), 403, "denied");
      }
      await c.query(
        "update ab.wa_routes set assigned_to=$2 where thread_id=$1",
        [r.id, id],
      );
      if (id) {
        const latest = (
          await c.query(
            "select message_id,origin from ab.wa_messages where thread_id=$1 and status<>'failed' order by id desc limit 1",
            [r.id],
          )
        ).rows[0];
        if (latest?.origin === "customer")
          await notify(c, cipher, { ...r, assigned_to: id }, latest.message_id);
      }
      await audit(
        c,
        s.tenant_id,
        s.user_id,
        "whatsapp_assigned",
        "communication",
        r.id,
        ["assigned_to"],
      );
      return { ok: true };
    }),
  );
  app.post(
    base + "/reconcile",
    call(async (c: any, m: any, s: any, req: any) => {
      owner(m);
      const input = z
        .object({
          id: z.string().regex(/^\d{1,18}$/),
          aed: z.number().min(0).max(1e7).multipleOf(0.000001),
        })
        .strict()
        .parse(req.body);
      const match = await c.query(
        "update ab.wa_delivery set actual_aed=$2 where id=$1 and paid and (actual_aed is null or actual_aed=$2)",
        [input.id, input.aed],
      );
      requireOk(match.rowCount === 1, 409, "billingConflict");
      await audit(
        c,
        s.tenant_id,
        s.user_id,
        "whatsapp_reconciled",
        "communication",
        s.tenant_id,
        ["actual_aed", input.id],
      );
      return { ok: true };
    }),
  );
  app.post(
    base + "/:id/agent-preview",
    call(async (c: any, m: any, s: any, req: any) => {
      owner(m);
      const r = await thread(c, m, req);
      const role = z
        .enum(["manager", "auditor", "collector", "marketer"])
        .parse(req.body.role);
      const action = {
        manager: "plan_directive",
        auditor: "audit_review",
        collector: "collection_followup",
        marketer: "marketing_opportunity",
      }[role] as
        | "plan_directive"
        | "audit_review"
        | "collection_followup"
        | "marketing_opportunity";
      await requireExecutiveDelegation(
        c,
        s.tenant_id,
        [r.company_id],
        role,
        action,
      );
      if (role !== "manager")
        await requireExecutiveDelegation(
          c,
          s.tenant_id,
          [r.company_id],
          "manager",
          "plan_directive",
        );
      const counts = (
        await c.query(
          "select count(*)::int total, count(*) filter(where status='failed')::int failed from ab.wa_messages where thread_id=$1",
          [r.id],
        )
      ).rows[0];
      await audit(
        c,
        s.tenant_id,
        s.user_id,
        "whatsapp_agent_preview",
        "communication",
        r.id,
        [role, action],
      );
      const { locale } = preference(cipher.open(r.payload_cipher));
      const reviewCollection =
        (role === "manager" || role === "collector") &&
        (await collectionReply(c, cipher, r)) &&
        (await supervised(c, r));
      const suggestion = reviewCollection ? "review_collection_reply" : {
        manager: r.assigned_to ? "review_assignment" : "claim_conversation",
        auditor: counts.failed ? "review_failures" : "review_complete",
        collector: "verify_invoice_manually",
        marketer: "review_consent",
      }[role];
      if (req.body.directiveId) {
        const directiveId = z.uuid().parse(req.body.directiveId);
        const key = "group-agent-directive:" + directiveId;
        const row = (
          await c.query(
            "select value from ab.settings where tenant_id=$1 and key=$2 for update",
            [s.tenant_id, key],
          )
        ).rows[0];
        requireOk(row?.value.encrypted, 404, "notFound");
        const d = cipher.open(row.value.encrypted);
        requireOk(
          d.id === directiveId &&
            d.ownerId === s.user_id &&
            d.mode === "executive" &&
            d.companyIds.length === 1 &&
            d.companyIds[0] === r.company_id,
          403,
          "denied",
        );
        requireOk(
          d.status === "review" &&
            !d.previewJob &&
            !d.serviceJob &&
            d.messages.length < 40,
          409,
          "directiveNotReady",
        );
        requireOk(
          role === "manager" ||
            d.tasks.some(
              (task: any) =>
                task.role === role &&
                task.companyId === r.company_id &&
                task.status === "proposed",
            ),
          403,
          "agentTaskRequired",
        );
        // Add a bounded non-personal observation to the same encrypted #208 directive.
        // Never modify task execution status, provider jobs or customer data.
        const text = [
          "WhatsApp",
          role,
          suggestion,
          "total=" + counts.total,
          "failed=" + counts.failed,
          "language=" + locale,
        ].join(" · ");
        const ref = cipher.digest(r.id + ":" + text);
        if (!d.messages.some((x: any) => x.communicationRef === ref)) {
          d.messages.push({ author: "manager", text, communicationRef: ref });
          d.updatedAt = new Date().toISOString();
          await c.query(
            "update ab.settings set value=$3 where tenant_id=$1 and key=$2",
            [
              s.tenant_id,
              key,
              {
                ...row.value,
                updatedAt: d.updatedAt,
                encrypted: cipher.seal(d),
              },
            ],
          );
          await audit(
            c,
            s.tenant_id,
            s.user_id,
            "group_agent_communication_review",
            "group_agent_directive",
            d.id,
            [
              "agent:" + executiveIdentity[role],
              "company:" + r.company_id,
              action,
            ],
          );
        }
      }
      return {
        role,
        action,
        agent: executiveIdentity[role],
        suggestion,
        locale,
        counts,
        send: false,
        personalData: false,
      };
    }),
  );
  app.post(
    base + "/:id/automation",
    call(async (c: any, m: any, s: any, req: any) => {
      owner(m);
      const r = await thread(c, m, req);
      const d = z
        .object({
          event: z.enum(useCases),
          locale: localeSchema.default(
            preference(cipher.open(r.payload_cipher)).locale,
          ),
          expectedLast: z.string().nullable(),
        })
        .strict()
        .parse(req.body);
      const approvals = (
        await c.query(
          "select value from ab.settings where tenant_id=$1 and key=$2",
          [
            s.tenant_id,
            (liveTenant ? "wa-approval:" : "wa-sandbox-approval:") +
              r.id +
              ":" +
              d.event +
              ":" +
              d.locale,
          ],
        )
      ).rows[0]?.value;
      const decision = automationPlan(d.event, {
        owner: approvals?.owner === true,
        optIn: approvals?.optIn === true,
        template: approvals?.template === true,
        policy: approvals?.policy === true,
      });
      requireOk(decision.eligible, 403, "approvalRequired");
      const templates = serviceTemplates[d.event];
      requireOk(
        !liveTenant ||
          approvals.content === templates[languages.indexOf(d.locale)],
        403,
        "approvalRequired",
      );
      const preview = templates[languages.indexOf(d.locale)].replace(
        "{{1}}",
        r.file_number,
      );
      // Synthetic rehearsals only. Client cannot attest to customer consent or Meta approval.
      await verifyDestination(c, cipher, r);
      await reserve(c, s.tenant_id, r.id, d.expectedLast, async (price) => {
        const id = await append(
          c,
          cipher,
          r,
          "template:" + s.user_id + ":" + req.headers["idempotency-key"],
          "automation",
          { text: preview },
          s.user_id,
          { category: "utility", estimate: price },
        );
        await dispatch(c, id, r, {
          template: "ab_" + d.event,
          locale: d.locale,
          reference: r.file_number,
        });
      });
      return { simulated: !liveTenant, enabled: false };
    }),
  );
  app.post(
    base + "/start",
    call(async (c: any, m: any, s: any, req: any) => {
      owner(m);
      const file = z
        .string()
        .regex(/^\d{1,18}$/)
        .parse(req.body.file);
      const customer = (
        await c.query(
          "select id,payload_cipher from ab.customers where file_number=$1 and status='Active' for share",
          [file],
        )
      ).rows[0];
      requireOk(customer, 404, "notFound");
      const contacts = cipher
        .open(customer.payload_cipher)
        .phones.filter((p: any) => p.status === "valid" && p.whatsapp);
      const contact =
        contacts.length === 1
          ? contacts[0]
          : contacts.find((p: any) => p.primary);
      requireOk(contact, 422, "verifiedWhatsAppRequired");
      const phone = z
        .string()
        .regex(/^\d{6,15}$/)
        .parse(contact.number.replace(/\D/g, ""));
      const conflicts = (await matchingContacts(c, cipher, phone)).some(
        (x: any) => x.id !== customer.id,
      );
      requireOk(!conflicts, 409, "ambiguousContact");
      const route = await bindContact(c, cipher, customer.id, phone, s.user_id);
      return { id: route.id };
    }),
  );
  app.get(
    base,
    call(async (c: any, m: any, s: any) => {
      const rows = [];
      const allowed = await threads(c, m);
      const stats = (
        await c.query(
          `
        select w.thread_id,
          count(*) filter(where origin='customer' and n.id is not null and r.notification_id is null)::int unread,
          max(w.id) filter(where origin='customer') incoming,
          max(w.id) filter(where origin<>'customer') outgoing,
          max(w.id) filter(where status<>'failed' and not exists(select 1 from ab.wa_jobs j where j.direction='out' and j.job_key=w.message_id::text and j.state<>'done')) latest, max(w.id) last
        from ab.wa_messages w
        left join ab.finance_notifications n on n.event_key in ('wa:'||w.message_id,'wa-collection:'||w.message_id) and n.user_id=$2 left join ab.notification_receipts r on r.notification_id=n.id and r.user_id=$2
        where w.thread_id=any($1::uuid[]) group by w.thread_id`,
          [allowed.map((r: any) => r.id), s.user_id],
        )
      ).rows;
      const vehicleRows = (
        await c.query(
          `
        select t.id thread_id,v.* from ab.vehicles v join ab.wa_threads t
        on t.customer_id=v.customer_id and t.company_id=v.company_id
        where t.id=any($1::uuid[]) order by v.file_number`,
          [
            allowed
              .filter((r: any) => vehicleRight(m, "view", r.company_id))
              .map((r: any) => r.id),
          ],
        )
      ).rows;
      for (const r of allowed) {
        const info = stats.find((x: any) => x.thread_id === r.id) || {
          unread: 0,
        };
        const vehicles = vehicleRows
          .filter((x: any) => x.thread_id === r.id)
          .map((v: any) => {
            const { plate, fileNumber } = vehicleData(v, cipher);
            return { plate, fileNumber };
          });
        const co = m.state.companies.find((x: any) => x.id === r.company_id);
        rows.push({
          id: r.id,
          customer: r.customer_id,
          name: cipher.open(r.payload_cipher).fullName,
          phone: cipher.open(r.phone_cipher).phone,
          file: r.file_number,
          companyAr: co?.arabicName,
          companyEn: co?.englishName,
          vehicles,
          ...info,
        });
      }
      return {
        rows,
        owner: m.actor.roleId === "owner",
        pending:
          m.actor.roleId === "owner"
            ? (
                await c.query(
                  "select distinct on(phone_digest) id,payload_cipher from ab.wa_pending order by phone_digest,created_at desc",
                )
              ).rows.map((p: any) => {
                const d = cipher.open(p.payload_cipher);
                return {
                  id: p.id,
                  phone: d.phone,
                  text: d.data.text,
                  kind: d.data.file?.mime,
                };
              })
            : [],
      };
    }),
  );
  app.get(
    base + "/:id",
    call(async (c: any, m: any, s: any, req: any) => {
      const r = await thread(c, m, req);
      const messages = (
        await c.query(
          "select w.*,a.payload_cipher attachment,j.state job from ab.wa_messages w left join ab.wa_media a on a.message_id=w.message_id and a.expires_at>now() left join ab.wa_jobs j on j.direction='out' and j.job_key=w.message_id::text where w.thread_id=$1 order by w.id",
          [r.id],
        )
      ).rows.map((x: any) => ({
        id: x.id,
        origin: x.origin,
        kind: x.kind,
        status:
          !x.job || x.job === "done"
            ? x.status
            : x.job === "dead"
              ? "failed"
              : x.job,
        sender: x.sender_id,
        senderName:
          m.state.users.find((u: any) => u.id === x.sender_id)?.username ||
          null,
        date: x.created_at,
        ...cipher.open(x.payload_cipher),
        file:
          x.attachment && (!x.job || x.job === "done")
            ? cipher.open(x.attachment)
            : undefined,
        translations: Object.fromEntries(
          languages.map((l) => [
            l,
            translate(cipher.open(x.payload_cipher).text, l),
          ]),
        ),
      }));
      const links = [];
      for (const link of (
        await c.query("select task_id from ab.wa_links where thread_id=$1", [
          r.id,
        ])
      ).rows) {
        try {
          const t = await task(c, m, link.task_id);
          if (t.company_id === r.company_id)
            links.push({ number: t.task_number, state: t.state });
        } catch (e: any) {
          if (e.status !== 403) throw e;
        }
      }
      return {
        messages,
        links,
        ...preference(cipher.open(r.payload_cipher)),
        assigned: r.assigned_to,
        staff:
          m.actor.roleId === "owner"
            ? m.state.users
                .filter(
                  (u: any) =>
                    u.status === "Active" &&
                    u.companyIds.includes(r.company_id),
                )
                .map((u: any) => ({
                  id: u.id,
                  name: u.nameEn || u.nameAr || u.username,
                }))
            : [],
      };
    }),
  );
  app.post(
    base + "/:id/read",
    call(async (c: any, m: any, s: any, req: any) => {
      const r = await thread(c, m, req);
      await c.query(
        `insert into ab.notification_receipts(tenant_id,notification_id,user_id)
 select $1,n.id,$3 from ab.finance_notifications n join ab.wa_messages w on n.event_key in ('wa:'||w.message_id,'wa-collection:'||w.message_id)
 where n.user_id=$3 and w.thread_id=$2 and w.id<=$4 and exists(select 1 from ab.wa_messages where thread_id=$2 and id=$4)
 on conflict do nothing`,
        [
          s.tenant_id,
          r.id,
          s.user_id,
          z
            .string()
            .regex(/^\d{1,18}$/)
            .parse(req.body.last),
        ],
      );
      return { ok: true };
    }),
  );
  app.post(
    base + "/:id/link",
    call(async (c: any, m: any, s: any, req: any) => {
      const r = await thread(c, m, req);
      const target = (
        await c.query(
          "select id from ab.tasks where company_id=$1 and task_number=$2",
          [
            r.company_id,
            z
              .string()
              .regex(/^\d{1,18}$/)
              .parse(req.body.number),
          ],
        )
      ).rows[0];
      requireOk(target, 403, "denied");
      await task(c, m, target.id);
      await c.query(
        "insert into ab.wa_links values($1,$2,$3) on conflict do nothing",
        [s.tenant_id, r.id, target.id],
      );
      return { ok: true };
    }),
  );
  app.post(
    base + "/:id/translate",
    call(async (c: any, m: any, s: any, req: any) => {
      const r = await thread(c, m, req);
      const target = localeSchema.parse(
        req.body.locale || preference(cipher.open(r.payload_cipher)).locale,
      );
      const text = z.string().min(1).max(4096).parse(req.body.text);
      const translated = translate(text, target);
      return {
        translated,
        parts: translated
          ? []
          : translationParts(text, cipher.open(r.payload_cipher).fullName),
      };
    }),
  );
  app.post(
    base + "/:id/message",
    call(async (c: any, m: any, s: any, req: any) => {
      const r = await thread(c, m, req);
      const { origin, expectedLast, locale, original, ...body } = req.body;
      requireOk(!liveTenant || origin === "erp", 403, "simulationDisabled");
      const language = localeSchema.parse(
        locale || preference(cipher.open(r.payload_cipher)).locale,
      );
      const parsed = message.parse(body);
      if (original !== undefined)
        requireOk(
          checkedTranslation(
            z.string().min(1).max(4096).parse(original),
            language,
            parsed.text,
            cipher.open(r.payload_cipher).fullName,
          ),
          422,
          "translationMismatch",
        );
      const record = {
        ...parsed,
        locale: language,
        original: original || undefined,
      };
      if (origin !== "erp") owner(m);
      const source = z.enum(["customer", "phone", "erp"]).parse(origin);
      const key = z.uuid().parse(req.headers["idempotency-key"]);
      if (source === "erp") {
        await verifyDestination(c, cipher, r);
        await lockReply(c, r.id, expectedLast);
        if (
          !r.assigned_to &&
          !["owner", "general_manager", "regional_manager"].includes(
            m.actor.roleId,
          )
        )
          await c.query(
            "update ab.wa_routes set assigned_to=$2 where thread_id=$1",
            [r.id, s.user_id],
          );
        const eligible = await c.query(
          "select 1 from ab.wa_messages where thread_id=$1 and origin='customer' and created_at between now()-interval '24 hours' and clock_timestamp()",
          [r.id],
        );
        requireOk(eligible.rowCount, 409, "templateRequired");
      }
      const id = await append(
        c,
        cipher,
        r,
        (liveTenant ? "queued:" : "sandbox:") + s.user_id + ":" + key,
        source,
        record,
        source === "erp" ? s.user_id : null,
      );
      if (source === "erp") await dispatch(c, id, r, message.parse(body));
      return { simulated: !liveTenant };
    }),
  );
  app.post(
    base + "/settings",
    call(async (c: any, m: any, s: any, req: any) => {
      owner(m);
      await c.query(
        "insert into ab.wa_settings values($1,$2) on conflict(tenant_id) do update set config=ab.wa_settings.config || excluded.config",
        [s.tenant_id, settings.parse(req.body)],
      );
      return { ok: true };
    }),
  );
  app.get(
    base + "/report",
    call(async (c: any, m: any) => {
      owner(m);
      const config = costs(
        (await c.query("select config from ab.wa_settings")).rows[0]?.config,
      );
      const queue = (
        await c.query(
          "select direction,state,count(*)::int total from ab.wa_jobs where state<>'done' group by direction,state",
        )
      ).rows;
      const counts = (
        await c.query(
          `select count(*) filter(where origin='customer')::int incoming,count(*) filter(where origin<>'customer')::int outgoing,
 count(*) filter(where kind='template')::int templates,
 sum(coalesce(estimated_aed,$1::numeric)) filter(where paid) estimated,
 sum(coalesce(actual_aed,estimated_aed,$1::numeric)) filter(where paid) committed,
 count(*) filter(where paid)::int paid,count(*) filter(where not paid)::int free,
 count(*) filter(where kind='text')::int texts,count(*) filter(where kind='image')::int images,count(*) filter(where kind='document')::int documents,
 case when count(*) filter(where paid and actual_aed is null)=0 then sum(actual_aed) filter(where paid) end actual
 from ab.wa_messages where ${month}`,
          [config.rate],
        )
      ).rows[0];
      const byCategory = (
        await c.query(
          "select category,count(*)::int messages from ab.wa_messages where " +
            month +
            " group by category order by category",
        )
      ).rows;
      const estimate =
        counts.estimated === null ? null : Number(counts.estimated);
      const committed = Number(counts.committed || 0);
      delete counts.committed;
      delete counts.estimated;
      return {
        unsettled: (
          await c.query(
            "select id,category from ab.wa_messages where paid and actual_aed is null and " +
              month,
          )
        ).rows,
        byCategory,
        queue,
        templates: serviceTemplates,
        counts,
        config,
        estimate,
        warning:
          (config.limit !== null && committed >= config.limit * 0.8) ||
          (config.freeLimit !== null && counts.free >= config.freeLimit * 0.8),
        automations: useCases.map((event) => ({ event, enabled: false })),
      };
    }),
  );
}
