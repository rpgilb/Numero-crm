import Link from "next/link";
import { createClientAction, updateClientAction } from "@/app/actions";
import { Empty, Flash, PageHeader, type SP } from "@/components/ui";
import { can } from "@/server/actor";
import { requireActor } from "@/server/session";
import { listStaff } from "@/server/services/admin";
import { listClients } from "@/server/services/clients";

export default async function Clients({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await requireActor();
  const manage = can(actor, "manage");
  const [clients, staff] = await Promise.all([listClients(actor, { includeInactive: true }), listStaff(actor)]);
  const am = new Map(staff.map((s) => [s.id, s.name]));
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Clients" />
      {manage && (
        <form action={createClientAction} className="card mb-6 flex flex-wrap items-end gap-2 p-4">
          <div className="min-w-56 flex-1"><label className="label">New client</label><input name="name" className="input" required placeholder="Client name" /></div>
          <div>
            <label className="label">Account manager</label>
            <select name="accountManagerId" className="input w-48" defaultValue="">
              <option value="">None</option>
              {staff.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <button className="btn">Add client</button>
        </form>
      )}
      <div className="card">
        {clients.length === 0 ? (
          <Empty>No clients yet.</Empty>
        ) : (
          <ul>
            {clients.map((c) => (
              <li key={c.id} className="border-b border-line px-3 py-2 last:border-0">
                <details>
                  <summary className="flex items-center gap-3">
                    <span className={`flex-1 font-medium ${c.active ? "" : "text-muted line-through"}`}>{c.name}</span>
                    <span className="text-sm text-muted">{c.accountManagerId ? am.get(c.accountManagerId) : ""}</span>
                    <Link href={`/projects?q=${encodeURIComponent(c.name)}&status=all`} className="link text-sm">Projects</Link>
                  </summary>
                  {manage ? (
                    <form action={updateClientAction} className="mt-3 grid gap-2 sm:grid-cols-3">
                      <input type="hidden" name="id" value={c.id} />
                      <input name="name" defaultValue={c.name} className="input" required />
                      <select name="accountManagerId" defaultValue={c.accountManagerId ?? ""} className="input">
                        <option value="">No account manager</option>
                        {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={c.active} /> Active</label>
                      <textarea name="notes" defaultValue={c.notes} rows={3} className="input sm:col-span-3" placeholder="Notes" />
                      <div><button className="btn-soft">Save</button></div>
                    </form>
                  ) : (
                    c.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-muted">{c.notes}</p>
                  )}
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
