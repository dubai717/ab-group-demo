import { communicationFixture } from "./communication-fixture.js";
import { writeFile } from "node:fs/promises";
const f = await communicationFixture();
await f.app.listen({ host: "127.0.0.1", port: 3100 });
await writeFile(
  "work/communication.json",
  JSON.stringify({ username: f.username, password: f.password }),
  { mode: 0o600 },
);
console.log("Communication sandbox ready");
process.on("SIGTERM", async () => {
  await f.close();
  process.exit(0);
});
