import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import type { Actor } from "@/server/actor";
import { SYSTEM } from "@/server/actor";
import { createClient } from "@/server/services/clients";
import { upsertSkill } from "@/server/services/admin";
import { saveTemplate } from "@/server/services/templates";

export async function resetDb() {
  const db = getDb();
  await db.execute(sql`truncate audit_log, api_tokens, timers, time_entries, checklist_items, task_dependencies, tasks, milestones,
    projects, templates, custom_field_defs, clients, service_lines, skills, users restart identity cascade`);
  await db.execute(sql`update settings set lock_date = null`);
}

export async function makeUser(role: Actor["role"], name: string, chargeRateCents = 15000, costRateCents = 6000): Promise<Actor> {
  const [u] = await getDb()
    .insert(users)
    .values({ email: `${name.toLowerCase()}@numeroagency.co.nz`, name, role, chargeRateCents, costRateCents })
    .returning();
  return { id: u!.id, role, kind: "user", name };
}

export async function world() {
  const admin = await makeUser("admin", "Richie");
  const manager = await makeUser("manager", "Simone");
  const staff = await makeUser("staff", "Writer", 12000, 4000);
  const other = await makeUser("staff", "Other", 12000, 4000);
  const client = await createClient(manager, { name: "Tree Control" });
  for (const n of ["SEO Development", "Content Writing", "Content QA", "Account Management"]) await upsertSkill(admin, { name: n });

  const block = await saveTemplate(SYSTEM, {
    slug: "content-asset",
    name: "Content asset",
    kind: "block",
    body: {
      milestone: {
        key: "content",
        name: "Content asset",
        durationDays: 20,
        tasks: [
          { key: "plan", name: "Content Planning", skill: "Content Writing", budgetMinutes: 10, checklist: ["Read brief", "Confirm page type"] },
          { key: "write", name: "Write Content", skill: "Content Writing", budgetMinutes: 120, dependsOn: ["plan"], startOffsetDays: 2, durationDays: 5 },
          { key: "qa", name: "Content QA Review", skill: "Content QA", budgetMinutes: 30, dependsOn: ["write"], checklist: ["Spelling", "Keywords"] },
          { key: "rev1", name: "Revisions 1", skill: "Content Writing", budgetMinutes: 30, provisional: true, dependsOn: ["qa"] },
        ],
      },
    },
  });
  const tpl = await saveTemplate(SYSTEM, {
    slug: "seo-essentials",
    name: "Search Visibility Essentials",
    kind: "project",
    body: {
      parts: [
        { type: "milestone", milestone: { key: "activation", name: "Activation", durationDays: 14, tasks: [{ key: "setup", name: "Set up team", budgetMinutes: 30 }] } },
        { type: "block", block: "content-asset", repeat: 12, everyMonths: 1, startMonth: 0 },
      ],
    },
  });
  return { admin, manager, staff, other, client, block, tpl };
}
