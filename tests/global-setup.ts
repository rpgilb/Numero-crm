import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

/** Rebuilds the test database from the migrations, so tests always run against the real schema. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://numero:numero@localhost:5432/numero_test";
  if (!/test/.test(url)) throw new Error("Refusing to run tests against a database whose name doesn't contain 'test'");
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  await client.end();
}
