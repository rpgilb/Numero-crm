import { and, asc, desc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/db";
import { clients, projects, settings, tasks, timeEntries, timers, users } from "@/db/schema";
import { dateInTz, today } from "@/lib/dates";
import { can, type Actor } from "../actor";
import { audit, diff } from "../audit";
import { AppError, conflict, forbidden, invalid, notFound } from "../errors";
import { inTx, read } from "../tx";
import { isoDate, minutes, parse, uuid } from "../validation";

const MAX_TIMER_MINUTES = 12 * 60;
const MAX_FUTURE_DAYS = 31;

async function lockDate(tx: Tx): Promise<string | null> {
  const [s] = await tx.select({ lockDate: settings.lockDate }).from(settings).where(eq(settings.id, 1));
  return s?.lockDate ?? null;
}

async function assertUnlocked(tx: Tx, ...dates: string[]) {
  const ld = await lockDate(tx);
  if (ld && dates.some((d) => d <= ld)) throw new AppError("LOCKED", `Time up to ${ld} is locked`);
}

function assertNotTooFarAhead(date: string) {
  const limit = new Date();
  limit.setUTCDate(limit.getUTCDate() + MAX_FUTURE_DAYS);
  if (date > dateInTz(limit)) throw invalid(`Time can't be logged more than ${MAX_FUTURE_DAYS} days ahead`);
}

/** Locks the user's row so concurrent writes for the same person are serialised (daily cap stays exact). */
async function lockUser(tx: Tx, userId: string) {
  const [u] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
  if (!u) throw notFound("User");
  return u;
}

async function assertDailyCap(tx: Tx, userId: string, date: string, adding: number, excludeId?: string) {
  const [{ total }] = (await tx
    .select({ total: sql<number>`coalesce(sum(${timeEntries.minutes}),0)::int` })
    .from(timeEntries)
    .where(and(eq(timeEntries.userId, userId), eq(timeEntries.date, date), excludeId ? ne(timeEntries.id, excludeId) : undefined))) as [
    { total: number },
  ];
  if (total + adding > 1440) throw invalid(`That would put more than 24 hours on ${date}`);
}

/** Resolves project/task, checks they belong together and the project accepts time. */
async function resolveTarget(tx: Tx, projectId: string | undefined, taskId: string | null | undefined) {
  let pid = projectId;
  let billableDefault: boolean | undefined;
  if (taskId) {
    const [t] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
    if (!t) throw notFound("Task");
    if (pid && pid !== t.projectId) throw invalid("That task isn't in that project");
    pid = t.projectId;
    billableDefault = t.billable;
  }
  if (!pid) throw invalid("Choose a project or task");
  const [p] = await tx.select().from(projects).where(eq(projects.id, pid));
  if (!p) throw notFound("Project");
  if (p.status === "cancelled") throw conflict("That project is cancelled");
  return { projectId: pid, billable: billableDefault ?? p.billable };
}

// ---------- Entries ----------

const createInput = z.object({
  userId: uuid.optional(),
  projectId: uuid.optional(),
  taskId: uuid.nullable().optional(),
  date: isoDate,
  minutes,
  billable: z.boolean().optional(),
  notes: z.string().trim().max(5000).default(""),
});

export async function logTime(actor: Actor, input: z.input<typeof createInput>) {
  const d = parse(createInput, input);
  return inTx((tx) => logTimeIn(tx, actor, d));
}

async function logTimeIn(tx: Tx, actor: Actor, d: z.output<typeof createInput>) {
  const userId = d.userId ?? actor.id;
  if (userId !== actor.id && !can(actor, "manage")) throw forbidden("You can only log your own time");
  assertNotTooFarAhead(d.date);
  const u = await lockUser(tx, userId);
  if (!u.active) throw invalid("That staff member is inactive");
  await assertUnlocked(tx, d.date);
  const target = await resolveTarget(tx, d.projectId, d.taskId);
  await assertDailyCap(tx, userId, d.date, d.minutes);
  const [row] = await tx
    .insert(timeEntries)
    .values({
      userId,
      projectId: target.projectId,
      taskId: d.taskId ?? null,
      date: d.date,
      minutes: d.minutes,
      billable: d.billable ?? target.billable,
      notes: d.notes,
      chargeRateCents: u.chargeRateCents,
      costRateCents: u.costRateCents,
    })
    .returning();
  await audit(tx, actor, "time_entry", row!.id, "create", { userId, date: d.date, minutes: d.minutes, projectId: target.projectId });
  return row!;
}

const updateInput = z.object({
  projectId: uuid.optional(),
  taskId: uuid.nullable().optional(),
  date: isoDate.optional(),
  minutes: minutes.optional(),
  billable: z.boolean().optional(),
  notes: z.string().trim().max(5000).optional(),
});

export async function updateTime(actor: Actor, id: string, input: z.input<typeof updateInput>, expectedUpdatedAt?: string) {
  const d = parse(updateInput, input);
  return inTx(async (tx) => {
    const [peek] = await tx.select({ userId: timeEntries.userId }).from(timeEntries).where(eq(timeEntries.id, parse(uuid, id)));
    if (!peek) throw notFound("Time entry");
    await lockUser(tx, peek.userId);
    const [e] = await tx.select().from(timeEntries).where(eq(timeEntries.id, id)).for("update");
    if (!e) throw notFound("Time entry");
    if (e.userId !== actor.id && !can(actor, "manage")) throw forbidden("You can only edit your own time");
    if (e.invoiceRef) throw new AppError("LOCKED", "This time has been invoiced");
    if (expectedUpdatedAt && new Date(expectedUpdatedAt).getTime() !== e.updatedAt.getTime())
      throw conflict("This entry was changed somewhere else. Reload and try again.");
    const date = d.date ?? e.date;
    assertNotTooFarAhead(date);
    await assertUnlocked(tx, e.date, date);
    const moving = d.projectId !== undefined || d.taskId !== undefined;
    const target = moving
      ? await resolveTarget(tx, d.projectId ?? (d.taskId === undefined ? e.projectId : undefined), d.taskId === undefined ? e.taskId : d.taskId)
      : { projectId: e.projectId, billable: e.billable };
    const mins = d.minutes ?? e.minutes;
    await assertDailyCap(tx, e.userId, date, mins, e.id);
    const [row] = await tx
      .update(timeEntries)
      .set({
        projectId: target.projectId,
        taskId: d.taskId === undefined ? (moving && d.projectId && d.projectId !== e.projectId ? null : e.taskId) : d.taskId,
        date,
        minutes: mins,
        billable: d.billable ?? e.billable,
        notes: d.notes ?? e.notes,
        updatedAt: new Date(),
      })
      .where(eq(timeEntries.id, e.id))
      .returning();
    await audit(tx, actor, "time_entry", e.id, "update", diff(e, row!));
    return row!;
  });
}

export async function deleteTime(actor: Actor, id: string) {
  return inTx(async (tx) => {
    const [e] = await tx.select().from(timeEntries).where(eq(timeEntries.id, parse(uuid, id))).for("update");
    if (!e) throw notFound("Time entry");
    if (e.userId !== actor.id && !can(actor, "manage")) throw forbidden("You can only delete your own time");
    if (e.invoiceRef) throw new AppError("LOCKED", "This time has been invoiced");
    await assertUnlocked(tx, e.date);
    await tx.delete(timeEntries).where(eq(timeEntries.id, e.id));
    await audit(tx, actor, "time_entry", e.id, "delete", { userId: e.userId, date: e.date, minutes: e.minutes, projectId: e.projectId });
  });
}

const listInput = z.object({
  from: isoDate,
  to: isoDate,
  userId: z.union([uuid, z.literal("all")]).optional(),
  projectId: uuid.optional(),
  limit: z.number().int().min(1).max(20_000).default(5000),
});

export async function listTime(actor: Actor, input: z.input<typeof listInput>) {
  const f = parse(listInput, input);
  if (f.to < f.from) throw invalid("'to' can't be before 'from'");
  const userId = f.userId ?? actor.id;
  if (userId !== actor.id && !can(actor, "manage")) throw forbidden("You can only see your own time");
  return read((db) =>
    db
      .select({
        id: timeEntries.id,
        date: timeEntries.date,
        minutes: timeEntries.minutes,
        billable: timeEntries.billable,
        notes: timeEntries.notes,
        invoiceRef: timeEntries.invoiceRef,
        updatedAt: timeEntries.updatedAt,
        userId: timeEntries.userId,
        userName: users.name,
        projectId: projects.id,
        projectName: projects.name,
        clientName: clients.name,
        taskId: tasks.id,
        taskName: tasks.name,
      })
      .from(timeEntries)
      .innerJoin(users, eq(users.id, timeEntries.userId))
      .innerJoin(projects, eq(projects.id, timeEntries.projectId))
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .leftJoin(tasks, eq(tasks.id, timeEntries.taskId))
      .where(
        and(
          gte(timeEntries.date, f.from),
          lte(timeEntries.date, f.to),
          userId === "all" ? undefined : eq(timeEntries.userId, userId),
          f.projectId ? eq(timeEntries.projectId, f.projectId) : undefined,
        ),
      )
      .orderBy(desc(timeEntries.date), asc(timeEntries.createdAt))
      .limit(f.limit),
  );
}

// ---------- Timers ----------

export async function getTimer(actor: Actor) {
  return read(async (db) => {
    const [t] = await db
      .select({ timer: timers, projectName: projects.name, clientName: clients.name, taskName: tasks.name })
      .from(timers)
      .innerJoin(projects, eq(projects.id, timers.projectId))
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .leftJoin(tasks, eq(tasks.id, timers.taskId))
      .where(eq(timers.userId, actor.id));
    return t ? { ...t.timer, projectName: t.projectName, clientName: t.clientName, taskName: t.taskName } : null;
  });
}

const startInput = z.object({ projectId: uuid.optional(), taskId: uuid.nullable().optional(), notes: z.string().trim().max(5000).default("") });

/** Removes the running timer and logs it, inside the caller's transaction. Concurrent stops can't double-log. */
async function stopIn(tx: Tx, actor: Actor, now: Date) {
  await lockUser(tx, actor.id);
  const [timer] = await tx.delete(timers).where(eq(timers.userId, actor.id)).returning();
  if (!timer) return null;
  const elapsed = Math.max(1, Math.ceil((now.getTime() - timer.startedAt.getTime()) / 60_000));
  if (elapsed > MAX_TIMER_MINUTES)
    throw conflict("This timer has been running for more than 12 hours. Discard it and log the time manually.");
  const entry = await logTimeIn(tx, actor, {
    projectId: timer.projectId,
    taskId: timer.taskId,
    date: dateInTz(timer.startedAt),
    minutes: elapsed,
    notes: timer.notes,
  });
  await audit(tx, actor, "timer", actor.id, "stop", { entryId: entry.id, minutes: elapsed });
  return entry;
}

/** Starts a timer. If one is already running it's stopped and logged first, in the same transaction. */
export async function startTimer(actor: Actor, input: z.input<typeof startInput>, now: Date = new Date()) {
  const d = parse(startInput, input);
  return inTx(async (tx) => {
    const stopped = await stopIn(tx, actor, now);
    const target = await resolveTarget(tx, d.projectId, d.taskId);
    const [row] = await tx
      .insert(timers)
      .values({ userId: actor.id, projectId: target.projectId, taskId: d.taskId ?? null, notes: d.notes, startedAt: now })
      .returning();
    await audit(tx, actor, "timer", actor.id, "start", { projectId: target.projectId, taskId: d.taskId ?? null });
    return { timer: row!, stopped };
  });
}

/** Stops the running timer and turns it into a time entry on the day it started. */
export async function stopTimer(actor: Actor, now: Date = new Date()) {
  return inTx(async (tx) => {
    const entry = await stopIn(tx, actor, now);
    if (!entry) throw notFound("Running timer");
    return entry;
  });
}

export async function discardTimer(actor: Actor) {
  return inTx(async (tx) => {
    const [t] = await tx.delete(timers).where(eq(timers.userId, actor.id)).returning();
    if (!t) throw notFound("Running timer");
    await audit(tx, actor, "timer", actor.id, "discard", { startedAt: t.startedAt.toISOString() });
  });
}

export { today };
