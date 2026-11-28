import Link from "next/link";
import { formatMinutes } from "@/lib/dates";

export type SP = Promise<Record<string, string | string[] | undefined>>;

export function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const error = one(sp.error);
  const ok = one(sp.ok);
  if (!error && !ok) return null;
  return (
    <div
      role={error ? "alert" : "status"}
      className={`mb-4 rounded-md border px-3 py-2 text-sm break-words ${error ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}
    >
      {error ?? ok}
    </div>
  );
}

const statusStyle: Record<string, string> = {
  provisional: "bg-gray-100 text-gray-500 border-dashed",
  pending: "bg-amber-50 text-amber-800",
  active: "bg-blue-50 text-blue-800",
  complete: "bg-green-50 text-green-800",
  cancelled: "bg-gray-100 text-gray-500 line-through",
  planning: "bg-gray-100 text-gray-700",
  on_hold: "bg-amber-50 text-amber-800",
};

export function Badge({ status }: { status: string }) {
  return (
    <span className={`inline-block rounded border border-transparent px-1.5 py-0.5 text-xs font-medium ${statusStyle[status] ?? "bg-gray-100"}`}>
      {status.replace("_", " ")}
    </span>
  );
}

export function Hours({ minutes, className = "" }: { minutes: number; className?: string }) {
  return <span className={`tabular-nums ${className}`}>{formatMinutes(minutes)}</span>;
}

export function BudgetBar({ used, budget }: { used: number; budget: number }) {
  const pct = budget > 0 ? Math.min(100, (used / budget) * 100) : used > 0 ? 100 : 0;
  const over = budget > 0 ? used > budget : used > 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded bg-gray-100">
        <div className={`h-full ${over ? "bg-red-500" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`text-xs tabular-nums ${over ? "text-red-700" : "text-muted"}`}>
        {formatMinutes(used)} / {formatMinutes(budget)}
      </span>
    </div>
  );
}

export function PageHeader({ title, children, back }: { title: React.ReactNode; children?: React.ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-5">
      {back && (
        <Link href={back.href} className="text-xs text-muted hover:underline">
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="h1">{title}</h1>
        <div className="flex flex-wrap gap-2">{children}</div>
      </div>
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-3 py-6 text-center text-sm text-muted">{children}</p>;
}

/** Two-step delete without JavaScript dialogs. */
export function DangerButton({ action, label = "Delete", children }: { action: (fd: FormData) => Promise<void>; label?: string; children: React.ReactNode }) {
  return (
    <details className="inline-block">
      <summary className="btn-danger">{label}</summary>
      <form action={action} className="mt-2 flex items-center gap-2">
        {children}
        <button className="btn-danger">Yes, {label.toLowerCase()}</button>
      </form>
    </details>
  );
}
