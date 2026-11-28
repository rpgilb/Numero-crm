import { revokeTokenAction } from "@/app/actions";
import { Flash, PageHeader, type SP } from "@/components/ui";
import { TokenForm } from "@/components/token-form";
import { requireActor } from "@/server/session";
import { listTokens } from "@/server/services/tokens";

export default async function Account({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await requireActor();
  const tokens = await listTokens(actor);
  return (
    <>
      <Flash sp={sp} />
      <PageHeader title="Account" />
      <section className="card p-4">
        <h2 className="h2 mb-2">API tokens</h2>
        <p className="mb-4 max-w-2xl text-sm text-muted">
          A token lets Claude (or another tool) use numero PM as you, with exactly your permissions. Give each tool its own token so you can revoke it on its own.
        </p>
        <TokenForm />
        <table className="table mt-4">
          <thead><tr><th>Name</th><th>Owner</th><th>Starts with</th><th>Last used</th><th>Expires</th><th></th></tr></thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id} className={t.revokedAt ? "opacity-50" : ""}>
                <td>{t.name}</td>
                <td className="text-muted">{t.userName}</td>
                <td className="font-mono text-xs">{t.prefix}…</td>
                <td className="text-muted">{t.lastUsedAt?.toLocaleString("en-NZ", { timeZone: "Pacific/Auckland" }) ?? "never"}</td>
                <td className="text-muted">{t.revokedAt ? "revoked" : (t.expiresAt?.toLocaleDateString("en-NZ") ?? "never")}</td>
                <td>
                  {!t.revokedAt && (
                    <form action={revokeTokenAction}>
                      <input type="hidden" name="id" value={t.id} />
                      <button className="text-xs text-red-700 hover:underline">Revoke</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
