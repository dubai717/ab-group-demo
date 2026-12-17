import { z } from "zod";
export function documentScanner(
  endpoint: URL,
  token: string,
  request: typeof fetch = fetch,
) {
  if (
    !token ||
    endpoint.username ||
    endpoint.password ||
    (endpoint.protocol !== "https:" &&
      !(
        endpoint.protocol === "http:" &&
        process.env.APP_ENV === "local" &&
        endpoint.hostname === "127.0.0.1"
      ))
  )
    throw Error("Scanner requires HTTPS and token");
  return async (bytes: Buffer, mime: string) => {
    const r = await request(endpoint, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": mime },
      redirect: "error",
      body: new Uint8Array(bytes),
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw Error("Scanner unavailable");
    return z
      .object({ status: z.enum(["clean", "rejected"]) })
      .parse(await r.json()).status;
  };
}
