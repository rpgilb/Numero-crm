import { beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { tasks, timeEntries } from "@/db/schema";
import { SYSTEM } from "@/server/actor";
import { createFieldDef, createUser, setLockDate, updateUser } from "@/server/services/admin";
import { createClient, updateClient } from "@/server/services/clients";
import { createProject, getProject, updateProject } from "@/server/services/projects";
import { csvCell, projectBudgetReport, timeCsv, timeReport, utilisationReport } from "@/server/services/reports";
import { addDependency, claimTask, createTask, setTaskStatus, toggleChecklistItem, updateTask } from "@/server/services/tasks";
import { saveTemplate } from "@/server/services/templates";
import { deleteTime, discardTimer, listTime, logTime, startTimer, stopTimer, updateTime } from "@/server/services/time";
import { actorFromToken, createToken, revokeToken } from "@/server/services/tokens";
import { parseDuration } from "@/lib/dates";
import { resetDb, world } from "./helpers";

type W = Awaited<ReturnType<typeof world>>;
let w: W;

beforeEach(async () => {
  await resetDb();
  w = await world();
});

async function seoProject() {
  return createProject(w.manager, { clientId: w.client.id, name: "SEO 2026", startDate: "2026-01-15", templateId: w.tpl.id });
}

const byName = (p: Awaited<ReturnType<typeof getProject>>, name: string, month = 1) =>
  p.tasks.find((t) => t.name === name && p.milestones.find((m) => m.id === t.milestoneId)?.name.startsWith(`Month ${month} `))!;

describe("permissions", () => {
  it("stops staff creating clients and projects", async () => {
    await expect(createClient(w.staff, { name: "X" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createProject(w.staff, { clientId: w.client.id, name: "X", startDate: "2026-01-01" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("keeps at least one active admin", async () => {
    await expect(updateUser(w.admin, w.admin.id, { role: "staff" })).rejects.toMatchObject({ code: "CONFLICT" });
    const second = await createUser(w.admin, { email: "two@numeroagency.co.nz", name: "Two", role: "admin" });
    await expect(updateUser({ id: second.id, role: "admin", kind: "user" }, w.admin.id, { active: false })).resolves.toBeTruthy();
  });

  it("partial updates never reset fields that weren't sent", async () => {
    await updateClient(w.manager, w.client.id, { notes: "keep me", active: false });
    const c = await updateClient(w.manager, w.client.id, { name: "Tree Control Ltd" });
    expect(c.notes).toBe("keep me");
    expect(c.active).toBe(false);
    const u = await updateUser(w.admin, w.staff.id, { name: "Writer A" });
    expect(u.chargeRateCents).toBe(12000);
  });
});

describe("templates", () => {
  const block = (tasks: unknown[]) => ({ slug: "bad", name: "Bad", kind: "block" as const, body: { milestone: { key: "m", name: "M", tasks } } });

  it("rejects dependency loops, missing refs, duplicate keys and unknown skills", async () => {
    await expect(
      saveTemplate(SYSTEM, block([{ key: "a", name: "A", dependsOn: ["b"] }, { key: "b", name: "B", dependsOn: ["a"] }])),
    ).rejects.toThrow(/loop/);
    await expect(saveTemplate(SYSTEM, block([{ key: "a", name: "A", dependsOn: ["zzz"] }]))).rejects.toThrow(/doesn't exist/);
    await expect(saveTemplate(SYSTEM, block([{ key: "a", name: "A" }, { key: "a", name: "A2" }]))).rejects.toThrow(/twice/);
    await expect(saveTemplate(SYSTEM, block([{ key: "a", name: "A", skill: "Basket Weaving" }]))).rejects.toThrow(/Unknown skill/);
    await expect(
      saveTemplate(SYSTEM, { slug: "p", name: "P", kind: "project", body: { parts: [{ type: "block", block: "nope" }] } }),
    ).rejects.toThrow(/Unknown or inactive block/);
  });

  it("builds a 12 month project from blocks with dates, checklists, dependencies and statuses", async () => {
    const created = await seoProject();
    expect(created.built).toEqual({ taskCount: 1 + 12 * 4, milestoneCount: 13 });
    const p = await getProject(w.manager, created.id);
    expect(p.milestones.map((m) => m.name).slice(0, 3)).toEqual(["Activation", "Month 1 · Content asset", "Month 2 · Content asset"]);
    expect(p.milestones[12]!.name).toBe("Month 12 · Content asset");
    expect(p.milestones[2]!.startDate).toBe("2026-02-15");
    expect(p.milestones[2]!.dueDate).toBe("2026-03-07");

    const plan = byName(p, "Content Planning");
    const write = byName(p, "Write Content");
    const rev = byName(p, "Revisions 1");
    expect(plan.status).toBe("active");
    expect(write.status).toBe("pending");
    expect(rev.status).toBe("provisional");
    expect(write.startDate).toBe("2026-01-17");
    expect(write.dependsOn.map((d) => d.id)).toEqual([plan.id]);
    expect(plan.checklist.map((c) => c.text)).toEqual(["Read brief", "Confirm page type"]);
    // Dependencies never cross between month blocks
    const plan2 = byName(p, "Content Planning", 2);
    expect(byName(p, "Write Content", 2).dependsOn.map((d) => d.id)).toEqual([plan2.id]);
    expect(p.totals.budgetMinutes).toBe(30 + 12 * 190);
  });

  it("refuses to rename or deactivate a block that a project template uses", async () => {
    await expect(saveTemplate(SYSTEM, { id: w.block.id, slug: "renamed", name: "x", kind: "block", body: w.block.body })).rejects.toThrow(
      /used by/,
    );
  });
});

describe("task workflow", () => {
  it("won't complete with an open checklist, then auto-starts the next task", async () => {
    const p = await getProject(w.manager, (await seoProject()).id);
    const plan = byName(p, "Content Planning");
    const write = byName(p, "Write Content");
    await updateTask(w.manager, plan.id, { assigneeId: w.staff.id });

    await expect(setTaskStatus(w.staff, plan.id, "complete")).rejects.toMatchObject({ code: "CONFLICT" });
    for (const item of plan.checklist) await toggleChecklistItem(w.staff, item.id, true);
    const r = await setTaskStatus(w.staff, plan.id, "complete");
    expect(r.autoStarted).toEqual([write.id]);

    const [after] = await getDb().select().from(tasks).where(eq(tasks.id, write.id));
    expect(after!.status).toBe("active");
    const qa = byName(p, "Content QA Review");
    await expect(setTaskStatus(w.manager, qa.id, "active")).rejects.toThrow(/Waiting on: Write Content/);
  });

  it("only lets the assignee or a manager change a task, and only managers force", async () => {
    const p = await getProject(w.manager, (await seoProject()).id);
    const plan = byName(p, "Content Planning");
    await expect(setTaskStatus(w.other, plan.id, "complete")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await claimTask(w.other, plan.id);
    await expect(setTaskStatus(w.other, plan.id, "complete", { force: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(setTaskStatus(w.manager, plan.id, "complete", { force: true })).resolves.toBeTruthy();
    await expect(claimTask(w.staff, plan.id)).rejects.toThrow(/already assigned/);
  });

  it("rejects stale edits and dependency loops", async () => {
    const p = await getProject(w.manager, (await seoProject()).id);
    const plan = byName(p, "Content Planning");
    const qa = byName(p, "Content QA Review");
    await updateTask(w.manager, plan.id, { name: "Plan v2" }, plan.version);
    await expect(updateTask(w.manager, plan.id, { name: "Plan v3" }, plan.version)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(addDependency(w.manager, plan.id, qa.id)).rejects.toThrow(/loop/);
  });

  it("closes the milestone when its tasks are done (provisional ones ignored)", async () => {
    const p = await getProject(w.manager, (await seoProject()).id);
    for (const name of ["Content Planning", "Write Content", "Content QA Review"]) {
      await setTaskStatus(w.manager, byName(p, name).id, "complete", { force: true });
    }
    const after = await getProject(w.manager, p.id);
    expect(after.milestones.find((m) => m.name === "Month 1 · Content asset")!.status).toBe("complete");
  });

  it("blocks task changes on a closed project", async () => {
    const created = await seoProject();
    const p = await getProject(w.manager, created.id);
    await updateProject(w.manager, created.id, { status: "complete" });
    await expect(setTaskStatus(w.manager, byName(p, "Content Planning").id, "complete", { force: true })).rejects.toThrow(/complete/);
  });
});

describe("custom fields", () => {
  it("validates against definitions", async () => {
    await createFieldDef(w.admin, { entity: "project", key: "publishing_owner", label: "Publishing Owner", type: "select", options: ["numero", "Client"] });
    await createFieldDef(w.admin, { entity: "task", key: "page_url", label: "URL", type: "url" });
    await expect(
      createProject(w.manager, { clientId: w.client.id, name: "A", startDate: "2026-01-01", fields: { publishing_owner: "Bob" } }),
    ).rejects.toThrow(/must be one of/);
    await expect(createProject(w.manager, { clientId: w.client.id, name: "A", startDate: "2026-01-01", fields: { typo: 1 } })).rejects.toThrow(
      /Unknown project field/,
    );
    const p = await createProject(w.manager, { clientId: w.client.id, name: "A", startDate: "2026-01-01", fields: { publishing_owner: "numero" } });
    await expect(createTask(w.manager, { projectId: p.id, name: "T", fields: { page_url: "javascript:alert(1)" } })).rejects.toThrow(/web address/);
  });
});

describe("time tracking", () => {
  async function setup() {
    const p = await getProject(w.manager, (await seoProject()).id);
    return { p, plan: byName(p, "Content Planning") };
  }

  it("logs time, snapshots rates and keeps them when rates change", async () => {
    const { p, plan } = await setup();
    const e = await logTime(w.staff, { taskId: plan.id, date: "2026-01-20", minutes: 90, notes: "Brief" });
    expect(e.projectId).toBe(p.id);
    expect(e.chargeRateCents).toBe(12000);
    await updateUser(w.admin, w.staff.id, { chargeRateCents: 20000 });
    const [again] = await getDb().select().from(timeEntries).where(eq(timeEntries.id, e.id));
    expect(again!.chargeRateCents).toBe(12000);
  });

  it("caps a day at 24 hours, even with simultaneous requests", async () => {
    const { p } = await setup();
    const results = await Promise.allSettled([
      logTime(w.staff, { projectId: p.id, date: "2026-01-20", minutes: 800 }),
      logTime(w.staff, { projectId: p.id, date: "2026-01-20", minutes: 800 }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("rejects mismatched task/project, cancelled projects and other people's time", async () => {
    const { plan } = await setup();
    const other = await createProject(w.manager, { clientId: w.client.id, name: "Other", startDate: "2026-01-01" });
    await expect(logTime(w.staff, { projectId: other.id, taskId: plan.id, date: "2026-01-20", minutes: 5 })).rejects.toThrow(/isn't in that project/);
    await expect(logTime(w.staff, { userId: w.other.id, projectId: other.id, date: "2026-01-20", minutes: 5 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await updateProject(w.manager, other.id, { status: "cancelled" });
    await expect(logTime(w.staff, { projectId: other.id, date: "2026-01-20", minutes: 5 })).rejects.toThrow(/cancelled/);
    await expect(listTime(w.staff, { from: "2026-01-01", to: "2026-01-31", userId: w.other.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("locks periods in the app and in the database", async () => {
    const { p } = await setup();
    const e = await logTime(w.staff, { projectId: p.id, date: "2026-01-20", minutes: 30 });
    await setLockDate(w.admin, "2026-01-31");
    await expect(logTime(w.staff, { projectId: p.id, date: "2026-01-25", minutes: 30 })).rejects.toMatchObject({ code: "LOCKED" });
    await expect(updateTime(w.staff, e.id, { minutes: 45 })).rejects.toMatchObject({ code: "LOCKED" });
    await expect(deleteTime(w.manager, e.id)).rejects.toMatchObject({ code: "LOCKED" });
    // Bypassing the app doesn't help
    await expect(getDb().execute(sql`update time_entries set minutes = 999 where id = ${e.id}`)).rejects.toThrow();
    await expect(getDb().execute(sql`delete from time_entries where id = ${e.id}`)).rejects.toThrow();
    // Moving unlocked time into a locked period is blocked too
    const late = await logTime(w.staff, { projectId: p.id, date: "2026-02-02", minutes: 30 });
    await expect(updateTime(w.staff, late.id, { date: "2026-01-30" })).rejects.toMatchObject({ code: "LOCKED" });
    // Tagging locked time as invoiced (the future Xero sync) is the one change allowed
    await getDb().execute(sql`update time_entries set invoice_ref = 'INV-1' where id = ${e.id}`);
    await setLockDate(w.admin, null);
    await expect(updateTime(w.manager, e.id, { minutes: 10 })).rejects.toThrow(/invoiced/);
    await expect(getDb().execute(sql`update time_entries set minutes = 1 where id = ${e.id}`)).rejects.toThrow();
  });

  it("runs timers safely", async () => {
    const { p, plan } = await setup();
    const t0 = new Date("2026-01-20T21:00:00Z"); // 10am Thursday 21 Jan in Auckland
    await startTimer(w.staff, { taskId: plan.id, notes: "Planning" }, t0);
    const { stopped } = await startTimer(w.staff, { projectId: p.id }, new Date(t0.getTime() + 25 * 60_000 + 1000));
    expect(stopped).toMatchObject({ minutes: 26, date: "2026-01-21", taskId: plan.id });
    const results = await Promise.allSettled([
      stopTimer(w.staff, new Date(t0.getTime() + 60 * 60_000)),
      stopTimer(w.staff, new Date(t0.getTime() + 60 * 60_000)),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await startTimer(w.staff, { projectId: p.id }, t0);
    await expect(stopTimer(w.staff, new Date(t0.getTime() + 13 * 3600_000))).rejects.toThrow(/12 hours/);
    await discardTimer(w.staff);
    const all = await listTime(w.staff, { from: "2026-01-01", to: "2026-01-31" });
    expect(all.map((e) => e.minutes).sort()).toEqual([26, 35]);
  });

  it("parses durations the way people type them", () => {
    expect(parseDuration("1:30")).toBe(90);
    expect(parseDuration("1h 15m")).toBe(75);
    expect(parseDuration("1.5")).toBe(90);
    expect(parseDuration("45")).toBe(45);
    expect(parseDuration("45m")).toBe(45);
    expect(parseDuration("abc")).toBeNull();
  });
});

describe("reports", () => {
  it("totals by client and skill, hides money from staff and cost from managers", async () => {
    const p = await getProject(w.manager, (await seoProject()).id);
    await logTime(w.staff, { taskId: byName(p, "Content Planning").id, date: "2026-01-20", minutes: 60 });
    await logTime(w.other, { taskId: byName(p, "Content QA Review").id, date: "2026-01-21", minutes: 30 });
    await logTime(w.other, { projectId: p.id, date: "2026-01-21", minutes: 30, billable: false });

    const bySkill = await timeReport(w.manager, { from: "2026-01-01", to: "2026-01-31", groupBy: "skill" });
    expect(Object.fromEntries(bySkill.rows.map((r) => [r.label, r.minutes]))).toEqual({
      "Content Writing": 60,
      "Content QA": 30,
      "No skill": 30,
    });
    expect(bySkill.totals).toMatchObject({ minutes: 120, billableMinutes: 90, chargeCents: 18000 });
    expect(bySkill.totals.costCents).toBeUndefined();

    const admin = await timeReport(w.admin, { from: "2026-01-01", to: "2026-01-31", groupBy: "client" });
    expect(admin.totals.costCents).toBe(8000);

    const mine = await timeReport(w.staff, { from: "2026-01-01", to: "2026-01-31", groupBy: "user" });
    expect(mine.rows).toHaveLength(1);
    expect(mine.totals.chargeCents).toBeUndefined();

    const budget = await projectBudgetReport(w.manager, p.id);
    expect(budget[1]).toMatchObject({ name: "Month 1 · Content asset", budgetMinutes: 190, loggedMinutes: 90 });

    await expect(utilisationReport(w.staff, { from: "2026-01-19", to: "2026-01-23" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const util = await utilisationReport(w.manager, { from: "2026-01-19", to: "2026-01-23" });
    expect(util.find((u) => u.name === "Other")).toMatchObject({ loggedMinutes: 60, billableMinutes: 30, capacityMinutes: 2400 });
  });

  it("writes CSV that spreadsheets can't execute", async () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("a,b")).toBe('"a,b"');
    const p = await createProject(w.manager, { clientId: w.client.id, name: "P", startDate: "2026-01-01" });
    await logTime(w.staff, { projectId: p.id, date: "2026-01-05", minutes: 15, notes: "@SUM(1)" });
    const csv = await timeCsv(w.staff, { from: "2026-01-01", to: "2026-01-31" });
    expect(csv).toContain("'@SUM(1)");
  });
});

describe("API tokens and audit", () => {
  it("authenticates, and rejects revoked tokens and inactive staff", async () => {
    const t = await createToken(w.staff, { name: "Claude" });
    expect(await actorFromToken(t.token)).toMatchObject({ id: w.staff.id, kind: "api" });
    await expect(actorFromToken(t.token + "x")).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await revokeToken(w.staff, t.id);
    await expect(actorFromToken(t.token)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    const t2 = await createToken(w.other, { name: "Claude" });
    await updateUser(w.admin, w.other.id, { active: false });
    await expect(actorFromToken(t2.token)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("records changes in an append-only audit log", async () => {
    await createClient(w.manager, { name: "Audit Me" });
    const r = await getDb().execute<{ n: number }>(sql`select count(*)::int as n from audit_log where action = 'create' and entity = 'client'`);
    expect(r.rows[0]!.n).toBe(2);
    await expect(getDb().execute(sql`delete from audit_log`)).rejects.toThrow();
    await expect(getDb().execute(sql`update audit_log set action = 'x'`)).rejects.toThrow();
  });
});
