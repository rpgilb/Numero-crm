"use client";
import { useActionState } from "react";
import { createTokenAction } from "@/app/actions";

export function TokenForm() {
  const [state, action, pending] = useActionState(createTokenAction, null);
  return (
    <div className="space-y-3">
      <form action={action} className="flex flex-wrap items-end gap-2">
        <div>
          <label className="label" htmlFor="tname">Name</label>
          <input id="tname" name="name" className="input" placeholder="Claude" required />
        </div>
        <div>
          <label className="label" htmlFor="tdays">Expires in (days)</label>
          <input id="tdays" name="days" type="number" min={1} max={730} defaultValue={365} className="input w-28" />
        </div>
        <button className="btn" disabled={pending}>Create token</button>
      </form>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      {state?.token && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
          <p className="mb-1 font-medium">Copy this now. It won&apos;t be shown again.</p>
          <code className="block select-all break-all rounded bg-white px-2 py-1">{state.token}</code>
        </div>
      )}
    </div>
  );
}
