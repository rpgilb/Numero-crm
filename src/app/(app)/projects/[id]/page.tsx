import Link from "next/link";
import { notFound } from "next/navigation";
import { addMilestoneAction, createTaskAction, logTimeAction, updateProjectAction } from "@/app/actions";
import { Badge, BudgetBar, Flash, Hours, PageHeader, type SP } from "@/components/ui";
import { formatMinutes, plusDays, today } from "@/lib/dates";
import { can } from "@/server/actor";
import { AppError } from "@/server/errors";
import { requireActor } from "@/server/session";
import { listServiceLines, listSkills, listStaff } from "@/server/services/admin";
import { getProject } from "@/server/services/projects";
import { projectBudgetReport } from "@/server/services/reports";

type Project = Awaited<ReturnType<typeof getProject>>;
type Milestone = Project["milestones"][number];
type Task = Project["tasks"][number];

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const actor = await requireActor();
  let p: Project;
  try {
    p = await getProject(actor, id);
  } catch (e) {
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "VALIDATION")) notFound();
    throw e;
  }
  const manage = can(actor, "manage");
  const [budget, staff, skills, lines] = await Promise.all([
    projectBudgetReport(actor, p.id),
    manage ? listStaff(actor) : Promise.resolve([]),
    manage ? listSkills() : Promise.resolve([]),
    manage ? listServiceLines() : Promise.resolve([]),
  ]);
  const t = today();
  const soon = plusDays(t, 31);
  const back = `/projects/${p.id}`;
  // Top-level milestones in date order, so month 1's blocks sit together.
  const children = (parentId: string | null) =>
    p.milestones
      .filter((m) => m.parentId === parentId)
      .sort((a, b) => (a.startDate ?? "9999").localeCompare(b.startDate ?? "9999") || a.position - b.position);
  const tasksIn = (mId: string | null) => p.tasks.filter((x) => x.milestoneId === mId);

  function TaskRow({ x }: { x: Task }) {
    const done = x.checklist.filter((c) => c.doneAt).length;
    const overdue = x.status === "active" && x.dueDate && x.dueDate < t;
    return (
      <tr className={x.status === "provisional" || x.status === "cancelled" ? "opacity-60" : ""}>
        <td className="w-24"><Badge status={x.status} /></td>
        <td>
          <Link href={`/tasks/${x.id}`} className="font-medium hover:underline">{x.name}</Link>
          {x.dependsOn.length > 0 && x.status === "pending" && (
            <div className="text-xs text-muted">after {x.dependsOn.map((d) => d.name).join(", ")}</div>
          )}
        </td>
        <td className="text-muted">{x.assigneeName ?? <span className="italic">unassigned</span>}</td>
        <td className="text-muted">{x.skillName ?? ""}</td>
        <td className={overdue ? "font-medium text-red-700" : "text-muted"}>{x.dueDate ?? ""}</td>
        <td className="text-muted">{x.checklist.length ? `${done}/${x.checklist.length}` : ""}</td>
        <td><BudgetBar used={x.loggedMinutes} budget={x.budgetMinutes} /></td>
      </tr>
    );
  }

  function MilestoneBlock({ m, depth }: { m: Milestone; depth: number }) {
    const ts = tasksIn(m.id);
    const kids = children(m.id);
    const open = m.status === "active" || (m.status === "pending" && (!m.startDate || m.startDate <= soon));
    return (
      <details open={open} className={depth === 0 ? "card mb-3" : "border-t border-line"}>
        <summary className={`flex flex-wrap items-center gap-3 px-3 py-2 ${depth ? "pl-6 text-sm" : ""}`}>
          <span className="font-medium">{m.name}</span>
          <Badge status={m.status} />
          <span className="text-xs text-muted">{m.startDate && `${m.startDate} → ${m.dueDate ?? ""}`}</span>
          <span className="ml-auto text-xs text-muted">{ts.length} tasks</span>
        </summary>
        {ts.length > 0 && (
          <div className="overflow-x-auto">
            <table className="table">
              <tbody>{ts.map((x) => <TaskRow key={x.id} x={x} />)}</tbody>
            </table>
          </div>
        )}
        {kids.map((k) => <MilestoneBlock key={k.id} m={k} depth={depth + 1} />)}
      </details>
    );
  }

  const loose = tasksIn(null);

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title={<>{p.name} <Badge status={p.status} /></>} back={{ href: "/projects", label: p.clientName }}>
        <details className="relative">
          <summary className="btn-soft">+ Log time to project</summary>
          <form action={logTimeAction} className="absolute right-0 z-10 mt-1 w-72 space-y-2 rounded-md border border-line bg-white p-3 shadow-lg">
            <input type="hidden" name="target" value={`project:${p.id}`} />
            <input type="hidden" name="back" value={back} />
            <div className="flex gap-2">
              <input name="date" type="date" defaultValue={t} className="input" required />
              <input name="duration" placeholder="1:30" className="input w-20" required />
            </div>
            <input name="notes" placeholder="Notes" className="input" />
            <button className="btn w-full">Log time</button>
          </form>
        </details>
      </PageHeader>

      <div className="mb-6 grid gap-4 md:grid-cols-3">
        <div className="card p-4">
          <div className="label">Time vs budget</div>
          <div className="text-2xl font-semibold tabular-nums">
            {formatMinutes(p.totals.loggedMinutes)} <span className="text-base font-normal text-muted">/ {formatMinutes(p.totals.budgetMinutes)}</span>
          </div>
          <div className="mt-2"><BudgetBar used={p.totals.loggedMinutes} budget={p.totals.budgetMinutes} /></div>
        </div>
        <div className="card p-4 text-sm">
          <div className="label">Details</div>
          <div>Manager: {p.managerName ?? "-"}</div>
          <div>Service line: {p.serviceLineName ?? "-"}</div>
          <div>{p.startDate} → {p.endDate ?? "ongoing"} · {p.billable ? "Billable" : "Internal"}</div>
        </div>
        <div className="card p-4 text-sm">
          <div className="label">Tasks</div>
          {(["active", "pending", "complete", "provisional"] as const).map((s) => (
            <span key={s} className="mr-3">
              {p.tasks.filter((x) => x.status === s).length} {s}
            </span>
          ))}
        </div>
      </div>

      <section className="mb-6">
        {children(null).map((m) => <MilestoneBlock key={m.id} m={m} depth={0} />)}
        {loose.length > 0 && (
          <div className="card mb-3">
            <div className="px-3 py-2 font-medium">Other tasks</div>
            <table className="table"><tbody>{loose.map((x) => <TaskRow key={x.id} x={x} />)}</tbody></table>
          </div>
        )}
        {p.tasks.length === 0 && <p className="text-sm text-muted">No tasks yet.</p>}
      </section>

      <section className="card mb-6 overflow-x-auto">
        <h2 className="h2 border-b border-line px-3 py-2">Budget by milestone</h2>
        <table className="table">
          <thead><tr><th>Milestone</th><th>Budget</th><th>Logged</th><th>Remaining</th><th>Done / open</th></tr></thead>
          <tbody>
            {budget.map((b) => (
              <tr key={b.milestoneId ?? "none"}>
                <td>{b.name}</td>
                <td><Hours minutes={b.budgetMinutes} /></td>
                <td><Hours minutes={b.loggedMinutes} /></td>
                <td className={b.remainingMinutes < 0 ? "text-red-700" : ""}><Hours minutes={b.remainingMinutes} /></td>
                <td className="text-muted">{b.doneTasks} / {b.openTasks}</td>
              </tr>
            ))}
            {p.totals.projectLevelMinutes > 0 && (
              <tr><td className="text-muted">Logged to the project (no task)</td><td></td><td><Hours minutes={p.totals.projectLevelMinutes} /></td><td></td><td></td></tr>
            )}
          </tbody>
        </table>
      </section>

      {manage && (
        <div className="grid gap-4 lg:grid-cols-2">
          <details className="card p-4">
            <summary className="font-medium">+ Add task</summary>
            <form action={createTaskAction} className="mt-3 grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="projectId" value={p.id} />
              <input type="hidden" name="back" value={back} />
              <div className="sm:col-span-2"><label className="label">Name</label><input name="name" className="input" required /></div>
              <div>
                <label className="label">Milestone</label>
                <select name="milestoneId" className="input" defaultValue="">
                  <option value="">None</option>
                  {p.milestones.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Assignee</label>
                <select name="assigneeId" className="input" defaultValue="">
                  <option value="">Unassigned</option>
                  {staff.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Skill</label>
                <select name="skillId" className="input" defaultValue="">
                  <option value="">None</option>
                  {skills.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div><label className="label">Budget (e.g. 1:30)</label><input name="budget" className="input" /></div>
              <div><label className="label">Start</label><input name="startDate" type="date" className="input" /></div>
              <div><label className="label">Due</label><input name="dueDate" type="date" className="input" /></div>
              <div className="sm:col-span-2"><label className="label">Description</label><textarea name="description" rows={3} className="input" /></div>
              <div className="sm:col-span-2"><label className="label">Checklist (one item per line)</label><textarea name="checklist" rows={3} className="input" /></div>
              <div><button className="btn">Add task</button></div>
            </form>
          </details>

          <div className="space-y-4">
            <details className="card p-4">
              <summary className="font-medium">+ Add milestone</summary>
              <form action={addMilestoneAction} className="mt-3 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="projectId" value={p.id} />
                <input type="hidden" name="back" value={back} />
                <div className="sm:col-span-2"><label className="label">Name</label><input name="name" className="input" required /></div>
                <div>
                  <label className="label">Inside</label>
                  <select name="parentId" className="input" defaultValue="">
                    <option value="">Top level</option>
                    {p.milestones.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </div>
                <div />
                <div><label className="label">Start</label><input name="startDate" type="date" className="input" /></div>
                <div><label className="label">Due</label><input name="dueDate" type="date" className="input" /></div>
                <div><button className="btn">Add milestone</button></div>
              </form>
            </details>

            <details className="card p-4">
              <summary className="font-medium">Edit project</summary>
              <form action={updateProjectAction} className="mt-3 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="id" value={p.id} />
                <input type="hidden" name="version" value={p.version} />
                <input type="hidden" name="back" value={back} />
                <div className="sm:col-span-2"><label className="label">Name</label><input name="name" defaultValue={p.name} className="input" required /></div>
                <div>
                  <label className="label">Status</label>
                  <select name="status" defaultValue={p.status} className="input">
                    {["planning", "active", "on_hold", "complete", "cancelled"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label">Manager</label>
                  <select name="managerId" defaultValue={p.managerId ?? ""} className="input">
                    <option value="">None</option>
                    {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div><label className="label">Start</label><input name="startDate" type="date" defaultValue={p.startDate} className="input" required /></div>
                <div><label className="label">End</label><input name="endDate" type="date" defaultValue={p.endDate ?? ""} className="input" /></div>
                <div>
                  <label className="label">Service line</label>
                  <select name="serviceLineId" defaultValue={p.serviceLineId ?? ""} className="input">
                    <option value="">None</option>
                    {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label">Fixed budget (blank = sum of tasks)</label>
                  <input name="budget" defaultValue={p.budgetMinutes === null ? "" : formatMinutes(p.budgetMinutes)} className="input" />
                </div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="billable" defaultChecked={p.billable} /> Billable</label>
                <div className="sm:col-span-2"><button className="btn">Save project</button></div>
              </form>
            </details>
          </div>
        </div>
      )}
    </>
  );
}
