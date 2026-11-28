// Creates (or re-activates) the first admin so someone can sign in.
// Usage: npm run admin:create -- richie@numeroagency.co.nz "Richie Gilbert"
import "./load-env";
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../src/db";
import { users } from "../src/db/schema";

async function main() {
  const [email, ...nameParts] = process.argv.slice(2);
  const name = nameParts.join(" ").trim();
  if (!email || !email.includes("@") || !name) {
    console.error('Usage: npm run admin:create -- email@numeroagency.co.nz "Full Name"');
    process.exit(1);
  }
  const db = getDb();
  const [existing] = await db.select().from(users).where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
  if (existing) {
    await db.update(users).set({ role: "admin", active: true, updatedAt: new Date() }).where(sql`${users.id} = ${existing.id}`);
    console.log(`${email} is now an active admin`);
  } else {
    await db.insert(users).values({ email: email.toLowerCase(), name, role: "admin" });
    console.log(`Created admin ${email}`);
  }
  await closeDb();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
