import Link from "next/link";
import { signOutAction, stopTimerAction, discardTimerAction } from "@/app/actions";
import { TimerClock } from "@/components/timer-clock";
import { can } from "@/server/actor";
import { requireActor } from "@/server/session";
import { getTimer } from "@/server/services/time";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  const timer = await getTimer(actor);
  const nav = [
    { href: "/", label: "My work" },
    { href: "/projects", label: "Projects" },
    { href: "/time", label: "Time" },
    { href: "/reports", label: "Reports" },
    { href: "/clients", label: "Clients" },
    ...(can(actor, "manage") ? [{ href: "/templates", label: "Templates" }] : []),
    ...(can(actor, "admin") ? [{ href: "/admin", label: "Admin" }] : []),
  ];
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5">
          <Link href="/" className="font-semibold tracking-tight">
            numero<sup className="text-[0.6em]">®</sup> <span className="font-normal text-muted">PM</span>
          </Link>
          <nav className="flex flex-wrap gap-1">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className="rounded px-2 py-1 text-sm hover:bg-gray-100">
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            {timer && (
              <div className="flex items-center gap-2 rounded-md border border-accent/30 bg-accent-soft px-2 py-1">
                <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                <span className="max-w-[16rem] truncate" title={`${timer.clientName} · ${timer.projectName}${timer.taskName ? " · " + timer.taskName : ""}`}>
                  {timer.taskName ?? timer.projectName}
                </span>
                <TimerClock startedAt={timer.startedAt.toISOString()} />
                <form action={stopTimerAction}>
                  <input type="hidden" name="back" value="/" />
                  <button className="rounded bg-ink px-2 py-0.5 text-xs text-white">Stop</button>
                </form>
                <form action={discardTimerAction}>
                  <button className="text-xs text-muted hover:underline" title="Discard without logging">✕</button>
                </form>
              </div>
            )}
            <Link href="/account" className="text-muted hover:underline">{actor.name}</Link>
            <form action={signOutAction}>
              <button className="text-muted hover:underline">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </div>
  );
}
