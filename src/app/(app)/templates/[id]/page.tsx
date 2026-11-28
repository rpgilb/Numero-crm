import { notFound, redirect } from "next/navigation";
import { saveTemplateAction, setTemplateActiveAction } from "@/app/actions";
import { Flash, PageHeader, one, type SP } from "@/components/ui";
import { can } from "@/server/actor";
import { AppError } from "@/server/errors";
import { requireActor } from "@/server/session";
import { getTemplate } from "@/server/services/templates";

const EXAMPLES = {
  block: {
    milestone: {
      key: "content",
      name: "Content asset",
      durationDays: 20,
      tasks: [
        { key: "plan", name: "Content Planning", skill: "Content Writing", budgetMinutes: 10, checklist: ["Read the brief"] },
        { key: "write", name: "Write Content", skill: "Content Writing", budgetMinutes: 120, dependsOn: ["plan"], startOffsetDays: 2, durationDays: 5 },
        { key: "rev1", name: "Revisions 1", budgetMinutes: 30, provisional: true, dependsOn: ["write"] },
      ],
      children: [],
    },
  },
  project: {
    parts: [
      { type: "milestone", milestone: { key: "activation", name: "Activation", durationDays: 14, tasks: [{ key: "kickoff", name: "Kick-off meeting", budgetMinutes: 60 }] } },
      { type: "block", block: "content-asset", repeat: 12, everyMonths: 1, startMonth: 0 },
    ],
  },
};

export default async function TemplateEdit({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const { id } = await params;
  const sp = await searchParams;
  const actor = await requireActor();
  if (!can(actor, "manage")) redirect("/");
  const isNew = id === "new";
  let t: Awaited<ReturnType<typeof getTemplate>> | null = null;
  if (!isNew) {
    try {
      t = await getTemplate(actor, id);
    } catch (e) {
      if (e instanceof AppError) notFound();
      throw e;
    }
  }
  const kind = (t?.kind ?? (one(sp.kind) === "project" ? "project" : "block")) as "block" | "project";
  const back = isNew ? `/templates/new?kind=${kind}` : `/templates/${id}`;
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title={t ? t.name : `New ${kind === "block" ? "block" : "project template"}`} back={{ href: "/templates", label: "Templates" }}>
        {t && (
          <form action={setTemplateActiveAction}>
            <input type="hidden" name="id" value={t.id} />
            <input type="hidden" name="active" value={t.active ? "false" : "true"} />
            <input type="hidden" name="back" value={back} />
            <button className="btn-soft">{t.active ? "Deactivate" : "Reactivate"}</button>
          </form>
        )}
      </PageHeader>
      <form action={saveTemplateAction} className="space-y-3">
        {t && <input type="hidden" name="id" value={t.id} />}
        {t && <input type="hidden" name="version" value={t.version} />}
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="back" value={back} />
        <div className="grid gap-3 sm:grid-cols-3">
          <div><label className="label">Name</label><input name="name" defaultValue={t?.name} className="input" required /></div>
          <div><label className="label">Slug (used to reference blocks)</label><input name="slug" defaultValue={t?.slug} className="input" required pattern="[a-z0-9]+(-[a-z0-9]+)*" /></div>
          <div><label className="label">Description</label><input name="description" defaultValue={t?.description} className="input" /></div>
        </div>
        <div>
          <label className="label">Template (JSON). Checked fully on save: keys, dependencies, loops, skills and blocks.</label>
          <textarea
            name="body"
            rows={28}
            spellCheck={false}
            className="input font-mono text-xs"
            defaultValue={JSON.stringify(t?.body ?? EXAMPLES[kind], null, 2)}
          />
        </div>
        <button className="btn">Save{t ? ` as v${t.version + 1}` : ""}</button>
      </form>
      <details className="card mt-6 p-4 text-sm">
        <summary className="font-medium">Template format</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
          <li>Task fields: key, name, description, skill (must match a skill in Admin), budgetMinutes, startOffsetDays, durationDays, provisional, billable, checklist (list of steps), dependsOn (task keys in the same block).</li>
          <li>Milestones can hold child milestones in <code>children</code> (e.g. Technical and Link building inside SEO).</li>
          <li>Project parts: <code>{`{"type":"milestone", ...}`}</code> for one-offs, or <code>{`{"type":"block","block":"slug","repeat":12,"everyMonths":1,"startMonth":0}`}</code>.</li>
          <li>Tasks with no dependencies start active; tasks with dependencies wait and start automatically; provisional tasks only start if someone activates them.</li>
        </ul>
      </details>
    </>
  );
}
