import Link from "next/link";
import { logTimeAction, startTimerAction } from "@/app/actions";
import { Badge, BudgetBar, Empty, Flash, Hours, PageHeader, type SP } from "@/components/ui";
import { plusDays, today, weekStart } from "@/lib/dates";
import { requireActor } from "@/server/session";
import { listTasks } from "@/server/services/tasks";
import { listTime } from "@/server/services/time";

export default async function MyWork({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await requireActor();
  const t = today();
  const mine = await listTasks(actor, { assigneeId: "me", status: ["active", "pending"], limit: 500 });
  const now = mine.filter((x) => x.status === "active" && (!x.startDate || x.startDate <= t));
  const later = mine.filter((x) => !now.includes(x)).slice(0, 15);
  const ws = weekStart(t);
  const week = await listTime(actor, { from: ws, to: plusDays(ws, 6) });
  const weekMin = week.reduce((a, e) => a + e.minutes, 0);
  const todayMin = week.filter((e) => e.date === t).reduce((a, e) => a + e.minutes, 0);

  return (
    <>
      <Flash sp={sp} />
      <PageHeader title={`Kia ora, ${actor.name?.split(" ")[0] ?? ""}`}>
        <div className="text-sm text-muted">
          Today <Hours minutes={todayMin} className="font-medium text-ink" /> · This week <Hours minutes={weekMin} className="font-medium text-ink" />
        </div>
      </PageHeader>

      <section className="card mb-6">
        <h2 className="h2 border-b border-line px-3 py-2">On now ({now.length})</h2>
        {now.length === 0 ? (
          <Empty>Nothing active is assigned to you.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Client · Project</th>
                <th>Due</th>
                <th>Time</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {now.map((x) => (
                <tr key={x.id}>
                  <td>
                    <Link href={`/tasks/${x.id}`} className="font-medium hover:underline">{x.name}</Link>
                    {x.openChecklist > 0 && <span className="ml-2 text-xs text-muted">{x.openChecklist} to tick</span>}
                    {x.milestoneName && <div className="text-xs text-muted">{x.milestoneName}</div>}
                  </td>
                  <td className="text-muted">
                    {x.clientName} · <Link href={`/projects/${x.projectId}`} className="hover:underline">{x.projectName}</Link>
                  </td>
                  <td className={x.dueDate && x.dueDate < t ? "font-medium text-red-700" : ""}>{x.dueDate ?? "-"}</td>
                  <td><BudgetBar used={x.loggedMinutes} budget={x.budgetMinutes} /></td>
                  <td className="whitespace-nowrap text-right">
                    <form action={startTimerAction} className="inline">
                      <input type="hidden" name="target" value={`task:${x.id}`} />
                      <input type="hidden" name="back" value="/" />
                      <button className="btn-soft">▶ Start</button>
                    </form>{" "}
                    <details className="relative inline-block text-left">
                      <summary className="btn-soft">+ Log</summary>
                      <form action={logTimeAction} className="absolute right-0 z-10 mt-1 w-72 space-y-2 rounded-md border border-line bg-white p-3 shadow-lg">
                        <input type="hidden" name="target" value={`task:${x.id}`} />
                        <input type="hidden" name="back" value="/" />
                        <div className="flex gap-2">
                          <input name="date" type="date" defaultValue={t} className="input" required />
                          <input name="duration" placeholder="1:30" className="input w-20" required />
                        </div>
                        <input name="notes" placeholder="Notes" className="input" />
                        <button className="btn w-full">Log time</button>
                      </form>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h2 className="h2 border-b border-line px-3 py-2">Coming up</h2>
        {later.length === 0 ? (
          <Empty>Nothing queued.</Empty>
        ) : (
          <table className="table">
            <tbody>
              {later.map((x) => (
                <tr key={x.id}>
                  <td><Link href={`/tasks/${x.id}`} className="hover:underline">{x.name}</Link></td>
                  <td className="text-muted">{x.clientName} · {x.projectName}</td>
                  <td><Badge status={x.status} /></td>
                  <td className="text-muted">{x.startDate ? `starts ${x.startDate}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
