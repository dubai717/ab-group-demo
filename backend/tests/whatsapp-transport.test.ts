import { test } from "node:test";
import { communicationFixture } from "./communication-fixture.js";
import { build } from "../src/app.js";
import { worker } from "../src/whatsapp-worker.js";
import { createHmac, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
test("queued HTTP contract with synthetic Graph only", async () => {
  const f = await communicationFixture(),
    b = { ...f.webhook!, graph: f.webhook!.emulator };
  const origin = "http://127.0.0.1:3100";
  const app = await build({
    pool: f.runtime,
    communicationTransport: b,
    key: f.secret.key,
    origin,
    secureCookies: false,
    auth: f.auth,
    objects: f.objects,
    scan: async () => "clean",
  });
  try {
    const q = worker(f.runtime, f.cipher, b);
    const common = { origin, "x-ab-request": "1" };
    const login = await app.inject({
      method: "POST",
      url: "/api/login",
      headers: common,
      payload: { username: f.username, password: f.password },
    });
    assert.equal(login.statusCode, 200);
    const cookie = String(login.headers["set-cookie"]).split(";")[0];
    const csrf = (
      await app.inject({
        method: "GET",
        url: "/api/bootstrap",
        headers: { cookie },
      })
    ).json().csrfToken;
    const path = "/api/communication/" + f.threads[0];
    const read = async () =>
      (
        await app.inject({ method: "GET", url: path, headers: { cookie } })
      ).json();
    const post = async (payload: any, key = randomUUID()) =>
      app.inject({
        method: "POST",
        url: path + "/message",
        headers: {
          ...common,
          cookie,
          "x-csrf-token": csrf,
          "idempotency-key": key,
        },
        payload,
      });
    const first = await read();
    const payload = {
      origin: "erp",
      locale: "ml",
      original: "Hello Noor",
      text: "നമസ്കാരം Noor",
      expectedLast: first.messages.at(-1).id,
    };
    assert.equal((await post({ ...payload, origin: "phone" })).statusCode, 403);
    assert.equal(
      (await post({ ...payload, text: "നമസ്കാരം Noor 9" })).statusCode,
      422,
    );
    const key = randomUUID();
    for (let i = 0; i < 2; i++) {
      const res = await post(payload, key);
      assert.equal(res.statusCode, 200, res.body);
    }
    await q.tick();
    const sent = (await read()).messages.at(-1);
    assert.equal(sent.original, payload.original);
    assert.equal(sent.status, "sent");
    assert.equal(sent.locale, "ml");
    assert.deepEqual(f.cloudRequests, ["text"]);
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: b.numberId },
                messages: [
                  {
                    id: "wamid.testPDF",
                    type: "document",
                    from: "000000000",
                    document: { id: "456", caption: "Thank you" },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const sig =
      "sha256=" + createHmac("sha256", b.secret).update(body).digest("hex");
    for (let i = 0; i < 2; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/webhooks/whatsapp",
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256": sig,
        },
        payload: body,
      });
      assert.equal(res.statusCode, 200, res.body);
    }
    await q.tick();
    const rows = (await read()).messages;
    assert.equal(rows.length, first.messages.length + 2);
    assert.equal(rows.at(-1).file.mime, "application/pdf");
    assert.equal(rows.at(-1).translations.ur, "شکریہ");
  } finally {
    await app.close();
    await f.close();
  }
});
