import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { apiTokens, users } from "@/db/schema";
import { can, type Actor } from "../actor";
import { audit } from "../audit";
import { AppError, forbidden, notFound } from "../errors";
import { inTx, read } from "../tx";
import { name, parse, uuid } from "../validation";

const PREFIX = "nmo_";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Creates a personal API token. The plain token is returned once and never stored. */
export async function createToken(actor: Actor, input: { name: string; expiresInDays?: number | null; userId?: string }) {
  const d = parse(z.object({ name, expiresInDays: z.number().int().min(1).max(730).nullable().default(365), userId: uuid.optional() }), input);
  const userId = d.userId ?? actor.id;
  if (userId !== actor.id && !can(actor, "admin")) throw forbidden();
  if (actor.kind === "api") throw forbidden("API tokens can't create other tokens");
  const token = PREFIX + randomBytes(32).toString("base64url");
  return inTx(async (tx) => {
    const [row] = await tx
      .insert(apiTokens)
      .values({
        userId,
        name: d.name,
        tokenHash: hash(token),
        prefix: token.slice(0, 10),
        expiresAt: d.expiresInDays ? new Date(Date.now() + d.expiresInDays * 86_400_000) : null,
      })
      .returning();
    await audit(tx, actor, "api_token", row!.id, "create", { name: d.name, userId });
    return { token, id: row!.id, prefix: row!.prefix, expiresAt: row!.expiresAt };
  });
}

export async function listTokens(actor: Actor) {
  return read((db) =>
    db
      .select({
        id: apiTokens.id,
        name: apiTokens.name,
        prefix: apiTokens.prefix,
        createdAt: apiTokens.createdAt,
        lastUsedAt: apiTokens.lastUsedAt,
        expiresAt: apiTokens.expiresAt,
        revokedAt: apiTokens.revokedAt,
        userName: users.name,
      })
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .where(can(actor, "admin") ? undefined : eq(apiTokens.userId, actor.id))
      .orderBy(desc(apiTokens.createdAt)),
  );
}

export async function revokeToken(actor: Actor, id: string) {
  return inTx(async (tx) => {
    const [t] = await tx.select().from(apiTokens).where(eq(apiTokens.id, parse(uuid, id))).for("update");
    if (!t) throw notFound("Token");
    if (t.userId !== actor.id && !can(actor, "admin")) throw forbidden();
    await tx.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.id, id), isNull(apiTokens.revokedAt)));
    await audit(tx, actor, "api_token", id, "revoke");
  });
}

/** Resolves a bearer token to an actor. Inactive staff, revoked or expired tokens are rejected. */
export async function actorFromToken(token: string | null | undefined): Promise<Actor> {
  if (!token || !token.startsWith(PREFIX) || token.length > 200) throw new AppError("UNAUTHENTICATED", "Missing or invalid API token");
  const h = hash(token);
  return read(async (db) => {
    const [row] = await db
      .select({ t: apiTokens, u: users })
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .where(eq(apiTokens.tokenHash, h));
    if (!row || row.t.revokedAt || !row.u.active || (row.t.expiresAt && row.t.expiresAt < new Date()))
      throw new AppError("UNAUTHENTICATED", "Missing or invalid API token");
    // Record usage at most once a minute to avoid a write on every request.
    if (!row.t.lastUsedAt || Date.now() - row.t.lastUsedAt.getTime() > 60_000) {
      await db.update(apiTokens).set({ lastUsedAt: sql`now()` }).where(eq(apiTokens.id, row.t.id));
    }
    return { id: row.u.id, role: row.u.role, kind: "api", name: row.u.name };
  });
}
