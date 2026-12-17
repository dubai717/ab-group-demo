// No transport or credentials are constructed by the ERP entrypoint.
// Graph requests are dependency-injected for offline contract tests.
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { requireOk } from "./core.js";
export type CloudFile = {
  mime: "image/png" | "image/jpeg" | "application/pdf";
  base64: string;
};
type Options = {
  version: string;
  numberId: string;
  token: string;
  request: typeof fetch;
  scan: (bytes: Buffer, mime: string) => Promise<string>;
};
export function challenge(query: any, token: string) {
  const digest = (v: string) => createHash("sha256").update(v).digest();
  requireOk(
    token &&
      query["hub.mode"] === "subscribe" &&
      typeof query["hub.verify_token"] === "string" &&
      timingSafeEqual(digest(token), digest(query["hub.verify_token"])),
    403,
    "denied",
  );
  return z
    .string()
    .regex(/^\d{1,128}$/)
    .parse(query["hub.challenge"]);
}
export function cloudApi(opts: Options) {
  const id = z.string().regex(/^\d{1,30}$/);
  const base =
    "https://graph.facebook.com/" +
    z
      .string()
      .regex(/^v\d{1,3}\.\d+$/)
      .parse(opts.version) +
    "/";
  const sender = base + id.parse(opts.numberId);
  const headers = { Authorization: "Bearer " + opts.token };
  async function request(url: string, init: RequestInit = {}) {
    requireOk(opts.token, 503, "missingSecret");
    const response = await opts.request(url, {
      ...init,
      headers: { ...headers, ...init.headers },
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok)
      throw Object.assign(new Error("metaRequestFailed"), {
        graphStatus: response.status,
      });
    return response;
  }
  async function download(mediaId: string): Promise<CloudFile> {
    const meta = await (
      await request(
        base + id.parse(mediaId) + "?phone_number_id=" + opts.numberId,
      )
    ).json();
    const url = new URL(meta.url);
    requireOk(
      url.origin === "https://lookaside.fbsbx.com" &&
        !url.username &&
        !url.password &&
        Number(meta.file_size) <= 524288,
      422,
      "invalidMedia",
    );
    const mime = z
      .enum(["image/png", "image/jpeg", "application/pdf"])
      .parse(meta.mime_type);
    const stream = (await request(url.href)).body;
    requireOk(stream, 422, "emptyMedia");
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of stream) {
      length += chunk.length;
      requireOk(length <= 524288, 422, "oversizeMedia");
      chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks);
    requireOk(
      length === Number(meta.file_size) &&
        createHash("sha256").update(bytes).digest("hex") === meta.sha256 &&
        (await opts.scan(bytes, mime)) === "clean",
      422,
      "unsafeMedia",
    );
    return { mime, base64: bytes.toString("base64") };
  }
  async function send(
    to: string,
    input:
      | { text: string; file?: CloudFile }
      | {
          template: string;
          document?: CloudFile;
          locale: "ar" | "en" | "ur" | "ml";
          reference: string;
        },
    correlation: string,
    beforeDispatch?: () => Promise<void>,
  ) {
    const payload: any = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: z
        .string()
        .regex(/^\d{6,15}$/)
        .parse(to),
      biz_opaque_callback_data: z.uuid().parse(correlation),
    };
    async function upload(file: CloudFile) {
      const { mime, base64 } = file,
        bytes = Buffer.from(base64, "base64");
      requireOk(
        bytes.length <= 524288 && (await opts.scan(bytes, mime)) === "clean",
        422,
        "unsafeMedia",
      );
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append("type", mime);
      form.append(
        "file",
        new Blob([new Uint8Array(bytes)], { type: mime }),
        "attachment." + mime.split("/")[1],
      );
      return id.parse(
        (
          await (
            await request(sender + "/media", { method: "POST", body: form })
          ).json()
        ).id,
      );
    }
    if ("template" in input) {
      payload.type = "template";
      payload.template = {
        name: z
          .string()
          .regex(/^[a-z_0-9]{1,100}$/)
          .parse(input.template),
        language: { code: input.locale },
        components:
          input.template === "ab_staff_report_v1"
            ? [
                {
                  type: "button",
                  sub_type: "url",
                  index: "0",
                  parameters: [
                    { type: "text", text: z.uuid().parse(input.reference) },
                  ],
                },
              ]
            : [
                {
                  type: "body",
                  parameters: [{ type: "text", text: input.reference }],
                },
              ],
      };
      if (input.template === "ab_invoice_due") {
        requireOk(
          !input.document && input.reference === "",
          422,
          "invalidTemplate",
        );
        delete payload.template.components;
      }
      if (input.document) {
        requireOk(
          input.document.mime === "application/pdf" &&
            ["ab_invoice_issued", "ab_payment_received"].includes(
              input.template,
            ),
          422,
          "invalidTemplate",
        );
        payload.template.components = [
          {
            type: "header",
            parameters: [
              {
                type: "document",
                document: {
                  id: await upload(input.document),
                  filename:
                    input.template !== "ab_payment_received"
                      ? "invoice.pdf"
                      : "receipt.pdf",
                },
              },
            ],
          },
        ];
      }
    } else if (input.file) {
      const { mime } = input.file;
      payload.type = mime === "application/pdf" ? "document" : "image";
      payload[payload.type] = {
        id: await upload(input.file),
        caption: z.string().max(1024).parse(input.text),
      };
    } else {
      payload.type = "text";
      payload.text = {
        body: z.string().trim().min(1).max(4096).parse(input.text),
      };
    }
    await beforeDispatch?.();
    const result = await (
      await request(sender + "/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
    ).json();
    return z.string().min(1).max(256).parse(result.messages?.[0]?.id);
  }
  return { download, send };
}
