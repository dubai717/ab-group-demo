import { communicationFixture } from "./communication-fixture.js";
import { writeFile } from "node:fs/promises";
const setupOnly = process.argv.includes("--setup-only");
const f = await communicationFixture(setupOnly, !setupOnly);
if (process.argv.includes("--operations")) {
  await f.req("POST", "/api/ledger/items", {
    code: "residence",
    category: "residence",
    nameAr: "رسوم الإقامة",
    nameEn: "Residence fees",
    companyIds: [f.co1],
    invoice: true,
    receipt: true,
    payment: false,
    methods: ["manual"],
    receivableId: f.accounts.ar.id,
    revenueId: f.accounts.income.id,
  });
}
await f.app.listen({ host: "127.0.0.1", port: 3100 });
await writeFile(
  "work/communication.json",
  JSON.stringify({ username: f.username, password: f.password }),
  { mode: 0o600 },
);
console.log(
  setupOnly ? "Communication setup ready" : "Communication sandbox ready",
);
process.on("SIGTERM", async () => {
  await f.close();
  process.exit(0);
});
