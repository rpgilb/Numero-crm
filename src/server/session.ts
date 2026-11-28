import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "@/auth";
import type { Actor } from "./actor";
import { getUser } from "./services/admin";

/**
 * The signed-in staff member, re-read from the database on every request so that
 * deactivating someone or changing their role takes effect immediately.
 */
export const currentActor = cache(async (): Promise<Actor | null> => {
  const session = await auth();
  const uid = (session as unknown as { uid?: string } | null)?.uid;
  if (!uid) return null;
  const u = await getUser(uid);
  if (!u || !u.active) return null;
  return { id: u.id, role: u.role, kind: "user", name: u.name };
});

export async function requireActor(): Promise<Actor> {
  const a = await currentActor();
  if (!a) redirect("/login");
  return a;
}
