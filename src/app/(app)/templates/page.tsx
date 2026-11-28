import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge, Flash, PageHeader, type SP } from "@/components/ui";
import { can } from "@/server/actor";
import { requireActor } from "@/server/session";
import { listTemplates } from "@/server/services/templates";

export default async function Templates({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await requireActor();
  if (!can(actor, "manage")) redirect("/");
  const list = await listTemplates(actor, { includeInactive: true });
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Templates">
        <Link href="/templates/new?kind=block" className="btn-soft">+ Block</Link>
        <Link href="/templates/new?kind=project" className="btn">+ Project template</Link>
      </PageHeader>
      <p className="mb-4 max-w-3xl text-sm text-muted">
        A <strong>block</strong> is one reusable milestone with its tasks, checklists and dependencies (for example Content asset or Account management).
        A <strong>project template</strong> stacks blocks and one-off milestones, and can repeat a block every month. Projects keep the template version they were built from.
      </p>
      {(["project", "block"] as const).map((kind) => (
        <section key={kind} className="card mb-6">
          <h2 className="h2 border-b border-line px-3 py-2">{kind === "project" ? "Project templates" : "Blocks"}</h2>
          <table className="table">
            <tbody>
              {list.filter((t) => t.kind === kind).map((t) => (
                <tr key={t.id} className={t.active ? "" : "opacity-50"}>
                  <td><Link href={`/templates/${t.id}`} className="font-medium hover:underline">{t.name}</Link><div className="text-xs text-muted">{t.slug}</div></td>
                  <td className="text-muted">{t.description}</td>
                  <td className="text-muted">v{t.version}</td>
                  <td>{!t.active && <Badge status="cancelled" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}
