import Link from "next/link";
import { deleteTimeAction, logTimeAction, startTimerAction, updateTimeAction } from "@/app/actions";
import { DangerButton, Empty, Flash, Hours, PageHeader, one, type SP } from "@/components/ui";
import { formatMinutes, isIsoDate, plusDays, today, weekStart } from "@/lib/dates";
import { can } from "@/server/actor";
import { requireActor } from "@/server/session";
import { getSettings, listStaff } from "@/server/services/admin";
import { listProjects } from "@/server/services/projects";
import { listTasks } from "@/server/services/tasks";
import { listTime } from "@/server/services/time";

export default async function TimePage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await requireActor();
  const t = today();
  const requested = one(sp.week);
  const ws = weekStart(requested && isIsoDate(requested) ? requested : t);
  const we = plusDays(ws, 6);
  const manage = can(actor, "manage");
  const viewing = manage && one(sp.user) ? one(sp.user)! : actor.id;

  const [entries, tasks, projects, staff, settings] = await Promise.all([
    listTime(actor, { from: ws, to: we, userId: viewing }),
    listTasks(actor, { assigneeId: viewing === actor.id ? "me" : viewing, status: ["active", "pending"], limit: 300 }),
    listProjects(actor, { status: ["planning", "active", "on_hold"] }),
    manage ? listStaff(actor) : Promise.resolve([]),
    getSettings(),
  ]);
  const days = Array.from({ length: 7 }, (_, i) => plusDays(ws, i));
  const total = entries.reduce((a, e) => a + e.minutes, 0);
  const qs = (week: string) => `/time?week=${week}${viewing !== actor.id ? `&user=${viewing}` : ""}`;
  const back = qs(ws);
  const locked = (d: string) => Boolean(settings.lockDate && d <= settings.lockDate);

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Time">
        {manage && (
          <form className="flex gap-2">
            <input type="hidden" name="week" value={ws} />
            <select name="user" defaultValue={viewing} className="input w-44">
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button className="btn-soft">View</button>
          </form>
        )}
        <Link href={qs(plusDays(ws, -7))} className="btn-soft">← Prev</Link>
        <Link href={qs(weekStart(t))} className="btn-soft">This week</Link>
        <Link href={qs(plusDays(ws, 7))} className="btn-soft">Next →</Link>
      </PageHeader>

      <section className="card mb-6 p-4">
        <form action={logTimeAction} className="grid gap-2 md:grid-cols-[2fr_9rem_6rem_2fr_auto]">
          <input type="hidden" name="back" value={back} />
          {viewing !== actor.id && <input type="hidden" name="userId" value={viewing} />}
          <select name="target" className="input" required defaultValue="">
            <option value="" disabled>Task or project…</option>
            {tasks.length > 0 && (
              <optgroup label="Tasks">
                {tasks.map((x) => <option key={x.id} value={`task:${x.id}`}>{x.clientName} · {x.name}</option>)}
              </optgroup>
            )}
            <optgroup label="Projects (no specific task)">
              {projects.map((p) => <option key={p.id} value={`project:${p.id}`}>{p.clientName} · {p.name}</option>)}
            </optgroup>
          </select>
          <input name="date" type="date" defaultValue={t >= ws && t <= we ? t : ws} className="input" required />
          <input name="duration" placeholder="1:30" className="input" required aria-label="Duration" />
          <input name="notes" placeholder="Notes" className="input" />
          <div className="flex gap-2">
            <button className="btn">Log</button>
            {viewing === actor.id && (
              <button formAction={startTimerAction} className="btn-soft" title="Start a timer on the chosen task or project">▶</button>
            )}
          </div>
        </form>
        <p className="mt-2 text-xs text-muted">
          Type time as 1:30, 1h30m, 1.5 or 90m. {settings.lockDate && <>Time up to {settings.lockDate} is locked.</>}
        </p>
      </section>

      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="h2">Week of {ws}</h2>
        <div className="text-sm">Total <Hours minutes={total} className="font-semibold" /></div>
      </div>

      <div className="space-y-3">
        {days.map((d) => {
          const list = entries.filter((e) => e.date === d);
          const sum = list.reduce((a, e) => a + e.minutes, 0);
          return (
            <section key={d} className={`card ${d === t ? "ring-1 ring-accent/40" : ""}`}>
              <div className="flex items-center justify-between border-b border-line px-3 py-2">
                <span className="font-medium">
                  {new Date(d + "T12:00:00Z").toLocaleDateString("en-NZ", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" })}
                  {locked(d) && <span className="ml-2 text-xs text-muted">🔒 locked</span>}
                </span>
                <Hours minutes={sum} className="text-sm text-muted" />
              </div>
              {list.length === 0 ? (
                <Empty>No time.</Empty>
              ) : (
                <ul>
                  {list.map((e) => (
                    <li key={e.id} className="border-b border-line px-3 py-2 last:border-0">
                      <details>
                        <summary className="flex flex-wrap items-center gap-3">
                          <Hours minutes={e.minutes} className="w-12 font-medium" />
                          <span className="flex-1">
                            <span className="text-muted">{e.clientName} · </span>
                            {e.taskId ? <Link href={`/tasks/${e.taskId}`} className="hover:underline">{e.taskName}</Link> : e.projectName}
                            {e.notes && <span className="text-muted"> · {e.notes}</span>}
                          </span>
                          {!e.billable && <span className="text-xs text-muted">non-billable</span>}
                          {e.invoiceRef && <span className="text-xs text-muted">invoiced</span>}
                        </summary>
                        {!locked(e.date) && !e.invoiceRef && (
                          <div className="mt-2 flex flex-wrap items-end gap-2">
                            <form action={updateTimeAction} className="flex flex-wrap items-end gap-2">
                              <input type="hidden" name="id" value={e.id} />
                              <input type="hidden" name="updatedAt" value={e.updatedAt.toISOString()} />
                              <input type="hidden" name="back" value={back} />
                              <input name="date" type="date" defaultValue={e.date} className="input w-40" />
                              <input name="duration" defaultValue={formatMinutes(e.minutes)} className="input w-20" />
                              <input name="notes" defaultValue={e.notes} className="input w-64" />
                              <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="billable" defaultChecked={e.billable} /> Billable</label>
                              <button className="btn-soft">Save</button>
                            </form>
                            <DangerButton action={deleteTimeAction}>
                              <input type="hidden" name="id" value={e.id} />
                              <input type="hidden" name="back" value={back} />
                            </DangerButton>
                          </div>
                        )}
                      </details>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
