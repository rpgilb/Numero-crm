import { asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { auditLog, customFieldDefs, serviceLines, settings, skills, users } from "@/db/schema";
import { assertCan, type Actor } from "../actor";
import { audit, diff } from "../audit";
import { conflict, notFound } from "../errors";
import { inTx, read } from "../tx";
import { isoDate, name, parse, uuid } from "../validation";

// ---------- Users ----------

const email = z.string().trim().toLowerCase().pipe(z.email());
const rateCents = z.number().int().min(0).max(10_000_000);

// Base shape has no defaults so partial updates never reset fields that weren't sent.
const userShape = z.object({
  email,
  name,
  role: z.enum(["admin", "manager", "staff"]),
  chargeRateCents: rateCents,
  costRateCents: rateCents,
  weeklyCapacityMinutes: z.number().int().min(0).max(10080),
});
const createUserInput = userShape.extend({
  role: userShape.shape.role.default("staff"),
  chargeRateCents: rateCents.default(0),
  costRateCents: rateCents.default(0),
  weeklyCapacityMinutes: userShape.shape.weeklyCapacityMinutes.default(2400),
});

export async function createUser(actor: Actor, input: z.input<typeof createUserInput>) {
  assertCan(actor, "admin");
  const data = parse(createUserInput, input);
  return inTx(async (tx) => {
    const [row] = await tx.insert(users).values(data).returning();
    await audit(tx, actor, "user", row!.id, "create", { email: data.email, role: data.role });
    return row!;
  });
}

const updateUserInput = userShape.partial().extend({ active: z.boolean().optional() });

export async function updateUser(actor: Actor, id: string, input: z.input<typeof updateUserInput>) {
  assertCan(actor, "admin");
  parse(uuid, id);
  const data = parse(updateUserInput, input);
  return inTx(async (tx) => {
    const [before] = await tx.select().from(users).where(eq(users.id, id)).for("update");
    if (!before) throw notFound("User");
    if (before.id === actor.id && (data.active === false || (data.role && data.role !== "admin"))) {
      throw conflict("You can't remove your own admin access or deactivate yourself");
    }
    if (before.role === "admin" && ((data.role && data.role !== "admin") || data.active === false)) {
      const [{ n }] = (await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(users)
        .where(sql`${users.role} = 'admin' and ${users.active}`)) as [{ n: number }];
      if (n <= 1) throw conflict("There must always be at least one active admin");
    }
    const [row] = await tx.update(users).set({ ...data, updatedAt: new Date() }).where(eq(users.id, id)).returning();
    await audit(tx, actor, "user", id, "update", diff(before, row!));
    return row!;
  });
}

/** Staff list without rates, safe for anyone signed in. */
export async function listStaff(_actor: Actor) {
  return read((db) =>
    db
      .select({ id: users.id, name: users.name, email: users.email, role: users.role, active: users.active })
      .from(users)
      .orderBy(asc(users.name)),
  );
}

export async function listUsersWithRates(actor: Actor) {
  assertCan(actor, "admin");
  return read((db) => db.select().from(users).orderBy(asc(users.name)));
}

export async function findActiveUserByEmail(emailAddr: string) {
  return read(async (db) => {
    const [u] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${emailAddr.trim().toLowerCase()} and ${users.active}`);
    return u ?? null;
  });
}

export async function getUser(id: string) {
  return read(async (db) => {
    const [u] = await db.select().from(users).where(eq(users.id, id));
    return u ?? null;
  });
}

// ---------- Skills & service lines ----------

export async function listSkills() {
  return read((db) => db.select().from(skills).orderBy(asc(skills.name)));
}
export async function listServiceLines() {
  return read((db) => db.select().from(serviceLines).orderBy(asc(serviceLines.name)));
}

export async function upsertSkill(actor: Actor, input: { id?: string; name: string; active?: boolean }) {
  assertCan(actor, "admin");
  const data = parse(z.object({ id: uuid.optional(), name, active: z.boolean().default(true) }), input);
  return inTx(async (tx) => {
    if (data.id) {
      const [row] = await tx.update(skills).set({ name: data.name, active: data.active }).where(eq(skills.id, data.id)).returning();
      if (!row) throw notFound("Skill");
      await audit(tx, actor, "skill", row.id, "update", { name: data.name, active: data.active });
      return row;
    }
    const [row] = await tx.insert(skills).values({ name: data.name, active: data.active }).returning();
    await audit(tx, actor, "skill", row!.id, "create", { name: data.name });
    return row!;
  });
}

export async function upsertServiceLine(actor: Actor, input: { id?: string; name: string; active?: boolean }) {
  assertCan(actor, "admin");
  const data = parse(z.object({ id: uuid.optional(), name, active: z.boolean().default(true) }), input);
  return inTx(async (tx) => {
    if (data.id) {
      const [row] = await tx
        .update(serviceLines)
        .set({ name: data.name, active: data.active })
        .where(eq(serviceLines.id, data.id))
        .returning();
      if (!row) throw notFound("Service line");
      await audit(tx, actor, "service_line", row.id, "update", { name: data.name, active: data.active });
      return row;
    }
    const [row] = await tx.insert(serviceLines).values({ name: data.name, active: data.active }).returning();
    await audit(tx, actor, "service_line", row!.id, "create", { name: data.name });
    return row!;
  });
}

// ---------- Settings ----------

export async function getSettings() {
  return read(async (db) => {
    const [row] = await db.select().from(settings).where(eq(settings.id, 1));
    return row ?? { id: 1, lockDate: null as string | null, updatedAt: new Date(0) };
  });
}

export async function setLockDate(actor: Actor, lockDate: string | null) {
  assertCan(actor, "admin");
  const value = parse(isoDate.nullable(), lockDate);
  return inTx(async (tx) => {
    const [before] = await tx.select().from(settings).where(eq(settings.id, 1));
    await tx
      .insert(settings)
      .values({ id: 1, lockDate: value })
      .onConflictDoUpdate({ target: settings.id, set: { lockDate: value, updatedAt: new Date() } });
    await audit(tx, actor, "settings", "1", "lock_date", { lockDate: [before?.lockDate ?? null, value] });
    return value;
  });
}

// ---------- Custom field definitions ----------

const fieldDefInput = z
  .object({
    entity: z.enum(["project", "task"]),
    key: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/, "Use lowercase letters, numbers and underscores"),
    label: name,
    type: z.enum(["text", "number", "date", "select", "url", "boolean"]),
    options: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
    required: z.boolean().default(false),
    active: z.boolean().default(true),
  })
  .refine((d) => d.type !== "select" || d.options.length > 0, { message: "A select field needs options", path: ["options"] });

export async function listFieldDefs(entity?: "project" | "task") {
  return read((db) =>
    db
      .select()
      .from(customFieldDefs)
      .where(entity ? eq(customFieldDefs.entity, entity) : undefined)
      .orderBy(asc(customFieldDefs.entity), asc(customFieldDefs.label)),
  );
}

export async function createFieldDef(actor: Actor, input: z.input<typeof fieldDefInput>) {
  assertCan(actor, "admin");
  const data = parse(fieldDefInput, input);
  return inTx(async (tx) => {
    const [row] = await tx.insert(customFieldDefs).values(data).returning();
    await audit(tx, actor, "custom_field", row!.id, "create", data);
    return row!;
  });
}

export async function setFieldDefActive(actor: Actor, id: string, active: boolean) {
  assertCan(actor, "admin");
  return inTx(async (tx) => {
    const [row] = await tx.update(customFieldDefs).set({ active }).where(eq(customFieldDefs.id, parse(uuid, id))).returning();
    if (!row) throw notFound("Custom field");
    await audit(tx, actor, "custom_field", id, active ? "activate" : "deactivate");
    return row;
  });
}

// ---------- Audit log ----------

export async function listAudit(actor: Actor, limit = 100) {
  assertCan(actor, "admin");
  return read((db) =>
    db
      .select({ log: auditLog, actorName: users.name })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .orderBy(desc(auditLog.id))
      .limit(Math.min(Math.max(limit, 1), 500)),
  );
}
