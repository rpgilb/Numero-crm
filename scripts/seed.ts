// Seeds skills, service lines and starter templates. Safe to run more than once.
// `npm run db:seed -- --demo` also adds demo staff, clients, a project and time (never run --demo in production).
import "./load-env";
import { eq, sql } from "drizzle-orm";
import { closeDb, getDb } from "../src/db";
import { clients, serviceLines, skills, templates, users } from "../src/db/schema";
import { SYSTEM } from "../src/server/actor";
import { createProject } from "../src/server/services/projects";
import { saveTemplate } from "../src/server/services/templates";
import { logTime } from "../src/server/services/time";
import { setTaskStatus, toggleChecklistItem, getTask } from "../src/server/services/tasks";
import { plusDays, today } from "../src/lib/dates";

const SKILLS = [
  "Account Management",
  "SEO Strategy",
  "SEO Development",
  "SEO QA",
  "Content Planning",
  "Content Writing",
  "Content QA",
  "Website Development",
  "Website Project Management",
  "Design",
  "Paid Media",
];
const LINES = ["Search Visibility (SEO and Ai Search) Retainer", "Search Visibility (SEO and Ai Search) Activation", "Paid Media Retainer", "Website Design"];

const contentAsset = {
  milestone: {
    key: "content-asset",
    name: "Content asset",
    durationDays: 21,
    tasks: [
      { key: "brief", name: "Content Briefing", skill: "SEO Strategy", budgetMinutes: 20, durationDays: 2,
        description: "Brief the content manager: page topic, URL, page type, SEO reason, keywords, volume, intent, word count.",
        checklist: ["Analyse page performance", "Fill in brief fields", "Hand to content manager"] },
      { key: "plan", name: "Content Planning", skill: "Content Planning", budgetMinutes: 10, dependsOn: ["brief"], durationDays: 2 },
      { key: "write", name: "Write Content", skill: "Content Writing", budgetMinutes: 110, dependsOn: ["plan"], startOffsetDays: 2, durationDays: 5,
        checklist: ["Write to the plan", "Add internal links as you go", "Add images"] },
      { key: "qa", name: "Content QA Review", skill: "Content QA", budgetMinutes: 30, dependsOn: ["write"], startOffsetDays: 7, durationDays: 2,
        checklist: ["Spelling and grammar", "Keywords used naturally", "Brief followed", "Internal links work"] },
      { key: "signoff", name: "Client sign-off", skill: "Account Management", budgetMinutes: 10, dependsOn: ["qa"], startOffsetDays: 9, durationDays: 5,
        description: "Send the content for approval (approvals happen in the doc). Tick off when the client approves." },
      { key: "rev1", name: "Revisions 1", skill: "Content Writing", budgetMinutes: 30, provisional: true, dependsOn: ["signoff"] },
      { key: "publish", name: "Publishing", skill: "Website Development", budgetMinutes: 30, dependsOn: ["signoff"], startOffsetDays: 14, durationDays: 3 },
      { key: "impl-qa", name: "Implementation QA", skill: "SEO QA", budgetMinutes: 15, dependsOn: ["publish"], startOffsetDays: 17, durationDays: 2,
        checklist: ["Doc matches live page", "Keywords added to the numerolytics dashboard", "Indexed in Search Console", "Author and date set"] },
    ],
  },
};

const accountMgmt = {
  milestone: {
    key: "account-management",
    name: "Account management",
    durationDays: 27,
    tasks: [
      { key: "prep", name: "Meeting prep", skill: "Account Management", budgetMinutes: 30, startOffsetDays: 20, durationDays: 3,
        description: "Use the meeting prep skill in Claude to build the review deck." },
      { key: "meeting", name: "Monthly review meeting", skill: "Account Management", budgetMinutes: 60, dependsOn: ["prep"], startOffsetDays: 23, durationDays: 2 },
      { key: "post", name: "Post-meeting admin", skill: "Account Management", budgetMinutes: 30, dependsOn: ["meeting"], startOffsetDays: 25, durationDays: 2,
        checklist: ["Meeting report", "Team brief", "Client email"] },
      { key: "wins", name: "Weekly client updates", skill: "Account Management", budgetMinutes: 40, durationDays: 27,
        checklist: ["Friday wins week 1", "Friday wins week 2", "Friday wins week 3", "Friday wins week 4"] },
    ],
  },
};

async function main() {
  const db = getDb();
  for (const name of SKILLS) await db.insert(skills).values({ name }).onConflictDoNothing();
  for (const name of LINES) await db.insert(serviceLines).values({ name }).onConflictDoNothing();

  const upsert = async (slug: string, name: string, kind: "block" | "project", body: unknown, description = "") => {
    const [t] = await db.select().from(templates).where(eq(templates.slug, slug));
    if (!t) await saveTemplate(SYSTEM, { slug, name, kind, body, description });
  };
  await upsert("content-asset", "Content asset", "block", contentAsset, "One piece of content from brief to live");
  await upsert("account-management", "Account management (month)", "block", accountMgmt, "Monthly meeting cycle and weekly updates");
  await upsert("seo-essentials-example", "Search Visibility Essentials (example)", "project", {
    parts: [
      { type: "milestone", milestone: { key: "activation", name: "Activation", durationDays: 14, tasks: [
        { key: "kickoff", name: "Kick-off meeting", skill: "Account Management", budgetMinutes: 60 },
        { key: "access", name: "Collect access", skill: "Account Management", budgetMinutes: 30, checklist: ["Google Search Console", "GA4", "CMS login", "Shared image folder"] },
        { key: "audit", name: "Technical audit", skill: "SEO Development", budgetMinutes: 180, dependsOn: ["access"] },
      ] } },
      { type: "block", block: "account-management", repeat: 12, everyMonths: 1 },
      { type: "block", block: "content-asset", repeat: 12, everyMonths: 1, label: "Content asset" },
    ],
  }, "Example 12 month SEO project built from blocks. Edit to match the calculator.");
  console.log("Seeded skills, service lines and starter templates");

  if (process.argv.includes("--demo")) {
    if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed demo data in production");
    const mk = async (email: string, name: string, role: "admin" | "manager" | "staff", charge: number, cost: number) => {
      await db.insert(users).values({ email, name, role, chargeRateCents: charge, costRateCents: cost }).onConflictDoNothing();
      const [u] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`);
      return { id: u!.id, role: u!.role, kind: "user" as const, name };
    };
    const richie = await mk("richie@numeroagency.co.nz", "Richie Gilbert", "admin", 25000, 0);
    const simone = await mk("simone@numeroagency.co.nz", "Simone Lourens", "manager", 18000, 7000);
    const writer = await mk("writer@numeroagency.co.nz", "Demo Writer", "staff", 15000, 4500);
    for (const n of ["Tree Control", "Pumpworks", "Hall Electrical"]) await db.insert(clients).values({ name: n, accountManagerId: simone.id }).onConflictDoNothing();
    const [tree] = await db.select().from(clients).where(eq(clients.name, "Tree Control"));
    const [tpl] = await db.select().from(templates).where(eq(templates.slug, "seo-essentials-example"));
    const [line] = await db.select().from(serviceLines).where(eq(serviceLines.name, LINES[0]!));
    const start = plusDays(today(), -20);
    const p = await createProject(simone, { clientId: tree!.id, name: "Search Visibility Essentials", startDate: start, templateId: tpl!.id, managerId: simone.id, serviceLineId: line!.id });
    const full = await (await import("../src/server/services/projects")).getProject(simone, p.id);
    const firstMonth = new Set(full.milestones.filter((m) => m.name === "Activation" || m.name.startsWith("Month 1 ")).map((m) => m.id));
    const first = (n: string) => full.tasks.find((t) => t.name === n && firstMonth.has(t.milestoneId!))!;
    const { updateTask } = await import("../src/server/services/tasks");
    for (const n of ["Content Briefing", "Content Planning", "Write Content"]) await updateTask(simone, first(n).id, { assigneeId: writer.id });
    await updateTask(simone, first("Kick-off meeting").id, { assigneeId: richie.id });
    await logTime(richie, { taskId: first("Kick-off meeting").id, date: start, minutes: 75, notes: "Kick-off with Matt" });
    await setTaskStatus(richie, first("Kick-off meeting").id, "complete");
    const brief = await getTask(writer, first("Content Briefing").id);
    for (const c of brief.checklist) await toggleChecklistItem(writer, c.id, true);
    await logTime(writer, { taskId: brief.id, date: plusDays(today(), -3), minutes: 25 });
    await setTaskStatus(writer, brief.id, "complete");
    await logTime(writer, { taskId: first("Content Planning").id, date: plusDays(today(), -2), minutes: 15 });
    console.log("Demo data added. Dev logins: richie@, simone@, writer@numeroagency.co.nz");
  }
  await closeDb();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
