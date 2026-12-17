import { transaction } from "../src/core.js";
import { append, bindContact } from "../src/communication.js";
import { readFile } from "node:fs/promises";
import { security } from "../src/core.js";
import { businessCentersFixture } from "./business-centers-fixture.js";
export async function communicationFixture(withAgents = false, transport = true) {
  const f = await businessCentersFixture(transport);
  if (withAgents)
    await f.admin.query(
      await readFile(
        "supabase/proposed/034_group_agent_research_jobs.sql",
        "utf8",
      ),
    );
  await f.admin.query(
    await readFile("supabase/proposed/035_whatsapp.sql", "utf8"),
  );
  await f.admin.query(
    await readFile("supabase/proposed/036_whatsapp_queue.sql", "utf8"),
  );
  const cipher = security(f.secret.key);
  const employee = await f.employee();
  for (const action of ["customer_view", "customer_followup"])
    await f.req("POST", "/api/users/" + employee.id + "/grants", {
      action,
      scope: { type: "company", id: f.co1 },
      delegable: false,
    });
  const third = (
    await f.req("POST", "/api/customers", {
      profile: {
        fullName: "Synthetic client C",
        companyId: f.co1,
        type: "owner",
        status: "Active",
      },
    })
  ).id;
  const threads: string[] = [];
  for (const [i, customer] of [f.client, f.client2, third].entries()) {
    await transaction(f.runtime, f.org.tenant, f.org.user, async (c) => {
      const r = await bindContact(
        c,
        cipher,
        customer!,
        "00000000" + i,
        f.org.user,
        i === 2 ? null : employee.id,
      );
      threads.push(r.id);
      await append(c, cipher, r, "demo" + i, i ? "phone" : "customer", {
        text: [
          "موعد الخدمة • Test appointment",
          "Test document • مستند تجريبي",
          "Test • تجربة",
        ][i],
      });
      if (i)
        await c.query(
          "update ab.wa_delivery set status=$1,paid=$2 where external_id=$3",
          [i === 1 ? "read" : "failed", i === 1, "demo" + i],
        );
    });
  }
  return { ...f, threads, worker: employee, cipher };
}
