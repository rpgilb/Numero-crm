import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type DB = NodePgDatabase<typeof schema>;
/** A database handle or an open transaction. Services accept either. */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0] | DB;

const globalForDb = globalThis as unknown as { __numeroPool?: Pool; __numeroDb?: DB };

export function getPool(): Pool {
  if (!globalForDb.__numeroPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalForDb.__numeroPool = new Pool({
      connectionString: url,
      max: Number(process.env.DB_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
    });
  }
  return globalForDb.__numeroPool;
}

export function getDb(): DB {
  if (!globalForDb.__numeroDb) globalForDb.__numeroDb = drizzle(getPool(), { schema });
  return globalForDb.__numeroDb;
}

export async function closeDb() {
  await globalForDb.__numeroPool?.end();
  globalForDb.__numeroPool = undefined;
  globalForDb.__numeroDb = undefined;
}

export { schema };
