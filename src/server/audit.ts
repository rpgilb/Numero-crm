import type { Tx } from "@/db";
import { auditLog } from "@/db/schema";
import type { Actor } from "./actor";

export async function audit(
  tx: Tx,
  actor: Actor,
  entity: string,
  entityId: string,
  action: string,
  changes: Record<string, unknown> = {},
) {
  await tx.insert(auditLog).values({
    actorId: actor.kind === "system" ? null : actor.id,
    actorKind: actor.kind,
    entity,
    entityId,
    action,
    changes,
  });
}

/** Returns only the keys whose values differ, as { key: [before, after] }. */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const out: Record<string, [unknown, unknown]> = {};
  for (const k of Object.keys(after)) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) out[k] = [before[k], after[k]];
  }
  return out;
}
