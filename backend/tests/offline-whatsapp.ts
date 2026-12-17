import { randomUUID, createHash } from "node:crypto";
import { cloudApi } from "../src/whatsapp-cloud.js";
export function offlineWhatsApp(org: { tenant: string; user: string }) {
  const cloudRequests: string[] = [];
  const media = Buffer.from("%PDF-1.4 synthetic cloud attachment");
  const emulator = cloudApi({
    numberId: "100",
    version: "v23.0",
    token: randomUUID(),
    scan: async () => "clean",
    request: async (url, init) => {
      const path = String(url);
      if (path.endsWith("/media")) return Response.json({ id: "456" });
      if (path.endsWith("/messages")) {
        cloudRequests.push(JSON.parse(String(init?.body)).type);
        return Response.json({ messages: [{ id: "wamid." + randomUUID() }] });
      }
      if (path.includes("/456?"))
        return Response.json({
          url: "https://lookaside.fbsbx.com/test",
          mime_type: "application/pdf",
          file_size: media.length,
          sha256: createHash("sha256").update(media).digest("hex"),
        });
      if (path === "https://lookaside.fbsbx.com/test")
        return new Response(media);
      throw Error("unexpected synthetic request");
    },
  });
  const webhook = {
    tenant: org.tenant,
    actor: org.user,
    numberId: "100",
    emulator,
    secret: randomUUID(),
    verifyToken: randomUUID(),
  };
  return { webhook, cloudRequests };
}
