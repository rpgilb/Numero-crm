import Link from "next/link";
import { notFound } from "next/navigation";
import {
  addChecklistAction,
  addDependencyAction,
  claimTaskAction,
  deleteTaskAction,
  logTimeAction,
  removeChecklistAction,
  removeDependencyAction,
  setTaskStatusAction,
  startTimerAction,
  toggleChecklistAction,
  updateTaskAction,
} from "@/app/actions";
import { Badge, BudgetBar, DangerButton, Flash, PageHeader, type SP } from "@/components/ui";
import { formatMinutes, today } from "@/lib/dates";
import { can } from "@/server/actor";
import { AppError } from "@/server/errors";
import { requireActor } from "@/server/session";
import { listSkills, listStaff } from "@/server/services/admin";
import { getProject } from "@/server/services/projects";
import { getTask, transitions } from "@/server/services/tasks";

const verb: Record<string, string> = {
  active: "Start",
  complete: "Complete",
  pending: "Back to pending",
  provisional: "Make provisional",
  cancelled: "Cancel task",
};

export default async function TaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const actor = await requireActor();
  let task: Awaited<ReturnType<typeof getTask>>;
  try {
    task = await getTask(actor, id);
  } catch (e) {
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "VALIDATION")) notFound();
    throw e;
  }
  const project = await getProject(actor, task.projectId);
  const view = project.tasks.find((x) => x.id === task.id)!;
  const manage = can(actor, "manage");
  const mine = task.assigneeId === actor.id;
  const canAct = manage || mine;
  const [staff, skills] = manage ? await Promise.all([listStaff(actor), listSkills()]) : [[], []];
  const back = `/tasks/${task.id}`;
  const milestone = project.milestones.find((m) => m.id === task.milestoneId);
  const nextStates = transitions[task.status].filter((s) => manage || (s !== "cancelled" && s !== "provisional"));
  const depCandidates = project.tasks.filter((x) => x.id !== task.id && !task.dependsOn.some((d) => d.id === x.id));

  return (
    <>
      <Flash sp={sp} />
      <PageHeader
        title={<>{task.name} <Badge status={task.status} /></>}
        back={{ href: `/projects/${project.id}`, label: `${project.clientName} · ${project.name}${milestone ? " · " + milestone.name : ""}` }}
      >
        {canAct &&
          nextStates.map((s) => (
            <form key={s} action={setTaskStatusAction}>
              <input type="hidden" name="id" value={task.id} />
              <input type="hidden" name="status" value={s} />
              <input type="hidden" name="version" value={task.version} />
              <input type="hidden" name="back" value={back} />
              <button className={s === "complete" || s === "active" ? "btn" : "btn-soft"}>{verb[s]}</button>
            </form>
          ))}
        {!task.assigneeId && (
          <form action={claimTaskAction}>
            <input type="hidden" name="id" value={task.id} />
            <input type="hidden" name="back" value={back} />
            <button className="btn-soft">Assign to me</button>
          </form>
        )}
        <form action={startTimerAction}>
          <input type="hidden" name="target" value={`task:${task.id}`} />
          <input type="hidden" name="back" value={back} />
          <button className="btn-soft">▶ Start timer</button>
        </form>
      </PageHeader>

      {manage && (task.status === "active" || task.status === "pending") && (
        <details className="mb-4 text-sm">
          <summary className="text-muted hover:underline">Manager override: complete or start regardless of checklist and dependencies</summary>
          <form action={setTaskStatusAction} className="mt-2 flex gap-2">
            <input type="hidden" name="id" value={task.id} />
            <input type="hidden" name="version" value={task.version} />
            <input type="hidden" name="force" value="true" />
            <input type="hidden" name="back" value={back} />
            <select name="status" className="input w-40">
              <option value="complete">Complete</option>
              <option value="active">Start</option>
            </select>
            <button className="btn-danger">Override</button>
          </form>
        </details>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card p-4">
            <h2 className="h2 mb-2">Description</h2>
            {task.description ? (
              <div className="whitespace-pre-wrap text-sm leading-relaxed">{task.description}</div>
            ) : (
              <p className="text-sm text-muted">No description.</p>
            )}
          </section>

          <section className="card">
            <h2 className="h2 border-b border-line px-4 py-2">
              Checklist {task.checklist.length > 0 && `(${task.checklist.filter((c) => c.doneAt).length}/${task.checklist.length})`}
            </h2>
            <ul>
              {task.checklist.map((c) => (
                <li key={c.id} className="flex items-start gap-3 border-b border-line px-4 py-2">
                  <form action={toggleChecklistAction}>
                    <input type="hidden" name="itemId" value={c.id} />
                    <input type="hidden" name="done" value={c.doneAt ? "false" : "true"} />
                    <input type="hidden" name="back" value={back} />
                    <button
                      disabled={!canAct || task.status === "complete"}
                      aria-label={c.doneAt ? "Untick" : "Tick"}
                      className={`mt-0.5 h-4 w-4 rounded border ${c.doneAt ? "border-accent bg-accent text-white" : "border-gray-400 bg-white"} text-[10px] leading-none disabled:opacity-50`}
                    >
                      {c.doneAt ? "✓" : ""}
                    </button>
                  </form>
                  <span className={`flex-1 text-sm ${c.doneAt ? "text-muted line-through" : ""}`}>{c.text}</span>
                  {manage && task.status !== "complete" && (
                    <form action={removeChecklistAction}>
                      <input type="hidden" name="itemId" value={c.id} />
                      <input type="hidden" name="back" value={back} />
                      <button className="text-xs text-muted hover:text-red-700" aria-label="Remove item">✕</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            {manage && task.status !== "complete" && (
              <form action={addChecklistAction} className="flex gap-2 p-3">
                <input type="hidden" name="taskId" value={task.id} />
                <input type="hidden" name="back" value={back} />
                <input name="text" className="input" placeholder="Add a checklist item" required />
                <button className="btn-soft">Add</button>
              </form>
            )}
          </section>

          <section className="card p-4">
            <h2 className="h2 mb-3">Log time</h2>
            <form action={logTimeAction} className="flex flex-wrap gap-2">
              <input type="hidden" name="target" value={`task:${task.id}`} />
              <input type="hidden" name="back" value={back} />
              <input name="date" type="date" defaultValue={today()} className="input w-40" required />
              <input name="duration" placeholder="1:30" className="input w-24" required />
              <input name="notes" placeholder="What did you do?" className="input min-w-48 flex-1" />
              <button className="btn">Log</button>
            </form>
          </section>
        </div>

        <aside className="space-y-6">
          <section className="card p-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              <dt className="text-muted">Assignee</dt><dd>{view.assigneeName ?? "Unassigned"}</dd>
              <dt className="text-muted">Skill</dt><dd>{view.skillName ?? "-"}</dd>
              <dt className="text-muted">Start</dt><dd>{task.startDate ?? "-"}</dd>
              <dt className="text-muted">Due</dt><dd>{task.dueDate ?? "-"}</dd>
              <dt className="text-muted">Billable</dt><dd>{task.billable ? "Yes" : "No"}</dd>
              <dt className="text-muted">Time</dt><dd><BudgetBar used={view.loggedMinutes} budget={task.budgetMinutes} /></dd>
            </dl>
          </section>

          <section className="card p-4 text-sm">
            <h2 className="h2 mb-2">Waits on</h2>
            {task.dependsOn.length === 0 && <p className="text-muted">Nothing.</p>}
            <ul className="space-y-1">
              {task.dependsOn.map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  <Badge status={d.status} />
                  <Link href={`/tasks/${d.id}`} className="flex-1 hover:underline">{d.name}</Link>
                  {manage && (
                    <form action={removeDependencyAction}>
                      <input type="hidden" name="taskId" value={task.id} />
                      <input type="hidden" name="dependsOnTaskId" value={d.id} />
                      <input type="hidden" name="back" value={back} />
                      <button className="text-xs text-muted hover:text-red-700" aria-label="Remove dependency">✕</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            {manage && depCandidates.length > 0 && (
              <form action={addDependencyAction} className="mt-3 flex gap-2">
                <input type="hidden" name="taskId" value={task.id} />
                <input type="hidden" name="back" value={back} />
                <select name="dependsOnTaskId" className="input" required defaultValue="">
                  <option value="" disabled>Add a task this waits on…</option>
                  {depCandidates.map((x) => {
                    const m = project.milestones.find((mm) => mm.id === x.milestoneId);
                    return <option key={x.id} value={x.id}>{m ? `${m.name} · ` : ""}{x.name}</option>;
                  })}
                </select>
                <button className="btn-soft">Add</button>
              </form>
            )}
          </section>

          {manage && (
            <details className="card p-4">
              <summary className="font-medium">Edit task</summary>
              <form action={updateTaskAction} className="mt-3 space-y-3">
                <input type="hidden" name="id" value={task.id} />
                <input type="hidden" name="version" value={task.version} />
                <input type="hidden" name="back" value={back} />
                <div><label className="label">Name</label><input name="name" defaultValue={task.name} className="input" required /></div>
                <div>
                  <label className="label">Assignee</label>
                  <select name="assigneeId" defaultValue={task.assigneeId ?? ""} className="input">
                    <option value="">Unassigned</option>
                    {staff.filter((s) => s.active || s.id === task.assigneeId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label">Skill</label>
                  <select name="skillId" defaultValue={task.skillId ?? ""} className="input">
                    <option value="">None</option>
                    {skills.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label">Milestone</label>
                  <select name="milestoneId" defaultValue={task.milestoneId ?? ""} className="input">
                    <option value="">None</option>
                    {project.milestones.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className="label">Start</label><input name="startDate" type="date" defaultValue={task.startDate ?? ""} className="input" /></div>
                  <div><label className="label">Due</label><input name="dueDate" type="date" defaultValue={task.dueDate ?? ""} className="input" /></div>
                </div>
                <div><label className="label">Budget</label><input name="budget" defaultValue={formatMinutes(task.budgetMinutes)} className="input" /></div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="billable" defaultChecked={task.billable} /> Billable</label>
                <div><label className="label">Description</label><textarea name="description" rows={8} defaultValue={task.description} className="input" /></div>
                <button className="btn">Save task</button>
              </form>
              <div className="mt-4 border-t border-line pt-3">
                <DangerButton action={deleteTaskAction} label="Delete task">
                  <input type="hidden" name="id" value={task.id} />
                  <input type="hidden" name="projectId" value={project.id} />
                </DangerButton>
              </div>
            </details>
          )}
        </aside>
      </div>
    </>
  );
}
