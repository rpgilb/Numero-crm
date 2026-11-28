"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { signIn, signOut } from "@/auth";
import { parseDuration } from "@/lib/dates";
import { AppError } from "@/server/errors";
import { requireActor } from "@/server/session";
import * as admin from "@/server/services/admin";
import * as clients from "@/server/services/clients";
import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";
import * as templates from "@/server/services/templates";
import * as time from "@/server/services/time";
import * as tokens from "@/server/services/tokens";

// ---------- helpers ----------

function str(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}
const opt = (fd: FormData, key: string) => str(fd, key) || undefined;
const nullable = (fd: FormData, key: string) => str(fd, key) || null;
const bool = (fd: FormData, key: string) => fd.get(key) === "on" || fd.get(key) === "true";
function int(fd: FormData, key: string): number | undefined {
  const s = str(fd, key);
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : NaN;
}
function money(fd: FormData, key: string): number | undefined {
  const s = str(fd, key).replace(/[$,\s]/g, "");
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
function duration(fd: FormData, key: string): number {
  const m = parseDuration(str(fd, key));
  if (m === null) throw new AppError("VALIDATION", "Enter time like 1:30, 1h30m, 1.5 or 90m");
  return m;
}
function hoursToMinutes(fd: FormData, key: string): number | undefined {
  const s = str(fd, key);
  if (!s) return undefined;
  const m = parseDuration(s);
  if (m === null) throw new AppError("VALIDATION", "Enter a budget like 2:00, 2h or 120m");
  return m;
}

/** Only allow redirects back into this app. */
function safeBack(fd: FormData, fallback: string) {
  const b = str(fd, "back");
  return b.startsWith("/") && !b.startsWith("//") && !b.includes("\\") ? b : fallback;
}

function withFlash(path: string, flash: { error?: string; ok?: string }) {
  const url = new URL(path, "http://x");
  url.searchParams.delete("error");
  url.searchParams.delete("ok");
  if (flash.error) url.searchParams.set("error", flash.error.slice(0, 300));
  if (flash.ok) url.searchParams.set("ok", flash.ok.slice(0, 300));
  return url.pathname + url.search;
}

async function run(fd: FormData, fallback: string, fn: () => Promise<unknown>, ok?: string | ((r: unknown) => string)) {
  let flash: { error?: string; ok?: string } = {};
  try {
    const r = await fn();
    if (ok) flash.ok = typeof ok === "function" ? ok(r) : ok;
  } catch (e) {
    if (e instanceof AppError) flash = { error: e.message };
    else {
      console.error("[action]", e);
      flash = { error: "Something went wrong. It has been logged." };
    }
  }
  revalidatePath("/", "layout");
  // Read "back" after fn: a successful create can point it at the new record.
  redirect(withFlash(safeBack(fd, fallback), flash));
}

// ---------- auth ----------

export async function signInGoogle() {
  await signIn("google", { redirectTo: "/" });
}
export async function signInDev(fd: FormData) {
  await signIn("dev", { email: str(fd, "email"), redirectTo: "/" });
}
export async function signOutAction() {
  await signOut({ redirectTo: "/login" });
}

// ---------- clients ----------

export async function createClientAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/clients", () => clients.createClient(a, { name: str(fd, "name"), accountManagerId: nullable(fd, "accountManagerId"), notes: str(fd, "notes") }), "Client added");
}
export async function updateClientAction(fd: FormData) {
  const a = await requireActor();
  await run(
    fd,
    "/clients",
    () =>
      clients.updateClient(a, str(fd, "id"), {
        name: str(fd, "name"),
        accountManagerId: nullable(fd, "accountManagerId"),
        notes: str(fd, "notes"),
        active: bool(fd, "active"),
      }),
    "Client saved",
  );
}

// ---------- projects ----------

export async function createProjectAction(fd: FormData) {
  const a = await requireActor();
  await run(
    fd,
    "/projects",
    async () => {
      const p = await projects.createProject(a, {
        clientId: str(fd, "clientId"),
        name: str(fd, "name"),
        startDate: str(fd, "startDate"),
        endDate: nullable(fd, "endDate"),
        templateId: opt(fd, "templateId"),
        serviceLineId: nullable(fd, "serviceLineId"),
        managerId: nullable(fd, "managerId"),
        billable: !bool(fd, "nonBillable"),
      });
      fd.set("back", `/projects/${p.id}`);
      return p;
    },
    (r) => {
      const p = r as { built: { taskCount: number } | null };
      return p.built ? `Project created with ${p.built.taskCount} tasks` : "Project created";
    },
  );
}

export async function updateProjectAction(fd: FormData) {
  const a = await requireActor();
  const id = str(fd, "id");
  await run(
    fd,
    `/projects/${id}`,
    () =>
      projects.updateProject(
        a,
        id,
        {
          name: str(fd, "name"),
          status: str(fd, "status") as "active",
          startDate: str(fd, "startDate"),
          endDate: nullable(fd, "endDate"),
          managerId: nullable(fd, "managerId"),
          serviceLineId: nullable(fd, "serviceLineId"),
          budgetMinutes: str(fd, "budget") ? hoursToMinutes(fd, "budget")! : null,
          billable: bool(fd, "billable"),
        },
        int(fd, "version"),
      ),
    "Project saved",
  );
}

export async function addMilestoneAction(fd: FormData) {
  const a = await requireActor();
  const id = str(fd, "projectId");
  await run(fd, `/projects/${id}`, () =>
    projects.addMilestone(a, id, { name: str(fd, "name"), parentId: nullable(fd, "parentId"), startDate: nullable(fd, "startDate"), dueDate: nullable(fd, "dueDate") }),
  );
}

// ---------- tasks ----------

export async function createTaskAction(fd: FormData) {
  const a = await requireActor();
  const projectId = str(fd, "projectId");
  await run(
    fd,
    `/projects/${projectId}`,
    () =>
      tasks.createTask(a, {
        projectId,
        name: str(fd, "name"),
        milestoneId: nullable(fd, "milestoneId"),
        assigneeId: nullable(fd, "assigneeId"),
        skillId: nullable(fd, "skillId"),
        budgetMinutes: hoursToMinutes(fd, "budget") ?? 0,
        startDate: nullable(fd, "startDate"),
        dueDate: nullable(fd, "dueDate"),
        description: str(fd, "description"),
        checklist: str(fd, "checklist").split("\n").map((s) => s.trim()).filter(Boolean),
      }),
    "Task added",
  );
}

export async function updateTaskAction(fd: FormData) {
  const a = await requireActor();
  const id = str(fd, "id");
  await run(
    fd,
    `/tasks/${id}`,
    () =>
      tasks.updateTask(
        a,
        id,
        {
          name: str(fd, "name"),
          description: str(fd, "description"),
          assigneeId: nullable(fd, "assigneeId"),
          skillId: nullable(fd, "skillId"),
          milestoneId: nullable(fd, "milestoneId"),
          budgetMinutes: hoursToMinutes(fd, "budget") ?? 0,
          startDate: nullable(fd, "startDate"),
          dueDate: nullable(fd, "dueDate"),
          billable: bool(fd, "billable"),
        },
        int(fd, "version"),
      ),
    "Task saved",
  );
}

export async function setTaskStatusAction(fd: FormData) {
  const a = await requireActor();
  const id = str(fd, "id");
  await run(
    fd,
    `/tasks/${id}`,
    () => tasks.setTaskStatus(a, id, str(fd, "status") as tasks.TaskStatus, { force: bool(fd, "force"), expectedVersion: int(fd, "version") }),
    (r) => {
      const n = (r as { autoStarted: string[] }).autoStarted.length;
      return n ? `Updated. ${n} next task${n > 1 ? "s" : ""} started automatically.` : "Updated";
    },
  );
}

export async function claimTaskAction(fd: FormData) {
  const a = await requireActor();
  const id = str(fd, "id");
  await run(fd, `/tasks/${id}`, () => tasks.claimTask(a, id), "It's yours");
}

export async function deleteTaskAction(fd: FormData) {
  const a = await requireActor();
  const projectId = str(fd, "projectId");
  fd.set("back", `/projects/${projectId}`);
  await run(fd, `/projects/${projectId}`, () => tasks.deleteTask(a, str(fd, "id")), "Task deleted");
}

export async function toggleChecklistAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/", () => tasks.toggleChecklistItem(a, str(fd, "itemId"), bool(fd, "done")));
}
export async function addChecklistAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/", () => tasks.addChecklistItem(a, str(fd, "taskId"), str(fd, "text")));
}
export async function removeChecklistAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/", () => tasks.removeChecklistItem(a, str(fd, "itemId")));
}
export async function addDependencyAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/", () => tasks.addDependency(a, str(fd, "taskId"), str(fd, "dependsOnTaskId")));
}
export async function removeDependencyAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/", () => tasks.removeDependency(a, str(fd, "taskId"), str(fd, "dependsOnTaskId")));
}

// ---------- time ----------

export async function logTimeAction(fd: FormData) {
  const a = await requireActor();
  const target = str(fd, "target"); // "task:<id>" or "project:<id>"
  const [kind, id] = target.split(":");
  await run(
    fd,
    "/time",
    () =>
      time.logTime(a, {
        userId: opt(fd, "userId"),
        projectId: kind === "project" ? id : opt(fd, "projectId"),
        taskId: kind === "task" ? id : opt(fd, "taskId") ?? null,
        date: str(fd, "date"),
        minutes: duration(fd, "duration"),
        notes: str(fd, "notes"),
        billable: fd.has("billableSet") ? bool(fd, "billable") : undefined,
      }),
    "Time logged",
  );
}

export async function updateTimeAction(fd: FormData) {
  const a = await requireActor();
  await run(
    fd,
    "/time",
    () =>
      time.updateTime(
        a,
        str(fd, "id"),
        { date: str(fd, "date"), minutes: duration(fd, "duration"), notes: str(fd, "notes"), billable: bool(fd, "billable") },
        opt(fd, "updatedAt"),
      ),
    "Saved",
  );
}

export async function deleteTimeAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/time", () => time.deleteTime(a, str(fd, "id")), "Deleted");
}

export async function startTimerAction(fd: FormData) {
  const a = await requireActor();
  const target = str(fd, "target");
  const [kind, id] = target.split(":");
  await run(
    fd,
    "/",
    () => time.startTimer(a, { projectId: kind === "project" ? id : opt(fd, "projectId"), taskId: kind === "task" ? id : null, notes: str(fd, "notes") }),
    (r) => ((r as { stopped: unknown }).stopped ? "Previous timer logged, new timer running" : "Timer running"),
  );
}
export async function stopTimerAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/", () => time.stopTimer(a), (r) => `Logged ${(r as { minutes: number }).minutes} min`);
}
export async function discardTimerAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/", () => time.discardTimer(a), "Timer discarded");
}

// ---------- templates ----------

export async function saveTemplateAction(fd: FormData) {
  const a = await requireActor();
  let body: unknown;
  await run(fd, "/templates", async () => {
    try {
      body = JSON.parse(str(fd, "body"));
    } catch (e) {
      throw new AppError("VALIDATION", `The template isn't valid JSON: ${(e as Error).message}`);
    }
    const t = await templates.saveTemplate(a, {
      id: opt(fd, "id"),
      expectedVersion: int(fd, "version"),
      slug: str(fd, "slug"),
      name: str(fd, "name"),
      kind: str(fd, "kind") as "block",
      description: str(fd, "description"),
      body,
    });
    fd.set("back", `/templates/${t.id}`);
  }, "Template saved");
}

export async function setTemplateActiveAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/templates", () => templates.setTemplateActive(a, str(fd, "id"), bool(fd, "active")));
}

// ---------- admin ----------

export async function createUserAction(fd: FormData) {
  const a = await requireActor();
  await run(
    fd,
    "/admin",
    () =>
      admin.createUser(a, {
        email: str(fd, "email"),
        name: str(fd, "name"),
        role: str(fd, "role") as "staff",
        chargeRateCents: money(fd, "chargeRate") ?? 0,
        costRateCents: money(fd, "costRate") ?? 0,
        weeklyCapacityMinutes: Math.round((Number(str(fd, "weeklyHours") || "40") || 0) * 60),
      }),
    "Staff member added",
  );
}

export async function updateUserAction(fd: FormData) {
  const a = await requireActor();
  await run(
    fd,
    "/admin",
    () =>
      admin.updateUser(a, str(fd, "id"), {
        name: str(fd, "name"),
        role: str(fd, "role") as "staff",
        chargeRateCents: money(fd, "chargeRate"),
        costRateCents: money(fd, "costRate"),
        weeklyCapacityMinutes: Math.round((Number(str(fd, "weeklyHours")) || 0) * 60),
        active: bool(fd, "active"),
      }),
    "Saved",
  );
}

export async function upsertSkillAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/admin", () => admin.upsertSkill(a, { id: opt(fd, "id"), name: str(fd, "name"), active: fd.has("id") ? bool(fd, "active") : true }));
}
export async function upsertServiceLineAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/admin", () => admin.upsertServiceLine(a, { id: opt(fd, "id"), name: str(fd, "name"), active: fd.has("id") ? bool(fd, "active") : true }));
}
export async function setLockDateAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/admin", () => admin.setLockDate(a, nullable(fd, "lockDate")), "Lock date saved");
}
export async function createFieldAction(fd: FormData) {
  const a = await requireActor();
  await run(
    fd,
    "/admin",
    () =>
      admin.createFieldDef(a, {
        entity: str(fd, "entity") as "project",
        key: str(fd, "key"),
        label: str(fd, "label"),
        type: str(fd, "type") as "text",
        options: str(fd, "options").split(",").map((s) => s.trim()).filter(Boolean),
        required: bool(fd, "required"),
      }),
    "Field added",
  );
}
export async function setFieldActiveAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/admin", () => admin.setFieldDefActive(a, str(fd, "id"), bool(fd, "active")));
}

/** Returns the new token to the page (never via the URL, so it can't end up in history or logs). */
export async function createTokenAction(
  _prev: { token?: string; error?: string } | null,
  fd: FormData,
): Promise<{ token?: string; error?: string }> {
  const a = await requireActor();
  try {
    const t = await tokens.createToken(a, { name: str(fd, "name"), expiresInDays: int(fd, "days") ?? 365 });
    revalidatePath("/account");
    return { token: t.token };
  } catch (e) {
    if (e instanceof AppError) return { error: e.message };
    console.error("[action]", e);
    return { error: "Something went wrong. It has been logged." };
  }
}
export async function revokeTokenAction(fd: FormData) {
  const a = await requireActor();
  await run(fd, "/account", () => tokens.revokeToken(a, str(fd, "id")), "Token revoked");
}
