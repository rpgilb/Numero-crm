import Link from "next/link";
import { createProjectAction } from "@/app/actions";
import { Badge, BudgetBar, Empty, Flash, PageHeader, one, type SP } from "@/components/ui";
import { today } from "@/lib/dates";
import { can } from "@/server/actor";
import { requireActor } from "@/server/session";
import { listServiceLines, listStaff } from "@/server/services/admin";
import { listClients } from "@/server/services/clients";
import { listProjects } from "@/server/services/projects";
import { listTemplates } from "@/server/services/templates";

const STATUSES = ["planning", "active", "on_hold", "complete", "cancelled"] as const;

export default async function Projects({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await requireActor();
  const status = one(sp.status) ?? "open";
  const q = one(sp.q) ?? "";
  const statusFilter = status === "all" ? undefined : status === "open" ? (["planning", "active", "on_hold"] as const) : ([status] as const);
  const projects = await listProjects(actor, {
    status: statusFilter ? [...(statusFilter as readonly (typeof STATUSES)[number][])].filter((s) => STATUSES.includes(s)) : undefined,
    q: q || undefined,
  });
  const manage = can(actor, "manage");
  const [clients, templates, staff, lines] = manage
    ? await Promise.all([listClients(actor), listTemplates(actor, { kind: "project" }), listStaff(actor), listServiceLines()])
    : [[], [], [], []];

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Projects">
        <form className="flex gap-2">
          <input name="q" defaultValue={q} placeholder="Search client or project" className="input w-56" />
          <select name="status" defaultValue={status} className="input w-36">
            <option value="open">Open</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{s.replace("_", " ")}</option>
            ))}
            <option value="all">All</option>
          </select>
          <button className="btn-soft">Filter</button>
        </form>
      </PageHeader>

      {manage && (
        <details className="card mb-6 p-4">
          <summary className="font-medium">+ New project</summary>
          <form action={createProjectAction} className="mt-4 grid gap-3 md:grid-cols-3">
            <div>
              <label className="label">Client</label>
              <select name="clientId" className="input" required defaultValue="">
                <option value="" disabled>Choose…</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Project name</label>
              <input name="name" className="input" required placeholder="Search Visibility Growth" />
            </div>
            <div>
              <label className="label">Template</label>
              <select name="templateId" className="input" defaultValue="">
                <option value="">Blank project</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Start date</label>
              <input name="startDate" type="date" className="input" required defaultValue={today()} />
            </div>
            <div>
              <label className="label">End date (optional)</label>
              <input name="endDate" type="date" className="input" />
            </div>
            <div>
              <label className="label">Service line</label>
              <select name="serviceLineId" className="input" defaultValue="">
                <option value="">None</option>
                {lines.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Manager</label>
              <select name="managerId" className="input" defaultValue={actor.id}>
                <option value="">None</option>
                {staff.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <label className="flex items-center gap-2 self-end text-sm">
              <input type="checkbox" name="nonBillable" /> Internal (not billable)
            </label>
            <div className="self-end">
              <button className="btn">Create project</button>
            </div>
          </form>
        </details>
      )}

      <div className="card overflow-x-auto">
        {projects.length === 0 ? (
          <Empty>No projects match.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Client</th>
                <th>Project</th>
                <th>Status</th>
                <th>Manager</th>
                <th>Open tasks</th>
                <th>Time vs budget</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id}>
                  <td className="text-muted">{p.clientName}</td>
                  <td>
                    <Link href={`/projects/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                    {p.serviceLineName && <div className="text-xs text-muted">{p.serviceLineName}</div>}
                  </td>
                  <td><Badge status={p.status} /></td>
                  <td className="text-muted">{p.managerName ?? "-"}</td>
                  <td>
                    {p.openTasks}
                    {p.overdueTasks > 0 && <span className="ml-2 text-xs font-medium text-red-700">{p.overdueTasks} overdue</span>}
                  </td>
                  <td><BudgetBar used={p.loggedMinutes} budget={p.budgetMinutes} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
