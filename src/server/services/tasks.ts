import { and, asc, eq, inArray, lte, notInArray, or, sql, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/db";
import { checklistItems, clients, milestones, projects, skills, taskDependencies, tasks, timeEntries, users } from "@/db/schema";
import { can, type Actor } from "../actor";
import { audit, diff } from "../audit";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { inTx, read } from "../tx";
import { isoDate, name, nonNegMinutes, parse, uuid } from "../validation";
import { validateFields, type FieldValues } from "./custom-fields";

export type TaskStatus = "provisional" | "pending" | "active" | "complete" | "cancelled";
const DONE: TaskStatus[] = ["complete", "cancelled"];

export const transitions: Record<TaskStatus, TaskStatus[]> = {
  provisional: ["pending", "active", "cancelled"],
  pending: ["active", "provisional", "cancelled"],
  active: ["complete", "pending", "cancelled"],
  complete: ["active"],
  cancelled: ["pending", "active"],
};

async function lockTask(tx: Tx, id: string) {
  const [t] = await tx.select().from(tasks).where(eq(tasks.id, parse(uuid, id))).for("update");
  if (!t) throw notFound("Task");
  return t;
}

async function assertProjectOpen(tx: Tx, projectId: string) {
  const [p] = await tx.select({ status: projects.status }).from(projects).where(eq(projects.id, projectId));
  if (!p) throw notFound("Project");
  if (p.status === "complete" || p.status === "cancelled") throw conflict(`This project is ${p.status}. Reopen it first.`);
}

function assertManageOrAssignee(actor: Actor, task: { assigneeId: string | null }) {
  if (can(actor, "manage")) return;
  if (task.assigneeId === actor.id) return;
  throw forbidden("Only the assignee or a manager can change this task");
}

function checkVersion(current: number, expected?: number) {
  if (expected !== undefined && expected !== current)
    throw conflict("This task was changed by someone else. Reload and try again.");
}

/** Recomputes a milestone's status from its tasks (provisional tasks are ignored). */
export async function refreshMilestone(tx: Tx, milestoneId: string | null) {
  if (!milestoneId) return;
  const rows = await tx.select({ status: tasks.status }).from(tasks).where(eq(tasks.milestoneId, milestoneId));
  const counted = rows.filter((r) => r.status !== "provisional");
  let status: "pending" | "active" | "complete" = "pending";
  if (counted.length && counted.every((r) => DONE.includes(r.status))) status = "complete";
  else if (counted.some((r) => r.status === "active" || r.status === "complete")) status = "active";
  const [m] = await tx
    .update(milestones)
    .set({ status })
    .where(and(eq(milestones.id, milestoneId), sql`${milestones.status} <> 'cancelled'`))
    .returning({ parentId: milestones.parentId });
  if (m?.parentId) await refreshParentMilestone(tx, m.parentId);
}

async function refreshParentMilestone(tx: Tx, id: string) {
  const kids = await tx.select({ status: milestones.status }).from(milestones).where(eq(milestones.parentId, id));
  const own = await tx.select({ status: tasks.status }).from(tasks).where(eq(tasks.milestoneId, id));
  const all = [...kids.map((k) => k.status as string), ...own.filter((t) => t.status !== "provisional").map((t) => t.status as string)];
  let status: "pending" | "active" | "complete" = "pending";
  if (all.length && all.every((s) => s === "complete" || s === "cancelled")) status = "complete";
  else if (all.some((s) => s === "active" || s === "complete")) status = "active";
  const [m] = await tx
    .update(milestones)
    .set({ status })
    .where(and(eq(milestones.id, id), sql`${milestones.status} <> 'cancelled'`))
    .returning({ parentId: milestones.parentId });
  if (m?.parentId) await refreshParentMilestone(tx, m.parentId);
}

async function unmetDependencies(tx: Tx, taskId: string) {
  return tx
    .select({ id: tasks.id, name: tasks.name, status: tasks.status })
    .from(taskDependencies)
    .innerJoin(tasks, eq(tasks.id, taskDependencies.dependsOnTaskId))
    .where(and(eq(taskDependencies.taskId, taskId), notInArray(tasks.status, DONE)));
}

/** When a task finishes, any pending task whose dependencies are now all done starts automatically. */
async function autoStartDependents(tx: Tx, actor: Actor, taskId: string) {
  const dependents = await tx
    .select({ id: tasks.id, milestoneId: tasks.milestoneId })
    .from(taskDependencies)
    .innerJoin(tasks, eq(tasks.id, taskDependencies.taskId))
    .where(and(eq(taskDependencies.dependsOnTaskId, taskId), eq(tasks.status, "pending")))
    .for("update", { of: tasks });
  const started: string[] = [];
  for (const d of dependents) {
    if ((await unmetDependencies(tx, d.id)).length === 0) {
      await tx
        .update(tasks)
        .set({ status: "active", version: sql`${tasks.version} + 1`, updatedAt: new Date() })
        .where(eq(tasks.id, d.id));
      await audit(tx, actor, "task", d.id, "auto_start", { after: taskId });
      await refreshMilestone(tx, d.milestoneId);
      started.push(d.id);
    }
  }
  return started;
}

// ---------- Status ----------

export async function setTaskStatus(
  actor: Actor,
  id: string,
  status: TaskStatus,
  opts: { force?: boolean; expectedVersion?: number } = {},
) {
  const next = parse(z.enum(["provisional", "pending", "active", "complete", "cancelled"]), status);
  return inTx(async (tx) => {
    const t = await lockTask(tx, id);
    assertManageOrAssignee(actor, t);
    checkVersion(t.version, opts.expectedVersion);
    await assertProjectOpen(tx, t.projectId);
    if (t.status === next) return { task: t, autoStarted: [] as string[] };
    if (!transitions[t.status].includes(next)) throw conflict(`A ${t.status} task can't move to ${next}`);
    if ((next === "cancelled" || next === "provisional") && !can(actor, "manage"))
      throw forbidden("Only a manager can cancel a task or make it provisional");

    const force = Boolean(opts.force) && can(actor, "manage");
    if (opts.force && !force) throw forbidden("Only a manager can override task rules");

    if (next === "active" || next === "complete") {
      const unmet = await unmetDependencies(tx, t.id);
      if (unmet.length && !force)
        throw conflict(`Waiting on: ${unmet.map((u) => u.name).join(", ")}`, { waitingOn: unmet });
    }
    if (next === "complete" && !force) {
      const open = await tx
        .select({ text: checklistItems.text })
        .from(checklistItems)
        .where(and(eq(checklistItems.taskId, t.id), isNull(checklistItems.doneAt)));
      if (open.length) throw conflict(`${open.length} checklist item(s) still open`, { openItems: open.map((o) => o.text) });
    }

    const completing = next === "complete";
    const [row] = await tx
      .update(tasks)
      .set({
        status: next,
        completedAt: completing ? new Date() : null,
        completedById: completing ? actor.id : null,
        version: t.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, t.id))
      .returning();
    await audit(tx, actor, "task", t.id, "status", { status: [t.status, next], ...(force ? { forced: true } : {}) });
    const autoStarted = DONE.includes(next) ? await autoStartDependents(tx, actor, t.id) : [];
    await refreshMilestone(tx, t.milestoneId);
    return { task: row!, autoStarted };
  });
}

// ---------- Create / update / delete ----------

const taskShape = z.object({
  name,
  description: z.string().max(50_000),
  milestoneId: uuid.nullable(),
  assigneeId: uuid.nullable(),
  skillId: uuid.nullable(),
  budgetMinutes: nonNegMinutes,
  startDate: isoDate.nullable(),
  dueDate: isoDate.nullable(),
  billable: z.boolean(),
  fields: z.record(z.string(), z.unknown()),
});

const createInput = taskShape.partial().extend({
  projectId: uuid,
  name,
  checklist: z.array(z.string().trim().min(1).max(1000)).max(200).default([]),
  dependsOn: z.array(uuid).max(50).default([]),
});

function checkDates(start: string | null | undefined, due: string | null | undefined) {
  if (start && due && due < start) throw invalid("Due date can't be before the start date");
}

async function checkRefs(tx: Tx, projectId: string, d: { milestoneId?: string | null; assigneeId?: string | null; skillId?: string | null }) {
  if (d.milestoneId) {
    const [m] = await tx.select({ projectId: milestones.projectId }).from(milestones).where(eq(milestones.id, d.milestoneId));
    if (!m || m.projectId !== projectId) throw invalid("That milestone isn't in this project");
  }
  if (d.assigneeId) {
    const [u] = await tx.select({ active: users.active }).from(users).where(eq(users.id, d.assigneeId));
    if (!u?.active) throw invalid("Assignee must be an active staff member");
  }
  if (d.skillId) {
    const [s] = await tx.select({ id: skills.id }).from(skills).where(eq(skills.id, d.skillId));
    if (!s) throw invalid("Unknown skill");
  }
}

export async function createTask(actor: Actor, input: z.input<typeof createInput>) {
  if (!can(actor, "manage")) throw forbidden();
  const d = parse(createInput, input);
  checkDates(d.startDate, d.dueDate);
  return inTx(async (tx) => {
    const [p] = await tx.select().from(projects).where(eq(projects.id, d.projectId)).for("update");
    if (!p) throw notFound("Project");
    await assertProjectOpen(tx, p.id);
    await checkRefs(tx, p.id, d);
    const fields = await validateFields(tx, "task", d.fields ?? {});
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${tasks.position}), -1)::int` })
      .from(tasks)
      .where(d.milestoneId ? eq(tasks.milestoneId, d.milestoneId) : and(eq(tasks.projectId, p.id), isNull(tasks.milestoneId)))) as [
      { max: number },
    ];
    let status: TaskStatus = "active";
    if (d.dependsOn.length) {
      const deps = await tx.select().from(tasks).where(inArray(tasks.id, d.dependsOn));
      if (deps.length !== new Set(d.dependsOn).size || deps.some((x) => x.projectId !== p.id))
        throw invalid("Dependencies must be tasks in the same project");
      if (deps.some((x) => !DONE.includes(x.status))) status = "pending";
    }
    const [row] = await tx
      .insert(tasks)
      .values({
        projectId: p.id,
        milestoneId: d.milestoneId ?? null,
        name: d.name,
        description: d.description ?? "",
        assigneeId: d.assigneeId ?? null,
        skillId: d.skillId ?? null,
        budgetMinutes: d.budgetMinutes ?? 0,
        startDate: d.startDate ?? null,
        dueDate: d.dueDate ?? null,
        billable: d.billable ?? p.billable,
        fields,
        status,
        position: max + 1,
      })
      .returning();
    if (d.checklist.length)
      await tx.insert(checklistItems).values(d.checklist.map((text, i) => ({ taskId: row!.id, text, position: i })));
    if (d.dependsOn.length)
      await tx.insert(taskDependencies).values([...new Set(d.dependsOn)].map((dep) => ({ taskId: row!.id, dependsOnTaskId: dep })));
    await audit(tx, actor, "task", row!.id, "create", { name: d.name, projectId: p.id });
    await refreshMilestone(tx, row!.milestoneId);
    return row!;
  });
}

export async function updateTask(actor: Actor, id: string, input: z.input<ReturnType<typeof taskShape.partial>>, expectedVersion?: number) {
  if (!can(actor, "manage")) throw forbidden("Only a manager can edit task details");
  const d = parse(taskShape.partial(), input);
  return inTx(async (tx) => {
    const t = await lockTask(tx, id);
    checkVersion(t.version, expectedVersion);
    await assertProjectOpen(tx, t.projectId);
    await checkRefs(tx, t.projectId, d);
    checkDates(d.startDate === undefined ? t.startDate : d.startDate, d.dueDate === undefined ? t.dueDate : d.dueDate);
    const fields = d.fields === undefined ? (t.fields as FieldValues) : await validateFields(tx, "task", d.fields, t.fields as FieldValues);
    const { fields: _f, ...rest } = d;
    const [row] = await tx
      .update(tasks)
      .set({ ...rest, fields, version: t.version + 1, updatedAt: new Date() })
      .where(eq(tasks.id, t.id))
      .returning();
    await audit(tx, actor, "task", t.id, "update", diff(t, row!));
    if (d.milestoneId !== undefined && d.milestoneId !== t.milestoneId) {
      await refreshMilestone(tx, t.milestoneId);
      await refreshMilestone(tx, row!.milestoneId);
    }
    return row!;
  });
}

/** Lets a staff member pick up an unassigned task. */
export async function claimTask(actor: Actor, id: string) {
  return inTx(async (tx) => {
    const t = await lockTask(tx, id);
    if (t.assigneeId && t.assigneeId !== actor.id && !can(actor, "manage")) throw conflict("This task is already assigned");
    await assertProjectOpen(tx, t.projectId);
    const [row] = await tx
      .update(tasks)
      .set({ assigneeId: actor.id, version: t.version + 1, updatedAt: new Date() })
      .where(eq(tasks.id, t.id))
      .returning();
    await audit(tx, actor, "task", t.id, "claim", { assigneeId: [t.assigneeId, actor.id] });
    return row!;
  });
}

export async function deleteTask(actor: Actor, id: string) {
  if (!can(actor, "manage")) throw forbidden();
  return inTx(async (tx) => {
    const t = await lockTask(tx, id);
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(timeEntries)
      .where(eq(timeEntries.taskId, t.id))) as [{ n: number }];
    if (n > 0) throw conflict("Time has been logged against this task. Cancel it instead of deleting.");
    await tx.delete(tasks).where(eq(tasks.id, t.id));
    await audit(tx, actor, "task", t.id, "delete", { name: t.name, projectId: t.projectId });
    await refreshMilestone(tx, t.milestoneId);
  });
}

// ---------- Dependencies ----------

export async function addDependency(actor: Actor, taskId: string, dependsOnTaskId: string) {
  if (!can(actor, "manage")) throw forbidden();
  parse(uuid, taskId);
  parse(uuid, dependsOnTaskId);
  if (taskId === dependsOnTaskId) throw invalid("A task can't depend on itself");
  return inTx(async (tx) => {
    const t = await lockTask(tx, taskId);
    const [dep] = await tx.select().from(tasks).where(eq(tasks.id, dependsOnTaskId));
    if (!dep) throw notFound("Dependency task");
    if (dep.projectId !== t.projectId) throw invalid("Dependencies must be in the same project");
    // Would this create a loop? Walk upstream from the new dependency looking for taskId.
    const loop = await tx.execute<{ found: boolean }>(sql`
      with recursive up(id) as (
        select ${dependsOnTaskId}::uuid
        union
        select d.depends_on_task_id from task_dependencies d join up on d.task_id = up.id
      ) select exists(select 1 from up where id = ${taskId}::uuid) as found`);
    if (loop.rows[0]?.found) throw conflict("That would create a dependency loop");
    await tx.insert(taskDependencies).values({ taskId, dependsOnTaskId }).onConflictDoNothing();
    if (t.status === "active" && !DONE.includes(dep.status)) {
      await tx.update(tasks).set({ status: "pending", version: t.version + 1, updatedAt: new Date() }).where(eq(tasks.id, t.id));
    }
    await audit(tx, actor, "task", taskId, "add_dependency", { dependsOnTaskId });
    await refreshMilestone(tx, t.milestoneId);
  });
}

export async function removeDependency(actor: Actor, taskId: string, dependsOnTaskId: string) {
  if (!can(actor, "manage")) throw forbidden();
  return inTx(async (tx) => {
    const t = await lockTask(tx, taskId);
    await tx
      .delete(taskDependencies)
      .where(and(eq(taskDependencies.taskId, t.id), eq(taskDependencies.dependsOnTaskId, parse(uuid, dependsOnTaskId))));
    await audit(tx, actor, "task", taskId, "remove_dependency", { dependsOnTaskId });
    if (t.status === "pending" && (await unmetDependencies(tx, t.id)).length === 0) {
      await tx.update(tasks).set({ status: "active", version: t.version + 1, updatedAt: new Date() }).where(eq(tasks.id, t.id));
      await audit(tx, actor, "task", t.id, "auto_start", { reason: "dependencies cleared" });
    }
    await refreshMilestone(tx, t.milestoneId);
  });
}

// ---------- Checklist ----------

export async function toggleChecklistItem(actor: Actor, itemId: string, done: boolean) {
  return inTx(async (tx) => {
    const [item] = await tx.select().from(checklistItems).where(eq(checklistItems.id, parse(uuid, itemId)));
    if (!item) throw notFound("Checklist item");
    const t = await lockTask(tx, item.taskId);
    assertManageOrAssignee(actor, t);
    await assertProjectOpen(tx, t.projectId);
    if (t.status === "complete") throw conflict("Reopen the task to change its checklist");
    const [row] = await tx
      .update(checklistItems)
      .set({ doneAt: done ? new Date() : null, doneById: done ? actor.id : null })
      .where(eq(checklistItems.id, item.id))
      .returning();
    await audit(tx, actor, "checklist_item", item.id, done ? "tick" : "untick", { taskId: t.id });
    return row!;
  });
}

export async function addChecklistItem(actor: Actor, taskId: string, text: string) {
  if (!can(actor, "manage")) throw forbidden();
  const clean = parse(z.string().trim().min(1).max(1000), text);
  return inTx(async (tx) => {
    const t = await lockTask(tx, taskId);
    if (t.status === "complete") throw conflict("Reopen the task to change its checklist");
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${checklistItems.position}), -1)::int` })
      .from(checklistItems)
      .where(eq(checklistItems.taskId, t.id))) as [{ max: number }];
    const [row] = await tx.insert(checklistItems).values({ taskId: t.id, text: clean, position: max + 1 }).returning();
    await audit(tx, actor, "checklist_item", row!.id, "create", { taskId: t.id, text: clean });
    return row!;
  });
}

export async function removeChecklistItem(actor: Actor, itemId: string) {
  if (!can(actor, "manage")) throw forbidden();
  return inTx(async (tx) => {
    const [item] = await tx.delete(checklistItems).where(eq(checklistItems.id, parse(uuid, itemId))).returning();
    if (!item) throw notFound("Checklist item");
    await audit(tx, actor, "checklist_item", item.id, "delete", { taskId: item.taskId, text: item.text });
  });
}

// ---------- Queries ----------

const listInput = z.object({
  assigneeId: z.union([uuid, z.literal("me"), z.literal("none")]).optional(),
  projectId: uuid.optional(),
  status: z.array(z.enum(["provisional", "pending", "active", "complete", "cancelled"])).optional(),
  dueOnOrBefore: isoDate.optional(),
  startedOnOrBefore: isoDate.optional(),
  limit: z.number().int().min(1).max(1000).default(200),
});

export async function listTasks(actor: Actor, input: z.input<typeof listInput> = {}) {
  const f = parse(listInput, input);
  const assignee = f.assigneeId === "me" ? actor.id : f.assigneeId;
  return read((db) =>
    db
      .select({
        id: tasks.id,
        name: tasks.name,
        status: tasks.status,
        dueDate: tasks.dueDate,
        startDate: tasks.startDate,
        budgetMinutes: tasks.budgetMinutes,
        version: tasks.version,
        projectId: projects.id,
        projectName: projects.name,
        clientName: clients.name,
        milestoneName: milestones.name,
        assigneeId: tasks.assigneeId,
        assigneeName: users.name,
        loggedMinutes: sql<number>`(select coalesce(sum(minutes),0)::int from time_entries te where te.task_id = ${tasks.id})`,
        openChecklist: sql<number>`(select count(*)::int from checklist_items ci where ci.task_id = ${tasks.id} and ci.done_at is null)`,
      })
      .from(tasks)
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .leftJoin(milestones, eq(milestones.id, tasks.milestoneId))
      .leftJoin(users, eq(users.id, tasks.assigneeId))
      .where(
        and(
          assignee === "none" ? isNull(tasks.assigneeId) : assignee ? eq(tasks.assigneeId, assignee) : undefined,
          f.projectId ? eq(tasks.projectId, f.projectId) : undefined,
          f.status?.length ? inArray(tasks.status, f.status) : undefined,
          f.dueOnOrBefore ? lte(tasks.dueDate, f.dueOnOrBefore) : undefined,
          f.startedOnOrBefore ? or(isNull(tasks.startDate), lte(tasks.startDate, f.startedOnOrBefore)) : undefined,
          inArray(projects.status, ["planning", "active", "on_hold"]),
        ),
      )
      .orderBy(sql`${tasks.dueDate} asc nulls last`, asc(tasks.name))
      .limit(f.limit),
  );
}

export async function getTask(_actor: Actor, id: string) {
  return read(async (db) => {
    const [t] = await db.select().from(tasks).where(eq(tasks.id, parse(uuid, id)));
    if (!t) throw notFound("Task");
    const checklist = await db.select().from(checklistItems).where(eq(checklistItems.taskId, t.id)).orderBy(asc(checklistItems.position));
    const deps = await db
      .select({ id: tasks.id, name: tasks.name, status: tasks.status })
      .from(taskDependencies)
      .innerJoin(tasks, eq(tasks.id, taskDependencies.dependsOnTaskId))
      .where(eq(taskDependencies.taskId, t.id));
    return { ...t, checklist, dependsOn: deps };
  });
}
