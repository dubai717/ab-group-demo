import { collectionRecipient } from "./communication-operations.js";
import webpush from "web-push";
import { z } from "zod";
import { model } from "./data.js";
import { requireOk } from "./core.js";
import { canChat } from "./communication.js";

export const subscription = z
  .object({
    endpoint: z
      .string()
      .url()
      .max(2048)
      .refine((value) => {
        const url = new URL(value);
        return (
          url.protocol === "https:" &&
          !url.port &&
          !url.username &&
          !url.password &&
          [
            "fcm.googleapis.com",
            "updates.push.services.mozilla.com",
            "web.push.apple.com",
            "push.services.mozilla.com",
          ].includes(url.hostname)
        );
      }),
    keys: z
      .object({
        auth: z.string().base64url().length(22),
        p256dh: z.string().base64url().length(87),
      })
      .strict(),
    expirationTime: z.number().nullish(),
  })
  .strict();
export function registerPush(
  app: any,
  call: any,
  cipher: any,
  publicKey?: string,
) {
  app.get(
    "/api/communication/push-key",
    call(async () => ({ publicKey: publicKey || null })),
  );
  app.post(
    "/api/communication/device",
    call(async (c: any, m: any, s: any, req: any) => {
      requireOk(publicKey && !s.viewAs, 403, "denied");
      const sub = subscription.parse(req.body);
      await c.query(
        "insert into ab.wa_devices values($1,$2,$3,$4) on conflict(tenant_id,digest) do update set user_id=excluded.user_id,subscription_cipher=excluded.subscription_cipher",
        [s.tenant_id, s.user_id, cipher.digest(sub.endpoint), cipher.seal(sub)],
      );
      return { ok: true };
    }),
  );
}
// A worker must supply a tenant transaction and explicitly inject its transport.
// Device payload contains no contact, number or message content.
export async function deliverPush(
  c: any,
  cipher: any,
  vapid: { publicKey: string; privateKey: string; subject: string },
  send: typeof webpush.sendNotification,
) {
  const jobs = (
    await c.query(`select q.*,n.event_key,n.user_id,n.entity_id,d.subscription_cipher,r.notification_id receipt
 from ab.wa_push q join ab.finance_notifications n on n.id=q.notification_id
 left join ab.wa_devices d on d.user_id=n.user_id and d.digest=q.device
 left join ab.notification_receipts r on r.notification_id=n.id and r.user_id=n.user_id
 where q.state='pending' order by n.created_at limit 25 for update of q skip locked`)
  ).rows;
  for (const job of jobs) {
    let state = "expired";
    const thread = (
      await c.query(
        "select t.* from ab.wa_threads t join ab.customers x on x.id=t.customer_id and x.company_id=t.company_id join ab.users u on u.id=$2 and u.status='Active' where t.id=$1",
        [job.entity_id, job.user_id],
      )
    ).rows[0];
    if (
      thread &&
      job.subscription_cipher &&
      !job.receipt &&
      canChat(await model(c, job.user_id, cipher), thread) &&
      (!job.event_key.startsWith("wa-collection:") ||
        (await collectionRecipient(
          c,
          await model(c, job.user_id, cipher),
          thread,
        )))
    ) {
      try {
        const sub = subscription.parse(cipher.open(job.subscription_cipher));
        await send(
          sub,
          JSON.stringify({ id: job.notification_id, thread: job.entity_id }),
          { vapidDetails: vapid, TTL: 300, timeout: 5000 },
        );
        state = "sent";
      } catch (e: any) {
        if (![404, 410].includes(e.statusCode)) continue;
      }
    }
    await c.query(
      "update ab.wa_push set state=$3 where notification_id=$1 and device=$2",
      [job.notification_id, job.device, state],
    );
  }
}

export type BackgroundPush = {
  vapid: { publicKey: string; privateKey: string; subject: string };
  send: typeof webpush.sendNotification;
};
// Registered only when a transport and keys are explicitly supplied together.
export function attachPushWorker(app: any, run: () => Promise<void>) {
  let active: Promise<void> | undefined,
    closed = false;
  const timer = setInterval(() => {
    if (closed || active) return;
    active = run()
      .catch(() => {
        app.log.warn("communication push deferred");
      })
      .finally(() => {
        active = undefined;
      });
  }, 15000);
  timer.unref();
  app.addHook("onClose", async () => {
    closed = true;
    clearInterval(timer);
    await active;
  });
}
