import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow();

export const userRole = pgEnum("user_role", ["admin", "manager", "staff"]);
export const projectStatus = pgEnum("project_status", ["planning", "active", "on_hold", "complete", "cancelled"]);
export const milestoneStatus = pgEnum("milestone_status", ["pending", "active", "complete", "cancelled"]);
export const taskStatus = pgEnum("task_status", ["provisional", "pending", "active", "complete", "cancelled"]);
export const templateKind = pgEnum("template_kind", ["block", "project"]);
export const fieldEntity = pgEnum("field_entity", ["project", "task"]);
export const fieldType = pgEnum("field_type", ["text", "number", "date", "select", "url", "boolean"]);
export const actorKind = pgEnum("actor_kind", ["user", "api", "system"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: userRole("role").notNull().default("staff"),
    active: boolean("active").notNull().default(true),
    /** What the client is charged per hour for this person's time, in cents. */
    chargeRateCents: integer("charge_rate_cents").notNull().default(0),
    /** What this person costs numero per hour, in cents. Admin only. */
    costRateCents: integer("cost_rate_cents").notNull().default(0),
    weeklyCapacityMinutes: integer("weekly_capacity_minutes").notNull().default(2400),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("users_email_lower_uq").on(sql`lower(${t.email})`),
    check("users_rates_nonneg", sql`${t.chargeRateCents} >= 0 and ${t.costRateCents} >= 0`),
    check("users_capacity_range", sql`${t.weeklyCapacityMinutes} between 0 and 10080`),
  ],
);

/** A discipline, e.g. "SEO Development", "Content QA". Splits time by service inside a product. */
export const skills = pgTable(
  "skills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("skills_name_lower_uq").on(sql`lower(${t.name})`)],
);

/** What was sold, e.g. "Search Visibility (SEO and Ai Search) Retainer". */
export const serviceLines = pgTable(
  "service_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("service_lines_name_lower_uq").on(sql`lower(${t.name})`)],
);

export const clients = pgTable(
  "clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    accountManagerId: uuid("account_manager_id").references(() => users.id, { onDelete: "set null" }),
    /** Reserved for the Xero integration (phase 3). */
    xeroContactId: text("xero_contact_id"),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("clients_name_lower_uq").on(sql`lower(${t.name})`)],
);

export const templates = pgTable(
  "templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    kind: templateKind("kind").notNull(),
    description: text("description").notNull().default(""),
    body: jsonb("body").notNull(),
    version: integer("version").notNull().default(1),
    active: boolean("active").notNull().default(true),
    updatedById: uuid("updated_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("templates_slug_uq").on(t.slug),
    check("templates_slug_format", sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    status: projectStatus("status").notNull().default("active"),
    serviceLineId: uuid("service_line_id").references(() => serviceLines.id, { onDelete: "set null" }),
    managerId: uuid("manager_id").references(() => users.id, { onDelete: "set null" }),
    templateId: uuid("template_id").references(() => templates.id, { onDelete: "set null" }),
    templateVersion: integer("template_version"),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }),
    /** Optional fixed budget; when null, the budget is the sum of task budgets. */
    budgetMinutes: integer("budget_minutes"),
    billable: boolean("billable").notNull().default(true),
    fields: jsonb("fields").notNull().default({}),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("projects_client_idx").on(t.clientId),
    index("projects_status_idx").on(t.status),
    check("projects_dates", sql`${t.endDate} is null or ${t.endDate} >= ${t.startDate}`),
    check("projects_budget_nonneg", sql`${t.budgetMinutes} is null or ${t.budgetMinutes} >= 0`),
  ],
);

export const milestones = pgTable(
  "milestones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => milestones.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    status: milestoneStatus("status").notNull().default("pending"),
    startDate: date("start_date", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("milestones_project_idx").on(t.projectId),
    index("milestones_parent_idx").on(t.parentId),
    check("milestones_dates", sql`${t.dueDate} is null or ${t.startDate} is null or ${t.dueDate} >= ${t.startDate}`),
  ],
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    milestoneId: uuid("milestone_id").references(() => milestones.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: taskStatus("status").notNull().default("pending"),
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    skillId: uuid("skill_id").references(() => skills.id, { onDelete: "set null" }),
    budgetMinutes: integer("budget_minutes").notNull().default(0),
    billable: boolean("billable").notNull().default(true),
    startDate: date("start_date", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }),
    position: integer("position").notNull().default(0),
    fields: jsonb("fields").notNull().default({}),
    completedAt: ts("completed_at"),
    completedById: uuid("completed_by_id").references(() => users.id, { onDelete: "set null" }),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tasks_project_idx").on(t.projectId),
    index("tasks_milestone_idx").on(t.milestoneId),
    index("tasks_assignee_status_idx").on(t.assigneeId, t.status),
    check("tasks_budget_nonneg", sql`${t.budgetMinutes} >= 0`),
    check("tasks_dates", sql`${t.dueDate} is null or ${t.startDate} is null or ${t.dueDate} >= ${t.startDate}`),
    check(
      "tasks_completed_consistent",
      sql`(${t.status} = 'complete') = (${t.completedAt} is not null)`,
    ),
  ],
);

export const taskDependencies = pgTable(
  "task_dependencies",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    dependsOnTaskId: uuid("depends_on_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.dependsOnTaskId] }),
    index("task_deps_depends_on_idx").on(t.dependsOnTaskId),
    check("task_deps_not_self", sql`${t.taskId} <> ${t.dependsOnTaskId}`),
  ],
);

export const checklistItems = pgTable(
  "checklist_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    position: integer("position").notNull().default(0),
    doneAt: ts("done_at"),
    doneById: uuid("done_by_id").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("checklist_task_idx").on(t.taskId)],
);

export const customFieldDefs = pgTable(
  "custom_field_defs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entity: fieldEntity("entity").notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    type: fieldType("type").notNull(),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    required: boolean("required").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("custom_field_entity_key_uq").on(t.entity, t.key),
    check("custom_field_key_format", sql`${t.key} ~ '^[a-z][a-z0-9_]{0,47}$'`),
  ],
);

export const timeEntries = pgTable(
  "time_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "restrict" }),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "restrict" }),
    date: date("date", { mode: "string" }).notNull(),
    minutes: integer("minutes").notNull(),
    billable: boolean("billable").notNull(),
    notes: text("notes").notNull().default(""),
    /** Rates are copied at entry time so later rate changes never rewrite history. */
    chargeRateCents: integer("charge_rate_cents").notNull(),
    costRateCents: integer("cost_rate_cents").notNull(),
    /** Reserved for the Xero integration: once invoiced, an entry is frozen. */
    invoiceRef: text("invoice_ref"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("time_user_date_idx").on(t.userId, t.date),
    index("time_project_date_idx").on(t.projectId, t.date),
    index("time_task_idx").on(t.taskId),
    check("time_minutes_range", sql`${t.minutes} between 1 and 1440`),
  ],
);

export const timers = pgTable("timers", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  projectId: uuid("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
  notes: text("notes").notNull().default(""),
  startedAt: ts("started_at").notNull().defaultNow(),
});

export const settings = pgTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    /** Time on or before this date can no longer be added, edited or deleted. */
    lockDate: date("lock_date", { mode: "string" }),
    updatedAt: updatedAt(),
  },
  (t) => [check("settings_singleton", sql`${t.id} = 1`)],
);

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    prefix: text("prefix").notNull(),
    createdAt: createdAt(),
    lastUsedAt: ts("last_used_at"),
    expiresAt: ts("expires_at"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [uniqueIndex("api_tokens_hash_uq").on(t.tokenHash), index("api_tokens_user_idx").on(t.userId)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: ts("at").notNull().defaultNow(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorKind: actorKind("actor_kind").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    action: text("action").notNull(),
    changes: jsonb("changes").notNull().default({}),
  },
  (t) => [index("audit_entity_idx").on(t.entity, t.entityId), index("audit_at_idx").on(t.at)],
);
