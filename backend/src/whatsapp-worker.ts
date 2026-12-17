import {
  verifyOperation,
  financialDocument,
} from "./communication-operations.js";
import {
  collectReportNotices,
  verifyReportNotice,
} from "./whatsapp-reports.js";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { transaction, requireOk, security } from "./core.js";
import { cloudApi, type CloudFile } from "./whatsapp-cloud.js";
import { documentScanner } from "./document-scanner.js";
import { receiveMeta, validateMeta, verifyDispatch } from "./communication.js";
import { z } from "zod";
type Binding = {
  tenant: string;
  actor: string;
  secret: string;
  numberId: string;
  verifyToken: string;
};
type Cipher = ReturnType<typeof security>;
type Graph = ReturnType<typeof cloudApi>;
export type Transport = Binding & { graph: Graph; reportNotices?: boolean };
// No environment autostart. Only construct in a separately approved composition root.
export function officialTransport(
  binding: Binding,
  credentials: {
    version: string;
    token: string;
    scanner: URL;
    scannerToken: string;
  },
  approval: {
    ownerApproved: boolean;
    coexistenceConfirmed: boolean;
    reportNotices?: boolean;
  },
): Transport {
  requireOk(
    approval.ownerApproved === true &&
      approval.coexistenceConfirmed === true &&
      binding.secret &&
      binding.verifyToken &&
      credentials.token,
    403,
    "activationBlocked",
  );
  return {
    ...binding,
    reportNotices: approval.reportNotices === true,
    graph: cloudApi({
      version: credentials.version,
      numberId: binding.numberId,
      token: credentials.token,
      request: fetch,
      scan: documentScanner(credentials.scanner, credentials.scannerToken),
    }),
  };
}
export async function queueInbound(
  c: PoolClient,
  cipher: Cipher,
  b: Binding,
  raw: Buffer,
  signature: string,
) {
  validateMeta(raw, signature, b.secret, b.numberId);
  await c.query(
    "insert into ab.wa_jobs(tenant_id,direction,job_key,payload_cipher) values(ab.tenant(),'in',$1,$2) on conflict do nothing",
    [
      createHash("sha256").update(raw).digest("hex"),
      cipher.seal({ raw: raw.toString("base64"), signature }),
    ],
  );
}
export function worker(pool: Pool, cipher: Cipher, b: Transport) {
  const tx = <T>(fn: (c: PoolClient) => Promise<T>) =>
    transaction(pool, b.tenant, b.actor, fn);
  async function sweep() {
    await tx(async (c) => {
      await c.query("delete from ab.wa_media where expires_at<=now()");
      await c.query(
        "delete from ab.wa_pending where created_at<now()-interval '30 days'",
      );
      await c.query(
        "update ab.wa_jobs set state=case when state='dispatching' then 'uncertain' when attempts>=5 or created_at<now()-interval '1 day' then 'dead' else 'ready' end where state in ('working','dispatching','ready') and available_at<=now()",
      );
      await c.query(
        "update ab.wa_jobs set payload_cipher=null where state in ('dead','uncertain') and payload_cipher is not null",
      );
      await c.query(
        "delete from ab.wa_jobs where direction='in' and state in ('done','dead') and created_at<now()-interval '30 days'",
      );
    });
    if (b.reportNotices === true)
      await tx((c) => collectReportNotices(c, cipher, b.tenant, b.numberId));
  }
  async function tick() {
    const j = await tx(
      async (c) =>
        (
          await c.query(`with pick as (select job_key,direction from ab.wa_jobs where state='ready' and available_at<=now() order by created_at for update skip locked limit 1)
 update ab.wa_jobs j set state='working',attempts=attempts+1,available_at=now()+interval '3 minutes' from pick where j.job_key=pick.job_key and j.direction=pick.direction returning j.*`)
        ).rows[0],
    );
    if (!j) return false;
    const key = [j.direction, j.job_key, j.attempts];
    const fence =
      "direction=$1 and job_key=$2 and attempts=$3 and state in ('working','dispatching')";
    async function own(c: PoolClient) {
      requireOk(
        (
          await c.query(
            "select 1 from ab.wa_jobs where " + fence + " for update",
            key,
          )
        ).rowCount,
        409,
        "staleLease",
      );
    }
    let dispatched = false;
    try {
      const data = cipher.open(j.payload_cipher);
      if (j.direction === "in") {
        const raw = Buffer.from(data.raw, "base64");
        const envelope = validateMeta(
          raw,
          data.signature,
          b.secret,
          b.numberId,
        );
        const files = new Map<string, CloudFile>();
        for (const entry of envelope.entry)
          for (const { field, value: v } of entry.changes) {
            for (const msg of (field === "messages"
              ? v.messages
              : field === "smb_message_echoes"
                ? v.message_echoes
                : []) || []) {
              if (["image", "document"].includes(msg.type)) {
                const id = msg[msg.type].id;
                if (!files.has(id)) files.set(id, await b.graph.download(id));
              }
            }
          }
        await tx(async (c) => {
          await own(c);
          await receiveMeta(
            c,
            cipher,
            raw,
            data.signature,
            b.secret,
            b.numberId,
            b.actor,
            async (id) => files.get(id)!,
          );
          await c.query(
            "update ab.wa_jobs set state='done',payload_cipher=null where " +
              fence,
            key,
          );
        });
      } else {
        let input = data.input;
        if (data.operation) {
          const x = await tx(async (c) => {
            await own(c);
            await verifyDispatch(c, cipher, j.job_key, data);
            return verifyOperation(
              c,
              cipher,
              b.tenant,
              b.numberId,
              j.job_key,
              data,
            );
          });
          input = { ...input, document: await financialDocument(x) };
        }
        const external = await b.graph.send(
          data.to,
          input,
          j.job_key,
          async () => {
            await tx(async (c) => {
              await own(c);
              if (data.staff) {
                requireOk(b.reportNotices === true, 403, "channelDisabled");
                await verifyReportNotice(
                  c,
                  cipher,
                  b.tenant,
                  b.numberId,
                  j.job_key,
                  data,
                );
              } else {
                if (data.operation)
                  await verifyOperation(
                    c,
                    cipher,
                    b.tenant,
                    b.numberId,
                    j.job_key,
                    data,
                  );
                await verifyDispatch(c, cipher, j.job_key, data);
              }
              await c.query(
                "update ab.wa_jobs set state='dispatching' where " + fence,
                key,
              );
            });
            dispatched = true;
          },
        );
        await tx(async (c) => {
          await own(c);
          await c.query(
            "update ab.wa_delivery set external_id=$2 where message_id=$1",
            [j.job_key, external],
          );
          await c.query(
            "update ab.wa_jobs set state='done',payload_cipher=null where " +
              fence,
            key,
          );
        });
      }
    } catch (e: any) {
      // A network failure after POST may mean acceptance. Await a signed callback.
      const rejected =
        e.graphStatus >= 400 && e.graphStatus < 500 && e.graphStatus !== 408;
      const state =
        dispatched && !rejected
          ? "uncertain"
          : j.attempts >= 5 ||
              e instanceof z.ZodError ||
              e.status === 403 ||
              e.status === 422 ||
              (rejected && e.graphStatus !== 429)
            ? "dead"
            : "ready";
      await tx(async (c) => {
        const changed = await c.query(
          "update ab.wa_jobs set state=$4,payload_cipher=case when $4='ready' then payload_cipher end,available_at=now()+interval '10 seconds'*power(2,attempts) where " +
            fence,
          [...key, state],
        );
        // Only definite rejections release reserved spend. Ambiguous POSTs stay reserved.
        if (changed.rowCount && j.direction === "out" && state === "dead") {
          await c.query(
            "update ab.wa_delivery set status='failed',paid=false,estimated_aed=null where message_id=$1 and actual_aed is null and status='sent'",
            [j.job_key],
          );
        }
      });
    }
    return true;
  }
  return { tick, sweep };
}
