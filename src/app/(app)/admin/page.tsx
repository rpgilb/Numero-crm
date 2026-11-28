import { redirect } from "next/navigation";
import {
  createFieldAction,
  createUserAction,
  setFieldActiveAction,
  setLockDateAction,
  updateUserAction,
  upsertServiceLineAction,
  upsertSkillAction,
} from "@/app/actions";
import { Flash, PageHeader, type SP } from "@/components/ui";
import { can } from "@/server/actor";
import { requireActor } from "@/server/session";
import { getSettings, listAudit, listFieldDefs, listServiceLines, listSkills, listUsersWithRates } from "@/server/services/admin";

const dollars = (c: number) => (c / 100).toFixed(2);

export default async function Admin({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await requireActor();
  if (!can(actor, "admin")) redirect("/");
  const [users, skills, lines, fields, settings, audit] = await Promise.all([
    listUsersWithRates(actor),
    listSkills(),
    listServiceLines(),
    listFieldDefs(),
    getSettings(),
    listAudit(actor, 100),
  ]);
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Admin" />

      <section className="card mb-6 overflow-x-auto">
        <h2 className="h2 border-b border-line px-3 py-2">Staff</h2>
        <table className="table">
          <thead>
            <tr><th>Name</th><th>Email</th><th>Role</th><th>Charge $/h</th><th>Cost $/h</th><th>Hours/wk</th><th>Active</th><th></th></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td colSpan={8} className="p-0">
                  <form action={updateUserAction} className="grid grid-cols-[1.2fr_1.6fr_7rem_6rem_6rem_5rem_4rem_auto] items-center gap-2 px-3 py-1.5">
                    <input type="hidden" name="id" value={u.id} />
                    <input name="name" defaultValue={u.name} className="input" aria-label="Name" />
                    <span className="truncate text-muted">{u.email}</span>
                    <select name="role" defaultValue={u.role} className="input" aria-label="Role">
                      <option value="staff">staff</option><option value="manager">manager</option><option value="admin">admin</option>
                    </select>
                    <input name="chargeRate" defaultValue={dollars(u.chargeRateCents)} className="input" aria-label="Charge rate" />
                    <input name="costRate" defaultValue={dollars(u.costRateCents)} className="input" aria-label="Cost rate" />
                    <input name="weeklyHours" defaultValue={u.weeklyCapacityMinutes / 60} className="input" aria-label="Weekly hours" />
                    <input type="checkbox" name="active" defaultChecked={u.active} aria-label="Active" />
                    <button className="btn-soft">Save</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form action={createUserAction} className="grid gap-2 border-t border-line p-3 sm:grid-cols-7">
          <input name="name" placeholder="Name" className="input" required />
          <input name="email" type="email" placeholder="name@numeroagency.co.nz" className="input sm:col-span-2" required />
          <select name="role" defaultValue="staff" className="input">
            <option value="staff">staff</option><option value="manager">manager</option><option value="admin">admin</option>
          </select>
          <input name="chargeRate" placeholder="Charge $/h" className="input" />
          <input name="costRate" placeholder="Cost $/h" className="input" />
          <button className="btn">Add staff</button>
        </form>
        <p className="px-3 pb-3 text-xs text-muted">Rates are copied onto each time entry when it&apos;s logged, so changing a rate never rewrites past time. Cost rates are only visible to admins.</p>
      </section>

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <section className="card p-4">
          <h2 className="h2 mb-2">Lock time</h2>
          <p className="mb-3 text-sm text-muted">Time on or before this date can&apos;t be added, edited or deleted by anyone. Set it after each month is invoiced.</p>
          <form action={setLockDateAction} className="flex gap-2">
            <input type="date" name="lockDate" defaultValue={settings.lockDate ?? ""} className="input" />
            <button className="btn-soft">Save</button>
          </form>
        </section>

        <section className="card p-4">
          <h2 className="h2 mb-2">Skills</h2>
          <ul className="mb-3 space-y-1">
            {skills.map((s) => (
              <li key={s.id}>
                <form action={upsertSkillAction} className="flex items-center gap-2">
                  <input type="hidden" name="id" value={s.id} />
                  <input name="name" defaultValue={s.name} className="input" />
                  <input type="checkbox" name="active" defaultChecked={s.active} aria-label="Active" />
                  <button className="btn-soft">Save</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={upsertSkillAction} className="flex gap-2">
            <input name="name" placeholder="New skill" className="input" required />
            <button className="btn-soft">Add</button>
          </form>
        </section>

        <section className="card p-4">
          <h2 className="h2 mb-2">Service lines</h2>
          <ul className="mb-3 space-y-1">
            {lines.map((s) => (
              <li key={s.id}>
                <form action={upsertServiceLineAction} className="flex items-center gap-2">
                  <input type="hidden" name="id" value={s.id} />
                  <input name="name" defaultValue={s.name} className="input" />
                  <input type="checkbox" name="active" defaultChecked={s.active} aria-label="Active" />
                  <button className="btn-soft">Save</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={upsertServiceLineAction} className="flex gap-2">
            <input name="name" placeholder="New service line" className="input" required />
            <button className="btn-soft">Add</button>
          </form>
        </section>
      </div>

      <section className="card mb-6 p-4">
        <h2 className="h2 mb-2">Custom fields</h2>
        <p className="mb-3 text-sm text-muted">Extra fields on projects and tasks (for example Publishing Owner). Values are checked against the type; unknown fields are rejected.</p>
        <table className="table mb-3">
          <tbody>
            {fields.map((f) => (
              <tr key={f.id} className={f.active ? "" : "opacity-50"}>
                <td>{f.entity}</td><td className="font-medium">{f.label}</td><td className="text-muted">{f.key}</td><td>{f.type}</td>
                <td className="text-muted">{f.options.join(", ")}</td><td>{f.required ? "required" : ""}</td>
                <td>
                  <form action={setFieldActiveAction}>
                    <input type="hidden" name="id" value={f.id} />
                    <input type="hidden" name="active" value={f.active ? "false" : "true"} />
                    <button className="text-xs link">{f.active ? "Deactivate" : "Activate"}</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form action={createFieldAction} className="grid gap-2 sm:grid-cols-7">
          <select name="entity" className="input"><option value="project">project</option><option value="task">task</option></select>
          <input name="label" placeholder="Label" className="input" required />
          <input name="key" placeholder="key_name" className="input" required pattern="[a-z][a-z0-9_]*" />
          <select name="type" className="input">
            {["text", "number", "date", "select", "url", "boolean"].map((t) => <option key={t}>{t}</option>)}
          </select>
          <input name="options" placeholder="Options, comma separated" className="input" />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="required" /> Required</label>
          <button className="btn-soft">Add field</button>
        </form>
      </section>

      <section className="card overflow-x-auto">
        <h2 className="h2 border-b border-line px-3 py-2">Audit log (latest 100)</h2>
        <table className="table">
          <tbody>
            {audit.map(({ log, actorName }) => (
              <tr key={log.id}>
                <td className="whitespace-nowrap text-muted">{log.at.toLocaleString("en-NZ", { timeZone: "Pacific/Auckland" })}</td>
                <td>{actorName ?? log.actorKind}{log.actorKind === "api" && " (API)"}</td>
                <td>{log.entity} · {log.action}</td>
                <td className="max-w-md truncate font-mono text-xs text-muted" title={JSON.stringify(log.changes)}>{JSON.stringify(log.changes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
