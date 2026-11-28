import { and, asc, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  checklistItems,
  clients,
  milestones,
  projects,
  serviceLines,
  skills,
  taskDependencies,
  tasks,
  users,
} from "@/db/schema";
import { can, type Actor } from "../actor";
import { audit, diff } from "../audit";
import { conflict, forbidden, invalid, notFound } from "../errors";
import { inTx, read } from "../tx";
import { isoDate, name, parse, uuid } from "../validation";
import { today } from "@/lib/dates";
import { validateFields, type FieldValues } from "./custom-fields";
import { instantiate } from "./templates";

const statusEnum = z.enum(["planning", "active", "on_hold", "complete", "cancelled"]);

const projectShape = z.object({
  name,
  status: statusEnum,
  serviceLineId: uuid.nullable(),
  managerId: uuid.nullable(),
  startDate: isoDate,
  endDate: isoDate.nullable(),
  budgetMinutes: z.number().int().min(0).max(10_000_000).nullable(),
  billable: z.boolean(),
  fields: z.record(z.string(), z.unknown()),
});

const createInput = projectShape.partial().extend({
  clientId: uuid,
  name,
  startDate: isoDate,
  templateId: uuid.optional(),
});

export async function createProject(actor: Actor, input: z.input<typeof createInput>) {
  if (!can(actor, "manage")) throw forbidden();
  const d = parse(createInput, input);
  if (d.endDate && d.endDate < d.startDate) throw invalid("End date can't be before the start date");
  return inTx(async (tx) => {
    const [c] = await tx.select().from(clients).where(eq(clients.id, d.clientId));
    if (!c) throw notFound("Client");
    if (!c.active) throw invalid("That client is inactive");
    if (d.managerId) {
      const [m] = await tx.select({ active: users.active }).from(users).where(eq(users.id, d.managerId));
      if (!m?.active) throw invalid("Manager must be an active staff member");
    }
    const fields = await validateFields(tx, "project", d.fields ?? {});
    const [p] = await tx
      .insert(projects)
      .values({
        clientId: d.clientId,
        name: d.name,
        status: d.status ?? "active",
        serviceLineId: d.serviceLineId ?? null,
        managerId: d.managerId ?? null,
        startDate: d.startDate,
        endDate: d.endDate ?? null,
        budgetMinutes: d.budgetMinutes ?? null,
        billable: d.billable ?? true,
        fields,
        templateId: d.templateId ?? null,
      })
      .returning();
    let built: { taskCount: number; milestoneCount: number } | null = null;
    if (d.templateId) {
      const r = await instantiate(tx, d.templateId, { projectId: p!.id, startDate: d.startDate, defaultBillable: p!.billable });
      await tx.update(projects).set({ templateVersion: r.template.version }).where(eq(projects.id, p!.id));
      built = { taskCount: r.taskCount, milestoneCount: r.milestoneCount };
    }
    await audit(tx, actor, "project", p!.id, "create", { name: d.name, clientId: d.clientId, templateId: d.templateId ?? null, ...built });
    return { ...p!, built };
  });
}

export async function updateProject(
  actor: Actor,
  id: string,
  input: z.input<ReturnType<typeof projectShape.partial>>,
  expectedVersion?: number,
) {
  if (!can(actor, "manage")) throw forbidden();
  const d = parse(projectShape.partial(), input);
  return inTx(async (tx) => {
    const [before] = await tx.select().from(projects).where(eq(projects.id, parse(uuid, id))).for("update");
    if (!before) throw notFound("Project");
    if (expectedVersion !== undefined && before.version !== expectedVersion)
      throw conflict("This project was changed by someone else. Reload and try again.");
    const start = d.startDate ?? before.startDate;
    const end = d.endDate === undefined ? before.endDate : d.endDate;
    if (end && end < start) throw invalid("End date can't be before the start date");
    const fields =
      d.fields === undefined ? (before.fields as FieldValues) : await validateFields(tx, "project", d.fields, before.fields as FieldValues);
    const { fields: _f, ...rest } = d;
    const [row] = await tx
      .update(projects)
      .set({ ...rest, fields, version: before.version + 1, updatedAt: new Date() })
      .where(eq(projects.id, before.id))
      .returning();
    await audit(tx, actor, "project", id, "update", diff(before, row!));
    return row!;
  });
}

const listInput = z.object({
  status: z.array(statusEnum).optional(),
  clientId: uuid.optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(1000).default(500),
});

export async function listProjects(_actor: Actor, input: z.input<typeof listInput> = {}) {
  const f = parse(listInput, input);
  return read((db) =>
    db
      .select({
        id: projects.id,
        name: projects.name,
        status: projects.status,
        startDate: projects.startDate,
        endDate: projects.endDate,
        clientId: clients.id,
        clientName: clients.name,
        managerName: users.name,
        serviceLineName: serviceLines.name,
        budgetMinutes: sql<number>`coalesce(${projects.budgetMinutes}, (select coalesce(sum(t.budget_minutes),0)::int from tasks t where t.project_id = ${projects.id} and t.status <> 'cancelled'))`,
        loggedMinutes: sql<number>`(select coalesce(sum(te.minutes),0)::int from time_entries te where te.project_id = ${projects.id})`,
        openTasks: sql<number>`(select count(*)::int from tasks t where t.project_id = ${projects.id} and t.status in ('active','pending'))`,
        overdueTasks: sql<number>`(select count(*)::int from tasks t where t.project_id = ${projects.id} and t.status = 'active' and t.due_date < ${today()}::date)`,
      })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .leftJoin(users, eq(users.id, projects.managerId))
      .leftJoin(serviceLines, eq(serviceLines.id, projects.serviceLineId))
      .where(
        and(
          f.status?.length ? inArray(projects.status, f.status) : undefined,
          f.clientId ? eq(projects.clientId, f.clientId) : undefined,
          f.q ? ilike(sql`${projects.name} || ' ' || ${clients.name}`, `%${f.q.replace(/[%_\\]/g, "\\$&")}%`) : undefined,
        ),
      )
      .orderBy(asc(clients.name), desc(projects.startDate))
      .limit(f.limit),
  );
}

/** Full project with milestone tree, tasks, checklists, dependencies and logged time. */
export async function getProject(_actor: Actor, id: string) {
  parse(uuid, id);
  return read(async (db) => {
    const [p] = await db
      .select({
        project: projects,
        clientName: clients.name,
        managerName: users.name,
        serviceLineName: serviceLines.name,
      })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .leftJoin(users, eq(users.id, projects.managerId))
      .leftJoin(serviceLines, eq(serviceLines.id, projects.serviceLineId))
      .where(eq(projects.id, id));
    if (!p) throw notFound("Project");
    const ms = await db.select().from(milestones).where(eq(milestones.projectId, id)).orderBy(asc(milestones.position));
    const ts = await db
      .select({
        task: tasks,
        assigneeName: users.name,
        skillName: skills.name,
        loggedMinutes: sql<number>`(select coalesce(sum(minutes),0)::int from time_entries te where te.task_id = ${tasks.id})`,
      })
      .from(tasks)
      .leftJoin(users, eq(users.id, tasks.assigneeId))
      .leftJoin(skills, eq(skills.id, tasks.skillId))
      .where(eq(tasks.projectId, id))
      .orderBy(asc(tasks.position));
    const taskIds = ts.map((t) => t.task.id);
    const items = taskIds.length
      ? await db.select().from(checklistItems).where(inArray(checklistItems.taskId, taskIds)).orderBy(asc(checklistItems.position))
      : [];
    const deps = taskIds.length ? await db.select().from(taskDependencies).where(inArray(taskDependencies.taskId, taskIds)) : [];
    const [{ projectLevel }] = (await db.execute<{ projectLevel: number }>(
      sql`select coalesce(sum(minutes),0)::int as "projectLevel" from time_entries where project_id = ${id} and task_id is null`,
    )).rows as [{ projectLevel: number }];

    const nameById = new Map(ts.map((t) => [t.task.id, t.task.name]));
    const taskViews = ts.map((t) => ({
      ...t.task,
      assigneeName: t.assigneeName,
      skillName: t.skillName,
      loggedMinutes: t.loggedMinutes,
      checklist: items.filter((i) => i.taskId === t.task.id),
      dependsOn: deps.filter((d) => d.taskId === t.task.id).map((d) => ({ id: d.dependsOnTaskId, name: nameById.get(d.dependsOnTaskId) ?? "?" })),
    }));
    const taskBudget = ts.filter((t) => t.task.status !== "cancelled").reduce((a, t) => a + t.task.budgetMinutes, 0);
    const logged = ts.reduce((a, t) => a + t.loggedMinutes, 0) + projectLevel;
    return {
      ...p.project,
      clientName: p.clientName,
      managerName: p.managerName,
      serviceLineName: p.serviceLineName,
      milestones: ms,
      tasks: taskViews,
      totals: { budgetMinutes: p.project.budgetMinutes ?? taskBudget, taskBudgetMinutes: taskBudget, loggedMinutes: logged, projectLevelMinutes: projectLevel },
    };
  });
}

export async function addMilestone(actor: Actor, projectId: string, input: { name: string; parentId?: string | null; startDate?: string | null; dueDate?: string | null }) {
  if (!can(actor, "manage")) throw forbidden();
  const d = parse(
    z.object({ name, parentId: uuid.nullable().optional(), startDate: isoDate.nullable().optional(), dueDate: isoDate.nullable().optional() }),
    input,
  );
  if (d.startDate && d.dueDate && d.dueDate < d.startDate) throw invalid("Due date can't be before the start date");
  return inTx(async (tx) => {
    const [p] = await tx.select().from(projects).where(eq(projects.id, parse(uuid, projectId))).for("update");
    if (!p) throw notFound("Project");
    if (d.parentId) {
      const [parent] = await tx.select().from(milestones).where(eq(milestones.id, d.parentId));
      if (!parent || parent.projectId !== p.id) throw invalid("Parent milestone isn't in this project");
    }
    const [{ max }] = (await tx
      .select({ max: sql<number>`coalesce(max(${milestones.position}), -1)::int` })
      .from(milestones)
      .where(eq(milestones.projectId, p.id))) as [{ max: number }];
    const [row] = await tx
      .insert(milestones)
      .values({ projectId: p.id, parentId: d.parentId ?? null, name: d.name, startDate: d.startDate ?? null, dueDate: d.dueDate ?? null, position: max + 1 })
      .returning();
    await audit(tx, actor, "milestone", row!.id, "create", { projectId: p.id, name: d.name });
    return row!;
  });
}
