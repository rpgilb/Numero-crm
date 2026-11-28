import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { clients } from "@/db/schema";
import { assertCan, type Actor } from "../actor";
import { audit, diff } from "../audit";
import { notFound } from "../errors";
import { inTx, read } from "../tx";
import { name, parse, uuid } from "../validation";

const clientShape = z.object({
  name,
  active: z.boolean(),
  accountManagerId: uuid.nullable(),
  notes: z.string().max(20_000),
});
const clientInput = clientShape.extend({
  active: z.boolean().default(true),
  accountManagerId: uuid.nullable().default(null),
  notes: z.string().max(20_000).default(""),
});

export async function listClients(_actor: Actor, opts: { includeInactive?: boolean } = {}) {
  return read((db) =>
    db
      .select()
      .from(clients)
      .where(opts.includeInactive ? undefined : eq(clients.active, true))
      .orderBy(asc(clients.name)),
  );
}

export async function getClient(_actor: Actor, id: string) {
  return read(async (db) => {
    const [c] = await db.select().from(clients).where(eq(clients.id, parse(uuid, id)));
    if (!c) throw notFound("Client");
    return c;
  });
}

export async function createClient(actor: Actor, input: z.input<typeof clientInput>) {
  assertCan(actor, "manage");
  const data = parse(clientInput, input);
  return inTx(async (tx) => {
    const [row] = await tx.insert(clients).values(data).returning();
    await audit(tx, actor, "client", row!.id, "create", { name: data.name });
    return row!;
  });
}

export async function updateClient(actor: Actor, id: string, input: z.input<ReturnType<typeof clientShape.partial>>) {
  assertCan(actor, "manage");
  const data = parse(clientShape.partial(), input);
  return inTx(async (tx) => {
    const [before] = await tx.select().from(clients).where(eq(clients.id, parse(uuid, id))).for("update");
    if (!before) throw notFound("Client");
    const [row] = await tx.update(clients).set({ ...data, updatedAt: new Date() }).where(eq(clients.id, id)).returning();
    await audit(tx, actor, "client", id, "update", diff(before, row!));
    return row!;
  });
}
