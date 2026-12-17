import { checkedTranslation } from "../src/communication-language.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { transaction } from "../src/core.js";
import { append } from "../src/communication.js";
import { cloudApi } from "../src/whatsapp-cloud.js";
import { documentScanner } from "../src/document-scanner.js";
import {
  worker,
  queueInbound,
  officialTransport,
} from "../src/whatsapp-worker.js";
import {
  serviceTemplates,
  languages,
  translate,
  preference,
} from "../src/communication-language.js";
import { communicationFixture } from "./communication-fixture.js";
test("four language drafts round trip and preserve all protected values", () => {
  assert.deepEqual(preference({ nationality: "India" }), {
    locale: "en",
    missingLanguage: true,
  });
  for (const [i, lang] of languages.entries()) {
    assert.equal(preference({ communicationLanguage: lang }).locale, lang);
    for (const row of Object.values(serviceTemplates)) {
      assert.equal(row.length, 4);
      assert.equal(row[i].split("{{1}}").length, 2);
      assert.equal(
        translate(row[1].replace("{{1}}", "INV-09"), lang),
        row[i].replace("{{1}}", "INV-09"),
      );
    }
    const source =
      "Hello أحمد Khan\nInvoice number INV-009\nAmount AED 1,100.50\nAppointment 04/05/2026";
    assert.equal(translate(translate(source, lang)!, "en"), source);
    assert.equal(translate("unknown free text", lang), null);
  }
});
test("shared document scanner contract rejects invalid verdicts and redirects", async () => {
  const endpoint = new URL("https://scanner.invalid/check");
  for (const status of ["clean", "rejected", "other"]) {
    const scan = documentScanner(endpoint, randomUUID(), async (url, init) => {
      assert.equal(init?.redirect, "error");
      assert.equal((init?.headers as any)["Content-Type"], "application/pdf");
      return Response.json({ status });
    });
    const result = scan(Buffer.from("%PDF-1.4"), "application/pdf");
    if (status === "other") await assert.rejects(result);
    else assert.equal(await result, status);
  }
});
test("durable Graph queue retries rate limit, fences concurrent claims, reconciles uncertain POST and expires media", async () => {
  const f = await communicationFixture();
  try {
    const tx = <T>(fn: (c: any) => Promise<T>) =>
      transaction(f.runtime, f.org.tenant, f.org.user, fn);
    const b = {
      tenant: f.org.tenant,
      actor: f.org.user,
      secret: randomUUID(),
      verifyToken: randomUUID(),
      numberId: "100",
    };
    assert.throws(() =>
      officialTransport(
        b,
        {
          token: randomUUID(),
          scanner: new URL("https://scanner.invalid"),
          scannerToken: randomUUID(),
          version: "v23.0",
        },
        { ownerApproved: false, coexistenceConfirmed: true },
      ),
    );
    let calls = 0;
    const graph = cloudApi({
      version: "v23.0",
      numberId: b.numberId,
      token: randomUUID(),
      scan: async () => "clean",
      request: async () => {
        calls++;
        if (calls === 1) return new Response(null, { status: 429 });
        throw Error("connection lost");
      },
    });
    const q = worker(f.runtime, f.cipher, { ...b, graph });
    const id = await tx(async (c) => {
      const r = (
        await c.query("select * from ab.wa_threads where id=$1", [f.threads[0]])
      ).rows[0];
      const id = await append(
        c,
        f.cipher,
        r,
        randomUUID(),
        "erp",
        { text: "Hello" },
        f.org.user,
      );
      await c.query(
        "insert into ab.wa_jobs(tenant_id,job_key,direction,payload_cipher) values(ab.tenant(),$1,'out',$2)",
        [id, f.cipher.seal({ to: "000000000", input: { text: "Hello" } })],
      );
      return id;
    });
    const state = async () =>
      (
        await f.admin.query("select state from ab.wa_jobs where job_key=$1", [
          id,
        ])
      ).rows[0].state;
    await Promise.all([q.tick(), q.tick()]);
    assert.equal(calls, 1);
    assert.equal(await state(), "ready");
    await f.admin.query("update ab.wa_jobs set available_at=now()");
    await q.tick();
    assert.equal(await state(), "uncertain");
    assert.equal(await q.tick(), false);
    assert.equal(calls, 2);
    const raw = Buffer.from(
      JSON.stringify({
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: {
                  metadata: { phone_number_id: b.numberId },
                  statuses: [
                    {
                      id: "wamid.confirmed",
                      status: "read",
                      biz_opaque_callback_data: id,
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    const sig =
      "sha256=" + createHmac("sha256", b.secret).update(raw).digest("hex");
    await assert.rejects(
      tx((c) => queueInbound(c, f.cipher, b, raw, "invalid")),
    );
    for (let i = 0; i < 2; i++)
      await tx((c) => queueInbound(c, f.cipher, b, raw, sig));
    await q.tick();
    assert.equal(await state(), "done");
    assert.equal(
      (
        await f.admin.query(
          "select status from ab.wa_delivery where external_id='wamid.confirmed'",
        )
      ).rows[0].status,
      "read",
    );
    assert.equal(await q.tick(), false);
    await f.admin.query(
      "insert into ab.wa_media values($1,$2,$3,now()-interval '1 day')",
      [b.tenant, id, f.cipher.seal({})],
    );
    await q.sweep();
    assert.equal(
      (await f.admin.query("select * from ab.wa_media")).rowCount,
      0,
    );
  } finally {
    await f.close();
  }
});

test("on-device translations preserve customer name, dates, invoice identifiers and amounts", () => {
  const source = "Please check INV-909 for Noor on 12/02/2026 AED 400.50";
  const translated =
    "يرجى التحقق من INV-909 لصالح Noor بتاريخ 12/02/2026 AED 400.50";
  assert(checkedTranslation(source, "ar", translated, "Noor Khan"));
  for (const token of ["INV", "INV-909", "Noor", "12/02/2026", "AED", "400.50"])
    assert(
      !checkedTranslation(
        source,
        "ar",
        translated.replace(token, "X"),
        "Noor Khan",
      ),
    );
});
