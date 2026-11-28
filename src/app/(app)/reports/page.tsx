import { Flash, Hours, PageHeader, one, type SP } from "@/components/ui";
import { formatMoney, isIsoDate, today } from "@/lib/dates";
import { can } from "@/server/actor";
import { AppError } from "@/server/errors";
import { requireActor } from "@/server/session";
import { listStaff } from "@/server/services/admin";
import { listClients } from "@/server/services/clients";
import { GROUPS, timeReport, utilisationReport, type GroupBy } from "@/server/services/reports";

const groupLabel: Record<GroupBy, string> = {
  client: "Client",
  project: "Project",
  user: "Staff",
  skill: "Skill",
  service_line: "Service line",
  task: "Task",
  day: "Day",
  week: "Week",
};

export default async function Reports({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await requireActor();
  const t = today();
  const from = isIsoDate(one(sp.from) ?? "") ? one(sp.from)! : t.slice(0, 8) + "01";
  const to = isIsoDate(one(sp.to) ?? "") ? one(sp.to)! : t;
  const groupBy = (GROUPS as readonly string[]).includes(one(sp.groupBy) ?? "") ? (one(sp.groupBy) as GroupBy) : "client";
  const clientId = one(sp.clientId) || undefined;
  const userId = one(sp.userId) || undefined;
  const manage = can(actor, "manage");

  let error: string | null = null;
  let report: Awaited<ReturnType<typeof timeReport>> | null = null;
  let util: Awaited<ReturnType<typeof utilisationReport>> = [];
  try {
    report = await timeReport(actor, { from, to, groupBy, clientId, userId });
    if (manage) util = await utilisationReport(actor, { from, to });
  } catch (e) {
    if (e instanceof AppError) error = e.message;
    else throw e;
  }
  const [clients, staff] = await Promise.all([listClients(actor, { includeInactive: true }), manage ? listStaff(actor) : Promise.resolve([])]);
  const money = can(actor, "see_money");
  const cost = can(actor, "see_cost");
  const csvHref = `/api/export/time?from=${from}&to=${to}${userId ? `&userId=${userId}` : ""}`;

  return (
    <>
      <Flash sp={error ? { error } : sp} />
      <PageHeader title="Reports">
        <a href={csvHref} className="btn-soft">Download time CSV</a>
      </PageHeader>

      <form className="card mb-6 grid gap-3 p-4 sm:grid-cols-3 lg:grid-cols-6">
        <div><label className="label">From</label><input type="date" name="from" defaultValue={from} className="input" /></div>
        <div><label className="label">To</label><input type="date" name="to" defaultValue={to} className="input" /></div>
        <div>
          <label className="label">Group by</label>
          <select name="groupBy" defaultValue={groupBy} className="input">
            {GROUPS.map((g) => <option key={g} value={g}>{groupLabel[g]}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Client</label>
          <select name="clientId" defaultValue={clientId ?? ""} className="input">
            <option value="">All</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        {manage && (
          <div>
            <label className="label">Staff</label>
            <select name="userId" defaultValue={userId ?? ""} className="input">
              <option value="">Everyone</option>
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        )}
        <div className="self-end"><button className="btn">Run</button></div>
      </form>

      {report && (
        <section className="card mb-6 overflow-x-auto">
          <h2 className="h2 border-b border-line px-3 py-2">
            Time by {groupLabel[groupBy].toLowerCase()} {!manage && "(your time)"}
          </h2>
          <table className="table">
            <thead>
              <tr>
                <th>{groupLabel[groupBy]}</th>
                <th className="text-right">Hours</th>
                <th className="text-right">Billable</th>
                <th className="text-right">Billable %</th>
                {money && <th className="text-right">Value</th>}
                {cost && <th className="text-right">Cost</th>}
                {cost && <th className="text-right">Margin</th>}
              </tr>
            </thead>
            <tbody>
              {[...report.rows, report.totals].map((r) => (
                <tr key={r.key} className={r.key === "total" ? "font-semibold" : ""}>
                  <td>{r.label}</td>
                  <td className="text-right"><Hours minutes={r.minutes} /></td>
                  <td className="text-right"><Hours minutes={r.billableMinutes} /></td>
                  <td className="text-right tabular-nums">{r.minutes ? Math.round((r.billableMinutes / r.minutes) * 100) : 0}%</td>
                  {money && <td className="text-right tabular-nums">{formatMoney(r.chargeCents ?? 0)}</td>}
                  {cost && <td className="text-right tabular-nums">{formatMoney(r.costCents ?? 0)}</td>}
                  {cost && (
                    <td className="text-right tabular-nums">
                      {r.chargeCents ? `${Math.round((((r.chargeCents ?? 0) - (r.costCents ?? 0)) / r.chargeCents) * 100)}%` : "-"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {money && <p className="px-3 py-2 text-xs text-muted">Value is billable hours at each person&apos;s charge rate when the time was logged.</p>}
        </section>
      )}

      {manage && util.length > 0 && (
        <section className="card overflow-x-auto">
          <h2 className="h2 border-b border-line px-3 py-2">Utilisation ({from} to {to}, weekdays)</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Staff</th>
                <th className="text-right">Capacity</th>
                <th className="text-right">Logged</th>
                <th className="text-right">Billable</th>
                <th className="text-right">Billable utilisation</th>
              </tr>
            </thead>
            <tbody>
              {util.map((u) => (
                <tr key={u.userId}>
                  <td>{u.name}</td>
                  <td className="text-right"><Hours minutes={u.capacityMinutes} /></td>
                  <td className="text-right"><Hours minutes={u.loggedMinutes} /></td>
                  <td className="text-right"><Hours minutes={u.billableMinutes} /></td>
                  <td className="text-right tabular-nums">{u.utilisation === null ? "-" : `${Math.round(u.utilisation * 100)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
