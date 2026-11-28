import { redirect } from "next/navigation";
import { signInDev, signInGoogle } from "@/app/actions";
import { devLoginEnabled } from "@/auth";
import { currentActor } from "@/server/session";
import { one, type SP } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function Login({ searchParams }: { searchParams: SP }) {
  if (await currentActor()) redirect("/");
  const sp = await searchParams;
  const error = one(sp.error);
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm p-6">
        <h1 className="mb-1 text-lg font-semibold">
          numero<sup className="text-[0.6em]">®</sup> PM
        </h1>
        <p className="mb-5 text-sm text-muted">Sign in with your numero Google account.</p>
        {error && (
          <p className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            {error === "AccessDenied" ? "That account isn't set up as active numero staff. Ask an admin to add you." : "Sign-in failed. Please try again."}
          </p>
        )}
        <form action={signInGoogle}>
          <button className="btn w-full">Continue with Google</button>
        </form>
        {devLoginEnabled && (
          <form action={signInDev} className="mt-6 space-y-2 border-t border-line pt-4">
            <label className="label" htmlFor="email">Development login (local only)</label>
            <input id="email" name="email" type="email" className="input" placeholder="richie@numeroagency.co.nz" required />
            <button className="btn-soft w-full">Sign in without Google</button>
          </form>
        )}
      </div>
    </div>
  );
}
