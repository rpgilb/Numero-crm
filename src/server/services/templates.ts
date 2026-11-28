import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/db";
import { checklistItems, milestones, skills, taskDependencies, tasks, templates } from "@/db/schema";
import { plusDays, plusMonths } from "@/lib/dates";
import { assertCan, type Actor } from "../actor";
import { audit } from "../audit";
import { conflict, invalid, notFound } from "../errors";
import { inTx, read } from "../tx";
import { name, parse, uuid } from "../validation";

// ---------- Template body format ----------
//
// A BLOCK is one reusable milestone tree (e.g. "Content asset", "Account management").
// A PROJECT template is a list of parts: inline milestones, or blocks repeated on a cadence
// (e.g. the Content asset block every month for 12 months).
//
// Task keys are unique inside a block / inline milestone, and dependsOn refers to those keys.

const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, "Keys use lowercase letters, numbers, - and _");
const offset = z.number().int().min(0).max(3650);

export const taskTpl = z.object({
  key,
  name,
  description: z.string().max(50_000).default(""),
  skill: z.string().trim().max(200).optional(),
  budgetMinutes: z.number().int().min(0).max(100_000).default(0),
  startOffsetDays: offset.default(0),
  durationDays: offset.default(0),
  /** Provisional tasks (e.g. revision rounds) are created but don't start unless someone activates them. */
  provisional: z.boolean().default(false),
  billable: z.boolean().optional(),
  checklist: z.array(z.string().trim().min(1).max(1000)).max(200).default([]),
  dependsOn: z.array(key).max(50).default([]),
});

export type MilestoneTpl = {
  key: string;
  name: string;
  startOffsetDays: number;
  durationDays: number;
  tasks: z.output<typeof taskTpl>[];
  children: MilestoneTpl[];
};

export type MilestoneTplInput = {
  key: string;
  name: string;
  startOffsetDays?: number;
  durationDays?: number;
  tasks?: z.input<typeof taskTpl>[];
  children?: MilestoneTplInput[];
};

export const milestoneTpl: z.ZodType<MilestoneTpl, MilestoneTplInput> = z.object({
  key,
  name,
  startOffsetDays: offset.default(0),
  durationDays: offset.default(0),
  tasks: z.array(taskTpl).max(500).default([]),
  get children(): z.ZodDefault<z.ZodArray<z.ZodType<MilestoneTpl, MilestoneTplInput>>> {
    return z.array(milestoneTpl).max(50).default([]);
  },
});

export const blockBody = z.object({ milestone: milestoneTpl });

const part = z.discriminatedUnion("type", [
  z.object({ type: z.literal("milestone"), milestone: milestoneTpl }),
  z.object({
    type: z.literal("block"),
    block: z.string().min(1),
    repeat: z.number().int().min(1).max(60).default(1),
    everyMonths: z.number().int().min(0).max(24).default(1),
    startMonth: z.number().int().min(0).max(120).default(0),
    label: z.string().trim().max(200).optional(),
  }),
]);

export const projectBody = z.object({ parts: z.array(part).min(1).max(100) });

export type BlockBody = z.output<typeof blockBody>;
export type ProjectBody = z.output<typeof projectBody>;

function walk(m: MilestoneTpl, visit: (m: MilestoneTpl) => void) {
  visit(m);
  m.children.forEach((c) => walk(c, visit));
}

/** Checks key uniqueness, dependency references and cycles inside one milestone tree. */
export function checkTree(root: MilestoneTpl, where: string) {
  const taskKeys = new Map<string, string[]>();
  const milestoneKeys = new Set<string>();
  walk(root, (m) => {
    if (milestoneKeys.has(m.key)) throw invalid(`${where}: milestone key "${m.key}" is used twice`);
    milestoneKeys.add(m.key);
    for (const t of m.tasks) {
      if (taskKeys.has(t.key)) throw invalid(`${where}: task key "${t.key}" is used twice`);
      taskKeys.set(t.key, t.dependsOn);
    }
  });
  for (const [k, deps] of taskKeys) {
    for (const d of deps) {
      if (!taskKeys.has(d)) throw invalid(`${where}: task "${k}" depends on "${d}", which doesn't exist`);
      if (d === k) throw invalid(`${where}: task "${k}" depends on itself`);
    }
  }
  // Cycle detection (DFS with colours)
  const state = new Map<string, 1 | 2>();
  const visit = (k: string, path: string[]) => {
    if (state.get(k) === 2) return;
    if (state.get(k) === 1) throw invalid(`${where}: dependency loop ${[...path, k].join(" → ")}`);
    state.set(k, 1);
    for (const d of taskKeys.get(k) ?? []) visit(d, [...path, k]);
    state.set(k, 2);
  };
  for (const k of taskKeys.keys()) visit(k, []);
  return [...taskKeys.keys()];
}

function collectSkills(root: MilestoneTpl, out: Set<string>) {
  walk(root, (m) => m.tasks.forEach((t) => t.skill && out.add(t.skill)));
}

async function resolveSkills(tx: Tx, names: Set<string>) {
  if (names.size === 0) return new Map<string, string>();
  const lower = [...names].map((n) => n.toLowerCase());
  const rows = await tx
    .select({ id: skills.id, name: skills.name })
    .from(skills)
    .where(inArray(sql`lower(${skills.name})`, lower));
  const map = new Map(rows.map((r) => [r.name.toLowerCase(), r.id]));
  const missing = [...names].filter((n) => !map.has(n.toLowerCase()));
  if (missing.length) throw invalid(`Unknown skill(s): ${missing.join(", ")}. Add them under Admin first.`);
  return map;
}

/** Validates a template body fully, including block references and skills. Returns the normalised body. */
export async function validateBody(tx: Tx, kind: "block" | "project", body: unknown, selfSlug?: string) {
  if (kind === "block") {
    const b = parse(blockBody, body);
    checkTree(b.milestone, "Block");
    const s = new Set<string>();
    collectSkills(b.milestone, s);
    await resolveSkills(tx, s);
    return b;
  }
  const p = parse(projectBody, body);
  const s = new Set<string>();
  const blockSlugs = new Set<string>();
  p.parts.forEach((pt, i) => {
    if (pt.type === "milestone") {
      checkTree(pt.milestone, `Part ${i + 1}`);
      collectSkills(pt.milestone, s);
    } else {
      if (pt.block === selfSlug) throw invalid("A template can't include itself");
      blockSlugs.add(pt.block);
    }
  });
  if (blockSlugs.size) {
    const rows = await tx
      .select()
      .from(templates)
      .where(and(inArray(templates.slug, [...blockSlugs]), eq(templates.kind, "block"), eq(templates.active, true)));
    const found = new Set(rows.map((r) => r.slug));
    const missing = [...blockSlugs].filter((b) => !found.has(b));
    if (missing.length) throw invalid(`Unknown or inactive block template(s): ${missing.join(", ")}`);
    for (const r of rows) collectSkills(parse(blockBody, r.body).milestone, s);
  }
  await resolveSkills(tx, s);
  return p;
}

// ---------- CRUD ----------

const templateInput = z.object({
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug uses lowercase words joined by hyphens").max(100),
  name,
  kind: z.enum(["block", "project"]),
  description: z.string().max(5000).default(""),
  body: z.unknown(),
});

export async function listTemplates(_actor: Actor, opts: { kind?: "block" | "project"; includeInactive?: boolean } = {}) {
  return read((db) =>
    db
      .select({
        id: templates.id,
        slug: templates.slug,
        name: templates.name,
        kind: templates.kind,
        description: templates.description,
        version: templates.version,
        active: templates.active,
        updatedAt: templates.updatedAt,
      })
      .from(templates)
      .where(
        and(
          opts.kind ? eq(templates.kind, opts.kind) : undefined,
          opts.includeInactive ? undefined : eq(templates.active, true),
        ),
      )
      .orderBy(asc(templates.kind), asc(templates.name)),
  );
}

export async function getTemplate(_actor: Actor, idOrSlug: string) {
  return read(async (db) => {
    const isId = uuid.safeParse(idOrSlug).success;
    const [t] = await db
      .select()
      .from(templates)
      .where(isId ? eq(templates.id, idOrSlug) : eq(templates.slug, idOrSlug));
    if (!t) throw notFound("Template");
    return t;
  });
}

export async function saveTemplate(actor: Actor, input: z.input<typeof templateInput> & { id?: string; expectedVersion?: number }) {
  assertCan(actor, "manage");
  const data = parse(templateInput, input);
  return inTx(async (tx) => {
    const body = await validateBody(tx, data.kind, data.body, data.slug);
    if (input.id) {
      const [before] = await tx.select().from(templates).where(eq(templates.id, parse(uuid, input.id))).for("update");
      if (!before) throw notFound("Template");
      if (input.expectedVersion !== undefined && before.version !== input.expectedVersion)
        throw conflict("This template was changed by someone else. Reload and try again.");
      if (before.kind !== data.kind) throw invalid("A template's kind can't be changed");
      if (before.kind === "block" && before.slug !== data.slug) {
        const users = await projectTemplatesUsingBlock(tx, before.slug);
        if (users.length) throw conflict(`Can't rename: used by ${users.join(", ")}`);
      }
      const [row] = await tx
        .update(templates)
        .set({ ...data, body, version: before.version + 1, updatedById: actor.id, updatedAt: new Date() })
        .where(eq(templates.id, before.id))
        .returning();
      await audit(tx, actor, "template", row!.id, "update", { version: row!.version });
      return row!;
    }
    const [row] = await tx
      .insert(templates)
      .values({ ...data, body, updatedById: actor.kind === "system" ? null : actor.id })
      .returning();
    await audit(tx, actor, "template", row!.id, "create", { slug: data.slug, kind: data.kind });
    return row!;
  });
}

async function projectTemplatesUsingBlock(tx: Tx, slug: string) {
  const rows = await tx.select().from(templates).where(eq(templates.kind, "project"));
  return rows
    .filter((r) => {
      const p = projectBody.safeParse(r.body);
      return p.success && p.data.parts.some((pt) => pt.type === "block" && pt.block === slug);
    })
    .map((r) => r.name);
}

export async function setTemplateActive(actor: Actor, id: string, active: boolean) {
  assertCan(actor, "manage");
  return inTx(async (tx) => {
    const [t] = await tx.select().from(templates).where(eq(templates.id, parse(uuid, id))).for("update");
    if (!t) throw notFound("Template");
    if (!active && t.kind === "block") {
      const users = (await projectTemplatesUsingBlock(tx, t.slug)).filter(Boolean);
      if (users.length) throw conflict(`Still used by: ${users.join(", ")}`);
    }
    await tx.update(templates).set({ active, updatedAt: new Date() }).where(eq(templates.id, id));
    await audit(tx, actor, "template", id, active ? "activate" : "deactivate");
  });
}

// ---------- Instantiation ----------

export interface InstantiateOptions {
  projectId: string;
  startDate: string;
  defaultBillable: boolean;
}

/**
 * Builds milestones, tasks, checklists and dependencies for a project from a template.
 * Runs inside the caller's transaction, so a failure leaves nothing half-built.
 */
export async function instantiate(tx: Tx, templateId: string, opts: InstantiateOptions) {
  const [tpl] = await tx.select().from(templates).where(eq(templates.id, templateId));
  if (!tpl) throw notFound("Template");
  if (!tpl.active) throw invalid("That template is inactive");
  if (tpl.kind !== "project") throw invalid("Projects can only be created from project templates, not blocks");

  const body = (await validateBody(tx, "project", tpl.body, tpl.slug)) as ProjectBody;
  const blockSlugs = body.parts.flatMap((p) => (p.type === "block" ? [p.block] : []));
  const blocks = new Map<string, BlockBody>();
  if (blockSlugs.length) {
    const rows = await tx.select().from(templates).where(inArray(templates.slug, blockSlugs));
    for (const r of rows) blocks.set(r.slug, parse(blockBody, r.body));
  }
  const skillNames = new Set<string>();
  body.parts.forEach((p) => collectSkills(p.type === "milestone" ? p.milestone : blocks.get(p.block)!.milestone, skillNames));
  const skillIds = await resolveSkills(tx, skillNames);

  let position = 0;
  let taskCount = 0;

  async function build(m: MilestoneTpl, base: string, parentId: string | null, label: string | undefined, keyToId: Map<string, string>) {
    const start = plusDays(base, m.startOffsetDays);
    const [ms] = await tx
      .insert(milestones)
      .values({
        projectId: opts.projectId,
        parentId,
        name: label ?? m.name,
        position: position++,
        status: "pending",
        startDate: start,
        dueDate: plusDays(start, m.durationDays),
      })
      .returning({ id: milestones.id });
    let tp = 0;
    for (const t of m.tasks) {
      const tStart = plusDays(start, t.startOffsetDays);
      const status = t.provisional ? "provisional" : t.dependsOn.length ? "pending" : "active";
      const [row] = await tx
        .insert(tasks)
        .values({
          projectId: opts.projectId,
          milestoneId: ms!.id,
          name: t.name,
          description: t.description,
          status,
          skillId: t.skill ? skillIds.get(t.skill.toLowerCase())! : null,
          budgetMinutes: t.budgetMinutes,
          billable: t.billable ?? opts.defaultBillable,
          startDate: tStart,
          dueDate: plusDays(tStart, t.durationDays),
          position: tp++,
        })
        .returning({ id: tasks.id });
      keyToId.set(t.key, row!.id);
      taskCount++;
      if (t.checklist.length) {
        await tx.insert(checklistItems).values(t.checklist.map((text, i) => ({ taskId: row!.id, text, position: i })));
      }
    }
    for (const c of m.children) await build(c, start, ms!.id, undefined, keyToId);
  }

  async function wire(m: MilestoneTpl, keyToId: Map<string, string>) {
    const rows = m.tasks.flatMap((t) => t.dependsOn.map((d) => ({ taskId: keyToId.get(t.key)!, dependsOnTaskId: keyToId.get(d)! })));
    if (rows.length) await tx.insert(taskDependencies).values(rows);
    for (const c of m.children) await wire(c, keyToId);
  }

  for (const p of body.parts) {
    if (p.type === "milestone") {
      const keyToId = new Map<string, string>();
      await build(p.milestone, opts.startDate, null, undefined, keyToId);
      await wire(p.milestone, keyToId);
    } else {
      const block = blocks.get(p.block)!;
      for (let i = 0; i < p.repeat; i++) {
        const month = p.startMonth + i * p.everyMonths;
        const base = plusMonths(opts.startDate, month);
        const baseName = p.label ?? block.milestone.name;
        const label = p.repeat > 1 || p.everyMonths > 0 ? `Month ${month + 1} · ${baseName}` : baseName;
        const keyToId = new Map<string, string>();
        await build(block.milestone, base, null, label, keyToId);
        await wire(block.milestone, keyToId);
      }
    }
  }
  if (taskCount > 5000) throw invalid("That template would create more than 5,000 tasks");
  return { template: tpl, taskCount, milestoneCount: position };
}
