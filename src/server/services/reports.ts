import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { parseISO, eachDayOfInterval, isWeekend } from "date-fns";
import { can, assertCan, type Actor } from "../actor";
import { invalid } from "../errors";
import { read } from "../tx";
import { isoDate, parse, uuid } from "../validation";
import { listTime } from "./time";

export const GROUPS = ["client", "project", "user", "skill", "service_line", "task", "day", "week"] as const;
export type GroupBy = (typeof GROUPS)[number];

const reportInput = z.object({
  from: isoDate,
  to: isoDate,
  groupBy: z.enum(GROUPS).default("client"),
  clientId: uuid.optional(),
  projectId: uuid.optional(),
  userId: uuid.optional(),
  billable: z.boolean().optional(),
});

const MAX_RANGE_DAYS = 3 * 366;

function checkRange(from: string, to: string) {
  if (to < from) throw invalid("'to' can't be before 'from'");
  if ((parseISO(to).getTime() - parseISO(from).getTime()) / 86_400_000 > MAX_RANGE_DAYS) throw invalid("Date range is too long (max 3 years)");
}

const groupSql: Record<GroupBy, { key: SQL; label: SQL }> = {
  client: { key: sql`c.id::text`, label: sql`c.name` },
  project: { key: sql`p.id::text`, label: sql`c.name || ' · ' || p.name` },
  user: { key: sql`u.id::text`, label: sql`u.name` },
  skill: { key: sql`coalesce(s.id::text, 'none')`, label: sql`coalesce(s.name, 'No skill')` },
  service_line: { key: sql`coalesce(sl.id::text, 'none')`, label: sql`coalesce(sl.name, 'No service line')` },
  task: { key: sql`coalesce(t.id::text, 'project-' || p.id::text)`, label: sql`c.name || ' · ' || coalesce(t.name, p.name || ' (no task)')` },
  day: { key: sql`te.date::text`, label: sql`to_char(te.date, 'Dy DD Mon YYYY')` },
  week: { key: sql`date_trunc('week', te.date)::date::text`, label: sql`'Week of ' || to_char(date_trunc('week', te.date), 'DD Mon YYYY')` },
};

export interface ReportRow {
  key: string;
  label: string;
  minutes: number;
  billableMinutes: number;
  chargeCents?: number;
  costCents?: number;
}

export async function timeReport(actor: Actor, input: z.input<typeof reportInput>) {
  const f = parse(reportInput, input);
  checkRange(f.from, f.to);
  // Staff only ever see their own time.
  const userId = can(actor, "manage") ? f.userId : actor.id;
  const g = groupSql[f.groupBy];
  const conds: SQL[] = [sql`te.date between ${f.from}::date and ${f.to}::date`];
  if (f.clientId) conds.push(sql`c.id = ${f.clientId}::uuid`);
  if (f.projectId) conds.push(sql`p.id = ${f.projectId}::uuid`);
  if (userId) conds.push(sql`u.id = ${userId}::uuid`);
  if (f.billable !== undefined) conds.push(sql`te.billable = ${f.billable}`);
  const where = sql.join(conds, sql` and `);

  const res = await read((db) =>
    db.execute<{ key: string; label: string; minutes: number; billable_minutes: number; charge_cents: string; cost_cents: string }>(sql`
      select ${g.key} as key, ${g.label} as label,
        sum(te.minutes)::int as minutes,
        sum(case when te.billable then te.minutes else 0 end)::int as billable_minutes,
        round(sum(case when te.billable then te.minutes * te.charge_rate_cents / 60.0 else 0 end))::bigint as charge_cents,
        round(sum(te.minutes * te.cost_rate_cents / 60.0))::bigint as cost_cents
      from time_entries te
      join users u on u.id = te.user_id
      join projects p on p.id = te.project_id
      join clients c on c.id = p.client_id
      left join tasks t on t.id = te.task_id
      left join skills s on s.id = t.skill_id
      left join service_lines sl on sl.id = p.service_line_id
      where ${where}
      group by 1, 2
      order by ${f.groupBy === "day" || f.groupBy === "week" ? sql`1 asc` : sql`3 desc`}
      limit 5000`),
  );
  const money = can(actor, "see_money");
  const cost = can(actor, "see_cost");
  const rows: ReportRow[] = res.rows.map((r) => ({
    key: r.key,
    label: r.label,
    minutes: r.minutes,
    billableMinutes: r.billable_minutes,
    ...(money ? { chargeCents: Number(r.charge_cents) } : {}),
    ...(cost ? { costCents: Number(r.cost_cents) } : {}),
  }));
  const totals = rows.reduce<ReportRow>(
    (a, r) => ({
      key: "total",
      label: "Total",
      minutes: a.minutes + r.minutes,
      billableMinutes: a.billableMinutes + r.billableMinutes,
      ...(money ? { chargeCents: (a.chargeCents ?? 0) + (r.chargeCents ?? 0) } : {}),
      ...(cost ? { costCents: (a.costCents ?? 0) + (r.costCents ?? 0) } : {}),
    }),
    { key: "total", label: "Total", minutes: 0, billableMinutes: 0 },
  );
  return { filters: { ...f, userId }, rows, totals };
}

function workdays(from: string, to: string) {
  return eachDayOfInterval({ start: parseISO(from), end: parseISO(to) }).filter((d) => !isWeekend(d)).length;
}

export async function utilisationReport(actor: Actor, input: { from: string; to: string }) {
  assertCan(actor, "manage");
  const f = parse(z.object({ from: isoDate, to: isoDate }), input);
  checkRange(f.from, f.to);
  const days = workdays(f.from, f.to);
  const res = await read((db) =>
    db.execute<{ id: string; name: string; weekly: number; minutes: number; billable: number }>(sql`
      select u.id, u.name, u.weekly_capacity_minutes as weekly,
        coalesce(sum(te.minutes),0)::int as minutes,
        coalesce(sum(case when te.billable then te.minutes else 0 end),0)::int as billable
      from users u
      left join time_entries te on te.user_id = u.id and te.date between ${f.from}::date and ${f.to}::date
      where u.active
      group by u.id
      order by u.name`),
  );
  return res.rows.map((r) => {
    const capacity = Math.round((r.weekly * days) / 5);
    return {
      userId: r.id,
      name: r.name,
      capacityMinutes: capacity,
      loggedMinutes: r.minutes,
      billableMinutes: r.billable,
      utilisation: capacity ? r.billable / capacity : null,
      loggedVsCapacity: capacity ? r.minutes / capacity : null,
    };
  });
}

/** Budget vs logged per top-level milestone for one project (sub-milestones roll up). */
export async function projectBudgetReport(_actor: Actor, projectId: string) {
  parse(uuid, projectId);
  const res = await read((db) =>
    db.execute<{ id: string | null; name: string; budget: number; logged: number; open_tasks: number; done_tasks: number }>(sql`
      with recursive tree as (
        select id, id as root, name as root_name, position from milestones where project_id = ${projectId}::uuid and parent_id is null
        union all
        select m.id, tree.root, tree.root_name, tree.position from milestones m join tree on m.parent_id = tree.id
      ),
      task_root as (
        select t.id, t.budget_minutes, t.status, tr.root, tr.root_name, tr.position
        from tasks t left join tree tr on tr.id = t.milestone_id
        where t.project_id = ${projectId}::uuid
      )
      select root as id, coalesce(root_name, 'No milestone') as name,
        sum(case when status <> 'cancelled' then budget_minutes else 0 end)::int as budget,
        coalesce(sum((select sum(minutes) from time_entries te where te.task_id = task_root.id)),0)::int as logged,
        count(*) filter (where status in ('active','pending'))::int as open_tasks,
        count(*) filter (where status = 'complete')::int as done_tasks
      from task_root
      group by root, root_name, position
      order by position nulls last`),
  );
  return res.rows.map((r) => ({
    milestoneId: r.id,
    name: r.name,
    budgetMinutes: r.budget,
    loggedMinutes: r.logged,
    remainingMinutes: r.budget - r.logged,
    openTasks: r.open_tasks,
    doneTasks: r.done_tasks,
  }));
}

/** CSV-safe cell: quotes, and neutralises spreadsheet formula injection. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function timeCsv(actor: Actor, input: { from: string; to: string; userId?: string; projectId?: string }) {
  const rows = await listTime(actor, { ...input, userId: input.userId ?? (can(actor, "manage") ? "all" : actor.id), limit: 20_000 });
  const header = ["Date", "Staff", "Client", "Project", "Task", "Hours", "Minutes", "Billable", "Notes", "Invoice"];
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(
      [r.date, r.userName, r.clientName, r.projectName, r.taskName ?? "", (r.minutes / 60).toFixed(2), r.minutes, r.billable ? "Yes" : "No", r.notes, r.invoiceRef ?? ""]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
